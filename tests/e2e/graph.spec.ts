import { expect, test, type Page } from "@playwright/test";

async function authenticate(page: Page) {
  await page.route("**/api/login", route => route.continue({
    headers: { ...route.request().headers(), "x-chibako-client-ip": `globe-${Date.now()}-${Math.random()}` },
  }));
  await page.goto("/app/note/new");
  if (/\/(setup|login)$/.test(page.url())) {
    const setup = /\/setup$/.test(page.url());
    await page.locator(setup ? "#setup-password" : "#login-password").fill("correct horse battery staple");
    if (setup) {
      await page.locator("#setup-token").fill(process.env.CHIBAKO_SETUP_TOKEN ?? "");
      await page.locator("#setup-confirm").fill("correct horse battery staple");
    }
    await page.getByRole("button", { name: setup ? "Create account" : "Sign in" }).click();
  }
  await expect(page).toHaveURL(/\/app(?:\/note\/[^/]+)?$/);
}

test("rotate the globe, reset the camera and open a note", async ({ page }, testInfo) => {
  await authenticate(page);
  const nodes = Array.from({ length: 445 }, (_, i) => ({
    id: "globe-" + i, title: "Graph fixture " + i, folder: "Demo", kind: i === 0 ? "index" : "wiki",
  }));
  const links = nodes.slice(1, 275).map((n, i) => ({ source: n.id, target: nodes[Math.floor(i / 8)].id }));
  await page.route("**/api/graph", route => route.fulfill({ json: { nodes, links } }));
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await page.addInitScript(() => localStorage.setItem("chibako.graph.layout", "galaxy"));
  await page.goto("/app/graph");
  await expect(page.getByText("Galaxy", { exact: true })).toHaveCount(0);
  const globe = page.getByRole("group", { name: "Note globe" });
  const note = globe.locator('a[href="/app/note/globe-1"]');
  await expect(note).toBeVisible();
  const home = await note.boundingBox();
  await page.screenshot({ path: testInfo.outputPath("desktop.png") });
  await page.setViewportSize({ width: 390, height: 820 });
  await expect(page.getByRole("button", { name: "Controls" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("mobile.png") });
  await page.setViewportSize({ width: 1280, height: 720 });
  const box = (await globe.boundingBox())!;
  await page.mouse.move(box.x + 50, box.y + 180);
  await page.mouse.down();
  await page.mouse.move(box.x + 500, box.y + 230, { steps: 10 });
  await page.mouse.up();
  expect(await note.boundingBox()).not.toEqual(home);
  await page.getByRole("button", { name: "Reset view" }).click();
  await expect.poll(() => note.boundingBox()).toEqual(home);
  await page.getByText("Radial", { exact: true }).click();
  await expect(page.locator(".graph-root .node")).toHaveCount(nodes.length);
  await page.getByText("Globe", { exact: true }).click();
  const rear = globe.locator("a").first();
  const rearHref = await rear.getAttribute("href");
  const front = globe.locator(`a[href="${rearHref}"]`);
  await globe.focus();
  for (let i = 0; i < 13; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(() => front.evaluate(a => Number(a.parentElement!.getAttribute("opacity")))).toBeGreaterThan(0.9);
  // Synthetic IDs redirect to Home after the server receives the note request.
  const requested = page.waitForRequest(request => new URL(request.url()).pathname === rearHref);
  await front.click();
  await requested;
  await expect(page).toHaveURL(/\/app\/note\/[^/]+$/);
});
