import { useEffect, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View, type PressableProps } from "react-native";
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
import { collapseKey, layoutSettings, projectQuery, relativeTime, toggleCollapsed } from "./model";

type ViewProps = PluginSidebarViewProps;

function Row({
  view,
  indent = 8,
  children,
  ...props
}: PressableProps & {
  view: ViewProps;
  indent?: number;
  children: ReactNode;
}) {
  const [hovered, setHovered] = useState(false);
  const { colors } = view.theme;
  return (
    <Pressable
      {...props}
      aria-expanded={props.accessibilityState?.expanded}
      aria-selected={props.accessibilityState?.selected}
      accessibilityRole="button"
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 7,
        borderRadius: 8,
        minHeight: view.layout.compact ? 44 : 32,
        paddingLeft: indent,
        paddingRight: 10,
        marginHorizontal: 4,
        flexShrink: 1,
        backgroundColor:
          pressed || props.accessibilityState?.selected
            ? colors.surface2
            : hovered
              ? colors.surface1
              : undefined,
      })}
    >
      {children}
    </Pressable>
  );
}

interface TreeProps {
  view: ViewProps;
  collapsed: Set<string>;
  toggle: (key: string) => Promise<boolean>;
  saving: boolean;
  move: (ref: WorkspaceRef) => void;
  now: number;
}

function WorkspaceRow({
  reference,
  view,
  move,
  now,
}: Pick<TreeProps, "view" | "move" | "now"> & {
  reference: WorkspaceRef;
}) {
  const workspace = useWorkspace(reference, (w) => ({
    title: w.title ?? w.name,
    indicator: w.indicator,
    label: w.indicatorLabel,
    time: w.statusEnteredAt ?? w.lastPromptAt ?? w.createdAt,
  }));
  if (!workspace) return null;
  const { colors, fontSize } = view.theme;
  const { title, indicator, label, time } = workspace;
  const color = {
    running: colors.accent,
    failed: colors.statusDanger,
    needs_input: colors.statusWarning,
    waiting: colors.accent,
    attention: colors.statusSuccess,
    done: colors.statusSuccess,
  }[indicator];
  const selected = view.active.workspace?.key === reference.key;
  return (
    <Row
      view={view}
      indent={28}
      accessibilityState={{ selected }}
      accessibilityLabel={label ? `${title}、${label}` : title}
      accessibilityHint="長押しでカテゴリを移動"
      onPress={() => view.navigation.openWorkspace(reference)}
      onLongPress={() => move(reference)}
    >
      <View style={{ width: 12, height: 12, alignItems: "center", justifyContent: "center" }}>
        {indicator === "running" ? (
          <View
            style={{
              width: 12,
              height: 12,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: colors.accent,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent }} />
          </View>
        ) : indicator === "waiting" ? (
          <View
            style={{
              width: 11,
              height: 11,
              borderRadius: 6,
              borderWidth: 1.5,
              borderColor: colors.accent,
            }}
          />
        ) : (
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: color,
              opacity: indicator === "done" ? 0.85 : 1,
            }}
          />
        )}
      </View>
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          color: colors.foreground,
          fontSize: fontSize?.base ?? 13,
          lineHeight: 17,
          fontWeight: selected ? "500" : "400",
        }}
      >
        {title}
      </Text>
      {time && (
        <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 11 }}>
          {relativeTime(time, now)}
        </Text>
      )}
    </Row>
  );
}

function Project({
  group,
  categoryId,
  tree,
}: {
  group: Group<WorkspaceRef>;
  categoryId: string | null;
  tree: TreeProps;
}) {
  const project = useWorkspace(group.items[0], (w) => ({ ref: w.project, name: w.projectDisplayName }));
  if (!project) return null;
  const { view, collapsed, toggle, saving } = tree;
  const { colors, fontSize } = view.theme;
  const key = collapseKey(categoryId, group.key);
  const expanded = !collapsed.has(key);
  const name = project.name ?? "プロジェクトなし";
  return (
    <View>
      <Row
        view={view}
        indent={10}
        accessibilityLabel={name}
        accessibilityState={{ expanded }}
        onPress={() => toggle(key)}
        disabled={saving}
      >
        {project.ref ? (
          <ProjectIcon project={project.ref} displayName={name} size={18} />
        ) : (
          <Icon name="Folder" size={18} color={colors.foregroundMuted} />
        )}
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            color: colors.foreground,
            fontWeight: "500",
            fontSize: fontSize?.base ?? 13,
            lineHeight: 17,
          }}
        >
          {name}
        </Text>
        <Icon
          name={expanded ? "ChevronDown" : "ChevronRight"}
          size={14}
          color={colors.foregroundMuted}
        />
      </Row>
      {expanded &&
        group.items.map((ref) => (
          <WorkspaceRow key={ref.key} reference={ref} view={view} move={tree.move} now={tree.now} />
        ))}
    </View>
  );
}

