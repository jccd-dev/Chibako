import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";

async function signIn(page: Page) {
  await page.goto("/app");
  if (/\/setup$/.test(page.url())) {
    await page.locator("#setup-token").fill(process.env.CHIBAKO_SETUP_TOKEN ?? "");
    await page.locator("#setup-password").fill("correct horse battery staple");
    await page.locator("#setup-confirm").fill("correct horse battery staple");
    await page.getByRole("button", { name: "Create account" }).click();
  } else if (/\/login$/.test(page.url())) {
    await page.locator("#login-password").fill("correct horse battery staple");
    await page.getByRole("button", { name: "Sign in" }).click();
  }
  await expect(page).toHaveURL(/\/app$/);
}

async function assertModalLayout(page: Page, modal: Locator): Promise<number> {
  await expect(modal).toBeVisible();
  await modal.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const viewport = page.viewportSize()!;
  const box = await modal.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(12);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width - 12);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height - 12);

  const footer = modal.locator('[data-slot="dialog-footer"], [data-slot="alert-dialog-footer"]');
  if (await footer.count()) {
    const buttons = footer.locator("button:visible");
    const count = await buttons.count();
    const rects: Array<{ x: number; y: number; width: number; height: number; text: string }> = [];
    for (let i = 0; i < count; i++) {
      const btn = buttons.nth(i);
      const rect = await btn.boundingBox();
      expect(rect).not.toBeNull();
      const text = (await btn.innerText()).trim();
      const overflow = await btn.evaluate((el) => ({
        scrollW: el.scrollWidth,
        clientW: el.clientWidth,
        scrollH: el.scrollHeight,
        clientH: el.clientHeight,
      }));
      expect(overflow.scrollW, `Button "${text}" horizontally overflows`).toBeLessThanOrEqual(overflow.clientW + 1);
      expect(overflow.scrollH, `Button "${text}" vertically overflows`).toBeLessThanOrEqual(overflow.clientH + 1);
      expect(rect!.x, `Button "${text}" overflows left of modal`).toBeGreaterThanOrEqual(box!.x - 1);
      expect(rect!.x + rect!.width, `Button "${text}" overflows right of modal`).toBeLessThanOrEqual(box!.x + box!.width + 1);
      rects.push({ ...rect!, text });
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const overlaps =
          a.x < b.x + b.width - 1 &&
          a.x + a.width > b.x + 1 &&
          a.y < b.y + b.height - 1 &&
          a.y + a.height > b.y + 1;
        expect(overlaps, `Buttons "${a.text}" and "${b.text}" overlap`).toBe(false);
      }
    }
  }

  return Math.round(box!.width);
}

test("modals share consistent sizes and footer buttons never overlap or clip", async ({ page }) => {
  await signIn(page);

  const stamp = Date.now();
  const noteRes = await page.request.post("/api/notes", {
    data: { title: `Modal QA ${stamp}`, content: "check modal geometry" },
  });
  expect(noteRes.ok()).toBe(true);
  const { note } = (await noteRes.json()) as { note: { id: string } };
  expect((await page.request.delete(`/api/notes/${note.id}`)).ok()).toBe(true);

  const obligationName = `Property ${stamp}`;
  const oblRes = await page.request.post("/api/finance/obligations", {
    data: {
      request_id: randomUUID(),
      kind: "debt",
      name: obligationName,
      principal: "1000",
    },
  });
  expect(oblRes.ok()).toBe(true);

  // 1. Desktop Trash "Delete forever" ConfirmDialog
  await page.goto("/app/note");
  await page.getByRole("button", { name: "Trash", exact: true }).click();
  await page.getByText(`Modal QA ${stamp}`, { exact: true }).click();
  await page.getByRole("button", { name: "Delete forever", exact: true }).click();
  const trashConfirm = page.getByRole("alertdialog");
  const trashConfirmWidth = await assertModalLayout(page, trashConfirm);
  await trashConfirm.getByRole("button", { name: "Cancel" }).click();
  await expect(trashConfirm).toHaveCount(0);

  // 2. Desktop Sidebar "New file" Dialog (size="sm" matches ConfirmDialog)
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("button", { name: "New file" }).click();
  const newFileDialog = page.getByRole("dialog");
  const newFileWidth = await assertModalLayout(page, newFileDialog);
  expect(newFileWidth).toBe(trashConfirmWidth);
  await newFileDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(newFileDialog).toHaveCount(0);

  // 3. Desktop Finance Obligation "Delete permanently?" ConfirmDialog (long label + long description)
  await page.goto("/app/finance?tab=planning");
  const obligationsToggle = page.getByRole("button", { name: /Debts and receivables/ });
  if ((await obligationsToggle.getAttribute("aria-expanded")) === "false") {
    await obligationsToggle.click();
  }
  await page.getByRole("button", { name: `Inspect obligation ${obligationName}` }).click();
  const obligationDrawer = page.getByRole("dialog", { name: obligationName });
  await obligationDrawer.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete permanently…" }).click();
  const deletePermDialog = page.getByRole("alertdialog");
  const deletePermWidth = await assertModalLayout(page, deletePermDialog);
  expect(deletePermWidth).toBe(trashConfirmWidth);
  await deletePermDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(deletePermDialog).toHaveCount(0);

  // 4. Mobile viewport (390x844): long "Delete permanently?" dialog still fits with zero overlap
  await page.setViewportSize({ width: 390, height: 844 });
  await obligationDrawer.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete permanently…" }).click();
  await assertModalLayout(page, deletePermDialog);
  await deletePermDialog.getByRole("button", { name: "Cancel" }).click();
});
