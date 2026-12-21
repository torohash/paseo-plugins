import {
  DndContext,
  TouchSensor,
  useDndContext,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { memo, useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  useHosts,
  useProjects,
  useSettings,
  useWorkspace,
  useWorkspaces,
  type Group,
  type PluginSidebarViewProps,
  type ProjectRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, ProjectIcon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { categorySettings, type Category } from "../shared/categories";
import {
  CategoryDialog,
  MoveDialog,
  WorkspaceDialog,
  type Edit,
  type WorkspaceMenu,
} from "./dialogs";
import {
  ArchiveWarningsError,
  assignProject,
  categoryIndex,
  type CategoryIndex,
  collapseKey,
  deleteCategory,
  displayIndicator,
  type DropTarget,
  layoutSettings,
  type Layout,
  orderedRows,
  orderForDrop,
  projectBadge,
  projectQuery,
  type ProjectGroup,
  type RowData,
  sectionProjects,
  relativeTime,
  sidebarMetrics,
  type SortableSlot,
  toggleCollapsed,
  workspaceHostLabel,
  workspaceTarget,
} from "./model";
import { ProjectBadge, sidebarColors, Status } from "./status";
import { useSidebarState } from "./use-sidebar-state";
import { hasCoarsePointer, rowCollision, RowMouseSensor } from "./web";

type ProjectMenu = { kind: "project"; reference: ProjectRef; name: string };

type Drag = {
  handle: { ref: Ref<View> };
  isDragging: boolean;
};

function SortableRow({
  id,
  data,
  colors,
  children,
}: {
  id: string;
  data: RowData;
  colors: Tree["colors"];
  children: (drag: Drag) => ReactNode;
}) {
  const { reference } = data;
  const drag = useSortable({
    id,
    data,
    disabled: reference ? undefined : true,
  });
  const { isDragging, transform, transition } = drag;
  const project = reference?.kind !== "workspace";
  const containsDrag =
    project && drag.active?.data.current?.scope === `workspaces:${reference?.key ?? "no-project"}`;
  // Only the inner view moves. The outer slot remains under the pointer even
  // as neighbouring rows slide aside, including the gap below each row.
  const style = {
    // Scaling a tall project around its centre would pull the header away from the pointer.
    transformOrigin: project ? "center top" : undefined,
    transform: transform
      ? [{ translateY: transform.y }, { scale: isDragging ? 1.02 : 1 }]
      : undefined,
    transition,
    opacity: isDragging ? 0.9 : 1,
    backgroundColor: isDragging ? colors.sidebar : undefined,
    borderRadius: 8,
    boxShadow: isDragging ? `0 3px 8px ${colors.border}, 0 0 0 1px ${colors.border}` : undefined,
    zIndex: isDragging ? 1000 : 1,
    pointerEvents: drag.activeIndex >= 0 ? "none" : undefined,
  } as const;
  return (
    <View
      ref={drag.setDroppableNodeRef as unknown as Ref<View>}
      style={{ zIndex: containsDrag ? 1000 : style.zIndex }}
    >
      <View ref={drag.setDraggableNodeRef as unknown as Ref<View>} style={style}>
        {children({
          handle: { ref: drag.setActivatorNodeRef as unknown as Ref<View>, ...drag.listeners },
          isDragging,
        })}
      </View>
    </View>
  );
}

function SortableRows<T extends ProjectGroup | WorkspaceRef>({
  items,
  categoryId,
  projectKey,
  tree,
  children,
}: {
  items: readonly T[];
  categoryId: string | null;
  projectKey?: string;
  tree: Tree;
  children: (item: T, drag: Drag) => ReactNode;
}) {
  const scope = projectKey ? `workspaces:${projectKey}` : `projects:${categoryId ?? ""}`;
  const gap = projectKey ? tree.metrics.itemGap : tree.metrics.groupPadding;
  const rows = orderedRows(items, tree.order[scope]);
  const keys = rows.map((item) => item.key);
  // The same project can appear in several categories due to overrides.
  const ids = keys.map((key) => JSON.stringify([scope, key]));
  return (
    <SortableContext items={ids} strategy={verticalListSortingStrategy} disabled={tree.saving}>
      {rows.map((item, i) => (
        <SortableRow
          key={item.key}
          id={ids[i]}
          data={{
            reference: "ref" in item ? item.ref : item,
            categoryId,
            projectKey,
            scope,
            keys,
            gap,
          }}
          colors={tree.colors}
        >
          {(drag) => children(item, drag)}
        </SortableRow>
      ))}
    </SortableContext>
  );
}

interface Tree extends ReturnType<typeof useSidebarState> {
  view: PluginSidebarViewProps;
  colors: ReturnType<typeof sidebarColors>;
  metrics: ReturnType<typeof sidebarMetrics>;
  order: Layout["order"];
  collapsed: Set<string>;
  toggle: (key: string) => Promise<boolean>;
  saving: boolean;
  uncategorizedName: string;
  index: CategoryIndex;
  showMenu: (menu: WorkspaceMenu | ProjectMenu) => void;
  archive: (reference: WorkspaceRef, force?: boolean) => Promise<void>;
  removeCategory: (category: Category) => Promise<boolean>;
  hostLabel: (hostId: string) => string | null;
  projects: readonly Group<ProjectRef>[];
}

const centered = { alignItems: "center", justifyContent: "center" } as const;
const horizontal = { flexDirection: "row", alignItems: "center" } as const;
// The default 20% vertical band scrolls visible headers out from under the pointer.
const dragAutoScroll = { threshold: { x: 0.2, y: 0.025 } };

const row = {
  ...horizontal,
  gap: 8,
  borderRadius: 8,
  userSelect: "none",
  paddingLeft: 8,
  paddingRight: 12,
} as const;

function Timestamp({ date, tree }: { date: string; tree: Tree }) {
  const [label, setLabel] = useState(() => relativeTime(date, Date.now()));
  useEffect(() => {
    const timer = setInterval(() => setLabel(relativeTime(date, Date.now())), 60_000);
    return () => clearInterval(timer);
  }, [date]);
  return (
    <Text
      numberOfLines={1}
      style={{
        color: tree.colors.quiet,
        fontSize: tree.view.theme.fontSize?.sm ?? 12,
        height: 20,
        lineHeight: 20,
        marginRight: tree.metrics.timeMargin,
        flexShrink: 0,
      }}
    >
      {label}
    </Text>
  );
}

function WorkspaceRow({
  reference,
  drag,
  tree,
}: {
  reference: WorkspaceRef;
  drag: Drag;
  tree: Tree;
}) {
  const workspace = useWorkspace(reference);
  const [hovered, setHovered] = useState(false);
  const web = tree.view.layout.platform === "web";
  const touch = tree.metrics.touch || (web && hasCoarsePointer());
  if (!workspace) return null;
  const { colors, metrics } = tree;
  const title = workspace.title ?? workspace.name;
  const indicator = displayIndicator(workspace, tree.reviewed);
  const label = indicator !== "done" && workspace.indicatorLabel;
  const time = workspace.statusEnteredAt;
  const selected = tree.selected === reference.key;
  const showArchive = hovered && !touch;
  const hostLabel = tree.hostLabel(reference.hostId);
  const target = workspaceTarget(title, hostLabel);
  const rowStyle = (pressed: boolean) => ({
    ...row,
    minHeight: metrics.rowHeight,
    paddingVertical: metrics.rowPadding,
    paddingTop: metrics.rowPadding,
    paddingBottom: metrics.rowPadding,
    paddingRight: metrics.actionSize * (showArchive ? 2 : 1) + 8,
    backgroundColor:
      drag.isDragging || selected || pressed ? colors.selected : hovered ? colors.hover : undefined,
  });
  const content = (
    <>
      <View style={[centered, { width: metrics.icon, height: metrics.titleLine }]}>
        <Status indicator={indicator} colors={colors} />
      </View>
      <View style={[horizontal, { flex: 1, minWidth: 0, gap: 8 }]}>
        {workspace.pinnedAt && <Icon name="Pin" size={14} color={colors.foregroundMuted} />}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            style={{
              color: colors.foreground,
              fontSize: tree.view.theme.fontSize?.base ?? 14,
              lineHeight: metrics.titleLine,
              fontWeight: "400",
              opacity: hovered ? 1 : 0.76,
            }}
          >
            {title}
          </Text>
          {hostLabel && (
            <Text
              numberOfLines={1}
              style={{
                color: colors.foregroundMuted,
                fontSize: tree.view.theme.fontSize?.sm ?? 12,
                lineHeight: metrics.textLine,
              }}
            >
              {hostLabel}
            </Text>
          )}
        </View>
        {time && !hovered && <Timestamp key={time} date={time} tree={tree} />}
      </View>
    </>
  );
  return (
    <View
      onPointerEnter={(event) => setHovered(event.nativeEvent.pointerType !== "touch")}
      onPointerLeave={() => setHovered(false)}
      style={{ justifyContent: "center", marginBottom: metrics.itemGap }}
    >
      <View {...drag.handle}>
        <Pressable
          aria-selected={selected}
          accessibilityRole="button"
          accessibilityState={{ selected }}
          hitSlop={{ top: 1, bottom: 1 }}
          style={({ pressed }) => rowStyle(pressed)}
          accessibilityLabel={label ? `${target}、${label}` : target}
          accessibilityHint={web ? "ドラッグで並べ替え・カテゴリ移動" : "長押しでカテゴリを移動"}
          onPress={() => tree.open(workspace)}
          onLongPress={web ? undefined : () => tree.showMenu({ reference, kind: "move" })}
        >
          {content}
        </Pressable>
      </View>
      <View style={[horizontal, { position: "absolute", right: 2 }]}>
        {showArchive && (
          <Action
            name="Archive"
            label={`${target}をアーカイブ`}
            tree={tree}
            onPress={() => tree.archive(reference)}
          />
        )}
        <Action
          name="EllipsisVertical"
          label={`${target}の操作`}
          tree={tree}
          onPress={() => tree.showMenu({ reference, kind: "menu" })}
        />
      </View>
    </View>
  );
}

function CollapsedBadge({
  group,
  tree,
  backdrop,
}: {
  group: ProjectGroup;
  tree: Tree;
  backdrop: string;
}) {
  // Group by live indicator so a status change updates the badge even if refs stay identical.
  const keys = new Set(group.items.map((ref) => ref.key));
  const statuses = useWorkspaces({
    where: (w) => keys.has(w.ref.key),
    groupBy: (w) => displayIndicator(w, tree.reviewed),
  });
  const indicator = projectBadge(statuses.map((status) => status.key));
  return (
    indicator && <ProjectBadge indicator={indicator} colors={tree.colors} backdrop={backdrop} />
  );
}

function Project({
  group,
  drag,
  categoryId,
  tree,
}: {
  group: ProjectGroup;
  drag: Drag;
  categoryId: string | null;
  tree: Tree;
}) {
  const [hovered, setHovered] = useState(false);
  const { colors, metrics } = tree;
  const key = collapseKey(categoryId, group.key);
  const expanded = !tree.collapsed.has(key);
  const { name, ref } = group;
  const web = tree.view.layout.platform === "web";
  const showCreateRow = expanded && group.items.length === 0;
  const createLabel = `${name}でワークスペースを作成`;
  const chevronInset = 12 + metrics.chevronMargin;
  return (
    <View style={{ paddingBottom: metrics.groupPadding }}>
      <View
        onPointerEnter={(event) => setHovered(event.nativeEvent.pointerType !== "touch")}
        onPointerLeave={() => setHovered(false)}
        style={{ justifyContent: "center", marginBottom: metrics.itemGap }}
      >
        <View {...drag.handle}>
          <Pressable
            onLongPress={
              !web && ref ? () => tree.showMenu({ kind: "project", reference: ref, name }) : undefined
            }
            accessibilityRole="button"
            accessibilityLabel={name}
            accessibilityState={{ expanded }}
            aria-expanded={expanded}
            onPress={() => tree.toggle(key)}
            disabled={tree.saving}
            style={({ pressed }) => ({
              ...row,
              minHeight: metrics.groupHeight,
              backgroundColor:
                drag.isDragging || pressed ? colors.selected : hovered ? colors.hover : undefined,
            })}
          >
            {({ pressed }) => (
              <>
                <View style={[centered, { height: metrics.titleLine, width: metrics.icon }]}>
                  <View style={{ width: metrics.icon, height: metrics.icon }}>
                    {ref ? (
                      <ProjectIcon project={ref} displayName={name} size={metrics.icon} />
                    ) : (
                      <Icon name="Folder" size={metrics.icon} color={colors.foregroundMuted} />
                    )}
                    {!expanded && (
                      <CollapsedBadge
                        group={group}
                        tree={tree}
                        backdrop={pressed ? colors.selected : hovered ? colors.hover : colors.sidebar}
                      />
                    )}
                  </View>
                </View>
                <Text
                  numberOfLines={1}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    color: colors.foregroundMuted,
                    fontWeight: "500",
                    fontSize: metrics.groupFont,
                    lineHeight: metrics.textLine,
                    marginRight: ref ? metrics.actionSize + 2 : 0,
                  }}
                >
                  {name}
                </Text>
                <View style={{ marginRight: metrics.chevronMargin }}>
                  <Icon
                    name={expanded ? "ChevronDown" : "ChevronRight"}
                    size={metrics.chevron}
                    color={colors.foregroundMuted}
                  />
                </View>
              </>
            )}
          </Pressable>
        </View>
        {ref && !showCreateRow && (hovered || metrics.touch) && (
          <View style={{ position: "absolute", right: chevronInset + metrics.chevron + 2 }}>
            <Action
              name="Plus"
              label={createLabel}
              tree={tree}
              onPress={() => tree.view.navigation.openProject(ref)}
            />
          </View>
        )}
      </View>
      {showCreateRow && ref && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={createLabel}
          onPress={() => tree.view.navigation.openProject(ref)}
          style={({ pressed }) => ({
            ...row,
            minHeight: metrics.rowHeight,
            backgroundColor: pressed ? colors.selected : undefined,
          })}
        >
          <Icon name="Plus" size={metrics.icon} color={colors.foregroundMuted} />
          <Text style={{ color: colors.foregroundMuted, fontSize: metrics.groupFont }}>
            新規ワークスペース
          </Text>
        </Pressable>
      )}
      <SortableRows
        items={group.items.filter((ref) => expanded || ref.key === tree.selected)}
        categoryId={categoryId}
        projectKey={group.key}
        tree={tree}
      >
        {(ref, drag) => <WorkspaceRow reference={ref} drag={drag} tree={tree} />}
      </SortableRows>
    </View>
  );
}

