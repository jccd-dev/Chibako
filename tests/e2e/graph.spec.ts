import { globePoints, project } from "../../src/features/graph/globe";
import { radialLayout } from "../../src/lib/graph-radial-layout";
import { expect, test, type Page } from "@playwright/test";

async function authenticate(page: Page) {
  await page.route("**/api/login", (route) => route.continue({
    headers: { ...route.request().headers(), "x-chibako-client-ip": `graph-${Date.now()}-${Math.random()}` },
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

test("rotate the globe, reset the camera, inspect, and open a note", async ({ page }, testInfo) => {
  await authenticate(page);
  const nodes = Array.from({ length: 445 }, (_, i) => ({
    id: "globe-" + i,
    title: "Graph fixture " + i,
    folder: "Demo",
    kind: i === 0 ? "index" : "wiki",
  }));
  const links = nodes.slice(1, 275).map((n, i) => ({ source: n.id, target: nodes[Math.floor(i / 8)].id }));
  await page.route("**/api/graph", (route) => route.fulfill({ json: { nodes, links } }));
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await page.addInitScript(() => localStorage.setItem("chibako.graph.layout", "galaxy"));
  await page.goto("/app/graph");
  await expect(page.getByText("Galaxy", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Labels" })).toHaveCount(0);

  const globe = page.getByRole("group", { name: "Note globe" });
  await expect(globe).toBeVisible();
  const image = () => globe.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await expect(globe.locator("text")).toHaveCount(0);
  await globe.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect(page.getByTestId("graph-selected-title")).toHaveText("Graph fixture 1");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("graph-selected-title")).toHaveCount(0);
  const home = await image();
  await page.screenshot({ path: testInfo.outputPath("desktop.png") });
  await page.setViewportSize({ width: 390, height: 820 });
  await expect(page.getByRole("button", { name: "Controls" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("mobile.png") });
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect.poll(image).toEqual(home);
  const box = (await globe.boundingBox())!;

  await page.mouse.move(box.x + 50, box.y + 180);
  await page.mouse.down();
  await page.mouse.move(box.x + 500, box.y + 230, { steps: 10 });
  await page.mouse.up();
  await expect.poll(image).not.toEqual(home);
  await expect(page).toHaveURL("/app/graph");
  await expect(page.getByTestId("graph-selected-title")).toHaveCount(0);

  await page.getByRole("button", { name: "Reset view" }).click();
  await expect.poll(image).toEqual(home);

  await page.getByText("Radial", { exact: true }).click();
  await expect(page.locator(".graph-root .node")).toHaveCount(nodes.length);
  await expect(page.locator("svg[aria-label='Knowledge graph'] text")).toHaveCount(0);

  await page.getByText("Globe", { exact: true }).click();
  await globe.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(image).not.toEqual(home);
  const requested = page.waitForRequest(request => new URL(request.url()).pathname === "/app/note/globe-1");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await requested;
  await expect(page).toHaveURL(/\/app\/note\/[^/]+$/);
});

test("both globe and radial views ignore hover, select connections on click, clear on blank click, and open on double click", async ({ page }) => {
  await authenticate(page);
  const stamp = Date.now();
  const make = async (title: string, content: string, folder = `Graph ${stamp}`) => {
    const res = await page.request.post("/api/notes", { data: { title, content, folder, kind: "note" } });
    expect(res.ok()).toBeTruthy();
    return (await res.json()).note as { id: string; title: string };
  };
  const a = await make(`Alpha ${stamp}`, `Links to [[Beta ${stamp}]]`);
  const b = await make(`Beta ${stamp}`, `Back to [[Alpha ${stamp}]]`);
  const c = await make(`Gamma ${stamp}`, "Isolated note");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("chibako.graph.layout", "globe"));
  await page.goto("/app/graph");
  await expect(page.getByRole("button", { name: "Labels" })).toHaveCount(0);

  // Globe view checks
  const globe = page.getByRole("group", { name: "Note globe" });
  await expect(globe).toBeVisible();
  const box = (await globe.boundingBox())!;
  const data = await (await page.request.get("/api/graph")).json();
  const points = globePoints(radialLayout(data.nodes, data.links));
  const position = (id: string) => {
    const point = project(points.get(id)!, 0.54, -0.22);
    const r = Math.min(box.width - 44, box.height - 154) / 2;
    return { x: box.width / 2 + r * point.x, y: box.height / 2 + 6 + r * point.y };
  };
  const opacity = (id: string) => globe.evaluate((canvas: HTMLCanvasElement, { x, y }) =>
    canvas.getContext("2d")!.getImageData(x, y, 1, 1).data[3], position(id));
  await globe.hover({ position: position(a.id) });
  await expect(page.getByTestId("graph-selected-title")).toHaveCount(0);
  const before = await opacity(c.id);
  await globe.click({ position: position(a.id) });
  await expect(page.getByTestId("graph-selected-title")).toHaveText(a.title);
  await expect(page.locator("main").getByText(a.title, { exact: true })).toHaveCount(1);
  expect(await opacity(b.id)).toBe(255);
  expect(await opacity(c.id)).toBeLessThan(before);
  await expect(page).toHaveURL("/app/graph");

  await page.mouse.move(box.x + position(a.id).x, box.y + position(a.id).y);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 140, { steps: 6 });
  await page.mouse.up();
  await expect(page).toHaveURL("/app/graph");
  await expect(page.getByTestId("graph-selected-title")).toHaveText(a.title);
  await page.getByRole("button", { name: "Reset view" }).click();
  await globe.click({ position: position(c.id) });
  await expect(page.getByTestId("graph-selected-title")).toHaveText(c.title);
  expect(await opacity(b.id)).toBeLessThan(255);
  await globe.click({ position: { x: 24, y: 140 } });
  await expect(page.getByTestId("graph-selected-title")).toHaveCount(0);
  expect(await opacity(c.id)).toBe(before);
  await globe.dblclick({ position: position(b.id) });
  await expect(page).toHaveURL(`/app/note/${b.id}`);
  await page.goto("/app/graph");

  // Switch to Radial view and verify parity
  await page.getByText("Radial", { exact: true }).click();
  const svg = page.locator("svg[aria-label='Knowledge graph']");
  const nodeA = svg.locator(`circle[data-node-id="${a.id}"]`);
  const nodeB = svg.locator(`circle[data-node-id="${b.id}"]`);
  const nodeC = svg.locator(`circle[data-node-id="${c.id}"]`);
  await expect(nodeA).toBeVisible();
  await expect(svg.locator("text")).toHaveCount(0);

  await nodeA.hover();
  await expect(page.getByTestId("graph-selected-title")).toHaveCount(0);

  await nodeA.click();
  await expect(page.getByTestId("graph-selected-title")).toHaveText(a.title);
  await expect(page.locator("main").getByText(a.title, { exact: true })).toHaveCount(1);
  await expect(svg.locator("g.graph-base")).toHaveCSS("opacity", "0.2");
  await expect(svg.locator("g.graph-highlight circle")).toHaveCount(2);
  await expect(svg.locator("g.graph-highlight line")).toHaveCount(1);
  await expect(svg.locator("text")).toHaveCount(0);
  await expect(page).toHaveURL("/app/graph");

  // Dragging node A does not navigate
  const naBox = (await nodeA.boundingBox())!;
  await page.mouse.move(naBox.x + naBox.width / 2, naBox.y + naBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(naBox.x + 60, naBox.y + 40, { steps: 6 });
  await page.mouse.up();
  await expect(page).toHaveURL("/app/graph");
  await expect(page.getByTestId("graph-selected-title")).toHaveText(a.title);

  // Isolated node C shows only C (1 circle, 0 lines)
  await nodeC.click();
  await expect(page.getByTestId("graph-selected-title")).toHaveText(c.title);
  await expect(svg.locator("g.graph-highlight circle")).toHaveCount(1);
  await expect(svg.locator("g.graph-highlight line")).toHaveCount(0);

  // Blank click clears selection (outside bottom-left selected card and top controls)
  const sBox = (await svg.boundingBox())!;
  await page.mouse.click(sBox.x + 24, sBox.y + 140);
  await expect(page.getByTestId("graph-selected-title")).toHaveCount(0);
  await expect(svg.locator("g.graph-highlight circle")).toHaveCount(0);
  await expect(svg.locator("g.graph-base")).toHaveCSS("opacity", "1");

  // Double click opens note B in radial view
  await nodeB.dblclick();
  await expect(page).toHaveURL(`/app/note/${b.id}`);
});

test("both views handle 1500 nodes smoothly with zero per-node text", async ({ page }) => {
  await authenticate(page);
  const fakeNodes = Array.from({ length: 1500 }, (_, i) => ({
    id: `n-${i}`,
    title: `Node ${i}`,
    folder: `Folder ${i % 12}`,
    kind: i % 50 === 0 ? "index" : "note",
    created_at: 1,
    updated_at: 1,
    deleted_at: null,
    is_pinned: 0,
    properties: {},
  }));
  const fakeLinks = Array.from({ length: 2200 }, (_, i) => ({
    source: `n-${i % 1500}`,
    target: `n-${(i * 7 + 13) % 1500}`,
  }));
  await page.route("**/api/graph", (route) => route.fulfill({
    json: { nodes: fakeNodes, links: fakeLinks },
  }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("chibako.graph.layout", "globe"));
  await page.goto("/app/graph");

  const globe = page.getByRole("group", { name: "Note globe" });
  await expect(globe.locator("a")).toHaveCount(1500);
  await expect(globe.locator("text")).toHaveCount(0);
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const gBox = (await globe.boundingBox())!;

  const globeStats = await page.evaluate(async ({ px, py }) => {
    const waitFrames = async (action: () => void, count = 20) => {
      const times: number[] = [];
      let last = performance.now();
      action();
      for (let i = 0; i < count; i += 1) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const now = performance.now();
        times.push(now - last);
        last = now;
      }
      times.sort((a, b) => a - b);
      return {
        p50: times[Math.floor(times.length * 0.5)],
        p95: times[Math.floor(times.length * 0.95)],
      };
    };
    const svgEl = document.querySelector("canvas[aria-label='Note globe']")!;
    const target = svgEl.querySelector("a")!;
    const click = await waitFrames(() => {
      target.focus();
    });
    const zoom = await waitFrames(() => {
      for (let s = 0; s < 5; s += 1) {
        svgEl.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100, clientX: px + 100, clientY: py - 100 }));
      }
    });
    return { click, zoom };
  }, { px: gBox.x + 200, py: gBox.y + 200 });

  console.log(
    `1500-node globe frames: click p50=${globeStats.click.p50.toFixed(2)}ms p95=${globeStats.click.p95.toFixed(2)}ms | zoom p50=${globeStats.zoom.p50.toFixed(2)}ms p95=${globeStats.zoom.p95.toFixed(2)}ms`,
  );

  await page.getByText("Radial", { exact: true }).click();
  const svg = page.locator("svg[aria-label='Knowledge graph']");
  await expect(svg.locator("circle.node")).toHaveCount(1500);
  await expect(svg.locator("text")).toHaveCount(0);
  await page.waitForTimeout(800);

  const firstNodeBox = (await svg.locator('circle[data-node-id="n-1"]').boundingBox())!;
  const svgBox = (await svg.boundingBox())!;

  const radialStats = await page.evaluate(async ({ nx, ny, px, py }) => {
    const waitFrames = async (action: () => void, count = 20) => {
      const times: number[] = [];
      let last = performance.now();
      action();
      for (let i = 0; i < count; i += 1) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const now = performance.now();
        times.push(now - last);
        last = now;
      }
      times.sort((a, b) => a - b);
      return {
        p50: times[Math.floor(times.length * 0.5)],
        p95: times[Math.floor(times.length * 0.95)],
      };
    };
    const target = document.querySelector('circle[data-node-id="n-1"]')!;
    const click = await waitFrames(() => {
      target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, clientX: nx, clientY: ny }));
      window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: nx, clientY: ny }));
    });
    const svgEl = document.querySelector("svg[aria-label='Knowledge graph']")!;
    const pan = await waitFrames(() => {
      svgEl.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, clientX: px, clientY: py }));
      for (let s = 1; s <= 5; s += 1) {
        window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: px + s * 10, clientY: py + s * 6 }));
      }
      window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: px + 50, clientY: py + 30 }));
    });
    const zoom = await waitFrames(() => {
      for (let s = 0; s < 5; s += 1) {
        svgEl.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100, clientX: px + 100, clientY: py - 100 }));
      }
    });
    return { click, pan, zoom };
  }, {
    nx: firstNodeBox.x + firstNodeBox.width / 2,
    ny: firstNodeBox.y + firstNodeBox.height / 2,
    px: svgBox.x + 24,
    py: svgBox.y + 140,
  });

  console.log(
    `1500-node radial frames: click p50=${radialStats.click.p50.toFixed(2)}ms p95=${radialStats.click.p95.toFixed(2)}ms | pan p50=${radialStats.pan.p50.toFixed(2)}ms p95=${radialStats.pan.p95.toFixed(2)}ms | zoom p50=${radialStats.zoom.p50.toFixed(2)}ms p95=${radialStats.zoom.p95.toFixed(2)}ms`,
  );
  expect(globeStats.click.p95).toBeLessThan(100);
  expect(globeStats.zoom.p95).toBeLessThan(100);
  expect(radialStats.click.p95).toBeLessThan(100);
  expect(radialStats.pan.p95).toBeLessThan(100);
  expect(radialStats.zoom.p95).toBeLessThan(100);
});

