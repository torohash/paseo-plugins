import {
  DndContext,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { useEffect, useRef, useState, type Ref } from "react";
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
import { Icon, ProjectIcon, useToast } from "@getpaseo/plugin/client/ui";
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
  layoutSettings,
  projectBadge,
  projectQuery,
  type ProjectGroup,
  sectionProjects,
  relativeTime,
  sidebarMetrics,
  toggleCollapsed,
  workspaceHostLabel,
  workspaceTarget,
} from "./model";
import { ProjectBadge, sidebarColors, Status } from "./status";
import { useSidebarState } from "./use-sidebar-state";
import { hasCoarsePointer, headerCollision, RowMouseSensor } from "./web";

type ProjectMenu = { kind: "project"; reference: ProjectRef; name: string };

function useRowDrag(reference: ProjectRef | WorkspaceRef | null, categoryId: string | null) {
  const { setNodeRef, setActivatorNodeRef, listeners, isDragging } = useDraggable({
    // Overrides can put the same project header in multiple sections.
    id: JSON.stringify([categoryId, reference?.kind, reference?.key]),
    data: { reference },
    disabled: !reference,
  });
  return {
    ref: setNodeRef as unknown as Ref<View>,
    handle: { ref: setActivatorNodeRef as unknown as Ref<View>, ...listeners },
    isDragging,
  };
}

interface Tree extends ReturnType<typeof useSidebarState> {
  view: PluginSidebarViewProps;
  colors: ReturnType<typeof sidebarColors>;
  metrics: ReturnType<typeof sidebarMetrics>;
  collapsed: Set<string>;
  toggle: (key: string) => Promise<boolean>;
  saving: boolean;
  uncategorizedName: string;
  index: CategoryIndex;
  showMenu: (menu: WorkspaceMenu | ProjectMenu) => void;
  archive: (reference: WorkspaceRef, force?: boolean) => Promise<void>;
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
  categoryId,
  tree,
}: {
  reference: WorkspaceRef;
  categoryId: string | null;
  tree: Tree;
}) {
  const workspace = useWorkspace(reference);
  const [hovered, setHovered] = useState(false);
  const drag = useRowDrag(reference, categoryId);
  const web = tree.view.layout.platform === "web";
  const touch = tree.metrics.touch || hasCoarsePointer();
  if (!workspace) return null;
  const { colors, metrics } = tree;
  const title = workspace.title ?? workspace.name;
  const indicator = workspace.indicator;
  const label = indicator !== "done" && workspace.indicatorLabel;
  const time = workspace.statusEnteredAt;
  const selected = tree.selected === reference.key;
  const showArchive = hovered && !touch;
  const hostLabel = tree.hostLabel(reference.hostId);
  const target = workspaceTarget(title, hostLabel);
  const rowStyle = (pressed: boolean) => ({
    ...row,
    opacity: drag.isDragging ? 0.5 : 1,
    minHeight: metrics.rowHeight,
    paddingVertical: metrics.rowPadding,
    paddingTop: metrics.rowPadding,
    paddingBottom: metrics.rowPadding,
    paddingRight: metrics.actionSize * (showArchive ? 2 : 1) + 8,
    backgroundColor: selected || pressed ? colors.selected : hovered ? colors.hover : undefined,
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
      ref={drag.ref}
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
          accessibilityHint={web ? "ドラッグでカテゴリを移動" : "長押しでカテゴリを移動"}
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
    groupBy: (w) => w.indicator,
  });
  const indicator = projectBadge(statuses.map((status) => status.key));
  return (
    indicator && <ProjectBadge indicator={indicator} colors={tree.colors} backdrop={backdrop} />
  );
}

