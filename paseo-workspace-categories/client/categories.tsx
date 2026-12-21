import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  useSettings,
  useWorkspace,
  useWorkspaces,
  type Group,
  type PluginSidebarViewProps,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, ProjectIcon } from "@getpaseo/plugin/client/ui";
import { categorySettings, type Category } from "../shared/categories";
import { CategoryDialog, MoveDialog, type Edit } from "./dialogs";
import {
  collapseKey,
  displayIndicator,
  layoutSettings,
  projectBadge,
  projectQuery,
  relativeTime,
  sidebarMetrics,
  toggleCollapsed,
} from "./model";
import { ProjectBadge, sidebarColors, Status } from "./status";
import { useSidebarState } from "./use-sidebar-state";

interface Tree extends ReturnType<typeof useSidebarState> {
  view: PluginSidebarViewProps;
  colors: ReturnType<typeof sidebarColors>;
  metrics: ReturnType<typeof sidebarMetrics>;
  collapsed: Set<string>;
  toggle: (key: string) => Promise<boolean>;
  saving: boolean;
  move: (ref: WorkspaceRef) => void;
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

function WorkspaceRow({ reference, tree }: { reference: WorkspaceRef; tree: Tree }) {
  const workspace = useWorkspace(reference);
  const [hovered, setHovered] = useState(false);
  if (!workspace) return null;
  const { colors, metrics } = tree;
  const title = workspace.title ?? workspace.name;
  const indicator = displayIndicator(workspace, tree.reviewed);
  const label = indicator !== "done" && workspace.indicatorLabel;
  const time = workspace.statusEnteredAt;
  const selected = tree.selected === reference.key;
  return (
    <Pressable
      aria-selected={selected}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      hitSlop={{ top: 1, bottom: 1 }}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        ...row,
        minHeight: metrics.rowHeight,
        paddingVertical: metrics.rowPadding,
        marginBottom: metrics.itemGap,
        backgroundColor: selected || pressed ? colors.selected : hovered ? colors.hover : undefined,
      })}
      accessibilityLabel={label ? `${title}、${label}` : title}
      accessibilityHint="長押しでカテゴリを移動"
      onPress={() => tree.open(workspace)}
      onLongPress={() => tree.move(reference)}
    >
      <View style={[centered, { width: metrics.icon, height: metrics.titleLine }]}>
        <Status indicator={indicator} colors={colors} />
      </View>
      <View style={[horizontal, { flex: 1, minWidth: 0, gap: 8 }]}>
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            minWidth: 0,
            color: colors.foreground,
            fontSize: tree.view.theme.fontSize?.base ?? 14,
            lineHeight: metrics.titleLine,
            fontWeight: "400",
            opacity: hovered ? 1 : 0.76,
          }}
        >
          {title}
        </Text>
        {time && <Timestamp key={time} date={time} tree={tree} />}
      </View>
    </Pressable>
  );
}

function CollapsedBadge({
  group,
  tree,
  backdrop,
}: {
  group: Group<WorkspaceRef>;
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
  categoryId,
  tree,
}: {
  group: Group<WorkspaceRef>;
  categoryId: string | null;
  tree: Tree;
}) {
  const project = useWorkspace(group.items[0], (w) => ({
    ref: w.project,
    name: w.projectDisplayName,
  }));
  const [hovered, setHovered] = useState(false);
  if (!project) return null;
  const { colors, metrics } = tree;
  const key = collapseKey(categoryId, group.key);
  const expanded = !tree.collapsed.has(key);
  const name = project.name ?? "プロジェクトなし";
  const ref = project.ref;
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
        {ref && (hovered || metrics.touch) && (
          <View style={{ position: "absolute", right: chevronInset + metrics.chevron + 2 }}>
            <Action
              name="Plus"
              label={`${name}でワークスペースを作成`}
              tree={tree}
              onPress={() => tree.view.navigation.openProject(ref)}
            />
          </View>
        )}
      </View>
      {expanded &&
        group.items.map((ref) => <WorkspaceRow key={ref.key} reference={ref} tree={tree} />)}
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
  const { view, colors, metrics } = tree;
  const [hovered, setHovered] = useState(false);
  const id = category?.id ?? null;
  const name = category?.name ?? "未分類";
  const key = collapseKey(id);
  const expanded = !tree.collapsed.has(key);
  const projects = useWorkspaces(projectQuery(id, ids, tree.moves));
  const detail = {
    color: colors.foregroundMuted,
    fontSize: view.theme.fontSize?.sm ?? 12,
    lineHeight: metrics.textLine,
  };
  return (
    <View>
      <View
        style={[
          horizontal,
          {
            marginHorizontal: -8,
            paddingRight: metrics.touch ? 0 : 10,
            borderTopWidth: metrics.touch ? 0 : 1,
            borderTopColor: colors.border,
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
              { flexShrink: 1, color: hovered ? colors.foreground : colors.foregroundMuted },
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
        {category && (
          <>
            <Action
              name="Pencil"
              tree={tree}
              label={`${name}の名前を変更`}
              onPress={() => edit({ kind: "rename", category })}
            />
            <Action
              name="Trash2"
              tree={tree}
              label={`${name}を削除`}
              onPress={() => edit({ kind: "delete", category })}
            />
          </>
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
  const [edit, setEdit] = useState<Edit | null>(null);
  const [moving, setMoving] = useState<WorkspaceRef | null>(null);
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
    move: setMoving,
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
          ＋ でカテゴリを追加し、ワークスペースを長押しして移動できます。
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
      {moving && (
        <MoveDialog
          reference={moving}
          categories={categories}
          theme={view.theme}
          moves={tree.moves}
          previewMove={tree.previewMove}
          close={() => setMoving(null)}
        />
      )}
    </ScrollView>
  );
}
