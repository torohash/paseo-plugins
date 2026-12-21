import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./paseo";

async function bounds(locator: Locator) {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  if (!box) throw new Error(`Missing bounds for ${locator}`);
  return box;
}

async function center(locator: Locator) {
  const box = await bounds(locator);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function gap(first: Locator, second: Locator) {
  // Wait for dnd-kit's shift animation before measuring the visible gap.
  await second.hover({ trial: true });
  const above = await bounds(first);
  const below = await bounds(second);
  const bottom = above.y + above.height;
  expect(below.y).toBeGreaterThan(bottom);
  return { x: above.x + above.width / 2, y: (bottom + below.y) / 2 };
}

async function openSidebar(page: Page, url: string, initialRow = "Drag me") {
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
    await expect(button(initialRow)).toBeVisible();
  });
  return button;
}

const transparent = "rgba(0, 0, 0, 0)";

async function chooseOrder(page: Page, name: string) {
  const button = (title: string) => page.getByRole("button", { name: title, exact: true });
  await button("表示設定").click();
  await button(name).click();
  await expect(button(name)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
}

async function addCategory(page: Page, name: string) {
  await page.getByRole("button", { name: "カテゴリを追加" }).click();
  await page.getByRole("textbox", { name: "カテゴリ名" }).fill(name);
  await page.getByRole("button", { name: "追加", exact: true }).click();
  await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
}

async function dragTo(page: Page, source: Locator, end: { x: number; y: number }, steps = 12) {
  const start = await center(source);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps });
}

async function dragOver(page: Page, source: Locator, target: Locator, steps = 12) {
  // Wait for the source to settle after a previous drop.
  await source.hover({ trial: true });
  await dragTo(page, source, await center(target), steps);
}

async function expectDragging(row: Locator) {
  const moving = row.locator("xpath=ancestor::*[contains(@style, 'z-index: 1000')][1]");
  await expect(moving).toHaveCSS("opacity", "0.9");
  await expect(moving).toHaveCSS("transform", /^matrix\(1\.02, 0, 0, 1\.02,/);
}

async function expectAbove(first: Locator, second: Locator) {
  await expect
    .poll(async () => (await center(second)).y - (await center(first)).y)
    .toBeGreaterThan(0);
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
    if (name.includes("の操作")) await button("Drag me").hover();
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
  await expectDragging(row);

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
  const outside = await center(button("カテゴリを追加"));
  await session.send("Input.dispatchMouseEvent", {
    type: "mousePressed", button: "left", buttons: 1, ...start,
  });
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseMoved", buttons: 1, ...outside,
  });
  await expectDragging(project);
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

  // Use the visible coordinates directly so Playwright does not scroll the source into view.
  await dragTo(page, button("example"), await center(review));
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

  await button("Drag me").hover();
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

test("empty text, side padding and collapsed headers accept category moves", async ({ page, paseo }) => {
  const button = await openSidebar(page, paseo.url);
  await addCategory(page, "Review");
  await addCategory(page, "Later");
  const [review, later] = paseo.settings().categories;
  const section = (name: string) => button(name).locator("../..");
  const row = button("Drag me");
  const project = button("example");

  await button("Later").click();
  await expect(button("Later")).toHaveAttribute("aria-expanded", "false");
  await dragToHeader(page, row, button("Later"));
  await expect.poll(() => paseo.workspace().metadata.workspaceCategory).toBe(later.id);
  await page.reload();
  await expect(button("Later")).toHaveAttribute("aria-expanded", "false");
  await expect(row).toHaveCount(0);
  await button("Later").click();
  await expect(section("Later").locator(row)).toBeVisible();

  await dragOver(page, row, section("Review").getByText("ワークスペースがありません"), 1);
  await expectDragging(row);
  await expect(button("Review").locator("..")).not.toHaveCSS("background-color", transparent);
  await expect(section("Review")).toHaveCSS("outline-width", "2px");
  await page.mouse.up();
  await expect(section("Review").locator(row)).toBeVisible();
  await expect.poll(() => paseo.workspace().metadata.workspaceCategory).toBe(review.id);

  const empty = await bounds(section("Later"));
  await dragTo(page, section("未分類").locator(project), {
    x: empty.x + 4, y: empty.y + empty.height - 4,
  });
  await expect(button("Later").locator("..")).not.toHaveCSS("background-color", transparent);
  await expect(section("Review")).toHaveCSS("outline-width", "0px");
  await page.mouse.up();
  await expect(section("Later").locator(project)).toBeVisible();
  await expect.poll(() => Object.values(paseo.settings().projectCategories)).toEqual([later.id]);
  await expect(section("Review").locator(row)).toBeVisible();
});

