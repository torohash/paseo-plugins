import { expect, type Locator } from "@playwright/test";
import { test } from "./paseo";

async function center(locator: Locator) {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  if (!box) throw new Error(`Missing bounds for ${locator}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("organize and archive a workspace in the categories sidebar", async ({ page, paseo }) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const row = button("Drag me");
  const dialog = page.getByRole("dialog");
  const category = button("Review");
  const categoryName = dialog.getByRole("textbox", { name: "カテゴリ名" });
  const section = (name: string) => button(name).locator("../..");

  await test.step("Select Workspace Categories in Settings → Sidebar", async () => {
    await page.goto(paseo.url);
    await expect(dialog).toContainText("paseo-workspace-categories");
    await button("Allow").click();
    await button("Settings").click();
    await button("Sidebar").click();
    await button("View: Default view").click();
    await page.getByRole("menuitem", { name: "Workspace Categories" }).click();
    await expect(button("View: Workspace Categories")).toBeVisible();
    await button("Back").click();
    await expect(section("未分類").locator(row)).toBeVisible();
  });

  await test.step("Add a category", async () => {
    await button("カテゴリを追加").click();
    await categoryName.fill("Review");
    await button("保存").click();
    await expect(category).toBeVisible();
    await expect(section("Review")).toContainText("ワークスペースがありません");
    expect(paseo.workspace().metadata.workspaceCategory).toBeUndefined();
  });

  await test.step("Drag to the highlighted header without opening the workspace", async () => {
    await expect(row).toHaveAttribute("aria-selected", "false");
    await expect(button("Workspace project")).toBeVisible();
    const before = page.url();
    const header = category.locator("..");
    const transparent = "rgba(0, 0, 0, 0)";
    await expect(header).toHaveCSS("background-color", transparent);
    const start = await center(row);
    const end = await center(category);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 12 });
    await expect(header).not.toHaveCSS("background-color", transparent);
    await page.mouse.up();
    await expect(header).toHaveCSS("background-color", transparent);
    await expect(section("Review").locator(row)).toBeVisible();
    await expect(section("未分類")).toContainText("ワークスペースがありません");

    const [saved] = paseo.settings().categories;
    expect(saved.name).toBe("Review");
    expect(saved.id).toBeTruthy();
    await expect.poll(() => paseo.workspace().metadata.workspaceCategory).toBe(saved.id);
    await expect(row).toHaveAttribute("aria-selected", "false");
    await expect(page).toHaveURL(before);
    await expect(button("Workspace project")).toBeVisible();
  });

  await test.step("Rename the uncategorized section", async () => {
    await button("未分類の名前を変更").click();
    await categoryName.fill("Inbox");
    await button("保存").click();
    await expect(button("Inbox")).toBeVisible();
    await expect(button("未分類")).toHaveCount(0);
    await expect.poll(() => paseo.settings().uncategorizedName).toBe("Inbox");
  });

  await test.step("Archive using the row action and confirmation dialog", async () => {
    await row.hover();
    await button("Drag meをアーカイブ").click();
    await expect(dialog).toContainText("「Drag me」をアーカイブしますか？");
    await button("アーカイブ").click();
    await expect(dialog).toBeHidden();
    await expect(row).toHaveCount(0);
    await expect(section("Review")).toContainText("ワークスペースがありません");
    await expect.poll(() => paseo.workspace().archivedAt).toBeTruthy();
  });
});
