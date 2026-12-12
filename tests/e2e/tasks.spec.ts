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
  await expect(table.getByRole("row").filter({ hasText: `Api task ${suffix}` })).toContainText("In progress");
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
  const undated = table.getByRole("row").filter({ hasText: `Undated ${suffix}` });
  await expect(undated).toContainText("Not started");
  await expect(undated).toContainText("—");
  await expect(page).toHaveURL("/app/tasks");

  // Marking it Done moves it to the Done group without leaving the page.
  await undated.getByRole("button", { name: `Undated ${suffix}` }).click();
  await chooseTaskOption(page, "Task status", "Done");
  await expect(page.getByRole("dialog").getByRole("status")).toHaveText("Saved");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(undated).toContainText("Done");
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
  expect((await page.request.post("/api/task-projects", { data: { id: project.id } })).ok()).toBeTruthy();
  await page.goto(`/app/note/${project.id}`);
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

  await page.goto("/app/tasks?view=inbox");
  const inbox = page.getByTestId("tasks-table");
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

  expect((await page.request.post("/api/task-projects", { data: { id: release.id } })).ok()).toBeTruthy();
  await page.goto(`/app/note/${release.id}`);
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
  await expect(drawer.getByLabel("Task project", { exact: true })).toHaveText(`Release ${suffix}`);
  await expect(drawer.getByLabel("Task status", { exact: true })).toHaveText("Not started");
  await drawer.getByLabel("Task title").fill(`Ship it ${suffix}`);
  await drawer.getByLabel("Task estimate").fill("3");
  await chooseTaskOption(page, "Task status", "Shipped");
  await drawer.getByRole("button", { name: "Create task" }).click();
  await expect(drawer.getByRole("status")).toHaveText("Saved");
  const page1 = await (await page.request.get(`/api/tasks?project=${release.id}`)).json();
  const created = page1.tasks.find((task: { title: string }) => task.title === `Ship it ${suffix}`);
  expect(created).toMatchObject({ properties: { status: "Shipped" }, status_group: "done" });
  const before = (await (await page.request.get(`/api/notes/${created.id}`)).json()).note;
  expect(before.properties).toMatchObject({ estimate: 3, task_project_id: release.id });

  await chooseTaskOption(page, "Task project", `Research ${suffix}`);
  const choose = page.getByRole("alertdialog", { name: "Choose a status" });
  await choose.getByRole("button", { name: "Cancel" }).click();
  await expect(choose).toBeHidden();
  await expect(drawer.getByLabel("Task project", { exact: true })).toHaveText(`Release ${suffix}`);
  expect((await (await page.request.get(`/api/notes/${created.id}`)).json()).note.content).toBe(before.content);

  await chooseTaskOption(page, "Task project", `Research ${suffix}`);
  await choose.getByLabel("Task new status", { exact: true }).click();
  await page.getByRole("option", { name: "Answered", exact: true }).click();
  await choose.getByRole("button", { name: "Move task" }).click();
  await expect(drawer.getByRole("status")).toHaveText("Saved");
  const moved = (await (await page.request.get(`/api/notes/${created.id}`)).json()).note;
  expect(moved.properties).toMatchObject({ task_project_id: research.id, status: "Answered", estimate: 3 });
  await page.keyboard.press("Escape");

  const plain = await createNote({ title: `Plain note ${suffix}`, content: "Body" });
  await page.goto(`/app/note/${plain.id}`);
  await page.getByRole("button", { name: "Note actions" }).click();
  await page.getByRole("menuitem", { name: "Turn into task" }).click();
  await expect(page.getByRole("region", { name: "Task properties" }).getByLabel("Task status", { exact: true })).toHaveText("Not started");
  await expect.poll(async () => (await (await page.request.get(`/api/notes/${plain.id}`)).json()).note.properties)
    .toMatchObject({ type: "task", status: "Not started" });
});