test("another category's project and workspace rows accept moves without reparenting", async ({
  page,
  paseo,
}) => {
  paseo.createProject("alpha", "Other");
  const button = await openSidebar(page, paseo.url);
  await addCategory(page, "Review");
  const [review] = paseo.settings().categories;
  const header = button("Review").locator("..");
  const target = button("Review").locator("../..");
  const row = button("Drag me");
  await dragToHeader(page, button("alpha"), button("Review"));
  await expect(target.locator(button("Other"))).toBeVisible();

  await dragOver(page, row, button("alpha"));
  await expect(header).not.toHaveCSS("background-color", transparent);
  await page.mouse.up();
  await expect(target.locator(row)).toBeVisible();
  await expect(target.locator(button("example"))).toBeVisible();
  await expect.poll(() => paseo.workspace().metadata.workspaceCategory).toBe(review.id);
  expect(Object.values(paseo.settings().projectCategories)).toEqual([review.id]);

  const home = button("未分類").locator("../..").locator(button("example"));
  await dragToHeader(page, row, button("未分類"));
  await expect.poll(() => paseo.workspace().metadata.workspaceCategory).toBeUndefined();
  // Removing the override slides the other project up.
  await button("Other").hover({ trial: true });
  await dragOver(page, row, button("Other"));
  await expect(header).not.toHaveCSS("background-color", transparent);
  await expect(page.getByTestId("category-insertion-line")).toHaveCount(0);
  await page.mouse.up();
  await expect(target.locator(row)).toBeVisible();
  await expect.poll(() => paseo.workspace().metadata.workspaceCategory).toBe(review.id);

  await dragOver(page, home, button("Other"));
  await expectDragging(home);
  await expect(header).not.toHaveCSS("background-color", transparent);
  await page.mouse.up();
  await expect.poll(() => Object.values(paseo.settings().projectCategories)).toEqual([
    review.id, review.id,
  ]);
  await expect(home).toHaveCount(0);
  await expect(target.locator(button("example"))).toHaveCount(1);
  expect(paseo.workspace().metadata.workspaceCategory).toBe(review.id);
});

test("a project dropped between projects in another category keeps its position on reload", async ({
  page,
  paseo,
}) => {
  paseo.createProject("alpha", "First");
  paseo.createProject("bravo", "Second");
  const button = await openSidebar(page, paseo.url);
  await addCategory(page, "Review");
  const [review] = paseo.settings().categories;
  const target = button("Review");
  const project = button("example");
  await dragToHeader(page, button("alpha"), target);
  await dragToHeader(page, button("bravo"), target);
  await expect(target.locator("../..").locator(button("bravo"))).toBeVisible();

  const position = await gap(button("First"), button("bravo"));
  await dragTo(page, project, position);
  await expectDragging(project);
  await expect(target.locator("..")).not.toHaveCSS("background-color", transparent);
  const line = await center(page.getByTestId("category-insertion-line"));
  expect(Math.abs(line.y - position.y)).toBeLessThanOrEqual(1);
  await page.mouse.up();
  await expect.poll(() => Object.values(paseo.settings().projectCategories)).toEqual([
    review.id, review.id, review.id,
  ]);
  // Host assignment is saved first. Sorting is enabled again after the device order is saved.
  await expect(target.locator("../..").locator(project)).toBeEnabled();
  await expectAbove(button("Drag me"), button("bravo"));
  await page.reload();
  await expectAbove(button("First"), project);
  await expectAbove(button("Drag me"), button("bravo"));
  expect(paseo.workspace().metadata.workspaceCategory).toBeUndefined();
});

test("a workspace dropped between overrides of its project moves and keeps its position", async ({
  page,
  paseo,
}) => {
  paseo.createWorktree("older");
  paseo.createWorktree("newer");
  const button = await openSidebar(page, paseo.url);
  await chooseOrder(page, "手動");
  await addCategory(page, "Review");
  const [review] = paseo.settings().categories;
  const target = button("Review");
  const row = button("Drag me");
  await dragToHeader(page, button("older"), target);
  await dragToHeader(page, button("newer"), target);
  await expect(target.locator("../..").locator(button("newer"))).toBeVisible();

  const position = await gap(button("newer"), button("older"));
  await dragTo(page, row, position);
  await expectDragging(row);
  await expect(target.locator("..")).not.toHaveCSS("background-color", transparent);
  const line = page.getByTestId("category-insertion-line");
  expect((await center(line)).y).toBeCloseTo(position.y, 0);
  await page.mouse.up();
  await expect(line).toHaveCount(0);
  await expect.poll(() => paseo.workspace().metadata.workspaceCategory).toBe(review.id);
  await expect(target.locator("../..").locator(button("example"))).toBeEnabled();
  await expectAbove(row, button("older"));
  await page.reload();
  await expectAbove(button("newer"), row);
  await expectAbove(row, button("older"));
  expect(paseo.settings().projectCategories).toEqual({});
});

