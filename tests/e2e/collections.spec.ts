import { expect, test, type Page } from "@playwright/test";

async function authenticate(page: Page): Promise<void> {
  const clientId = `tasks-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  await page.route("**/api/login", (route) => route.continue({
    headers: { ...route.request().headers(), "x-chibako-client-ip": clientId },
  }));
  await page.goto("/app/note/new");
  if (/\/setup$/.test(page.url())) {
    await page.locator("#setup-token").fill(process.env.CHIBAKO_SETUP_TOKEN ?? "");
    await page.locator("#setup-password").fill("correct horse battery staple");
    await page.locator("#setup-confirm").fill("correct horse battery staple");
    await page.getByRole("button", { name: "Create account" }).click();
  } else if (/\/login$/.test(page.url())) {
    await page.locator("#login-password").fill("correct horse battery staple");
    await page.getByRole("button", { name: "Sign in" }).click();
  }
  await expect(page).toHaveURL(/\/app(?:\/note\/[^/]+)?$/);
}

test("enable a collection from a folder, share fields and keep local fields private", async ({page})=>{
  await authenticate(page);
  const folder = "Collection fixture "+Date.now();
  const create = async (title:string) => (await (await page.request.post("/api/notes",{data:{folder,title,content:"Sample"}})).json()).note;
  const first = await create("First entry");
  const second = await create("Second entry");
  await page.goto("/app/note/"+first.id);
  await page.getByRole("button",{name:"Actions for "+folder,exact:true}).click();
  await page.getByRole("menuitem",{name:"Collection",exact:true}).click();
  await page.getByRole("button",{name:"Enable collection"}).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button",{name:"Add field"}).click();
  await dialog.getByLabel("Field 1 name").fill("stage");
  await dialog.getByLabel("Field 1 type").selectOption("select");
  await dialog.getByLabel("Field 1 choices").fill("Idea, Ready");
  await dialog.getByRole("button",{name:"Save collection"}).click();
  await expect(page.getByRole("table").getByRole("link",{name:first.title})).toBeVisible();
  await page.getByRole("table").getByRole("link",{name:first.title}).click();
  await expect(page.getByLabel("Property stage",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Add property"}).click();
  await page.getByLabel("New property name").fill("reviewer");
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await page.getByRole("button",{name:"Add",exact:true}).click();
  await expect(page.getByLabel("Property reviewer",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Edit property stage"}).click();
  await expect(page.getByRole("dialog").getByText("Shared by this collection")).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("button",{name:"Save"})).toHaveCount(0);
  await page.keyboard.press("Escape");
  const read = async (id:string)=>(await (await page.request.get("/api/notes/"+id)).json()).note;
  expect((await read(first.id)).content).toBe("Sample");
  await page.goto("/app/note/"+second.id);
  await expect(page.getByLabel("Property stage",{exact:true})).toBeVisible();
  await expect(page.getByLabel("Property reviewer",{exact:true})).toHaveCount(0);
  const global = (await (await page.request.get("/api/properties")).json()).properties;
  for (const key of ["stage","reviewer"]) expect(global.map((d:{name:string})=>d.name)).not.toContain(key);
  const invalid = await page.request.put("/api/collections",{data:{folder,revision:0,config:{enabled:false,fields:[],views:[]}}});
  expect(invalid.status()).toBe(409);
});

test("scoped keys cannot edit shared definitions or read note context without permission",async({page})=>{
  await authenticate(page);
  const folder = "Scope fixture " + Date.now();
  const note = (await (await page.request.post("/api/notes",{data:{title:folder,folder}})).json()).note;
  async function key(scope:string) {
    const response = await page.request.post("/api/keys",{data:{name:"Collection fixture "+scope,scopes:[scope]}});
    return {Authorization:"Bearer "+(await response.json()).key};
  }
  const writer = await key("notes:write");
  const reader = await key("schema:read");
  const url = "/api/properties?note_id="+note.id;
  expect((await page.request.get(url,{headers:reader})).status()).toBe(403);
  expect((await page.request.get(url,{headers:await key("notes:read")})).status()).toBe(200);
  expect((await page.request.post("/api/properties/register",{headers:writer,data:{name:"unsafe",type:"string"}})).status()).toBe(403);
  expect((await page.request.put("/api/collections",{headers:writer,data:{folder,revision:0,config:{enabled:true,fields:[],views:[]}}})).status()).toBe(403);
  expect((await (await page.request.get("/api/collections?folder="+encodeURIComponent(folder))).json()).enabled).toBe(false);
  expect((await page.request.put("/api/properties/local",{headers:writer,data:{note_id:note.id,revision:0,fields:[{name:"type",type:"string"}]}})).status()).toBe(400);
  expect((await (await page.request.get(url)).json()).revision).toBe(0);
});

test("a fresh draft creates a local field without registering it globally", async ({page})=>{
  await authenticate(page);
  await page.goto("/app/note/new");
  await page.getByRole("button", { name: "Note actions" }).click();
  await page.getByRole("menuitem", { name: "Add property" }).click();
  await page.getByLabel("New property name").fill("draft_field");
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await page.getByRole("button",{name:"Add",exact:true}).click();
  await expect(page.getByLabel("Property draft_field",{exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Property draft_field",{exact:true})).toBeVisible();
  const vault = await (await page.request.get("/api/properties")).json();
  expect(vault.properties.some((f:{name:string})=>f.name==="draft_field")).toBe(false);
});

test("a custom note status needs an explicit choice when converted, and the project reset previews stored values",async({page})=>{
  await authenticate(page);
  const folder = "Conversion fixture "+Date.now();
  const create = async(title:string,properties:object)=>(await (await page.request.post("/api/notes",{data:{folder,title,properties}})).json()).note;
  const note = await create("Plan",{status:"Draft"});
  await page.goto("/app/note/"+note.id);
  await page.getByRole("button",{name:"Note actions"}).click();
  await page.getByRole("menuitem",{name:"Turn into task"}).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Choose a task status")).toBeVisible();
  await dialog.getByRole("button",{name:"Turn into task"}).click();
  await expect.poll(async()=>(await (await page.request.get("/api/notes/"+note.id)).json()).note.properties.status).toBe("Not started");
  const project = (await (await page.request.post("/api/task-projects",{data:{folder}})).json()).note;
  await page.request.patch("/api/task-projects",{data:{id:project.id,revision:1,config:{statuses:[{name:"Shipped",group:"done"}],fields:[]}}});
  const card = await create("Delivered",{type:"task",task_project_id:project.id,status:"Shipped"});
  await page.goto("/app/note/"+project.id);
  await page.getByRole("button",{name:"Workflow",exact:true}).click();
  await dialog.getByRole("button",{name:"Reset to three defaults"}).click();
  await expect(dialog.getByRole("region",{name:"Workflow reset preview"})).toContainText("Shipped · 1");
  await dialog.getByRole("button",{name:"Use three defaults"}).click();
  await dialog.getByRole("button",{name:"Save workflow"}).click();
  await expect(dialog).toBeHidden();
  expect((await (await page.request.get("/api/notes/"+card.id)).json()).note.properties.status).toBe("Shipped");
});

test("note and task properties fit a narrow editor and labels open the property editor", async ({ page }) => {
  await authenticate(page);
  const key = "long_property_name_for_a_narrow_editor";
  const response = await page.request.post("/api/notes", {
    data: {
      title: "Property layout fixture " + Date.now(),
      properties: { type: "task", status: "Not started", priority: "High", date: "2026-12-20", [key]: "Review", tags: ["Design", "Mobile"] },
    },
  });
  const { note } = await response.json();
  await page.goto("/app/note/" + note.id);
  const task = page.getByRole("region", { name: "Task properties" });
  await expect(task).toBeVisible();
  await page.setViewportSize({ width: 360, height: 800 });
  const properties = page.getByTestId("properties");
  const label = properties.getByRole("button", { name: "Edit property " + key });
  await label.click();
  await expect(page.getByRole("dialog").getByLabel("Property name")).toHaveValue(key);
  await page.keyboard.press("Escape");
  await expect(label).toBeFocused();
  for (const area of [properties, task]) {
    await expect.poll(() => area.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await page.getByRole("button", { name: "Read", exact: true }).click();
  await expect(page.getByText("Design", { exact: true })).toBeVisible();
  await expect(page.getByText("Mobile", { exact: true })).toBeVisible();
});

test("property definitions keep their controls on screen at phone width", async ({ page }) => {
  await authenticate(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/app/settings");
  await page.getByRole("tab", { name: "Properties" }).click();
  const name = page.getByLabel("Property name", { exact: true }).first();
  await expect(name).toBeVisible();
  const row = page.getByRole("listitem").filter({ has: page.getByLabel("Property name", { exact: true }) }).first();
  await expect(row.getByRole("button", { name: /Remove/ })).toBeInViewport();
});

test("property picker supports type changes, cancellation and select options on mobile", async ({ page }) => {
  await authenticate(page);
  await page.setViewportSize({ width: 375, height: 812 });
  const response = await page.request.post("/api/notes", { data: { title: "Property picker fixture " + Date.now() } });
  const { note } = await response.json();
  await page.goto("/app/note/" + note.id);
  const trigger = page.getByRole("button", { name: "Note actions" });
  await expect(page.getByRole("button", { name: "Add property" })).toHaveCount(0);
  const picker = page.getByRole("dialog", { name: "Add property" });
  const name = picker.getByLabel("New property name");
  await expect(page.getByRole("button", { name: /^(Show|Hide) properties$/ })).toHaveCount(0);
  await trigger.click();
  await page.getByRole("menuitem", { name: "Add property" }).click();
  await expect(name).toBeFocused();
  await picker.getByRole("button", { name: "Number", exact: true }).click();
  await expect(name).toHaveValue("Number");
  await picker.getByRole("button", { name: "Type Number" }).click();
  await picker.getByRole("button", { name: "Date", exact: true }).click();
  await expect(name).toHaveValue("Date");
  await name.fill("effort");
  await picker.getByRole("button", { name: "Type Date" }).click();
  await picker.getByRole("button", { name: "Text", exact: true }).click();
  await expect(name).toHaveValue("effort");
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.getByLabel("Property effort")).toHaveCount(0);
  await trigger.click();
  await page.getByRole("menuitem", { name: "Add property" }).click();
  await expect(name).toHaveValue("");
  await picker.getByRole("button", { name: "Select", exact: true }).click();
  await name.fill("decision");
  const add = picker.getByRole("button", { name: "Add", exact: true });
  await expect(add).toBeDisabled();
  await picker.getByLabel("Choices").fill("Review, Approved");
  await add.click();
  await expect(picker).toBeHidden();
  await expect(page.getByRole("button", { name: "Hide properties" })).toBeVisible();
  await page.getByLabel("Property decision", { exact: true }).click();
  await expect(page.getByRole("option", { name: "Approved" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Edit property decision" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(page.getByLabel("Property decision", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add property" })).toHaveCount(0);
});

test("a property can be renamed and retyped without losing its place, and warns before dropping a value", async ({ page }) => {
  await authenticate(page);
  const created = await page.request.post("/api/notes", {
    data: { title: "Edit property fixture " + Date.now(), content: "Body", properties: { first: "1st", effort: "soon", last: "end" } },
  });
  const { note } = await created.json();
  const read = async () => (await (await page.request.get("/api/notes/" + note.id)).json()).note;
  await page.goto("/app/note/" + note.id);
  const dialog = page.getByRole("dialog");
  const open = (name: string) => page.getByRole("button", { name: "Edit property " + name, exact: true }).click();

  await open("effort");
  await dialog.getByLabel("Property name").fill("last");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("This note already has that property.")).toBeVisible();
  await dialog.getByLabel("Property name").fill("due in");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByLabel("Property due in", { exact: true })).toHaveValue("soon");
  await expect(page.getByRole("button", { name: "Edit property due in" })).toBeFocused();
  await expect.poll(async () => Object.entries((await read()).properties)).toEqual([["first", "1st"], ["due in", "soon"], ["last", "end"]]);

  await open("due in");
  await dialog.getByRole("button", { name: "Type Text" }).click();
  await dialog.getByRole("button", { name: "Number", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText("“soon” will become empty");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect((await read()).properties["due in"]).toBe("soon");

  // A rejected definition must put the original value back.
  await page.route("**/api/properties/local", (route) => route.fulfill({ status: 409, json: { error: "Settings changed elsewhere." } }));
  await open("due in");
  await dialog.getByRole("button", { name: "Type Text" }).click();
  await dialog.getByRole("button", { name: "Number", exact: true }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Settings changed elsewhere.")).toBeVisible();
  await expect.poll(async () => (await read()).properties["due in"]).toBe("soon");
  await page.unroute("**/api/properties/local");

  // A value typed while a failing edit saves is kept.
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/properties/local", async (route) => { await held; await route.fulfill({ status: 409, json: { error: "Still conflicting." } }); });
  const put = page.waitForRequest("**/api/properties/local");
  await open("due in");
  await dialog.getByLabel("Property name").fill("later");
  await dialog.getByRole("button", { name: "Save" }).click();
  await put;
  await page.getByLabel("Property later", { exact: true }).fill("newer");
  await page.getByLabel("Property later", { exact: true }).press("Enter");
  release();
  await expect(page.getByText("Still conflicting.")).toBeVisible();
  await expect.poll(async () => (await read()).properties).toEqual({ first: "1st", "due in": "newer", last: "end" });
  await page.unroute("**/api/properties/local");
  await page.getByLabel("Property due in", { exact: true }).fill("soon");
  await page.getByLabel("Property due in", { exact: true }).press("Enter");
  await expect.poll(async () => (await read()).properties["due in"]).toBe("soon");

  await open("due in");
  await dialog.getByLabel("Property name").fill("date");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("is a built-in name")).toBeVisible();
  expect((await read()).properties).not.toHaveProperty("date");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await open("due in");
  await dialog.getByRole("button", { name: "Type Text" }).click();
  await dialog.getByRole("button", { name: "Tags", exact: true }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await read()).properties["due in"]).toEqual(["soon"]);
  await expect.poll(async () => (await (await page.request.get("/api/properties?note_id=" + note.id)).json()).local).toEqual([{ name: "due in", type: "tags" }]);
  expect((await read()).content).toContain("Body");
});

test("imported names and values survive back-to-back edits, and removing a row keeps focus", async ({ page }) => {
  await authenticate(page);
  const created = await page.request.post("/api/notes", {
    data: { title: "Imported property fixture " + Date.now(), properties: { "Año nuevo": "a", tags: "work", category: 2024 } },
  });
  const { note } = await created.json();
  await page.goto("/app/note/" + note.id);
  const dialog = page.getByRole("dialog");
  for (const [from, to] of [["Año nuevo", "Año"], ["tags", "topics"], ["category", "year"]]) {
    await page.locator(`button[aria-label="Edit property ${from}"][aria-disabled="false"]`).click();
    await expect(dialog.getByLabel("Property name")).toHaveValue(from);
    await dialog.getByLabel("Property name").fill(to);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("button", { name: "Edit property " + to, exact: true })).toBeVisible();
  }
  await expect.poll(async () => (await (await page.request.get("/api/properties?note_id=" + note.id)).json()).local).toEqual([
    { name: "Año", type: "string" }, { name: "topics", type: "tags" }, { name: "year", type: "string" },
  ]);
  expect((await (await page.request.get("/api/notes/" + note.id)).json()).note.properties).toEqual({ "Año": "a", topics: ["work"], year: "2024" });
  await page.locator('button[aria-label="Edit property topics"][aria-disabled="false"]').click();
  await dialog.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByLabel("Property topics", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add property" })).toBeFocused();
});