test("the Tasks board and table share project results, prompt for grouped moves and recover from rejections", async ({ page }) => {
  await authenticate(page);
  const suffix = Date.now();
  const post = async (data: object) => {
    const response = await page.request.post("/api/notes", { data });
    expect(response.ok()).toBeTruthy();
    return (await response.json()).note as { id: string };
  };
  const project = await post({ title: `Board ${suffix}`, folder: "Projects" });
  const elsewhere = await post({ title: `Elsewhere ${suffix}`, folder: "Projects" });
  for (const id of [project.id, elsewhere.id]) expect((await page.request.post("/api/task-projects", { data: { id } })).ok()).toBeTruthy();
  expect((await page.request.patch("/api/task-projects", {
    data: { id: project.id, revision: 1, config: { statuses: [{ name: "Planned", group: "todo" }, { name: "Shipped", group: "done" }, { name: "Live", group: "done" }], fields: [] } },
  })).ok()).toBeTruthy();
  await post({ title: `Not mine ${suffix}`, properties: { type: "task", status: "Not started", task_project_id: elsewhere.id } });
  for (let i = 0; i < 21; i += 1) {
    await post({ title: `Bulk ${suffix} ${String(i).padStart(2, "0")}`, properties: { type: "task", status: "Planned", task_project_id: project.id } });
  }

  await page.goto(`/app/tasks?project=${project.id}&layout=board`);
  const board = page.getByTestId("tasks-board");
  const planned = board.getByRole("region", { name: "Planned column" });
  const shipped = board.getByRole("region", { name: "Shipped column" });
  await expect(planned.getByRole("article")).toHaveCount(20);
  await expect(planned.getByLabel("21 items")).toBeVisible();
  await planned.getByRole("button", { name: "Load more" }).click();
  await expect(planned.getByRole("article")).toHaveCount(21);
  await expect(board).not.toContainText(`Not mine ${suffix}`);
  await expect(board.getByRole("region", { name: "Live column" })).toContainText("Nothing here.");

  await board.getByRole("button", { name: "New task in Shipped" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByLabel("Task status", { exact: true })).toHaveText("Shipped");
  await drawer.getByLabel("Task title").fill(`Aa card ${suffix}`);
  await drawer.getByRole("button", { name: "Create task" }).click();
  await expect(drawer.getByRole("status")).toHaveText("Saved");
  await page.keyboard.press("Escape");
  await expect(shipped).toContainText(`Aa card ${suffix}`);

  const card = shipped.getByRole("article").filter({ hasText: `Aa card ${suffix}` });
  await card.getByLabel(`Status of Aa card ${suffix}`).click();
  await page.getByRole("option", { name: "Planned", exact: true }).click();
  await expect(planned.getByRole("article").filter({ hasText: `Aa card ${suffix}` })).toBeVisible();
  await expect(shipped.getByRole("article")).toHaveCount(0);

  await page.getByRole("group", { name: "Layout" }).getByRole("button", { name: "Table" }).click();
  await expect(page).toHaveURL(`/app/tasks?project=${project.id}`);
  const row = page.getByTestId("tasks-table").getByRole("row").filter({ hasText: `Aa card ${suffix}` });
  await row.getByLabel(`Status of Aa card ${suffix}`).click();
  await page.getByRole("option", { name: "Live", exact: true }).click();
  await expect(row).toContainText("Live");
  await page.reload();
  await expect(page.getByTestId("tasks-table").getByRole("row").filter({ hasText: `Aa card ${suffix}` })).toContainText("Live");
  const tasks = await (await page.request.get(`/api/tasks?project=${project.id}&status=Live`)).json();
  expect(tasks.tasks.map((t: { title: string }) => t.title)).toEqual([`Aa card ${suffix}`]);
  await page.goto(`/app/note/${project.id}`);
  await expect(page.getByRole("region", { name: "Project tasks" }).getByRole("row").filter({ hasText: `Aa card ${suffix}` })).toContainText("Live");

  // In All tasks the board groups statuses; Done has two statuses in this project, so a move asks which one.
  await page.goto("/app/tasks?layout=board");
  const done = page.getByRole("region", { name: "Done column" });
  const todo = page.getByRole("region", { name: "Not started column" });
  const bulk = todo.getByRole("article").filter({ hasText: `Bulk ${suffix} 00` });
  await bulk.dragTo(done);
  const choose = page.getByRole("alertdialog", { name: "Choose a status" });
  await choose.getByLabel("Task new status", { exact: true }).click();
  await page.getByRole("option", { name: "Shipped", exact: true }).click();
  await choose.getByRole("button", { name: "Move task" }).click();
  await expect(done.getByRole("article").filter({ hasText: `Bulk ${suffix} 00` })).toBeVisible();

  await page.route("**/api/notes/*", (route) => route.request().method() === "PATCH"
    ? route.fulfill({ status: 400, json: { error: "Rejected for the test" } })
    : route.continue());
  const rejected = todo.getByRole("article").filter({ hasText: `Bulk ${suffix} 01` });
  await rejected.dragTo(page.getByRole("region", { name: "In progress column" }));
  await expect(page.getByText("has no status counted as In progress")).toBeVisible();
  await rejected.dragTo(done);
  await choose.getByRole("button", { name: "Move task" }).click();
  await expect(page.getByText("Rejected for the test")).toBeVisible();
  await expect(todo.getByRole("article").filter({ hasText: `Bulk ${suffix} 01` })).toBeVisible();
  await page.unroute("**/api/notes/*");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/tasks?project=${project.id}&layout=board`);
  const mobileCard = page.getByRole("region", { name: "Planned column" }).getByRole("article").filter({ hasText: `Bulk ${suffix} 02` });
  await mobileCard.getByLabel(`Status of Bulk ${suffix} 02`).click();
  await page.getByRole("option", { name: "Live", exact: true }).click();
  await page.getByRole("region", { name: "Live column" }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("region", { name: "Live column" })).toContainText(`Bulk ${suffix} 02`);
});

test("a folder's task page is its one task database and new tasks default to Tasks", async ({ page }) => {
  await authenticate(page);
  const suffix = Date.now();
  const folder = `Acme ${suffix}`;
  const post = async (data: object) => {
    const response = await page.request.post("/api/notes", { data });
    expect(response.ok()).toBeTruthy();
    return (await response.json()).note as { id: string; content: string };
  };
  const brief = await post({ title: `Brief ${suffix}`, folder, content: "# Brief", properties: { owner: "Kai" } });

  const openTaskPage = async () => {
    await page.goto("/app/tasks");
    const files = page.getByRole("navigation", { name: "Files and folders" });
    await files.getByText(folder, { exact: true }).hover();
    await files.getByRole("button", { name: `Actions for ${folder}` }).click();
    await page.getByRole("menuitem", { name: "Task page" }).click();
    await expect(page).toHaveURL(/\/app\/note\/[^/]+$/);
    await expect(page.getByRole("region", { name: "Project tasks" })).toBeVisible();
    return page.url().split("/").pop()!;
  };
  const taskPageId = await openTaskPage();
  expect((await (await page.request.get(`/api/notes/${taskPageId}`)).json()).note).toMatchObject({ title: `${folder} - Tasks`, folder });

  const region = page.getByRole("region", { name: "Project tasks" });
  await region.getByRole("button", { name: "New task" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByLabel("Task project", { exact: true })).toHaveText(`${folder} - Tasks`);
  await expect(drawer.getByLabel("Task folder", { exact: true })).toHaveText("Tasks");
  await drawer.getByLabel("Task title").fill(`Page task ${suffix}`);
  await drawer.getByRole("button", { name: "Create task" }).click();
  await expect(drawer.getByRole("status")).toHaveText("Saved");
  await page.keyboard.press("Escape");
  await expect(region).toContainText(`Page task ${suffix}`);
  const tasks = (await (await page.request.get(`/api/tasks?project=${taskPageId}`)).json()).tasks;
  expect(tasks).toEqual([expect.objectContaining({ title: `Page task ${suffix}`, folder: "Tasks" })]);
  expect(await openTaskPage()).toBe(taskPageId);

  await page.goto(`/app/tasks?project=${taskPageId}`);
  await expect(page.getByRole("navigation", { name: "Task views" }).getByRole("link", { name: `${folder} - Tasks`, exact: true }))
    .toHaveAttribute("aria-current", "page");

  await page.goto(`/app/note/${brief.id}`);
  await expect(page.getByRole("button", { name: "Note actions" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add task" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Project tasks" })).toHaveCount(0);
  expect((await (await page.request.get(`/api/notes/${brief.id}`)).json()).note.content).toBe(brief.content);
});