test("workspace follows the pointer, shifts siblings and retains its order across moves and reloads", async ({
  page,
  paseo,
}) => {
  paseo.createWorktree("newer");
  const button = await openSidebar(page, paseo.url);
  await chooseOrder(page, "手動");
  await addCategory(page, "Review");
  const older = button("Drag me");
  const newer = button("newer");
  const start = await center(older);
  const end = await center(newer);
  expect(start.y).toBeGreaterThan(end.y);
  await dragOver(page, older, newer);
  await expectDragging(older);
  await expect(newer.locator("../../..")).toHaveCSS("transition-property", "transform");
  await expect.poll(async () => (await center(older)).y).toBeCloseTo(end.y, 0);
  await expect.poll(async () => (await center(newer)).y).toBeCloseTo(start.y, 0);
  await page.mouse.up();
  await expectAbove(older, newer);
  await expect(older).toHaveAttribute("aria-selected", "false");
  expect(paseo.workspace().metadata.workspaceCategory).toBeUndefined();
  await button("example").click();
  await expect(older).toHaveCount(0);
  await page.reload();
  await expect(button("example")).toHaveAttribute("aria-expanded", "false");
  await button("example").click();
  await expectAbove(older, newer);
  await dragToHeader(page, button("example"), button("Review"));
  await expect(button("Review").locator("../..").locator(older)).toBeVisible();
  await expectAbove(older, newer);
  await dragOver(page, older, newer, 1);
  await page.mouse.up();
  await expectAbove(newer, older);
  await page.reload();
  await expectAbove(newer, older);
});

test("dropping into the gap between two rows inserts there without changing category", async ({
  page,
  paseo,
}) => {
  paseo.createWorktree("middle");
  paseo.createWorktree("top");
  const button = await openSidebar(page, paseo.url);
  await chooseOrder(page, "手動");
  const row = button("Drag me");
  await dragTo(page, row, await gap(button("top"), button("middle")), 8);
  await expectDragging(row);
  await expect(button("未分類").locator("..")).toHaveCSS("background-color", transparent);
  await page.mouse.up();
  await page.reload();
  await expectAbove(button("top"), row);
  await expectAbove(row, button("middle"));
  expect(paseo.workspace().metadata.workspaceCategory).toBeUndefined();
});

test("project sorting moves the whole block and keeps separate orders in 未分類 and a category", async ({
  page,
  paseo,
}) => {
  paseo.createProject("alpha", "Other");
  const button = await openSidebar(page, paseo.url);
  const alpha = button("alpha");
  const example = button("example");
  await addCategory(page, "Work");
  const work = button("Work");
  const first = await center(alpha);
  const last = await center(example);
  await dragOver(page, example, alpha);
  await expectDragging(example);
  await expect.poll(async () => (await center(example)).y).toBeCloseTo(first.y, 0);
  await expect.poll(async () => (await center(alpha)).y).toBeCloseTo(last.y, 0);
  await expectAbove(button("Drag me"), alpha);
  await page.mouse.up();
  await page.reload();
  await expectAbove(example, alpha);
  await dragToHeader(page, alpha, work);
  await dragToHeader(page, example, work);
  await expectAbove(alpha, example);
  await dragOver(page, alpha, example);
  await page.mouse.up();
  await expectAbove(example, alpha);
  await page.reload();
  await expectAbove(button("Drag me"), alpha);
  const [category] = paseo.settings().categories;
  expect(Object.values(paseo.settings().projectCategories)).toEqual([category.id, category.id]);
});

test("workspace drops outside their project cancel and a header takes priority over reordering", async ({
  page,
  paseo,
}) => {
  paseo.createProject("alpha", "Other");
  paseo.createWorktree("newer");
  const button = await openSidebar(page, paseo.url);
  await chooseOrder(page, "手動");
  await addCategory(page, "Review");
  const row = button("Drag me");
  await dragOver(page, row, button("Other"));
  await page.mouse.up();
  await expectAbove(button("newer"), row);
  expect(paseo.workspace().metadata.workspaceCategory).toBeUndefined();
  await dragOver(page, row, button("newer"));
  const header = button("Review");
  const point = await center(header);
  await page.mouse.move(point.x, point.y);
  await expect(header.locator("..")).not.toHaveCSS("background-color", transparent);
  await expectDragging(row);
  await expect.poll(async () => (await center(row)).y).toBeCloseTo(point.y, 0);
  await page.mouse.up();
  await expect(header.locator("../..").locator(row)).toBeVisible();
  await expect
    .poll(() => paseo.workspace().metadata.workspaceCategory)
    .toBe(paseo.settings().categories[0].id);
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
    await page.getByRole("textbox", { name: "カテゴリ名" }).fill("Review");
    await button("追加").click();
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

test("right-click deletes a clean project and its workspaces but keeps its directory", async ({
  page,
  paseo,
}) => {
  const other = paseo.createProject("alpha", "Other");
  const worktree = paseo.createWorktree("feature");
  const { cwd } = paseo.workspace();
  const button = await openSidebar(page, paseo.url);
  await button("Drag me").click();
  await expect(button("Drag me")).toHaveAttribute("aria-selected", "true");
  await button("feature").click({ button: "right" });
  await button("ピン留め").click();
  await expect(button("example、feature")).toBeVisible();
  await button("example").click({ button: "right" });
  await button("プロジェクトを削除").click();
  await expect(button("example")).toHaveCount(0);
  await expect(button("Drag me")).toHaveCount(0);
  await expect(button("example、feature")).toHaveCount(0);
  await expect(button("ピン留め")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page).toHaveURL(/new/);
  await expect(button("Other")).toBeVisible();
  expect(paseo.projectIds()).toEqual([paseo.workspace(other.workspaceId).projectId]);
  expect(paseo.workspace().archivedAt).toBeTruthy();
  expect(paseo.workspace(worktree.workspaceId).archivedAt).toBeTruthy();
  expect(existsSync(join(cwd, ".git"))).toBe(true);
});

test("deleting on a second host runs on that host and keeps the first project", async ({
  page,
  paseo,
  remote,
}) => {
  const url = "https://git.example.invalid/team/shared.git";
  paseo.createProject("shared", "Local checkout", url);
  const shared = remote.createProject("shared", "Remote checkout", url);
  const localProjects = paseo.projectIds();
  const button = await openSidebar(page, paseo.url);
  await button("Settings").click();
  await page.getByRole("navigation", { name: "Settings" })
    .getByRole("button", { name: "Hosts" }).click();
  await button("Add host").click();
  await button("Direct connection").click();
  const { hostname, port } = new URL(remote.url);
  await page.getByRole("textbox", { name: "Host", exact: true }).fill(hostname);
  await page.getByRole("textbox", { name: "Port" }).fill(port);
  await button("Connect").click();
  await button("Allow").click();
  await button("Back").click();
  await expect(button("example")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Remote checkout/ })).toBeVisible();
  await expect(button("shared")).toHaveCount(1);
  await button("shared").click({ button: "right" });
  await button("プロジェクトを削除").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("削除するプロジェクトのホストを選択");
  await dialog.getByRole("button", { name: new RegExp(remote.serverId) }).click();
  await expect(page.getByRole("button", { name: /^Remote checkout/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Local checkout/ })).toBeVisible();
  expect(remote.workspace(shared.workspaceId).archivedAt).toBeTruthy();
  await button("remote").click({ button: "right" });
  await button("プロジェクトを削除").click();
  await expect(button("remote")).toHaveCount(0);
  await expect(button("example")).toBeVisible();
  expect(remote.projectIds()).toEqual([]);
  expect(remote.workspace().archivedAt).toBeTruthy();
  expect(paseo.projectIds()).toEqual(localProjects);
  expect(paseo.workspace().archivedAt).toBeNull();
});

