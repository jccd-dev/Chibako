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
    { title: `Elsewhere ${suffix}`, folder: "No tasks here" },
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
  await expect(page.getByRole("option", { name: "Work", exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: "No tasks here" })).toHaveCount(0);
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
  await expect(page.getByText("No tasks match these filters")).toBeVisible();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(statusChips).toHaveCount(0);
  await expect(priorityChips).toHaveCount(0);
  const card = page.getByRole("article").filter({ hasText: `Api task ${suffix}` });
  await expect(card).toContainText("In progress");
  await expect(card).not.toContainText("Work");
  await page.getByRole("button", { name: "Properties", exact: true }).click();
  await page.getByRole("checkbox", { name: "Priority" }).click();
  await expect(card).not.toContainText("High");
  await page.reload();
  await expect(card).toContainText("In progress");
  await expect(card).not.toContainText("High");
  await page.getByRole("button", { name: "Table", exact: true }).click();
  await expect(page.getByText("No tasks match these filters")).toBeVisible();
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
    await post({
      title: `Bulk ${suffix} ${String(i).padStart(2, "0")}`,
      properties: { type: "task", status: "Planned", task_project_id: project.id, ...(i === 0 && { priority: "High", date: "2030-01-15" }) },
    });
  }

  await page.goto(`/app/tasks?project=${project.id}&layout=board`);
  const board = page.getByTestId("tasks-board");
  const planned = board.getByRole("region", { name: "Planned column" });
  const shipped = board.getByRole("region", { name: "Shipped column" });
  await expect(planned.getByRole("article")).toHaveCount(20);
  await expect(planned.getByLabel("21 items")).toBeVisible();
  await expect(planned.getByRole("article").first()).toContainText("2030");
  await expect(planned.getByRole("article").first()).toContainText("High");
  expect(await shipped.evaluate((el) => el.clientHeight)).toBeLessThan(await planned.evaluate((el) => el.clientHeight));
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
  // Kanban cards stay clean with zero dropdowns or form elements; drag or use the drawer/keyboard to move them.
  await expect(card.locator('select, input, textarea, [role="combobox"]')).toHaveCount(0);
  expect(await card.evaluate((el) => el.clientHeight)).toBe(
    await planned.getByRole("article").first().evaluate((el) => el.clientHeight),
  );
  await expect(shipped.getByRole("button", { name: "Add task" })).toHaveCount(0);
  await expect(board.getByRole("button", { name: /^Add task to / })).toHaveCount(3);
  await card.dragTo(planned);
  await expect(planned.getByRole("article").filter({ hasText: `Aa card ${suffix}` })).toBeVisible();
  await expect(shipped.getByRole("article")).toHaveCount(0);

  // Reordering board columns persists across refreshes.
  const reorderShipped = board.getByRole("button", { name: "Reorder Shipped column" });
  await reorderShipped.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => board.locator("section[data-board-column-label]").evaluateAll((els) => els.map((el) => el.getAttribute("data-board-column-label"))))
    .toEqual(["Shipped", "Planned", "Live"]);
  await page.reload();
  await expect(page.getByTestId("tasks-board")).toBeVisible();
  await expect.poll(async () => page.getByTestId("tasks-board").locator("section[data-board-column-label]").evaluateAll((els) => els.map((el) => el.getAttribute("data-board-column-label"))))
    .toEqual(["Shipped", "Planned", "Live"]);
  // Restore Planned first so subsequent checks match expected positions.
  await page.getByTestId("tasks-board").getByRole("button", { name: "Reorder Shipped column" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => page.getByTestId("tasks-board").locator("section[data-board-column-label]").evaluateAll((els) => els.map((el) => el.getAttribute("data-board-column-label"))))
    .toEqual(["Planned", "Shipped", "Live"]);

  await page.getByRole("group", { name: "Layout" }).getByRole("button", { name: "Table" }).click();
  await expect(page).toHaveURL(`/app/tasks?project=${project.id}`);
  // Grouped table mode persists across refreshes.
  await page.getByRole("button", { name: "Group by status" }).click();
  await expect(page).toHaveURL(`/app/tasks?project=${project.id}&grouped=1`);
  await page.reload();
  await expect(page.getByRole("button", { name: "Group by status" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Group by status" }).click();
  await expect(page).toHaveURL(`/app/tasks?project=${project.id}`);

  const row = page.getByTestId("tasks-table").getByRole("row").filter({ hasText: `Aa card ${suffix}` });
  await row.getByLabel(`Status of Aa card ${suffix}`).click();
  await page.getByRole("option", { name: "Live", exact: true }).click();
  await expect(row).toContainText("Live");
  await page.reload();
  await expect(page.getByTestId("tasks-table").getByRole("row").filter({ hasText: `Aa card ${suffix}` })).toContainText("Live");
  const tasks = await (await page.request.get(`/api/tasks?project=${project.id}&status=Live`)).json();
  expect(tasks.tasks.map((t: { title: string }) => t.title)).toEqual([`Aa card ${suffix}`]);

  // Embedded Project tasks note retains Board layout across refreshes.
  await page.goto(`/app/note/${project.id}`);
  const projectRegion = page.getByRole("region", { name: "Project tasks" });
  await expect(projectRegion.getByRole("row").filter({ hasText: `Aa card ${suffix}` })).toContainText("Live");
  await projectRegion.getByRole("group", { name: "Layout" }).getByRole("button", { name: "Board" }).click();
  await expect(projectRegion.getByTestId("tasks-board")).toBeVisible();
  const leftEdge = await projectRegion.evaluate((el) => el.getBoundingClientRect().left);
  expect(await projectRegion.locator("[data-board-column-key]").first().evaluate((el) => el.getBoundingClientRect().left)).toBeCloseTo(leftEdge, 0);
  await page.reload();
  await expect(page.getByRole("region", { name: "Project tasks" }).getByTestId("tasks-board")).toBeVisible();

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
  await mobileCard.getByRole("button", { name: `Bulk ${suffix} 02` }).click();
  await chooseTaskOption(page, "Task status", "Live");
  await expect(page.getByRole("dialog").getByRole("status")).toHaveText("Saved");
  await page.keyboard.press("Escape");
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
  // Projects live in one dropdown: the tabs stay fixed and a project hides the folder filter.
  const tabs = page.getByRole("navigation", { name: "Task views" }).getByRole("link");
  await expect(tabs).toHaveText(["All tasks", "Inbox"]);
  const projectFilter = page.getByLabel("Filter by project");
  await expect(projectFilter).toHaveText(`${folder} - Tasks`);
  await expect(page.getByLabel("Filter by folder")).toHaveCount(0);
  await projectFilter.click();
  await page.getByRole("option", { name: "All projects", exact: true }).click();
  await expect(page).toHaveURL("/app/tasks");
  await expect(page.getByLabel("Filter by folder")).toBeVisible();
  const heights = await Promise.all([
    page.getByRole("group", { name: "Layout" }), projectFilter, page.getByLabel("Filter by folder"),
    page.getByRole("button", { name: "Group by status" }), page.getByRole("button", { name: "New task" }),
  ].map(async (control) => (await control.boundingBox())!.height));
  expect(new Set(heights).size).toBe(1);
  await page.getByRole("button", { name: "Board", exact: true }).click();
  expect((await page.getByRole("button", { name: "Properties", exact: true }).boundingBox())!.height).toBe(heights[0]);
  await page.getByRole("button", { name: "Table", exact: true }).click();
  await projectFilter.click();
  const trigger = (await projectFilter.boundingBox())!;
  await expect.poll(async () => (await page.getByRole("listbox").boundingBox())!.y).toBeGreaterThanOrEqual(trigger.y + trigger.height);
  await page.getByRole("option", { name: `${folder} - Tasks`, exact: true }).click();
  await expect(page).toHaveURL(`/app/tasks?project=${taskPageId}`);
  await expect(page.getByTestId("tasks-table")).toContainText(`Page task ${suffix}`);
  // A leftover folder cannot narrow a project unseen, and Inbox tasks have no project to pick.
  await page.goto(`/app/tasks?project=${taskPageId}&folder=Nowhere`);
  await expect(page.getByTestId("tasks-table")).toContainText(`Page task ${suffix}`);
  await page.goto("/app/tasks?view=inbox");
  await expect(page.getByLabel("Filter by folder")).toBeVisible();
  await expect(projectFilter).toHaveCount(0);
  await page.goto("/app/tasks?view=notes");
  await expect(tabs.first()).toHaveAttribute("aria-current", "page");

  await page.goto(`/app/note/${brief.id}`);
  await expect(page.getByRole("button", { name: "Note actions" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add task" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Project tasks" })).toHaveCount(0);
  expect((await (await page.request.get(`/api/notes/${brief.id}`)).json()).note.content).toBe(brief.content);
});

test("dragging across from a lower card reaches a short lane without targeting Add task", async ({ page }) => {
  await authenticate(page);
  const folder = `Board drag ${Date.now()}`;
  for (const title of ["Book launch photographer", "Check print proofs", "Schedule the launch announcement"]) {
    const response = await page.request.post("/api/notes", {
      data: { title, folder, properties: { type: "task", status: "Not started", priority: "Medium", date: "2020-04-20" } },
    });
    expect(response.ok()).toBeTruthy();
  }
  await page.goto(`/app/tasks?folder=${encodeURIComponent(folder)}&layout=board`);
  const board = page.getByTestId("tasks-board");
  const source = board.getByRole("article").filter({ hasText: "Schedule the launch announcement" });
  const target = board.getByRole("region", { name: "In progress column" });
  await expect(source).toBeVisible();
  await expect(target).toContainText("Nothing here.");
  const date = source.getByText("Overdue:").locator("..");
  await expect(date).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(date).toHaveCSS("padding-left", "0px");
  await expect(date).toHaveCSS("color", await date.locator("..").evaluate((el) => getComputedStyle(el).color));
  const from = (await source.boundingBox())!;
  const to = (await target.boundingBox())!;
  const y = from.y + from.height / 2;
  const x = to.x + to.width / 2;
  await page.mouse.move(from.x + from.width / 2, y);
  await page.mouse.down();
  const add = (await board.getByRole("button", { name: "Add task to In progress" }).boundingBox())!;
  await page.mouse.move(x, add.y + add.height / 2, { steps: 12 });
  await expect(target).not.toHaveAttribute("data-drop-target", "true");
  await page.mouse.move(x, y, { steps: 6 });
  await expect(target).toHaveAttribute("data-drop-target", "true");
  await expect(target.getByText(/^Drop in /)).toHaveCount(0);
  await expect(page.getByText("Move to In progress", { exact: true })).toHaveCount(0);
  await expect(board.locator('div[data-board-column-key="doing"]')).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const saved = page.waitForResponse((response) => response.request().method() === "PATCH" && response.url().includes("/api/notes/"));
  await page.mouse.up();
  expect((await saved).ok()).toBeTruthy();
  await page.reload();
  await expect(target).toContainText("Schedule the launch announcement");

  // The table shows the same plain date on one line, ranges included.
  const range = await page.request.post("/api/notes", {
    data: { title: "Ranged task", folder, properties: { type: "task", status: "Not started", date: "2020-12-10", end_date: "2020-12-26" } },
  });
  expect(range.ok()).toBeTruthy();
  await page.setViewportSize({ width: 695, height: 912 });
  await page.getByRole("button", { name: "Table", exact: true }).click();
  const rangeDate = page.getByRole("row").filter({ hasText: "Ranged task" }).getByText("Overdue:").locator("..");
  await expect(rangeDate).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(rangeDate).toHaveCSS("padding-left", "0px");
  expect((await rangeDate.boundingBox())!.height).toBeLessThan(24);
  expect(await rangeDate.locator("span").last().evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("a long column scrolls the whole board, and its low cards still reach a short column", async ({ page }) => {
  await authenticate(page);
  const folder = `Board scroll ${Date.now()}`;
  for (let i = 0; i < 12; i++) {
    const response = await page.request.post("/api/notes", {
      data: { title: `Tall ${i}`, folder, properties: { type: "task", status: "Not started" } },
    });
    expect(response.ok()).toBeTruthy();
  }
  await page.goto(`/app/tasks?folder=${encodeURIComponent(folder)}&layout=board`);
  const board = page.getByTestId("tasks-board");
  const long = board.getByRole("region", { name: "Not started column" });
  const short = board.getByRole("region", { name: "In progress column" });
  await expect(long.getByRole("article")).toHaveCount(12);
  // Columns keep one width on any screen instead of stretching or shrinking to fill it.
  for (const width of [1920, 390, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    await expect.poll(async () => (await long.boundingBox())!.width).toBe(296);
    if (width === 1920) await page.screenshot({ path: test.info().outputPath("board-wide.png") });
  }
  expect(await board.evaluate((el) => el.scrollHeight > el.clientHeight
    && [...el.querySelectorAll("*")].every((child) => !/auto|scroll/.test(getComputedStyle(child).overflowY)))).toBe(true);

  await board.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(page.getByRole("button", { name: "Add task to Not started" })).toBeInViewport({ ratio: 1 });
  await expect(long.getByRole("heading", { name: "Not started" })).toBeInViewport({ ratio: 1 });

  const card = long.getByRole("article").last();
  const title = (await card.getByRole("button").textContent())!;
  const from = (await card.boundingBox())!;
  const to = (await short.boundingBox())!;
  const y = from.y + from.height / 2;
  await page.mouse.move(from.x + from.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, y, { steps: 12 });
  await expect(short).toHaveAttribute("data-drop-target", "true");
  await expect(short.getByRole("heading", { name: "In progress" })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath("board-drag.png") });
  await page.mouse.up();
  await expect(short.getByRole("article").filter({ hasText: title })).toHaveCount(1);
});

test("every way back to All tasks clears a folder picked since the page loaded, on the board too", async ({ page }) => {
  await authenticate(page);
  const folder = `Tab reset ${Date.now()}`;
  expect((await page.request.post("/api/notes", { data: { title: `In ${folder}`, folder, properties: { type: "task", status: "Not started" } } })).ok()).toBeTruthy();
  await page.goto("/app/tasks");
  const filter = page.getByLabel("Filter by folder");
  const pick = async () => {
    await filter.click();
    await page.getByRole("option", { name: folder, exact: true }).click();
    await expect(filter).toHaveText(folder);
  };
  for (let i = 0; i < 2; i += 1) {
    await pick();
    await page.getByRole("navigation", { name: "Task views" }).getByRole("link", { name: "All tasks" }).click();
    await expect(filter).toHaveText("All folders");
    await expect(page).toHaveURL("/app/tasks");
  }
  // The sidebar link, then the phone dock and its menu.
  const tasksLink = page.getByRole("link", { name: "Tasks", exact: true });
  for (const width of [1280, 1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await pick();
    await tasksLink.click();
    await expect(filter).toHaveText("All folders");
    await expect(page).toHaveURL("/app/tasks");
  }
  await pick();
  await page.getByRole("button", { name: "All navigation" }).click();
  await page.getByRole("dialog", { name: "All navigation" }).getByRole("link", { name: "Tasks" }).click();
  await expect(filter).toHaveText("All folders");
  await expect(page.getByRole("dialog", { name: "All navigation" })).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("navigation", { name: "Task views" }).getByRole("link", { name: "Inbox" }).click();
  await expect(page).toHaveURL("/app/tasks?view=inbox");
  await tasksLink.click();
  await expect(page).toHaveURL("/app/tasks");
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await pick();
  await page.getByRole("button", { name: "Clear folder" }).click();
  await expect(filter).toHaveText("All folders");
});
