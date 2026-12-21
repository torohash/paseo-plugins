import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./paseo";

async function center(locator: Locator) {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  if (!box) throw new Error(`Missing bounds for ${locator}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function openSidebar(page: Page, url: string) {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  await test.step("Select Workspace Categories in Settings → Sidebar", async () => {
    await page.goto(url);
    await expect(dialog).toContainText("paseo-workspace-categories");
    await button("Allow").click();
    await button("Settings").click();
    await button("Sidebar").click();
    await button("View: Default view").click();
    await page.getByRole("menuitem", { name: "Workspace Categories" }).click();
    await expect(button("View: Workspace Categories")).toBeVisible();
    await button("Back").click();
    await expect(button("Drag me")).toBeVisible();
  });
  return button;
}

const transparent = "rgba(0, 0, 0, 0)";

async function addCategory(page: Page, name: string) {
  await page.getByRole("button", { name: "カテゴリを追加" }).click();
  await page.getByRole("textbox", { name: "カテゴリ名" }).fill(name);
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
}

async function dragOver(page: Page, source: Locator, category: Locator, steps = 12) {
  const start = await center(source);
  const end = await center(category);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps });
}

async function dragToHeader(page: Page, source: Locator, category: Locator, steps?: number) {
  const header = category.locator("..");
  await expect(header).toHaveCSS("background-color", transparent);
  await dragOver(page, source, category, steps);
  await expect(header).not.toHaveCSS("background-color", transparent);
  await page.mouse.up();
  await expect(header).toHaveCSS("background-color", transparent);
}

test("row actions cannot start a drag and leaving a header clears the target", async ({ page, paseo }) => {
  const button = await openSidebar(page, paseo.url);
  const category = button("未分類");
  const header = category.locator("..");
  await button("example").hover();
  for (const name of ["exampleでワークスペースを作成", "Drag meの操作"]) {
    await dragOver(page, button(name), category);
    await expect(header).toHaveCSS("background-color", transparent);
    await page.mouse.up();
  }

  const row = button("Drag me");
  await dragOver(page, row, category);
  await expect(header).not.toHaveCSS("background-color", transparent);
  const outside = await center(button("カテゴリを追加"));
  await page.mouse.move(outside.x, outside.y);
  await expect(header).toHaveCSS("background-color", transparent);
  await page.mouse.up();
  await expect(row).toHaveAttribute("aria-selected", "false");
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("the first mouse move can reach a header without another move before release", async ({ page, paseo }) => {
  const button = await openSidebar(page, paseo.url);
  await addCategory(page, "Review");
  const review = button("Review");
  const [category] = paseo.settings().categories;
  const row = button("Drag me");

  await dragToHeader(page, row.getByText("Drag me"), review, 1);
  await expect.poll(() => paseo.workspace().metadata.workspaceCategory).toBe(category.id);
  await expect(row).toHaveAttribute("aria-selected", "false");
  await dragToHeader(page, row, button("未分類"), 1);
  await expect.poll(() => paseo.workspace().metadata.workspaceCategory).toBeUndefined();

  const project = button("example");
  await dragToHeader(page, project.getByText("example"), review, 1);
  await expect.poll(() => Object.values(paseo.settings().projectCategories)).toEqual([category.id]);
  await expect(review.locator("../..").locator(project)).toHaveAttribute("aria-expanded", "true");
  await dragToHeader(page, project, button("未分類"), 1);
  await expect.poll(() => paseo.settings().projectCategories).toEqual({});
});

test("a drag follows the header when a workspace is added above it", async ({ page, paseo }) => {
  const button = await openSidebar(page, paseo.url);
  await addCategory(page, "Development");
  await addCategory(page, "Review");
  const row = button("Drag me");
  const review = button("Review");
  const [, category] = paseo.settings().categories;
  await dragToHeader(page, button("example"), button("Development"));
  await expect(button("Development").locator("../..").locator(row)).toBeVisible();
  const before = await center(review);
  const start = await center(row);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x, start.y + 10);
  await expect(row).toHaveCSS("opacity", "0.5");

  paseo.createWorktree("incoming");
  await expect(button("incoming")).toBeVisible();
  const after = await center(review.getByText("Review"));
  expect(after.y).toBeGreaterThan(before.y);
  await page.mouse.move(before.x, before.y);
  const header = review.locator("..");
  await expect(header).toHaveCSS("background-color", transparent);
  await page.mouse.move(after.x, after.y, { steps: 8 });
  await expect(header).not.toHaveCSS("background-color", transparent);
  await page.mouse.up();
  await expect(review.locator("../..").locator(row)).toBeVisible();
  await expect.poll(() => paseo.workspace().metadata.workspaceCategory).toBe(category.id);
});

test("releasing before the next drag frame uses the header under the mouse", async ({ page, paseo }) => {
  const button = await openSidebar(page, paseo.url);
  await addCategory(page, "Review");
  const review = button("Review");
  const [category] = paseo.settings().categories;
  const project = button("example");
  const session = await page.context().newCDPSession(page);
  // Electron can deliver the last movement and release in the same frame.
  const start = await center(project);
  const end = await center(review.getByText("Review"));
  await session.send("Input.dispatchMouseEvent", {
    type: "mousePressed", button: "left", buttons: 1, ...start,
  });
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseMoved", buttons: 1, x: end.x, y: end.y + 24,
  });
  await expect(project).toHaveCSS("opacity", "0.5");
  await expect(review.locator("..")).toHaveCSS("background-color", transparent);
  await session.send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", ...end });
  await expect(review.locator("../..").locator(project)).toHaveAttribute("aria-expanded", "true");
  await expect.poll(() => Object.values(paseo.settings().projectCategories)).toEqual([category.id]);
});

test("a visible header near the top of a scrolled list stays under the mouse", async ({ page, paseo }) => {
  const button = await openSidebar(page, paseo.url);
  for (const name of ["Development", "Review", "Testing", "Done"]) {
    await addCategory(page, name);
  }
  await page.setViewportSize({ width: 1280, height: 480 });
  const review = button("Review");
  const [, category] = paseo.settings().categories;
  const first = await center(button("Development"));
  const second = await center(review);
  await review.hover();
  await page.mouse.wheel(0, second.y - first.y);
  await expect.poll(async () => (await center(review)).y).toBeCloseTo(first.y, 0);

  await dragOver(page, button("example"), review);
  const title = await center(review.getByText("Review"));
  await page.mouse.move(title.x, title.y, { steps: 12 });
  await expect(review.locator("..")).not.toHaveCSS("background-color", transparent);
  expect((await center(review)).y).toBeCloseTo(first.y, 0);
  await page.mouse.up();
  await expect.poll(() => Object.values(paseo.settings().projectCategories)).toEqual([category.id]);
});

test("mouse drags move a project, override a workspace and clear both assignments", async ({ page, paseo }) => {
  const button = await openSidebar(page, paseo.url);
  const section = (name: string) => button(name).locator("../..");
  const project = button("example");
  const row = button("Drag me");
  const before = page.url();
  await addCategory(page, "Development");
  await addCategory(page, "Review");
  const [development, review] = paseo.settings().categories;
  await dragToHeader(page, project, button("Development"));
  await expect(section("Development").locator(project)).toHaveAttribute("aria-expanded", "true");
  await expect(section("Development").locator(row)).toBeVisible();
  await expect(section("未分類").locator(project)).toHaveCount(0);
  const assignments = () => paseo.settings().projectCategories;
  await expect.poll(() => Object.values(assignments())).toEqual([development.id]);
  expect(paseo.workspace().metadata.workspaceCategory).toBeUndefined();

  await dragToHeader(page, row, button("Review"));
  await expect(section("Review").locator(row)).toBeVisible();
  await expect(section("Development")).toContainText("新規ワークスペース");
  await expect.poll(() => paseo.workspace().metadata.workspaceCategory).toBe(review.id);
  await expect(row).toHaveAttribute("aria-selected", "false");
  await expect(page).toHaveURL(before);

  await button("Drag meの操作").click();
  await button("カテゴリへ移動").click();
  const dialog = page.getByRole("dialog");
  const current = dialog.getByRole("button", { name: "Review" });
  await expect(current).toHaveAttribute("aria-selected", "true");
  await expect(button("プロジェクトのカテゴリに戻す")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await dragToHeader(page, row, button("未分類"));
  await expect(section("Development").locator(row)).toBeVisible();
  await expect(section("Review").locator(project)).toHaveCount(0);
  await expect.poll(() => paseo.workspace().metadata.workspaceCategory).toBeUndefined();
  await dragToHeader(page, project, button("未分類"));
  await expect(section("未分類").locator(row)).toBeVisible();
  await expect.poll(assignments).toEqual({});
  await expect(page).toHaveURL(before);

  await project.click();
  await expect(project).toHaveAttribute("aria-expanded", "false");
  await project.click();
  await row.click();
  await expect(row).toHaveAttribute("aria-selected", "true");
});

test("organize and archive a workspace in the categories sidebar", async ({ page, paseo }) => {
  const button = await openSidebar(page, paseo.url);
  const row = button("Drag me");
  const dialog = page.getByRole("dialog");
  const category = button("Review");
  const categoryName = dialog.getByRole("textbox", { name: "カテゴリ名" });
  const section = (name: string) => button(name).locator("../..");

  await expect(section("未分類").locator(row)).toBeVisible();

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
    await dragToHeader(page, row, category);
    await expect(section("Review").locator(row)).toBeVisible();
    await expect(section("未分類")).toContainText("新規ワークスペース");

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

  await test.step("Archive a clean workspace directly without a confirmation dialog", async () => {
    await row.hover();
    await button("Drag meをアーカイブ").click();
    await expect(dialog).toBeHidden();
    await expect(row).toHaveCount(0);
    await expect(section("Review")).toContainText("ワークスペースがありません");
    await expect.poll(() => paseo.workspace().archivedAt).toBeTruthy();
  });

  await test.step("Create a workspace from the now empty project in Inbox", async () => {
    const create = section("Inbox").getByRole("button", { name: "exampleでワークスペースを作成" });
    await expect(create).toContainText("新規ワークスペース");
    await create.click();
    await expect(page).toHaveURL(/new/);
  });
});

test.describe("touch sidebar", () => {
  test.use({ hasTouch: true, colorScheme: "dark" });

  test("touch drags move a project and workspace into a category that can be renamed and deleted", async ({ page, paseo }) => {
    const button = await openSidebar(page, paseo.url);
    const categoryName = page.getByRole("textbox", { name: "カテゴリ名" });
    const row = button("Drag me");
    await button("カテゴリを追加").tap();
    await categoryName.fill("Changes");
    await button("保存").tap();
    await expect(button("Changes")).toBeVisible();
    const categoryId = paseo.settings().categories[0].id;

    await page.setViewportSize({ width: 480, height: 800 });
    await button("Open menu").tap();
    await row.tap({ trial: true });
    const session = await page.context().newCDPSession(page);
    async function drag(source: Locator, target: Locator) {
      await session.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [await center(source)],
      });
      await expect(source).toHaveCSS("opacity", "0.5");
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [await center(target)],
      });
      await expect(target.locator("..")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    await drag(button("example"), button("Changes"));
    await expect(button("Changes").locator("../..").locator(row)).toBeVisible();
    await drag(row, button("Changes"));
    await expect.poll(() => paseo.workspace().metadata.workspaceCategory).toBe(categoryId);
    await expect(button("Changes").locator("../..").locator(row)).toBeVisible();
    await expect(row).toHaveAttribute("aria-selected", "false");

    await button("Changesの名前を変更").tap();
    await categoryName.fill("Renamed");
    await button("保存").tap();
    await expect(button("Renamed").locator("../..").locator(row)).toBeVisible();
    expect(Object.values(paseo.settings().projectCategories)).toEqual([categoryId]);
    await button("Renamedを削除").tap();
    await button("削除").tap();
    await expect(button("未分類").locator("../..").locator(row)).toBeVisible();
    expect(paseo.settings().projectCategories).toEqual({});
  });

  test("collapse keeps selection and menu archive confirms host warnings", async ({ page, paseo }) => {
    const dirty = paseo.createWorktree("dirty");
    writeFileSync(join(dirty.cwd, "untracked.txt"), "unsaved changes");
    paseo.createWorktree("hidden", true);
    const button = await openSidebar(page, paseo.url);
    const dialog = page.getByRole("dialog");
    const row = button("dirty");
    await expect(row).toBeVisible();
    await expect(button("hidden")).toHaveCount(0);
    await row.hover();
    await expect(button("dirtyをアーカイブ")).toHaveCount(0);

    await button("Drag me").tap();
    await expect(button("Drag me")).toHaveAttribute("aria-selected", "true");
    await button("example").tap();
    await expect(button("example")).toHaveAttribute("aria-expanded", "false");
    await expect(button("Drag me")).toBeVisible();
    await expect(row).toHaveCount(0);
    await button("example").tap();

    await button("dirtyの操作").tap();
    await button("アーカイブ").tap();
    await expect(dialog).toContainText("「dirty」をアーカイブしますか？");
    await expect(dialog).toContainText("1 file has uncommitted changes that will be deleted.");
    await button("キャンセル").tap();
    await expect(dialog).toBeHidden();
    expect(paseo.workspace(dirty.workspaceId).archivedAt).toBeNull();

    await button("dirtyの操作").tap();
    await button("アーカイブ").tap();
    await expect(button("キャンセル")).toBeVisible();
    await button("アーカイブ").tap();
    await expect(dialog).toBeHidden();
    await expect(row).toHaveCount(0);
    await expect.poll(() => paseo.workspace(dirty.workspaceId).archivedAt).toBeTruthy();
  });
});

test("an ordinary archive error leaves the menu available for retry", async ({ page, paseo }) => {
  const message = "Could not archive the workspace";
  let rejected = false;
  await page.routeWebSocket("**/*", (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((data) => {
      if (!rejected && typeof data === "string" && data.includes("archive_workspace_request")) {
        const { requestId, workspaceId } = JSON.parse(data).message;
        rejected = true;
        socket.send(JSON.stringify({
          type: "session",
          message: {
            type: "archive_workspace_response",
            payload: { requestId, workspaceId, archivedAt: null, error: message },
          },
        }));
      } else {
        server.send(data);
      }
    });
  });
  const button = await openSidebar(page, paseo.url);
  await button("Drag meの操作").click();
  await button("アーカイブ").click();
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(paseo.workspace().archivedAt).toBeNull();

  await button("Drag meの操作").click();
  await button("アーカイブ").click();
  await expect(button("Drag me")).toHaveCount(0);
  await expect.poll(() => paseo.workspace().archivedAt).toBeTruthy();
});

test("selection preserves the host's attention indicator", async ({ page, paseo }) => {
  const { workspaceId } = paseo.createWorktree("watch");
  await page.routeWebSocket("**/*", (socket) => {
    const server = socket.connectToServer();
    server.onMessage((data) => {
      if (typeof data !== "string" || !data.includes("workspaceKind")) {
        socket.send(data);
        return;
      }
      // Keep reporting attention while the workspace is open, as with an active subagent.
      const response = JSON.parse(data, (_, value) =>
        value?.workspaceKind && value.id === workspaceId ? { ...value, status: "attention" } : value,
      );
      socket.send(JSON.stringify(response));
    });
  });
  const button = await openSidebar(page, paseo.url);
  const row = page.getByRole("button", { name: /^watch、/ });
  await expect(row).toBeVisible();
  await row.click();
  await expect(row).toHaveAttribute("aria-selected", "true");
  await button("example").click();
  await expect(button("example")).toHaveAttribute("aria-expanded", "false");
  await expect(row).toBeVisible();
});