test("a failed project delete shows the error and allows a normal retry", async ({ page, paseo }) => {
  const attempts: boolean[] = [];
  await page.routeWebSocket("**/*", (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((data) => {
      if (typeof data === "string" && data.includes("plugin.rpc.invoke.request")) {
        const { method, input, requestId } = JSON.parse(data).message;
        if (method === "project.delete") {
          attempts.push(input.force);
          if (attempts.length === 1) {
            socket.send(JSON.stringify({
              type: "session",
              message: { type: "rpc_error", payload: { requestId, error: "Project is busy" } },
            }));
            return;
          }
        }
      }
      server.send(data);
    });
  });
  const button = await openSidebar(page, paseo.url);
  await button("example").hover();
  await button("exampleの操作").click();
  await button("プロジェクトを削除").click();
  await expect(page.getByRole("alert")).toContainText("Project is busy");
  expect(paseo.workspace().archivedAt).toBeNull();
  await button("プロジェクトを削除").click();
  await expect(button("example")).toHaveCount(0);
  expect(attempts).toEqual([false, false]);
});

test.describe("touch sidebar", () => {
  test.use({ hasTouch: true, colorScheme: "dark" });

  test("project menu shows workspace warnings, cancels and deletes only after confirmation", async ({
    page,
    paseo,
  }) => {
    const dirty = paseo.createWorktree("dirty");
    const file = join(dirty.cwd, "untracked.txt");
    writeFileSync(file, "unsaved changes");
    const { cwd, projectId } = paseo.workspace();
    const button = await openSidebar(page, paseo.url);
    await page.setViewportSize({ width: 480, height: 800 });
    await button("Open menu").tap();
    const dialog = page.getByRole("slider").filter({ has: button("キャンセル") });
    async function requestDeletion() {
      await button("exampleの操作").tap();
      await button("プロジェクトを削除").tap();
      await expect(dialog).toContainText("「example」を削除しますか？");
      await expect(dialog).toContainText("dirty");
      await expect(dialog).toContainText("1 file has uncommitted changes that will be deleted.");
    }
    await requestDeletion();
    await button("キャンセル").tap();
    await expect(dialog).toBeHidden();
    await expect(button("example")).toBeVisible();
    await expect(button("dirty")).toBeVisible();
    expect(paseo.projectIds()).toEqual([projectId]);
    expect(paseo.workspace().archivedAt).toBeNull();
    expect(paseo.workspace(dirty.workspaceId).archivedAt).toBeNull();
    expect(readFileSync(file, "utf8")).toBe("unsaved changes");

    await requestDeletion();
    await button("削除").tap();
    await expect(dialog).toBeHidden();
    await expect(button("example")).toHaveCount(0);
    await expect(button("dirty")).toHaveCount(0);
    await expect(button("Drag me")).toHaveCount(0);
    expect(paseo.projectIds()).toEqual([]);
    expect(paseo.workspace().archivedAt).toBeTruthy();
    expect(paseo.workspace(dirty.workspaceId).archivedAt).toBeTruthy();
    expect(existsSync(join(cwd, ".git"))).toBe(true);
  });

  test("touch drags reorder workspaces and move a project and workspace into a category", async ({
    page,
    paseo,
  }) => {
    paseo.createWorktree("touch-order");
    const button = await openSidebar(page, paseo.url);
    await chooseOrder(page, "手動");
    const categoryName = page.getByRole("textbox", { name: "カテゴリ名" });
    const row = button("Drag me");
    await button("カテゴリを追加").tap();
    await page.getByRole("textbox", { name: "カテゴリ名" }).fill("Changes");
    await button("追加").tap();
    await expect(button("Changes")).toBeVisible();
    const categoryId = paseo.settings().categories[0].id;

    await page.setViewportSize({ width: 480, height: 800 });
    await button("Open menu").tap();
    await row.tap({ trial: true });
    const session = await page.context().newCDPSession(page);
    async function holdAndMove(source: Locator, target: Locator) {
      await session.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [await center(source)],
      });
      await expectDragging(source);
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [await center(target)],
      });
    }
    async function drag(source: Locator, target: Locator) {
      await holdAndMove(source, target);
      await expect(target.locator("..")).not.toHaveCSS("background-color", transparent);
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    const sibling = button("touch-order");
    const start = await center(row);
    await holdAndMove(row, sibling);
    await expect.poll(async () => (await center(sibling)).y).toBeCloseTo(start.y, 0);
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expectAbove(row, sibling);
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
    await expect(button("未分類").locator("../..").locator(row)).toBeVisible();
    await expectAbove(row, sibling);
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
  await button("Drag me").hover();
  await button("Drag meの操作").click();
  await button("アーカイブ").click();
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(paseo.workspace().archivedAt).toBeNull();

  await button("Drag me").hover();
  await button("Drag meの操作").click();
  await button("アーカイブ").click();
  await expect(button("Drag me")).toHaveCount(0);
  await expect.poll(() => paseo.workspace().archivedAt).toBeTruthy();
});