function Section({
  tree,
  category,
  ids,
  edit,
}: {
  tree: TreeProps;
  category: Category | null;
  ids: Set<string>;
  edit: (edit: Edit) => void;
}) {
  const { view, collapsed, toggle, saving } = tree;
  const { colors, fontSize } = view.theme;
  const id = category?.id ?? null;
  const name = category?.name ?? "未分類";
  const key = collapseKey(id);
  const expanded = !collapsed.has(key);
  const projects = useWorkspaces(projectQuery(id, ids));
  const detail = { color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 };
  return (
    <View style={{ marginTop: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1 }}>
          <Row
            view={view}
            indent={10}
            accessibilityLabel={name}
            accessibilityState={{ expanded }}
            onPress={() => toggle(key)}
            disabled={saving}
          >
            <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={14} color={detail.color} />
            <Text numberOfLines={1} style={{ ...detail, fontSize: fontSize?.base ?? 13, lineHeight: 17, fontWeight: "600", flex: 1 }}>
              {name}
            </Text>
          </Row>
        </View>
        {category && (
          <>
            <Row
              view={view}
              accessibilityLabel={`${name}の名前を変更`}
              onPress={() => edit({ kind: "rename", category })}
            >
              <Icon name="Pencil" size={14} color={detail.color} />
            </Row>
            <Row
              view={view}
              accessibilityLabel={`${name}を削除`}
              onPress={() => edit({ kind: "delete", category })}
            >
              <Icon name="Trash2" size={14} color={detail.color} />
            </Row>
          </>
        )}
      </View>
      {expanded && projects.length === 0 && (
        <Text style={{ ...detail, paddingLeft: 29, paddingVertical: 6 }}>
          ワークスペースがありません
        </Text>
      )}
      {expanded &&
        projects.map((group) => <Project key={group.key} tree={tree} categoryId={id} group={group} />)}
    </View>
  );
}

export function Categories(view: ViewProps) {
  const host = useSettings(categorySettings);
  const layout = useSettings(layoutSettings);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [moving, setMoving] = useState<WorkspaceRef | null>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const { colors, fontSize } = view.theme;
  const detail = { color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 };
  if (host.status === "loading" || layout.status === "loading") {
    return <Text style={{ ...detail, padding: 12 }}>読み込み中…</Text>;
  }
  function failure(summary: string, message: string, reload: () => Promise<void>) {
    return (
      <View style={{ padding: 12, gap: 4 }}>
        <Text accessibilityRole="alert" style={{ ...detail, color: colors.statusDanger }}>
          {summary}
        </Text>
        <Text style={detail}>{message}</Text>
        <Row view={view} onPress={reload} accessibilityLabel="再読み込み">
          <Icon name="RefreshCw" color={colors.accent} size={16} />
          <Text style={{ ...detail, color: colors.accent }}>再読み込み</Text>
        </Row>
      </View>
    );
  }
  if (host.status !== "ready")
    return failure("カテゴリを読み込めませんでした", host.error, host.reload);
  if (layout.status !== "ready")
    return failure("折りたたみ状態を読み込めませんでした", layout.error, layout.reload);
  const { categories } = host.values;
  const ids = new Set(categories.map((c) => c.id));
  const tree: TreeProps = {
    view,
    now,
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
      style={{ flex: 1, backgroundColor: colors.surface0 }}
      contentContainerStyle={{ paddingHorizontal: 5, paddingBottom: 16 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 12, paddingTop: 4, paddingBottom: 2 }}>
        <Text accessibilityRole="header" style={{ ...detail, flex: 1, fontWeight: "600" }}>
          カテゴリ
        </Text>
        <Row view={view} accessibilityLabel="カテゴリを追加" onPress={() => setEdit({ kind: "add" })}>
          <Icon name="Plus" size={18} color={colors.foregroundMuted} />
        </Row>
      </View>
      {layout.saveError &&
        failure("折りたたみ状態を保存できませんでした", layout.saveError, layout.reload)}
      {categories.length === 0 && (
        <Text style={{ ...detail, paddingHorizontal: 12, paddingVertical: 8, lineHeight: 16 }}>
          ＋ でカテゴリを追加し、ワークスペースを長押しして移動できます。
        </Text>
      )}
      {[...categories, null].map((category) => (
        <Section key={category?.id ?? ""} tree={tree} category={category} ids={ids} edit={setEdit} />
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
          close={() => setMoving(null)}
        />
      )}
    </ScrollView>
  );
}
