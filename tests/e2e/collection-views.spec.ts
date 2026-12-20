import { expect, test, type Page } from "@playwright/test";

async function authenticate(page: Page) {
  const clientId = `collection-views-${Date.now()}-${Math.random()}`;
  await page.route("**/api/login", (route) =>
    route.continue({
      headers: {
        ...route.request().headers(),
        "x-chibako-client-ip": clientId,
      },
    }),
  );
  await page.goto("/app/note/new");
  if (/\/setup$/.test(page.url())) {
    await page
      .locator("#setup-token")
      .fill(process.env.CHIBAKO_SETUP_TOKEN ?? "");
    await page.locator("#setup-password").fill("correct horse battery staple");
    await page.locator("#setup-confirm").fill("correct horse battery staple");
    await page.getByRole("button", { name: "Create account" }).click();
  } else if (/\/login$/.test(page.url())) {
    await page.locator("#login-password").fill("correct horse battery staple");
    await page.getByRole("button", { name: "Sign in" }).click();
  }
  await expect(page).toHaveURL(/\/app(?:\/note\/[^/]+)?$/);
}

test("shared notes support saved boards and filtered tables, editing and creation", async ({
  page,
}) => {
  await authenticate(page);
  const folder = `E2E collection views ${Date.now()}`;
  const first = `First idea ${Date.now()}`;
  const second = `Second idea ${Date.now()}`;
  for (const title of [first, second]) {
    expect(
      (
        await page.request.post("/api/notes", {
          data: { title, folder, properties: { stage: "Idea" } },
        })
      ).ok(),
    ).toBeTruthy();
  }
  const response = await page.request.put("/api/collections", {
    data: {
      folder,
      revision: 0,
      config: {
        enabled: true,
        fields: [
          { name: "stage", type: "select", options: ["Idea", "Published"] },
          { name: "ready", type: "checkbox" },
        ],
        views: [],
      },
    },
  });
  expect(response.ok()).toBeTruthy();
  await page.goto(`/app/collections?folder=${encodeURIComponent(folder)}`);
  await expect(
    page.getByRole("table").getByRole("link", { name: first }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Add view" }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("View name").fill("By stage");
  await dialog.getByRole("combobox", { name: "Layout", exact: true }).selectOption("board");
  await dialog.getByRole("combobox", { name: "Group by" }).selectOption("stage");
  await dialog
    .getByRole("group", { name: "Visible fields" })
    .getByRole("checkbox", { name: "ready", exact: true })
    .check();
  await dialog.getByRole("button", { name: "Save view" }).click();
  await expect(dialog).toBeHidden();
  const idea = page.getByRole("region", { name: "Idea", exact: true });
  const published = page.getByRole("region", {
    name: "Published",
    exact: true,
  });
  await expect(idea.getByRole("link", { name: first })).toBeVisible();
  const ready = idea.getByRole("checkbox", { name: `${first} ready` });
  await ready.click();
  await expect(ready).toBeChecked();
  await idea
    .getByRole("combobox", { name: `${first} stage` })
    .selectOption("Published");
  await expect(published.getByRole("link", { name: first })).toBeVisible();
  await expect(idea.getByRole("link", { name: first })).toHaveCount(0);
  await page.reload();
  await expect(published.getByRole("link", { name: first })).toBeVisible();
  const boardUrl = page.url();

  await page.getByRole("button", { name: "Add view" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("View name").fill("Ready notes");
  await dialog.getByRole("button", { name: "Add filter" }).click();
  await dialog.getByLabel("Filter 1 field").selectOption("ready");
  await dialog.getByLabel("Filter 1 condition").selectOption("is");
  await dialog.getByLabel("Filter 1 value").selectOption("true");
  await dialog.getByRole("button", { name: "Save view" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("table").getByRole("link", { name: first }),
  ).toBeVisible();
  await expect(
    page.getByRole("table").getByRole("link", { name: second }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "By stage", exact: true }).click();
  await page
    .getByRole("button", { name: "New note in Published", exact: true })
    .click();
  dialog = page.getByRole("dialog");
  const createdTitle = `Published new idea ${Date.now()}`;
  await dialog.getByLabel("Title", { exact: true }).fill(createdTitle);
  await dialog
    .getByRole("button", { name: "Create note", exact: true })
    .click();
  await expect(page).toHaveURL(/\/app\/note\/[^/]+$/);
  const id = page.url().split("/").at(-1);
  const note = (await (await page.request.get(`/api/notes/${id}`)).json()).note;
  expect(note.properties.stage).toBe("Published");
  expect(note.folder).toBe(folder);
  await page.goto(boardUrl);
  await expect(
    published.getByRole("link", { name: createdTitle }),
  ).toBeVisible();
  await page.getByRole("button", { name: "All notes", exact: true }).click();
  await expect(
    page.getByRole("table").getByRole("link", { name: createdTitle }),
  ).toHaveCount(1);

  await page.getByRole("button", { name: "By stage", exact: true }).click();
  await page.getByRole("button", { name: "Edit view" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("View name").fill("Workflow");
  await dialog.getByRole("button", { name: "Save view" }).click();
  await expect(
    page.getByRole("button", { name: "Workflow", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit view" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete view" })
    .click();
  await expect(
    page.getByRole("button", { name: "Workflow", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("table").getByRole("link", { name: createdTitle }),
  ).toHaveCount(1);
});