test("opening clears attention in the row and badge until the next event, even while selected", async ({
  page,
  paseo,
}) => {
  const { workspaceId, cwd } = paseo.createWorktree("watch");
  let statusEnteredAt = "2026-01-01T00:00:00.000Z";
  let status = "attention";
  let finishChild: () => void;
  await page.routeWebSocket("**/*", (socket) => {
    const server = socket.connectToServer();
    server.onMessage((data) => {
      if (typeof data === "string" && data.includes("fetch_agents_response")) {
        const { subscriptionId, sync } = JSON.parse(data).message.payload;
        const time = "2026-01-01T00:00:30.000Z";
        const agent = {
          id: "child",
          workspaceId,
          cwd,
          provider: "codex",
          status: "idle",
          title: "Child",
          model: null,
          currentModeId: null,
          availableModes: [],
          pendingPermissions: [],
          createdAt: time,
          updatedAt: time,
          lastUserMessageAt: null,
          persistence: null,
          labels: { "paseo.parent-agent-id": "parent" },
          capabilities: {
            supportsStreaming: true,
            supportsSessionPersistence: true,
            supportsDynamicModes: false,
            supportsMcpServers: true,
            supportsReasoningStream: true,
            supportsToolInvocations: true,
          },
          requiresAttention: true,
          attentionReason: "finished",
          attentionTimestamp: time,
        };
        finishChild = () =>
          socket.send(
            JSON.stringify({
              type: "session",
              message: {
                type: "agent_update",
                payload: {
                  kind: "upsert",
                  agent,
                  subscriptionId,
                  generation: sync.generation,
                  seq: sync.headSeq + 1,
                },
              },
            }),
          );
      }
      if (typeof data !== "string" || !data.includes("workspaceKind")) {
        socket.send(data);
        return;
      }
      // Keep reporting attention after navigation. A rename publishes a real
      // workspace update through the same subscription with the next status.
      const response = JSON.parse(data, (_, value) =>
        value?.workspaceKind && value.id === workspaceId
          ? { ...value, status, statusEnteredAt }
          : value,
      );
      socket.send(JSON.stringify(response));
    });
  });
  const button = await openSidebar(page, paseo.url);
  const row = page.getByRole("button", { name: /^watch、/ });
  const green =
    '[style*="background-color: rgb(41, 159, 81)"], [style*="background-color: rgb(53, 194, 100)"]';
  await expect(row.locator(green)).toBeVisible();
  await row.click();
  await expect(button("watch")).toHaveAttribute("aria-selected", "true");
  await expect(button("watch").locator(green)).toHaveCount(0);
  await button("example").click();
  await expect(button("example")).toHaveAttribute("aria-expanded", "false");
  await expect(button("example").locator(green)).toHaveCount(0);
  paseo.renameWorkspace(workspaceId, "renamed");
  await expect(button("renamed")).toHaveAttribute("aria-selected", "true");

  // The aggregate workspace event is identical when a second agent finishes.
  finishChild!();
  const child = page.getByRole("button", { name: /^renamed、/ });
  await expect(child.locator(green)).toBeVisible();
  await child.click();
  await expect(button("renamed")).toBeVisible();

  statusEnteredAt = "2026-01-01T00:01:00.000Z";
  paseo.renameWorkspace(workspaceId, "next");
  const next = page.getByRole("button", { name: /^next、/ });
  await expect(next).toHaveAttribute("aria-selected", "true");
  await expect(next.locator(green)).toBeVisible();
  await expect(button("example").locator(green)).toBeVisible();
  await next.click();
  await expect(button("next")).toBeVisible();
  await expect(button("example").locator(green)).toHaveCount(0);
  status = "failed";
  paseo.renameWorkspace(workspaceId, "error");
  const failed = page.getByRole("button", { name: /^error、/ });
  await expect(failed).toBeVisible();
  await failed.click();
  await expect(button("error")).toBeVisible();
  status = "needs_input";
  paseo.renameWorkspace(workspaceId, "permission");
  const permission = page.getByRole("button", { name: /^permission、/ });
  await permission.click();
  await expect(permission).toHaveAttribute("aria-selected", "true");
});