function Project({
  group,
  categoryId,
  tree,
}: {
  group: ProjectGroup;
  categoryId: string | null;
  tree: Tree;
}) {
  const [hovered, setHovered] = useState(false);
  const { colors, metrics } = tree;
  const key = collapseKey(categoryId, group.key);
  const expanded = !tree.collapsed.has(key);
  const { name, ref } = group;
  const drag = useRowDrag(ref, categoryId);
  const web = tree.view.layout.platform === "web";
  const showCreateRow = expanded && group.items.length === 0;
  const createLabel = `${name}でワークスペースを作成`;
  const chevronInset = 12 + metrics.chevronMargin;
  return (
    <View style={{ paddingBottom: metrics.groupPadding }}>
      <View
        ref={drag.ref}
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
              opacity: drag.isDragging ? 0.5 : 1,
              minHeight: metrics.groupHeight,
              backgroundColor: pressed ? colors.selected : hovered ? colors.hover : undefined,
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
      {group.items
        .filter((ref) => expanded || ref.key === tree.selected)
        .map((ref) => (
          <WorkspaceRow key={ref.key} reference={ref} categoryId={categoryId} tree={tree} />
        ))}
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
  const { setNodeRef, isOver: targeted } = useDroppable({ id: id ?? "" });
  const key = collapseKey(id);
  const expanded = !tree.collapsed.has(key);
  const groups = useWorkspaces(projectQuery(id, tree.index, tree.moves));
  const projects = sectionProjects(tree.projects, groups, tree.index, id);
  const detail = {
    color: colors.foregroundMuted,
    fontSize: view.theme.fontSize?.sm ?? 12,
    lineHeight: metrics.textLine,
  };
  return (
    <View>
      <View
        ref={setNodeRef as unknown as Ref<View>}
        style={[
          horizontal,
          {
            marginHorizontal: -8,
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
            onPress={() => edit({ kind: "delete", category })}
          />
        )}
      </View>
      {expanded && (
        <View style={{ paddingTop: metrics.groupLead }}>
          {projects.length === 0 && (
            <Text style={[detail, { padding: 8, marginBottom: metrics.groupPadding }]}>
              ワークスペースがありません
            </Text>
          )}
          {projects.map((group) => (
            <Project key={group.key} tree={tree} categoryId={id} group={group} />
          ))}
        </View>
      )}
    </View>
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
  const state = useSidebarState(view);
  const hosts = useHosts();
  const toast = useToast();
  const projects = useProjects({ groupBy: (project) => project.displayName });
  const releaseTarget = useRef<UniqueIdentifier | undefined>(undefined);
  const sensors = useSensors(
    useSensor(RowMouseSensor, { activationConstraint: { distance: 6 }, releaseTarget }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
  );
  const [edit, setEdit] = useState<Edit | null>(null);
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
    return failure("折りたたみ状態を読み込めませんでした", layout.error, layout.reload);
  const { categories } = host.values;
  const index = categoryIndex(host.values);
  const moveProject = (ref: ProjectRef, id: string | null) =>
    host.save(assignProject(host.values, ref.key, id), host.revision);

  async function drop({ active, activatorEvent, over }: DragEndEvent) {
    const reference: ProjectRef | WorkspaceRef | undefined = active.data.current?.reference;
    const target = activatorEvent.type === "mousedown" ? releaseTarget.current : over?.id;
    if (!reference || typeof target !== "string") return;
    const id = target === "" ? null : target;
    // Settings failures appear inline with a reload action for revision conflicts.
    if (reference.kind === "project") return moveProject(reference, id);
    try {
      await state.perform(reference, { kind: "move", id });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }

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
    uncategorizedName: host.values.uncategorizedName,
    saving: layout.saving,
    collapsed: new Set(layout.values.collapsed),
    toggle(key) {
      const collapsed = toggleCollapsed(layout.values.collapsed, key);
      return layout.save({ collapsed }, layout.revision);
    },
  };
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
          onPress={() => setEdit({ kind: "add" })}
        />
      </View>
      {host.saveError &&
        !edit &&
        !menu &&
        failure("カテゴリを保存できませんでした", host.saveError, host.reload)}
      {layout.saveError &&
        failure("折りたたみ状態を保存できませんでした", layout.saveError, layout.reload)}
      {categories.length === 0 && (
        <Text style={[detail, { padding: 8 }]}>
          ＋ でカテゴリを追加し、プロジェクトやワークスペースを分類できます。
        </Text>
      )}
      {[...categories, null].map((category) => (
        <Section key={category?.id ?? ""} tree={tree} category={category} edit={setEdit} />
      ))}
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
      collisionDetection={headerCollision}
      autoScroll={dragAutoScroll}
      onDragEnd={drop}
    >
      {list}
    </DndContext>
  ) : (
    list
  );
}
