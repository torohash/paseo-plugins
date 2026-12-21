import { useEffect, useMemo, useRef, useState } from "react";
import { PanResponder, Pressable, ScrollView, Text, View } from "react-native";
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
import { CategoryDialog, WorkspaceDialog, type Edit, type WorkspaceMenu } from "./dialogs";
import {
  ArchiveWarningsError,
  collapseKey,
  layoutSettings,
  projectBadge,
  projectQuery,
  type ProjectGroup,
  sectionProjects,
  relativeTime,
  sidebarMetrics,
  toggleCollapsed,
  visibleProjects,
  workspaceHostLabel,
  workspaceTarget,
} from "./model";
import { ProjectBadge, sidebarColors, Status } from "./status";
import { useSidebarState } from "./use-sidebar-state";
import { bindDropTarget, hasCoarsePointer, hitTestDropTarget, type DropTargetHit } from "./web";

type Drag = { reference: WorkspaceRef; from: string | null; target?: string | null };

interface Tree extends ReturnType<typeof useSidebarState> {
  view: PluginSidebarViewProps;
  colors: ReturnType<typeof sidebarColors>;
  metrics: ReturnType<typeof sidebarMetrics>;
  collapsed: Set<string>;
  toggle: (key: string) => Promise<boolean>;
  saving: boolean;
  uncategorizedName: string;
  drag: Drag | null;
  setDrag: (drag: Drag | null) => void;
  showMenu: (menu: WorkspaceMenu) => void;
  archive: (reference: WorkspaceRef, force?: boolean) => Promise<void>;
  hostLabel: (hostId: string) => string | null;
  projects: readonly Group<ProjectRef>[];
  occupied: ReadonlySet<string>;
}