test("a project folds on text and chevron clicks, keeps just the selection, and stays folded when moved", async ({
  page,
  paseo,
}) => {
  paseo.createWorktree("sibling");
  const button = await openSidebar(page, paseo.url);
  const project = button("example");
  const selected = button("sibling");
  const other = button("Drag me");
  await addCategory(page, "Work");
  await project.getByText("example").click();
  await expect(project).toHaveAttribute("aria-expanded", "false");
  await expect(other).toHaveCount(0);
  await expect(selected).toHaveCount(0);
  await project.click({ position: { x: (await bounds(project)).width - 14, y: 15 } });
  await expect(project).toHaveAttribute("aria-expanded", "true");
  await selected.click();
  await project.click();
  await expect(selected).toHaveAttribute("aria-selected", "true");
  await expect(other).toHaveCount(0);
  await dragToHeader(page, project, button("Work"));
  const moved = button("Work").locator("../..").locator(project);
  await expect(moved).toHaveAttribute("aria-expanded", "false");
  await expect(selected).toBeVisible();
  await expect(other).toHaveCount(0);
  await page.reload();
  await expect(moved).toHaveAttribute("aria-expanded", "false");
  await expect(other).toHaveCount(0);
  await moved.press("Enter");
  await expect(other).toBeVisible();
  await moved.press("Space");
  await expect(other).toHaveCount(0);
  await moved.dblclick();
  await expect(moved).toHaveAttribute("aria-expanded", "false");
});

test("clicks during a quick project reorder do not get swallowed or toggle twice", async ({
  page,
  paseo,
}) => {
  paseo.createProject("alpha", "Other");
  const button = await openSidebar(page, paseo.url);
  const project = button("example");
  await dragOver(page, project, button("alpha"));
  await page.mouse.up();
  await expect(project).toHaveAttribute("aria-expanded", "true");
  await project.click();
  await expect(project).toHaveAttribute("aria-expanded", "false");
  await expect(button("Drag me")).toHaveCount(0);
  await project.click();
  await expect(button("Drag me")).toBeVisible();
});

test("context menu, inline rename, labels, read state and pinning keep a single row", async ({
  page,
  paseo,
}) => {
  const button = await openSidebar(page, paseo.url);
  const project = button("example");
  const dialog = page.getByRole("dialog");
  await project.click({ button: "right" });
  await expect(dialog).toContainText("カテゴリへ移動");
  await page.keyboard.press("Escape");
  await expect(project).toHaveAttribute("aria-expanded", "true");
  const row = button("Drag me");
  await row.click({ button: "right" });
  await button("名前を変更").click();
  const editor = page.getByRole("textbox", { name: "ワークスペース名" });
  await editor.fill("review");
  await editor.press("Enter");
  const named = button("review");
  await expect(named).toBeVisible();
  await named.click({ button: "right" });
  await button("未読にする").click();
  const unread = page.getByRole("button", { name: /^review、/ });
  await expect(unread).toBeVisible();
  await project.click();
  await expect(project.getByTestId("project-status-badge")).toBeVisible();
  await project.click();
  await unread.click();
  await expect(named).toHaveAttribute("aria-selected", "true");
  await named.click({ button: "right" });
  await button("ラベル").click();
  const label = page.getByRole("textbox", { name: "ラベル名" });
  await label.fill("Urgent");
  await label.press("Enter");
  await expect(named).toContainText("Urgent");
  await named.click({ button: "right" });
  await dialog.getByRole("button", { name: "ピン留め", exact: true }).click();
  const pin = button("example、review");
  await expect(pin).toHaveCount(1);
  await expect(named).toHaveCount(0);
  await expectAbove(pin, project);
  await button("ピン留め").click();
  await expect(pin).toHaveAttribute("aria-selected", "true");
  await pin.click({ button: "right" });
  await button("ピン留めを解除").click();
  await expect(named).toBeVisible();
  await expect(button("ピン留め")).toHaveCount(0);
});