for (const count of [1500, 5000, 10000, 20000]) {
  test(`sustained globe rotation with ${count} notes`, async ({ page }) => {
    await authenticate(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const nodes = Array.from({ length: count }, (_, i) => ({
      id: `n${i}`, title: `Fixture ${i}`, folder: "Graph", kind: i % 100 ? "note" : "index",
    }));
    const links = nodes.flatMap((node, i) =>
      [Math.floor(i / 25) * 25, (i + 1) % count, (i * 73 + 19) % count]
        .filter(j => j !== i).map(j => ({ source: node.id, target: nodes[j].id })));
    await page.route("**/api/graph", route => route.fulfill({ json: { nodes, links } }));
    await page.goto("/app/graph");
    const globe = page.getByRole("group", { name: "Note globe" });
    await expect(globe.locator("a")).toHaveCount(count);
    const box = (await globe.boundingBox())!;
    await page.mouse.move(box.x + 100, box.y + 200);
    await page.mouse.down();
    const stats = await globe.evaluate(async (canvas: HTMLCanvasElement) => {
      const before = canvas.toDataURL();
      const frames = [];
      let last = performance.now();
      for (let i = 0; i < 100; i++) {
        await new Promise(requestAnimationFrame);
        const now = performance.now();
        if (i >= 10) frames.push(now - last);
        last = now;
        canvas.dispatchEvent(new PointerEvent("pointermove", {
          bubbles: true, pointerId: 1, clientX: 450 + 200 * Math.sin(i / 8), clientY: 320 + 100 * Math.cos(i / 9),
        }));
      }
      frames.sort((a, b) => a - b);
      return { rotated: canvas.toDataURL() !== before, median: frames[45], p95: frames[85] };
    });
    await page.mouse.up();
    console.log(`${count} notes, ${links.length} links sustained drag`, stats);
    expect(stats.rotated).toBe(true);
    expect(stats.median).toBeLessThan(25);
    expect(stats.p95).toBeLessThan(34);
    await expect(page.getByTestId("graph-selected-title")).toHaveCount(0);
  });
}