function Action({
  name,
  label,
  tree,
  onPress,
}: {
  name: string;
  label: string;
  tree: Tree;
  onPress: () => void;
}) {
  const { colors, metrics } = tree;
  const [hovered, setHovered] = useState(false);
  const size = metrics.actionSize;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={onPress}
      style={({ pressed }) => ({
        ...centered,
        width: size,
        height: size,
        borderRadius: 6,
        backgroundColor: pressed ? colors.selected : hovered ? colors.hover : undefined,
      })}
    >
      <Icon
        name={name}
        size={metrics.touch ? 18 : 15}
        color={hovered ? colors.foreground : colors.foregroundMuted}
      />
    </Pressable>
  );
}

function Section({
  tree,
  category,
  edit,
}: {
  tree: Tree;
  category: Category | null;
  edit: (edit: Edit) => void;
}) {
  const { view, colors, metrics } = tree;
  const [hovered, setHovered] = useState(false);
  const id = category?.id ?? null;
  const name = category?.name ?? tree.uncategorizedName;
  const header = useRef<View>(null);
  const { setNodeRef } = useDroppable({ id: id ?? "", data: { categoryId: id, header } });
  const { active, collisions } = useDndContext();
  const target: DropTarget | undefined = collisions?.[0]?.data?.target;
  const targeted = target?.kind === "category" && target.id === id;
  const key = collapseKey(id);
  const expanded = !tree.collapsed.has(key);
  const detail = {
    color: colors.foregroundMuted,
    fontSize: view.theme.fontSize?.sm ?? 12,
    lineHeight: metrics.textLine,
  };
  return (
    <View
      ref={setNodeRef as unknown as Ref<View>}
      style={{
        marginHorizontal: -8,
        zIndex: active?.data.current?.categoryId === id ? 1 : 0,
        outlineWidth: targeted ? 2 : 0,
        outlineStyle: "solid",
        outlineOffset: -2,
        outlineColor: colors.accent,
      }}
    >
      <View
        ref={header}
        style={[
          horizontal,
          {
            paddingRight: metrics.touch ? 0 : 10,
            borderTopWidth: metrics.touch ? 0 : 1,
            borderTopColor: targeted ? colors.accent : colors.border,
            backgroundColor: targeted ? colors.selected : undefined,
            marginBottom: expanded ? 0 : metrics.foldedTail,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={name}
          accessibilityState={{ expanded }}
          aria-expanded={expanded}
          onPress={() => tree.toggle(key)}
          disabled={tree.saving}
          onHoverIn={() => setHovered(true)}
          onHoverOut={() => setHovered(false)}
          style={({ pressed }) => ({
            ...horizontal,
            flex: 1,
            gap: 8,
            paddingLeft: 16,
            paddingTop: metrics.sectionTop,
            paddingBottom: metrics.sectionBottom,
            backgroundColor: pressed ? colors.selected : undefined,
          })}
        >
          <Text
            numberOfLines={1}
            style={[
              detail,
              {
                flexShrink: 1,
                color: targeted
                  ? colors.accent
                  : hovered
                    ? colors.foreground
                    : colors.foregroundMuted,
              },
            ]}
          >
            {name}
          </Text>
          {(hovered || metrics.touch) && (
            <Icon
              name={expanded ? "ChevronDown" : "ChevronRight"}
              size={metrics.touch ? 14 : 12}
              color={colors.quiet}
            />
          )}
        </Pressable>
        <Action
          name="Pencil"
          tree={tree}
          label={`${name}の名前を変更`}
          onPress={() => edit({ kind: "rename", category })}
        />
        {category && (
          <Action
            name="Trash2"
            tree={tree}
            label={`${name}を削除`}
            onPress={() => void tree.removeCategory(category)}
          />
        )}
      </View>
      {expanded && <SectionProjects tree={tree} id={id} />}
    </View>
  );
}

// Hit-testing updates on every pointer move. Keep list and slot identities
// stable while dnd-kit animates the change of position.
const SectionProjects = memo(function SectionProjects({
  tree,
  id,
}: {
  tree: Tree;
  id: string | null;
}) {
  const groups = useWorkspaces(projectQuery(id, tree.index, tree.moves));
  const projects = sectionProjects(tree.projects, groups, tree.index, id);
  return (
    <View style={{ paddingTop: tree.metrics.groupLead, paddingHorizontal: 8 }}>
      {projects.length === 0 && (
        <Text
          style={{
            color: tree.colors.foregroundMuted,
            fontSize: tree.view.theme.fontSize?.sm ?? 12,
            lineHeight: tree.metrics.textLine,
            padding: 8,
            marginBottom: tree.metrics.groupPadding,
          }}
        >
          ワークスペースがありません
        </Text>
      )}
      <SortableRows items={projects} categoryId={id} tree={tree}>
        {(group, drag) => <Project tree={tree} categoryId={id} group={group} drag={drag} />}
      </SortableRows>
    </View>
  );
});

// Keep the line behind the dragged text, with its ends visible above the block.
function InsertionLine({ color }: { color: string }) {
  const { collisions } = useDndContext();
  const target: DropTarget | undefined = collisions?.[0]?.data?.target;
  if (target?.kind !== "category" || !target.insert) return null;
  const { top } = target.insert;
  const position = { position: "absolute", pointerEvents: "none", left: 0, right: 0 } as const;
  return (
    <>
      <View
        testID="category-insertion-line"
        style={{ ...position, top: top - 1, height: 2, backgroundColor: color }}
      />
      <View
        style={{
          ...position,
          top: top - 5,
          borderWidth: 5,
          borderLeftWidth: 12,
          borderRightWidth: 12,
          borderColor: "transparent",
          borderLeftColor: color,
          borderRightColor: color,
          zIndex: 2,
        }}
      />
    </>
  );
}

function Loading({ color }: { color: string }) {
  const bar = { backgroundColor: color, borderRadius: 2, height: 12 };
  return (
    <View
      accessibilityLabel="読み込み中"
      accessibilityState={{ busy: true }}
      style={{ padding: 20, gap: 24 }}
    >
      {[1, 0.7, 0.4].map((opacity) => (
        <View key={opacity} style={{ opacity, gap: 16 }}>
          <View style={[horizontal, { gap: 8 }]}>
            <View style={[bar, { width: 16, height: 16 }]} />
            <View style={[bar, { width: "45%" }]} />
          </View>
          {[1, 2, 3].map((i) => (
            <View key={i} style={[horizontal, { gap: 8, height: 16, marginLeft: 4 }]}>
              <View style={[bar, { width: 8, height: 8, borderRadius: 4 }]} />
              <View style={[bar, { flex: 1 }]} />
              <View style={[bar, { width: 24 }]} />
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

export function Categories(view: PluginSidebarViewProps) {
  const host = useSettings(categorySettings);
  const layout = useSettings(layoutSettings);
  const [pendingOrder, setPendingOrder] = useState<Layout["order"]>();
  const state = useSidebarState(view);
  const hosts = useHosts();
  const toast = useToast();
  const projects = useProjects({ groupBy: (project) => project.displayName });
  const releaseTarget = useRef<DropTarget | undefined>(undefined);
  const sensors = useSensors(
    useSensor(RowMouseSensor, { activationConstraint: { distance: 6 }, releaseTarget }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
  );
  const [edit, setEdit] = useState<Edit | null>(null);
  const [adding, setAdding] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [menu, setMenu] = useState<WorkspaceMenu | ProjectMenu | null>(null);
  const colors = sidebarColors(view.theme.colors);
  const { fontSize } = view.theme;
  const metrics = sidebarMetrics(
    fontSize?.base ?? 14,
    view.layout.compact,
    view.layout.platform !== "web",
  );
  const detail = {
    color: colors.foregroundMuted,
    fontSize: fontSize?.sm ?? 12,
    lineHeight: metrics.textLine,
  };
  if (host.status === "loading" || layout.status === "loading")
    return <Loading color={colors.selected} />;

  function failure(summary: string, message: string, reload: () => Promise<void>) {
    return (
      <View style={{ padding: 16, gap: 12 }}>
        <Text
          accessibilityRole="alert"
          style={{ color: colors.foreground, fontSize: fontSize?.base ?? 14 }}
        >
          {summary}
        </Text>
        <Text style={detail}>{message}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={reload}
          style={({ pressed }) => ({
            ...centered,
            minHeight: metrics.rowHeight,
            borderRadius: 8,
            backgroundColor: pressed ? colors.selected : colors.hover,
          })}
        >
          <Text style={{ color: colors.foreground, fontSize: fontSize?.base ?? 14 }}>
            再読み込み
          </Text>
        </Pressable>
      </View>
    );
  }
  if (host.status !== "ready")
    return failure("カテゴリを読み込めませんでした", host.error, host.reload);
  if (layout.status !== "ready")
    return failure("表示設定を読み込めませんでした", layout.error, layout.reload);
  const { categories } = host.values;
  const index = categoryIndex(host.values);
  const moveProject = (ref: ProjectRef, id: string | null) =>
    host.save(assignProject(host.values, ref.key, id), host.revision);

  const drop = async ({ active, activatorEvent, collisions }: DragEndEvent) => {
    const source = active.data.current as SortableSlot;
    const target: DropTarget | undefined =
      activatorEvent.type === "mousedown" ? releaseTarget.current : collisions?.[0]?.data?.target;
    if (!source?.reference || !target) return;
    const { reference } = source;
    const next = orderForDrop(layout.values, source, target);
    if (next) setPendingOrder(next.order);
    try {
      if (target.kind === "category") {
        if (reference.kind === "project") {
          if (!(await moveProject(reference, target.id))) return;
        } else {
          await state.perform(reference, { kind: "move", id: target.id });
        }
      }
      // Only persist the new position after a successful category move.
      // Settings failures appear inline with a reload action for revision conflicts.
      if (next) return await layout.save(next, layout.revision);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      if (next) setPendingOrder(undefined);
    }
  };

  const tree: Tree = {
    ...state,
    view,
    colors,
    metrics,
    index,
    showMenu: setMenu,
    projects,
    hostLabel: (hostId) => workspaceHostLabel(hosts, hostId),
    async archive(reference, force) {
      setMenu(null);
      try {
        await state.perform(reference, { kind: "archive", force });
      } catch (error) {
        if (error instanceof ArchiveWarningsError) {
          setMenu({ reference, kind: "archive", warnings: error.warnings });
        } else {
          toast.error(error instanceof Error ? error.message : String(error));
        }
      }
    },
    async removeCategory(category) {
      return host.save(deleteCategory(host.values, category.id), host.revision);
    },
    uncategorizedName: host.values.uncategorizedName,
    saving: layout.saving || !!pendingOrder,
    order: pendingOrder ?? layout.values.order,
    collapsed: new Set(layout.values.collapsed),
    toggle(key) {
      const collapsed = toggleCollapsed(layout.values.collapsed, key);
      return layout.save({ ...layout.values, collapsed }, layout.revision);
    },
  };
  async function addCategory(name: string) {
    const trimmed = name.trim();
    if (!trimmed || host.status !== "ready") return;
    const id = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
    if (await host.save({ ...host.values, categories: [...categories, { id, name: trimmed }] }, host.revision)) {
      setAdding(false);
      setDraftName("");
    }
  }

  const list = (
    <ScrollView
      style={{ flex: 1 }}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: 8 }}
    >
      <View
        style={[
          horizontal,
          {
            paddingLeft: 8,
            paddingRight: metrics.touch ? 0 : 2,
            minHeight: metrics.sectionTop + metrics.textLine + metrics.sectionBottom,
          },
        ]}
      >
        <Text accessibilityRole="header" style={[detail, { flex: 1 }]}>
          カテゴリ
        </Text>
        <Action
          name="Plus"
          tree={tree}
          label="カテゴリを追加"
          onPress={() => {
            setEdit(null);
            setAdding(true);
          }}
        />
      </View>
      {adding && (
        <View style={[horizontal, { gap: 4, paddingHorizontal: 8, paddingVertical: 4 }]}>
          <TextInput
            autoFocus
            accessibilityLabel="カテゴリ名"
            placeholder="カテゴリ名"
            placeholderTextColor={colors.quiet}
            value={draftName}
            onChangeText={setDraftName}
            onSubmitEditing={() => void addCategory(draftName)}
            onKeyPress={(event) => {
              if (event.nativeEvent.key === "Escape") {
                setAdding(false);
                setDraftName("");
              }
            }}
            style={{
              flex: 1,
              minWidth: 0,
              color: colors.foreground,
              backgroundColor: colors.surface1,
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 6,
              paddingHorizontal: 8,
              paddingVertical: 4,
              fontSize: fontSize?.base ?? 14,
            }}
          />
          <Pressable
            accessibilityRole="button"
            disabled={!draftName.trim() || host.saving}
            onPress={() => void addCategory(draftName)}
            style={({ pressed }) => ({
              paddingHorizontal: 8,
              paddingVertical: 5,
              borderRadius: 6,
              backgroundColor: pressed ? colors.selected : colors.accent,
            })}
          >
            <Text style={{ color: colors.accentForeground, fontSize: fontSize?.sm ?? 12 }}>追加</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setAdding(false);
              setDraftName("");
            }}
            style={({ pressed }) => ({
              paddingHorizontal: 8,
              paddingVertical: 5,
              borderRadius: 6,
              backgroundColor: pressed ? colors.selected : undefined,
            })}
          >
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 }}>キャンセル</Text>
          </Pressable>
        </View>
      )}
      {host.saveError &&
        !edit &&
        !menu &&
        failure("カテゴリを保存できませんでした", host.saveError, host.reload)}
      {layout.saveError &&
        failure("表示設定を保存できませんでした", layout.saveError, layout.reload)}
      {[...categories, null].map((category) => (
        <Section key={category?.id ?? ""} tree={tree} category={category} edit={setEdit} />
      ))}
      <InsertionLine color={colors.accent} />
      {edit && (
        <CategoryDialog
          edit={edit}
          settings={host}
          theme={view.theme}
          close={() => {
            setEdit(null);
            if (host.saveError) void host.reload();
          }}
        />
      )}
      {menu?.kind === "project" ? (
        <MoveDialog
          theme={view.theme}
          target={workspaceTarget(menu.name, tree.hostLabel(menu.reference.hostId))}
          categories={categories}
          current={index.projectCategory(menu.reference)}
          resetLabel={`${tree.uncategorizedName}にする`}
          pending={host.saving}
          error={host.saveError}
          move={async (id) => {
            if (await moveProject(menu.reference, id)) setMenu(null);
          }}
          close={() => setMenu(null)}
        />
      ) : (
        menu && (
          <WorkspaceDialog
            index={index}
            key={menu.reference.key}
            menu={menu}
            hostLabel={tree.hostLabel(menu.reference.hostId)}
            archive={tree.archive}
            uncategorizedName={tree.uncategorizedName}
            categories={categories}
            theme={view.theme}
            moves={tree.moves}
            perform={tree.perform}
            close={() => setMenu(null)}
          />
        )
      )}
    </ScrollView>
  );
  return view.layout.platform === "web" ? (
    <DndContext
      sensors={sensors}
      collisionDetection={rowCollision}
      autoScroll={dragAutoScroll}
      onDragEnd={drop}
    >
      {list}
    </DndContext>
  ) : (
    list
  );
}