test("Shift selection covers the visible range, Escape exits and bulk archive removes checked rows", async ({
  page,
  paseo,
}) => {
  paseo.createWorktree("second");
  paseo.createWorktree("third");
  const button = await openSidebar(page, paseo.url);
  const checkbox = (name: string) => page.getByRole("checkbox", { name, exact: true });
  await button("third").click({ modifiers: ["Shift"] });
  await expect(checkbox("third")).toBeChecked();
  await checkbox("Drag me").click({ modifiers: ["Shift"] });
  await expect(checkbox("second")).toBeChecked();
  await expect(page.getByText("3 件選択中")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button("third")).toBeVisible();
  await button("third").click({ button: "right" });
  await button("選択").click();
  await expect(checkbox("second")).toBeVisible();
  await checkbox("second").focus();
  await expect(checkbox("second")).toBeFocused();
  await checkbox("second").press("Space");
  await expect(page.getByText("2 件選択中")).toBeVisible();
  await button("選択したワークスペースをアーカイブ").click();
  await expect(button("Drag me")).toBeVisible();
  await expect(button("third")).toHaveCount(0);
  await expect(button("second")).toHaveCount(0);
});

test("display choices survive reload, include hidden workspaces and change groups", async ({
  page,
  paseo,
}) => {
  paseo.createWorktree("invisible", true);
  const button = await openSidebar(page, paseo.url);
  const dialog = page.getByRole("dialog");
  await expect(button("invisible")).toHaveCount(0);
  await button("表示設定").click();
  await button("バックグラウンド").click();
  await button("ステータス").click();
  await button("表示しない").click();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(button("完了")).toBeVisible();
  await expect(button("example、invisible")).toBeVisible();
  await expect(page.getByTestId("sidebar-workspace-timestamp")).toHaveCount(0);
  await page.reload();
  await expect(button("example、invisible")).toBeVisible();
  await button("完了").click();
  await expect(button("example、invisible")).toHaveCount(0);
});

test("keyboard jumps and badges follow project order and folded groups", async ({
  page,
  paseo,
}) => {
  paseo.createProject("alpha", "Other");
  const button = await openSidebar(page, paseo.url);
  await button("alpha").click();
  await page.keyboard.down("Alt");
  await expect(page.getByTestId("sidebar-shortcut")).toHaveText("1");
  await page.keyboard.press("1");
  await page.keyboard.up("Alt");
  await expect(button("Drag me")).toHaveAttribute("aria-selected", "true");
  await button("alpha").click();
  await page.keyboard.press("Alt+1");
  await expect(button("Other")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Alt+]");
  await expect(button("Drag me")).toHaveAttribute("aria-selected", "true");
  await button("ワークスペース").click();
  await expect(button("example、Drag me")).toHaveAttribute("aria-selected", "true");
  await expect(button("Other")).toHaveCount(0);
});

test("the hover card stays outside the row and pinned reordering persists without duplicates", async ({
  page,
  paseo,
}) => {
  paseo.createWorktree("Another");
  const button = await openSidebar(page, paseo.url);
  const card = page.getByTestId("workspace-hover-card");
  const row = button("Drag me");
  await expect(button("Drag meの操作")).toHaveCount(0);
  await row.hover();
  await expect(card).toContainText("example");
  for (const el of [card, row.getByTestId("sidebar-workspace-timestamp")]) {
    const overflow = await el.evaluate((node) => {
      const { scrollWidth, clientWidth } = node as unknown as {
        scrollWidth: number;
        clientWidth: number;
      };
      return scrollWidth - clientWidth;
    });
    expect(overflow).toBeLessThanOrEqual(0);
  }
  const copy = await bounds(card.getByRole("button", { name: "パスをコピー" }));
  const frame = await bounds(card);
  expect(copy.x + copy.width).toBeLessThan(frame.x + frame.width);
  expect((await bounds(card)).x).toBeGreaterThan((await center(row)).x);
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  for (const name of ["Drag me", "Another"]) {
    await button(name).click({ button: "right" });
    await page.getByRole("dialog").getByRole("button", { name: "ピン留め", exact: true }).click();
    await expect(button("example、" + name)).toBeVisible();
    await expect(button(name)).toHaveCount(0);
  }
  const first = button("example、Drag me");
  const second = button("example、Another");
  await expectAbove(second, first);
  await dragOver(page, first, second);
  await expectDragging(first);
  await page.mouse.up();
  await expectAbove(first, second);
  await page.reload();
  await expectAbove(first, second);
  const project = button("example");
  await expect(project).toHaveAttribute("aria-expanded", "true");
  const create = page.getByText("新規ワークスペース", { exact: true });
  await expect(create).toBeVisible();
  await project.click();
  await expect(create).toHaveCount(0);
  await expect(first).toBeVisible();
  await project.click();
  await expect(create).toBeVisible();
});

test("show more keeps a selected overflow row visible even after collapsing the list", async ({
  page,
  paseo,
}) => {
  for (let i = 1; i <= 8; i++) paseo.createWorktree("branch-" + i);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await openSidebar(page, paseo.url, "branch-8");
  await expect(button("Drag me")).toHaveCount(0);
  await button("さらに 2 件表示").click();
  await button("Drag me").click();
  await button("表示を減らす").click();
  await expectAbove(button("Drag me"), button("branch-8"));
  await expect(button("Drag me")).toHaveAttribute("aria-selected", "true");
  await expect(button("さらに 1 件表示")).toBeVisible();
  await button("example").click();
  await expect(button("Drag me")).toBeVisible();
  await expect(button("branch-8")).toHaveCount(0);
});

