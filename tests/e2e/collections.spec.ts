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
  await expect(page.getByLabel("Property scope")).toHaveValue("note");
  await page.getByRole("button",{name:"Add",exact:true}).click();
  await expect(page.getByLabel("Property reviewer",{exact:true})).toBeVisible();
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
  await page.getByRole("button",{name:"Add property"}).click();
  await page.getByLabel("New property name").fill("draft_field");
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