const centered = { alignItems: "center", justifyContent: "center" } as const;
const horizontal = { flexDirection: "row", alignItems: "center" } as const;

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
  const suppressPress = useRef(false);
  const treeRef = useRef(tree);
  treeRef.current = tree;
  const workspace = useWorkspace(reference);
  const [hovered, setHovered] = useState(false);
  const dragRef = useRef<{ started: boolean; active: DropTargetHit | null }>({
    started: false,
    active: null,
  });
  const web = tree.view.layout.platform === "web";
  const touch = tree.metrics.touch || hasCoarsePointer();
  const panResponder = useMemo(() => {
    const clear = () => {
      if (dragRef.current.active) dragRef.current.active.highlight(false);
      dragRef.current.active = null;
    };
    const finish = () => {
      clear();
      if (dragRef.current.started) {
        dragRef.current.started = false;
        treeRef.current.setDrag(null);
      }
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => treeRef.current.view.layout.platform === "web" && !touch,
      onMoveShouldSetPanResponder: () => false,
      onPanResponderGrant: () => {
        dragRef.current.started = false;
        dragRef.current.active = null;
      },
      onPanResponderMove: (event, gesture) => {
        if (!dragRef.current.started) {
          if (Math.hypot(gesture.dx, gesture.dy) < 6) return;
          dragRef.current.started = true;
          suppressPress.current = true;
          treeRef.current.setDrag({ reference, from: categoryId });
        }
        const x = event.nativeEvent.pageX ?? gesture.moveX;
        const y = event.nativeEvent.pageY ?? gesture.moveY;
        const hit = hitTestDropTarget(x, y);
        if (hit?.node !== dragRef.current.active?.node) {
          clear();
          dragRef.current.active = hit;
          if (hit) hit.highlight(true);
        }
      },
      onPanResponderRelease: (event, gesture) => {
        const started = dragRef.current.started;
        if (!started) {
          if (workspace) treeRef.current.open(workspace);
          return;
        }
        const x = event.nativeEvent.pageX ?? gesture.moveX;
        const y = event.nativeEvent.pageY ?? gesture.moveY;
        const hit = hitTestDropTarget(x, y);
        finish();
        if (hit) hit.drop();
      },
      onPanResponderTerminate: finish,
      onPanResponderTerminationRequest: () => false,
    });
  }, [reference, categoryId, workspace, touch]);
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
  const usePressable = !web || touch;
  const rowStyle = (pressed = false) => ({
    ...row,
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
      onPointerEnter={(event) => setHovered(event.nativeEvent.pointerType !== "touch")}
      onPointerLeave={() => setHovered(false)}
      style={{ justifyContent: "center", marginBottom: metrics.itemGap }}
    >
      {!usePressable ? (
        <View
          {...panResponder.panHandlers}
          aria-selected={selected}
          accessibilityRole="button"
          accessibilityState={{ selected }}
          accessibilityLabel={label ? `${target}、${label}` : target}
          accessibilityHint="ドラッグでカテゴリを移動"
          style={rowStyle()}
        >
          {content}
        </View>
      ) : (
        <Pressable
          aria-selected={selected}
          accessibilityRole="button"
          accessibilityState={{ selected }}
          hitSlop={{ top: 1, bottom: 1 }}
          style={({ pressed }) => rowStyle(pressed)}
          accessibilityLabel={label ? `${target}、${label}` : target}
          accessibilityHint="長押しでカテゴリを移動"
          onPointerDown={() => {
            suppressPress.current = false;
          }}
          onPress={() => {
            if (!suppressPress.current) tree.open(workspace);
          }}
          onLongPress={() => {
            suppressPress.current = true;
            tree.showMenu({ reference, kind: "move" });
          }}
          onTouchEnd={(event) => {
            if (suppressPress.current) {
              event.preventDefault();
              suppressPress.current = false;
            }
          }}
        >
          {content}
        </Pressable>
      )}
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
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={name}
          accessibilityState={{ expanded }}
          aria-expanded={expanded}
          onPress={() => tree.toggle(key)}
          disabled={tree.saving}
          style={({ pressed }) => ({
            ...row,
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
  ids,
  edit,
}: {
  tree: Tree;
  category: Category | null;
  ids: Set<string>;
  edit: (edit: Edit) => void;
}) {
  const { view, colors, metrics, drag } = tree;
  const toast = useToast();
  const [hovered, setHovered] = useState(false);
  const id = category?.id ?? null;
  const name = category?.name ?? tree.uncategorizedName;
  const targeted = drag?.target === id;
  const key = collapseKey(id);
  const expanded = !tree.collapsed.has(key);
  const groups = useWorkspaces(projectQuery(id, ids, tree.moves));
  const projects = sectionProjects(tree.projects, groups, tree.occupied, id);
  const detail = {
    color: colors.foregroundMuted,
    fontSize: view.theme.fontSize?.sm ?? 12,
    lineHeight: metrics.textLine,
  };
  function highlight(active: boolean) {
    if (drag && active !== targeted) tree.setDrag({ ...drag, target: active ? id : undefined });
  }
  async function drop() {
    if (!drag) return;
    tree.setDrag(null);
    try {
      await tree.perform(drag.reference, { kind: "move", id });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }
  return (
    <View>
      <View
        ref={(node) =>
          bindDropTarget(view.layout.platform, node, !!drag && drag.from !== id, highlight, drop)
        }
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
  const occupied = useWorkspaces(visibleProjects);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [menu, setMenu] = useState<WorkspaceMenu | null>(null);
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
  const ids = new Set(categories.map((c) => c.id));
  const tree: Tree = {
    ...state,
    view,
    colors,
    metrics,
    drag,
    setDrag,
    showMenu: setMenu,
    projects,
    occupied: new Set(occupied.map((group) => group.key)),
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
  return (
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
      {layout.saveError &&
        failure("折りたたみ状態を保存できませんでした", layout.saveError, layout.reload)}
      {categories.length === 0 && (
        <Text style={[detail, { padding: 8 }]}>
          ＋ でカテゴリを追加し、ワークスペースの ⋮ から「カテゴリへ移動」を選べます。
        </Text>
      )}
      {[...categories, null].map((category) => (
        <Section
          key={category?.id ?? ""}
          tree={tree}
          category={category}
          ids={ids}
          edit={setEdit}
        />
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
      {menu && (
        <WorkspaceDialog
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
      )}
    </ScrollView>
  );
}
