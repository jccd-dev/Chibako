import { expect, test, type Page } from "@playwright/test";

/** Picks an option from a Base UI Select in the task drawer (options render in a portal). */
async function chooseTaskOption(page: Page, label: string, option: string): Promise<void> {
  await page.getByRole("dialog").getByLabel(label, { exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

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

test("Tasks table lists only tasks, resets filters and edits in the drawer", async ({ page }) => {
  await authenticate(page);
  const suffix = Date.now();
  for (const data of [
    { title: `Api task ${suffix}`, folder: "Work", properties: { type: "task", status: "In progress", priority: "High" } },
    { title: `Plain ${suffix}`, folder: "Work", properties: { type: "guide", status: "Not started", priority: "Low" } },
  ]) {
    expect((await page.request.post("/api/notes", { data })).ok()).toBeTruthy();
  }

  await page.goto("/app/tasks");
  await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toBeVisible();
  const table = page.getByTestId("tasks-table");
  await expect(table.getByRole("region", { name: "In progress" })).toContainText(`Api task ${suffix}`);
  await expect(table.getByText(`Plain ${suffix}`)).toHaveCount(0);

  // An undated task created from the table lands in its status group.
  await page.getByRole("button", { name: "New task" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Task title").fill(`Undated ${suffix}`);
  const refreshed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/notes" && response.request().method() === "GET");
  await page.evaluate(() => window.dispatchEvent(new Event("chibako:notes-changed")));
  await refreshed;
  await expect(drawer.getByLabel("Task title")).toHaveValue(`Undated ${suffix}`);
  await chooseTaskOption(page, "Task status", "Not started");
  await drawer.getByRole("button", { name: "Create task" }).click();
  await expect(drawer.getByRole("status")).toHaveText("Saved");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  const notStarted = table.getByRole("region", { name: "Not started" });
  await expect(notStarted).toContainText(`Undated ${suffix}`);
  await expect(notStarted.getByRole("row").filter({ hasText: `Undated ${suffix}` })).toContainText("—");
  await expect(page).toHaveURL("/app/tasks");

  // Marking it Done moves it to the Done group without leaving the page.
  await notStarted.getByRole("button", { name: `Undated ${suffix}` }).click();
  await chooseTaskOption(page, "Task status", "Done");
  await expect(page.getByRole("dialog").getByRole("status")).toHaveText("Saved");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(table.getByRole("region", { name: "Done" })).toContainText(`Undated ${suffix}`);
  await expect(notStarted.getByText(`Undated ${suffix}`)).toHaveCount(0);
  await expect(page).toHaveURL("/app/tasks");

  // Legacy type parameters cannot expose non-task Notes.
  await page.goto("/app/tasks?type=all");
  await expect(table.getByText(`Plain ${suffix}`)).toHaveCount(0);
  await page.getByLabel("Filter by folder").click();
  await page.getByLabel("Search folders").fill("wor");
  await page.getByRole("option", { name: "Work", exact: true }).click();
  await expect(page).toHaveURL("/app/tasks?folder=Work");
  await expect(table.getByText(`Undated ${suffix}`)).toHaveCount(0);

  // Status and priority chips narrow the table, combine with other filters and survive a reload.
  const statusChips = page.getByRole("group", { name: "Filter by status" });
  const priorityChips = page.getByRole("group", { name: "Filter by priority" });
  await statusChips.getByRole("button", { name: "Not started" }).click();
  await statusChips.getByRole("button", { name: "In progress" }).click();
  await expect(page).toHaveURL("/app/tasks?folder=Work&status=Not+started%2CIn+progress");
  await expect(table).toContainText(`Api task ${suffix}`);
  await expect(table.getByText(`Plain ${suffix}`)).toHaveCount(0);
  await priorityChips.getByRole("button", { name: "High" }).click();
  await expect(page).toHaveURL("/app/tasks?folder=Work&status=Not+started%2CIn+progress&priority=High");
  await expect(table).toContainText(`Api task ${suffix}`);
  await expect(table.getByText(`Plain ${suffix}`)).toHaveCount(0);
  await page.reload();
  await expect(priorityChips.getByRole("button", { name: "High" })).toHaveAttribute("aria-pressed", "true");
  await expect(table.getByText(`Plain ${suffix}`)).toHaveCount(0);
  await statusChips.getByRole("button", { name: "In progress" }).click();
  await expect(table.getByText(`Api task ${suffix}`)).toHaveCount(0);
  await expect(page.getByText("No Notes match these filters")).toBeVisible();
  await page.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect(page).toHaveURL("/app/tasks");
  await expect(page.getByLabel("Filter by folder")).toContainText("All folders");
  await expect(statusChips.getByRole("button", { pressed: true })).toHaveCount(0);
  await expect(priorityChips.getByRole("button", { pressed: true })).toHaveCount(0);
  await expect(table).toContainText(`Undated ${suffix}`);
  await expect(table.getByText(`Plain ${suffix}`)).toHaveCount(0);
});

test("Closing an unsaved new task asks to save or discard it", async ({ page }) => {
  await authenticate(page);
  const title = `Unsaved ${Date.now()}`;
  await page.goto("/app/tasks");
  const table = page.getByTestId("tasks-table");
  const drawer = page.getByRole("dialog");
  const confirm = page.getByRole("alertdialog");

  // An empty form closes without asking.
  await page.getByRole("button", { name: "New task" }).click();
  await drawer.getByRole("button", { name: "Cancel" }).click();
  await expect(drawer).toBeHidden();

  // Keep editing preserves the input; Save creates the task and closes.
  await page.getByRole("button", { name: "New task" }).click();
  await drawer.getByLabel("Task title").fill(title);
  await page.keyboard.press("Escape");
  await confirm.getByRole("button", { name: "Keep editing" }).click();
  await expect(drawer.getByLabel("Task title")).toHaveValue(title);
  await page.keyboard.press("Escape");
  await confirm.getByRole("button", { name: "Save task" }).click();
  await expect(drawer).toBeHidden();
  await expect(table).toContainText(title);

  // Discard closes without creating anything.
  await page.getByRole("button", { name: "New task" }).click();
  await drawer.getByLabel("Task title").fill(`${title} discarded`);
  await drawer.getByRole("button", { name: "Cancel" }).click();
  await confirm.getByRole("button", { name: "Discard" }).click();
  await expect(drawer).toBeHidden();
  await expect(table.getByText(`${title} discarded`)).toHaveCount(0);
});

test("a project note lists its tasks and Inbox offers unassigned tasks", async ({ page }) => {
  await authenticate(page);
  const suffix = Date.now();
  const projectResponse = await page.request.post("/api/notes", {
    data: { title: `Project ${suffix}`, folder: "Projects", content: "# Project brief" },
  });
  expect(projectResponse.ok()).toBeTruthy();
  const project = (await projectResponse.json()).note as { id: string };
  await page.goto(`/app/note/${project.id}`);
  await page.getByRole("button", { name: "Use as project" }).click();
  const projectTasks = page.getByRole("region", { name: "Project tasks" });
  await expect(projectTasks).toBeVisible();
  const taskResponse = await page.request.post("/api/notes", {
    data: {
      title: `Assigned task ${suffix}`,
      folder: "Elsewhere",
      properties: { type: "task", status: "Not started", task_project_id: project.id },
    },
  });
  const inboxResponse = await page.request.post("/api/notes", {
    data: { title: `Inbox task ${suffix}`, properties: { type: "task", status: "In progress" } },
  });
  expect(taskResponse.ok()).toBeTruthy();
  expect(inboxResponse.ok()).toBeTruthy();

  await page.reload();
  await expect(projectTasks).toContainText(`Assigned task ${suffix}`);
  await expect(projectTasks).not.toContainText(`Inbox task ${suffix}`);
  const renameResponse = await page.request.post("/api/notes", {
    data: {
      title: `Rename task ${suffix}`,
      folder: "Elsewhere",
      properties: { type: "task", status: "Not started", task_project_id: project.id },
    },
  });
  expect(renameResponse.ok()).toBeTruthy();
  const renameTask = (await renameResponse.json()).note as { id: string; content_revision: number };
  await page.reload();
  await projectTasks.getByRole("button", { name: `Rename task ${suffix}` }).click();
  const renameDrawer = page.getByRole("dialog");
  await expect(renameDrawer.getByLabel("Task title")).toBeVisible();
  const remoteStatus = await page.request.patch(`/api/notes/${renameTask.id}`, {
    data: { expected_revision: renameTask.content_revision, properties: { status: "Done" } },
  });
  expect(remoteStatus.ok()).toBeTruthy();
  await renameDrawer.getByLabel("Task title").fill(`Renamed task ${suffix}`);
  await expect(renameDrawer.getByRole("status")).toHaveText("Saved");
  const renamed = await (await page.request.get(`/api/notes/${renameTask.id}`)).json();
  expect(renamed.note.title).toBe(`Renamed task ${suffix}`);
  expect(renamed.note.properties.status).toBe("Done");

  await page.reload();
  const task = (await taskResponse.json()).note as { id: string; content_revision: number };
  await projectTasks.getByRole("button", { name: `Assigned task ${suffix}` }).click();
  const drawer = page.getByRole("dialog");
  const body = drawer.getByLabel("Task body").locator('[contenteditable="true"]');
  await expect(body).toBeVisible();
  const remote = await page.request.patch(`/api/notes/${task.id}`, {
    data: { expected_revision: task.content_revision, properties: { status: "Done" } },
  });
  expect(remote.ok()).toBeTruthy();
  await body.fill(`Unsaved body draft ${suffix}`);
  await expect(drawer.getByRole("status")).toHaveText("Save failed", { timeout: 5000 });
  await expect(body).toContainText(`Unsaved body draft ${suffix}`);
  await page.keyboard.press("Escape");
  await expect(drawer).toBeVisible();
  const afterConflict = await (await page.request.get(`/api/notes/${task.id}`)).json();
  expect(afterConflict.note.properties.status).toBe("Done");
  expect(afterConflict.note.content).not.toContain(`Unsaved body draft ${suffix}`);

  await page.goto("/app/tasks?inbox=1");
  const inbox = page.getByRole("region", { name: "Inbox" });
  await expect(inbox).toContainText(`Inbox task ${suffix}`);
  await expect(inbox).not.toContainText(`Assigned task ${suffix}`);
});

test("project workflows prefill new tasks and require a status choice to move between projects", async ({ page }) => {
  await authenticate(page);
  const suffix = Date.now();
  const createNote = async (data: object) => {
    const response = await page.request.post("/api/notes", { data });
    expect(response.ok()).toBeTruthy();
    return (await response.json()).note as { id: string };
  };
  const release = await createNote({ title: `Release ${suffix}`, folder: "Projects" });
  const research = await createNote({ title: `Research ${suffix}`, folder: "Projects" });
  expect((await page.request.post("/api/task-projects", { data: { id: research.id } })).ok()).toBeTruthy();
  expect((await page.request.patch("/api/task-projects", {
    data: { id: research.id, revision: 1, config: { statuses: [{ name: "Question", group: "todo" }, { name: "Answered", group: "done" }], fields: [] } },
  })).ok()).toBeTruthy();

  await page.goto(`/app/note/${release.id}`);
  await page.getByRole("button", { name: "Use as project" }).click();
  await page.getByRole("button", { name: "Workflow" }).click();
  const workflow = page.getByRole("dialog", { name: "Project workflow" });
  await workflow.getByLabel("Status 3 name").fill("Shipped");
  await workflow.getByRole("button", { name: "Add field" }).click();
  await workflow.getByLabel("Field 1 name").fill("estimate");
  await workflow.getByLabel("Field 1 type").selectOption("number");
  await workflow.getByRole("button", { name: "Save workflow" }).click();
  await expect(workflow).toBeHidden();

  const projectTasks = page.getByRole("region", { name: "Project tasks" });
  await projectTasks.getByRole("button", { name: "New task" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByLabel("Task project", { exact: true })).toHaveText(`Projects/Release ${suffix}`);
  await expect(drawer.getByLabel("Task status", { exact: true })).toHaveText("Not started");
  await drawer.getByLabel("Task title").fill(`Ship it ${suffix}`);
  await drawer.getByLabel("Task estimate").fill("3");
  await chooseTaskOption(page, "Task status", "Shipped");
  await drawer.getByRole("button", { name: "Create task" }).click();
  await expect(drawer.getByRole("status")).toHaveText("Saved");
  const page1 = await (await page.request.get(`/api/task-projects?project=${release.id}`)).json();
  const created = page1.tasks.find((task: { title: string }) => task.title === `Ship it ${suffix}`);
  expect(created).toMatchObject({ status: "Shipped", status_group: "done" });
  const before = (await (await page.request.get(`/api/notes/${created.id}`)).json()).note;
  expect(before.properties).toMatchObject({ estimate: 3, task_project_id: release.id });

  await chooseTaskOption(page, "Task project", `Projects/Research ${suffix}`);
  const choose = page.getByRole("alertdialog", { name: "Choose a status" });
  await choose.getByRole("button", { name: "Cancel" }).click();
  await expect(choose).toBeHidden();
  await expect(drawer.getByLabel("Task project", { exact: true })).toHaveText(`Projects/Release ${suffix}`);
  expect((await (await page.request.get(`/api/notes/${created.id}`)).json()).note.content).toBe(before.content);

  await chooseTaskOption(page, "Task project", `Projects/Research ${suffix}`);
  await choose.getByLabel("Task new status", { exact: true }).click();
  await page.getByRole("option", { name: "Answered", exact: true }).click();
  await choose.getByRole("button", { name: "Move task" }).click();
  await expect(drawer.getByRole("status")).toHaveText("Saved");
  const moved = (await (await page.request.get(`/api/notes/${created.id}`)).json()).note;
  expect(moved.properties).toMatchObject({ task_project_id: research.id, status: "Answered", estimate: 3 });
  await page.keyboard.press("Escape");

  const plain = await createNote({ title: `Plain note ${suffix}`, content: "Body" });
  await page.goto(`/app/note/${plain.id}`);
  await page.getByRole("button", { name: "Make task" }).click();
  await expect(page.getByRole("region", { name: "Task properties" }).getByLabel("Task status", { exact: true })).toHaveText("Not started");
  await expect.poll(async () => (await (await page.request.get(`/api/notes/${plain.id}`)).json()).note.properties)
    .toMatchObject({ type: "task", status: "Not started" });
});