test("removing the last labelled row offers a filter reset and opens workspace creation", async ({
  page,
  paseo,
}) => {
  paseo.createWorktree("filtered");
  const button = await openSidebar(page, paseo.url);
  await button("filtered").click({ button: "right" });
  await button("ラベル").click();
  const label = page.getByRole("textbox", { name: "ラベル名" });
  await label.fill("important");
  await label.press("Enter");
  await expect(button("filtered")).toContainText("important");
  await button("表示設定").click();
  await button("important").click();
  await page.keyboard.press("Escape");
  await expect(button("Drag me")).toHaveCount(0);
  await button("filtered").click();
  await button("filtered").hover();
  await button("filteredをアーカイブ").click();
  await expect(page).toHaveURL(/new/);
  await button("フィルターをクリア").click();
  await expect(button("Drag me")).toBeVisible();
});

test("created order ignores reordering and manual order resumes after switching back", async ({
  page,
  paseo,
}) => {
  paseo.createWorktree("latest");
  const button = await openSidebar(page, paseo.url);
  const older = button("Drag me"),
    newer = button("latest");
  await dragOver(page, older, newer);
  await page.mouse.up();
  await expectAbove(newer, older);
  await chooseOrder(page, "手動");
  await dragOver(page, older, newer);
  await page.mouse.up();
  await expectAbove(older, newer);
  await chooseOrder(page, "作成順");
  await expectAbove(newer, older);
  await chooseOrder(page, "手動");
  await expectAbove(older, newer);
});

test("an incompatible device layout and a competing save both allow reloading and folding again", async ({
  page,
  paseo,
}) => {
  const button = await openSidebar(page, paseo.url);
  const project = button("example");
  await project.click();
  await expect(project).toHaveAttribute("aria-expanded", "false");
  const saved = await page.evaluate(() => {
    const { localStorage } = globalThis as unknown as {
      localStorage: { getItem(key: string): string; setItem(key: string, value: string): void };
    };
    const key = Object.keys(localStorage).find((key) =>
      key.endsWith("paseo-workspace-categories/layout"),
    );
    if (!key) throw new Error("No device settings for the category sidebar");
    const original = localStorage.getItem(key);
    localStorage.setItem(key, JSON.stringify({ version: 999, values: {} }));
    return { key, original };
  });
  await page.reload();
  await expect(page.getByRole("alert")).toHaveText("表示設定を読み込めませんでした");
  async function replace(value: string) {
    await page.evaluate(
      ({ key, value }) => {
        const { localStorage } = globalThis as unknown as {
          localStorage: { setItem(key: string, value: string): void };
        };
        localStorage.setItem(key, value);
      },
      { key: saved.key, value },
    );
  }
  await replace(saved.original);
  await button("再読み込み").click();
  await expect(project).toHaveAttribute("aria-expanded", "false");
  await replace(JSON.stringify({ version: 1, values: {} }));
  await project.click();
  await expect(page.getByRole("alert")).toHaveText("表示設定を保存できませんでした");
  await button("再読み込み").click();
  await expect(project).toHaveAttribute("aria-expanded", "true");
  await project.click();
  await expect(project).toHaveAttribute("aria-expanded", "false");
  await page.reload();
  await expect(project).toHaveAttribute("aria-expanded", "false");
});

test("a slow archive keeps the row busy, shows the delayed spinner and sends one request", async ({
  page,
  paseo,
}) => {
  let requests = 0;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.routeWebSocket("**/*", (socket) => {
    const server = socket.connectToServer();
    socket.onMessage(async (data) => {
      if (typeof data === "string" && data.includes("archive_workspace_request")) {
        requests++;
        await held;
      }
      server.send(data);
    });
  });
  const button = await openSidebar(page, paseo.url);
  const row = button("Drag me");
  await row.hover();
  await button("Drag meをアーカイブ").click();
  try {
    await expect(row).toHaveAttribute("aria-busy", "true");
    await expect(page.getByLabel("アーカイブ中")).toBeVisible();
    await expect(button("Drag meの操作")).toHaveCount(0);
    await row.click();
    await expect(row).toHaveAttribute("aria-selected", "false");
  } finally {
    release();
  }
  await expect(row).toHaveCount(0);
  expect(requests).toBe(1);
});

test("hover ends after a click and Tab can reach the row menu and project creation", async ({
  page,
  paseo,
}) => {
  const button = await openSidebar(page, paseo.url);
  const project = button("example");
  const row = button("Drag me");
  const menu = button("Drag meの操作");
  await row.click();
  await expect(row).toHaveAttribute("aria-selected", "true");
  await button("ワークスペース").hover();
  await expect(menu).toHaveCount(0);
  await button("未分類の名前を変更").focus();
  await page.keyboard.press("Tab");
  await expect(project).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button("exampleでワークスペースを作成")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button("exampleの操作")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(row).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(menu).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(button("名前を変更")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
