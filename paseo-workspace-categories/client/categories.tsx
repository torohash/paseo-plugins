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
import { useRef, useState, type ReactNode, type Ref } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  useHosts,
  useActionHandler,
  useActionScope,
  useSettings,
  openExternalUrl,
  type PluginActionScope,
  type SettingsState,
  type PluginSidebarViewProps,
  type ProjectRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, ProjectIcon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { categorySettings, type Category } from "../shared/categories";
import {
  CategoryDialog,
  MoveDialog,
  ProjectDialog,
  DisplayDialog,
  ArchiveDialog,
  WorkspaceDialog,
  type Edit,
  type WorkspaceMenu,
} from "./dialogs";
import { deleteProject } from "./project-delete";
import {
  ArchiveWarningsError,
  assignProject,
  categoryIndex,
  type CategoryIndex,
  collapseKey,
  deleteCategory,
  type DropTarget,
  type Layout,
  orderForDrop,
  projectBadge,
  type RowData,
  sidebarMetrics,
  type SortableSlot,
  toggleCollapsed,
  workspaceHostLabel,
  workspaceTarget,
} from "./model";
import { ProjectBadge, StatusGroupIcon, sidebarColors } from "./status";
import {
  type RowGroup,
  type CategorySection,
  type Selection,
  selectRow,
  normalizeFolds,
  statusNames,
} from "./projection";
import { useHostDetails } from "./use-host-details";
import { Action, WorkspaceRow } from "./workspace-row";
import {
  useLayout,
  useProjection,
  useNavigationShortcuts,
  useSidebarState,
} from "./use-sidebar-state";
import {
  type MenuAnchor,
  hasCoarsePointer,
  rowFocus,
  useRowPress,
  contextMenu,
  rowCollision,
  RowMouseSensor,
} from "./web";

type ProjectMenu = { kind: "project" | "moveProject"; group: RowGroup; anchor?: MenuAnchor };

export type Drag = {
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
    project && drag.active?.data.current?.scope === `workspaces:${data.groupKey}`;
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

function SortableRows<T extends RowGroup | WorkspaceRef>({
  items,
  categoryId,
  group,
  tree,
  children,
}: {
  items: readonly T[];
  categoryId: string | null;
  group?: RowGroup;
  tree: Tree;
  children: (item: T, drag: Drag) => ReactNode;
}) {
  const projectKey = group?.key;
  const scope = group?.scope ?? "projects:" + (categoryId ?? "");
  const gap = projectKey ? tree.metrics.itemGap : tree.metrics.groupPadding;
  const rows = items;
  const keys = rows.map((item) => item.key);
  // The same project can appear in several categories due to overrides.
  const ids = keys.map((key) => JSON.stringify([scope, key]));
  return (
    <SortableContext
      items={ids}
      strategy={verticalListSortingStrategy}
      disabled={tree.saving || !!tree.selection || !!tree.editing}
    >
      {rows.map((item, i) => (
        <SortableRow
          key={item.key}
          id={ids[i]}
          data={{
            reference: "ref" in item ? item.ref : item,
            categoryId,
            groupKey: item.key,
            projects: "ref" in item ? item.projects : undefined,
            reorder:
              !group || group.scope === "pins" || (!!group.ref && tree.display.sort === "manual"),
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

export interface Tree extends ReturnType<typeof useSidebarState>, ReturnType<typeof useProjection> {
  view: PluginSidebarViewProps;
  colors: ReturnType<typeof sidebarColors>;
  metrics: ReturnType<typeof sidebarMetrics>;
  toggle: (key: string) => void;
  more: (key: string) => void;
  touch: boolean;
  dragged: React.RefObject<boolean>;
  indicators: Set<string>;
  archiving: Set<string>;
  details: ReturnType<typeof useHostDetails>;
  selection?: Selection;
  select: (key: string, range: boolean) => void;
  menuOpen: boolean;
  menuKey?: string;
  editing?: string;
  editTitle: (key: string | undefined) => void;
  reveal: (block: View) => void;
  hints: boolean;
  saving: boolean;
  uncategorizedName: string;
  index: CategoryIndex;
  showMenu: (menu: WorkspaceMenu | ProjectMenu) => void;
  archive: (refs: WorkspaceRef[], force?: boolean) => Promise<void>;
  removeCategory: (category: Category) => Promise<boolean>;
  hostLabel: (hostId: string) => string | null;
  navigate: (route: "new" | "settings/hosts") => void;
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

function LinkRow({
  label,
  hint,
  icon,
  press,
  tree,
}: {
  label: string;
  hint?: string;
  icon?: string;
  press: () => void;
  tree: Tree;
}) {
  const { colors, metrics } = tree;
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={hint ?? label}
      onPress={press}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={({ pressed }) => ({
        ...row,
        gap: 4,
        marginBottom: metrics.itemGap,
        minHeight: metrics.linkHeight,
        backgroundColor: pressed ? colors.selected : hover ? colors.hover : undefined,
      })}
    >
      {icon && <Icon name={icon} size={metrics.touch ? 14 : 12} color={colors.foregroundMuted} />}
      <Text
        style={{
          color: hover ? colors.foreground : colors.foregroundMuted,
          fontSize: tree.view.theme.fontSize?.sm ?? 12,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function Rows({ group, tree, id }: { group: RowGroup; tree: Tree; id: string | null }) {
  const hoisted = group.scope === "pins" || tree.display.group !== "project";
  return (
    <>
      {group.leading && <WorkspaceRow tree={tree} reference={group.leading} hoisted={hoisted} />}
      <SortableRows items={group.rows} categoryId={id} group={group} tree={tree}>
        {(ref, drag) => <WorkspaceRow reference={ref} drag={drag} tree={tree} hoisted={hoisted} />}
      </SortableRows>
      {group.hidden > 0 && (
        <LinkRow
          tree={tree}
          label={group.more ? "表示を減らす" : "さらに " + group.hidden + " 件表示"}
          press={() => tree.more(group.fold)}
        />
      )}
    </>
  );
}

function Project({
  group,
  drag,
  categoryId,
  tree,
}: {
  group: RowGroup;
  drag?: Drag;
  categoryId: string | null;
  tree: Tree;
}) {
  const [hovered, setHovered] = useState(false);
  const [focus, setFocus] = useState(false);
  const block = useRef<View>(null);
  const revealing = useRef(false);
  const { colors, metrics } = tree;
  const { name, ref, collapsed } = group;
  const web = tree.view.layout.platform === "web";
  const expanded = !collapsed;
  const unowned = group.key === "no-project";
  const canCreate = ref || unowned;
  const showCreateRow = expanded && ref && group.items.length === 0;
  const createLabel = name + "でワークスペースを作成";
  const badge =
    ref && collapsed ? projectBadge(group.items.map((w) => tree.statuses.get(w.key)!)) : null;
  const hover = hovered && !drag?.isDragging && !tree.menuOpen;
  const showActions = canCreate && (hover || tree.touch || focus);
  const press = useRowPress(tree.dragged, () => {
    revealing.current = collapsed;
    tree.toggle(group.fold);
  });
  const create = () => {
    if (ref) tree.view.navigation.openProject(ref);
    else tree.navigate("new");
  };
  const inline = metrics.touch && !!canCreate;
  const chevron = (
    <Icon
      name={expanded ? "ChevronDown" : "ChevronRight"}
      size={inline ? 14 : metrics.chevron}
      color={inline ? colors.quiet : colors.foregroundMuted}
    />
  );
  const menu = (anchor?: MenuAnchor) => tree.showMenu({ kind: "project", group, anchor });
  return (
    <View
      ref={block}
      collapsable={false}
      role="group"
      accessibilityLabel={name}
      onLayout={() => {
        if (revealing.current && expanded && block.current) {
          revealing.current = false;
          tree.reveal(block.current);
        }
      }}
      style={{ paddingBottom: metrics.groupPadding }}
    >
      <View
        {...rowFocus(setFocus)}
        onPointerEnter={(event) => setHovered(event.nativeEvent.pointerType !== "touch")}
        onPointerLeave={() => setHovered(false)}
        style={{ justifyContent: "center", marginBottom: metrics.itemGap }}
      >
        <View {...drag?.handle} {...(ref ? contextMenu(menu) : undefined)}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={name}
            accessibilityState={{ expanded }}
            aria-expanded={expanded}
            {...press}
            onLongPress={
              !web && ref ? () => tree.showMenu({ kind: "moveProject", group }) : undefined
            }
            style={({ pressed }) => ({
              ...row,
              minHeight: metrics.groupHeight,
              backgroundColor:
                drag?.isDragging || pressed ? colors.selected : hover ? colors.hover : undefined,
            })}
          >
            {({ pressed }) => (
              <>
                <View style={[centered, { height: metrics.titleLine, width: metrics.icon }]}>
                  {ref ? (
                    <View>
                      <ProjectIcon project={ref} displayName={name} size={metrics.icon} />
                      {badge && (
                        <ProjectBadge
                          indicator={badge}
                          colors={colors}
                          backdrop={
                            pressed ? colors.selected : hover ? colors.hover : colors.sidebar
                          }
                        />
                      )}
                    </View>
                  ) : unowned ? (
                    <Icon name="Folder" size={metrics.icon} color={colors.foregroundMuted} />
                  ) : (
                    <StatusGroupIcon
                      bucket={group.key as keyof typeof statusNames}
                      size={metrics.chevron}
                      colors={colors}
                    />
                  )}
                </View>
                <View
                  style={[
                    horizontal,
                    {
                      gap: 8,
                      flex: 1,
                      minWidth: 0,
                      marginRight: showActions ? metrics.actionSize * (ref ? 2 : 1) + 2 : 0,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      flexShrink: 1,
                      minWidth: 0,
                      color: colors.foregroundMuted,
                      lineHeight: metrics.textLine,
                      fontWeight: "500",
                      fontSize: metrics.groupFont,
                    }}
                  >
                    {name}
                  </Text>
                  {inline && chevron}
                </View>
                {!inline && <View style={{ marginRight: metrics.chevronMargin }}>{chevron}</View>}
              </>
            )}
          </Pressable>
        </View>
        {showActions && (
          <View
            style={{
              ...horizontal,
              position: "absolute",
              right: inline
                ? 14 - metrics.actionSize / 2
                : 14 + metrics.chevronMargin + metrics.chevron,
            }}
          >
            <Action
              name="Plus"
              label={showCreateRow ? name + "に新規ワークスペースを追加" : createLabel}
              tree={tree}
              onPress={create}
            />
            {ref && (
              <Action
                name="EllipsisVertical"
                label={
                  workspaceTarget(name, group.projects ? null : tree.hostLabel(ref.hostId)) +
                  "の操作"
                }
                tree={tree}
                onPress={menu}
              />
            )}
          </View>
        )}
      </View>
      {showCreateRow && (
        <LinkRow
          label="新規ワークスペース"
          hint={createLabel}
          icon="Plus"
          press={create}
          tree={tree}
        />
      )}
      <Rows group={group} tree={tree} id={categoryId} />
    </View>
  );
}

function SectionProjects({ tree, section }: { tree: Tree; section: CategorySection }) {
  const { id, groups } = section;
  const owned = groups.filter((g) => g.ref);
  return (
    <View style={{ paddingTop: tree.metrics.groupLead, paddingHorizontal: 8 }}>
      {groups.length === 0 && (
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
      {groups
        .filter((g) => !g.ref)
        .map((group) =>
          group.key === "all" ? (
            <Rows key={group.key} tree={tree} group={group} id={id} />
          ) : (
            <Project key={group.key} group={group} categoryId={id} tree={tree} />
          ),
        )}
      {owned.length > 0 && (
        <SortableRows items={owned} categoryId={id} tree={tree}>
          {(group, drag) => <Project tree={tree} categoryId={id} group={group} drag={drag} />}
        </SortableRows>
      )}
    </View>
  );
}

function Jump({
  index,
  tree,
  scope,
}: {
  index: number;
  tree: Tree;
  scope: PluginActionScope | null;
}) {
  useActionHandler(
    "jump." + (index + 1),
    () => {
      const target = tree.shortcuts[index];
      if (target) tree.open(target);
    },
    { scope },
  );
  return null;
}

function SectionTitle({
  tree,
  name,
  collapsed,
  onPress,
}: {
  tree: Tree;
  name: string;
  collapsed: boolean;
  onPress: () => void;
}) {
  const { colors, metrics } = tree;
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      aria-expanded={!collapsed}
      accessibilityState={{ expanded: !collapsed }}
      onPress={onPress}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={[
        horizontal,
        {
          paddingLeft: 8,
          flex: 1,
          gap: 8,
          paddingTop: metrics.sectionTop,
          paddingBottom: metrics.sectionBottom,
        },
      ]}
    >
      <Text
        style={{
          color: hover ? colors.foreground : colors.foregroundMuted,
          fontSize: tree.view.theme.fontSize?.sm ?? 12,
          lineHeight: metrics.textLine,
        }}
      >
        {name}
      </Text>
      {(hover || tree.touch || collapsed) && (
        <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} size={12} color={colors.quiet} />
      )}
    </Pressable>
  );
}

function Section({
  tree,
  category,
  section,
  edit,
}: {
  tree: Tree;
  category: Category | null;
  section: CategorySection;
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
  const expanded = !section.collapsed;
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
      {expanded ? (
        <SectionProjects tree={tree} section={section} />
      ) : (
        section.peek && (
          <View style={{ paddingHorizontal: 8 }}>
            <WorkspaceRow tree={tree} reference={section.peek} hoisted />
          </View>
        )
      )}
    </View>
  );
}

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
      aria-busy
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
  const device = useLayout();
  const { settings: layout } = device;
  const hosts = useHosts();
  const details = useHostDetails(hosts);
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

  function failure(summary: string, message: string, reload: () => void) {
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

  if (!device.values) return <Loading color={colors.selected} />;
  return (
    <Sidebar
      {...{
        view,
        host,
        layout: device.values,
        update: device.update,
        hosts,
        details,
        colors,
        metrics,
      }}
    >
      {host.saveError && failure("カテゴリを保存できませんでした", host.saveError, host.reload)}
      {layout.saveError &&
        failure("表示設定を保存できませんでした", layout.saveError, layout.reload)}
      {details.error &&
        failure("ワークスペースを読み込めませんでした", details.error, details.reload)}
    </Sidebar>
  );
}

type Warning = { ref: WorkspaceRef; name: string; messages: string[] };

function Sidebar({
  view,
  host,
  layout,
  update,
  hosts,
  details,
  colors,
  metrics,
  children,
}: {
  view: PluginSidebarViewProps;
  host: Extract<SettingsState<typeof categorySettings.schema>, { status: "ready" }>;
  layout: Layout;
  update: ReturnType<typeof useLayout>["update"];
  hosts: ReturnType<typeof useHosts>;
  details: Tree["details"];
  colors: Tree["colors"];
  metrics: Tree["metrics"];
  children: ReactNode;
}) {
  const { fontSize } = view.theme;
  const { categories } = host.values;
  const index = categoryIndex(host.values);
  const [pendingOrder, setPendingOrder] = useState<Layout["order"]>();
  const state = useSidebarState(view);
  const toast = useToast();
  const releaseTarget = useRef<DropTarget | undefined>(undefined);
  const sensors = useSensors(
    useSensor(RowMouseSensor, { activationConstraint: { distance: 6 }, releaseTarget }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
  );
  const [edit, setEdit] = useState<Edit | null>(null);
  const [adding, setAdding] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [menu, setMenu] = useState<WorkspaceMenu | ProjectMenu | null>(null);

  const [showDisplay, setShowDisplay] = useState(false);
  const [expanded, setExpanded] = useState(new Set<string>());
  const [editing, editTitle] = useState<string>();
  const [selection, setSelection] = useState<Selection>();
  const [warnings, setWarnings] = useState<Warning[]>([]);
  const [archiving, setArchiving] = useState(new Set<string>());
  const [indicators, setIndicators] = useState(new Set<string>());
  const dragged = useRef(false);
  const viewport = useRef<View>(null);
  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);
  const active = useRef(state.selected);
  active.current = state.selected;
  const list = useProjection(
    index,
    state,
    pendingOrder ? { ...layout, order: pendingOrder } : layout,
    expanded,
    hosts,
    details,
    view.active.workspace?.hostId,
  );
  const shownHosts = hosts.filter((h) => list.hosts.has(h.serverId));
  const select = (key: string, range: boolean) =>
    setSelection((current) => selectRow(current, key, range, list.visible));
  const touch = metrics.touch || hasCoarsePointer();
  const selected = list.workspaces.filter((w) => selection?.keys.has(w.key));
  const modal = !!(menu || edit || editing || adding || showDisplay || warnings.length);
  const nav = useNavigationShortcuts(state, list.shortcuts, !selection && !modal);
  const scope = useActionScope("selection", { active: !!selection && !modal });
  useActionHandler("cancel-selection", () => setSelection(undefined), { scope });
  useActionHandler(
    "archive-selection",
    () => {
      if (selected.length && !archiving.size) void archive(selected);
    },
    { scope },
  );
  function display(change: Partial<Tree["display"]>) {
    update((v) => ({ ...v, display: { ...list.display, ...v.display, ...change } }));
  }

  async function archive(refs: WorkspaceRef[], force = false) {
    setMenu(null);
    setWarnings([]);
    const confirm: Warning[] = [];
    const archived = new Set<string>();
    await Promise.all(
      refs.map(async (ref) => {
        const workspace = details.workspace(ref);
        const name = workspace?.name ?? ref.id;
        const markBusy = (current: Set<string>) => new Set(current).add(ref.key);
        const reset = (current: Set<string>) => {
          const next = new Set(current);
          next.delete(ref.key);
          return next;
        };
        setArchiving(markBusy);
        const timer = setTimeout(() => setIndicators(markBusy), 150);
        try {
          const result = await state.perform(ref, { kind: "archive", force });
          if (result && "archivedAt" in result && result.archivedAt) {
            archived.add(ref.key);
            if ("directoryLeftBehind" in result && result.directoryLeftBehind)
              toast.show(name + " のディレクトリは残っています");
            if (active.current === ref.key) {
              const project = list.allProjects
                .flatMap((g) => g.items)
                .find((p) => p.hostId === ref.hostId && p.id === workspace?.projectId);
              if (project) view.navigation.openProject(project);
              else await openExternalUrl("paseo://new");
            }
          }
        } catch (error) {
          if (error instanceof ArchiveWarningsError && !force)
            confirm.push({ ref, name, messages: error.warnings });
          else toast.error(error instanceof Error ? error.message : String(error));
        } finally {
          clearTimeout(timer);
          setArchiving(reset);
          setIndicators(reset);
        }
      }),
    );
    setWarnings(confirm);
    deselectArchived(archived);
  }

  function deselectArchived(archived: Set<string>) {
    setSelection((s) => {
      if (!s) return;
      const keys = new Set([...s.keys].filter((key) => !archived.has(key)));
      return keys.size ? { ...s, keys, base: undefined } : undefined;
    });
  }

  async function removeProject(project: ProjectRef, force: boolean) {
    const { hostId } = project;
    const result = await deleteProject(project, force);
    const rows = list.workspaces.filter((w) => w.hostId === hostId);
    if (result.removedWorkspaceIds?.length) {
      const removed = new Set(result.removedWorkspaceIds);
      const keys = new Set(rows.filter((w) => removed.has(w.id)).map((w) => w.key));
      deselectArchived(keys);
      // A late warning can follow a partial archive. Keep the compact sidebar open to confirm.
      if (!("blocked" in result) && active.current && keys.has(active.current))
        tree.navigate("new");
    }
    if ("blocked" in result) {
      const messages = result.blocked.flatMap(({ workspaceId, warnings }) => {
        const ref = rows.find((w) => w.id === workspaceId);
        const name = ref && details.workspace(ref)?.name;
        return warnings.map(
          ({ message, plugin }) =>
            `${name ?? workspaceId} — ${plugin ? plugin.name + " — " : ""}${message}`,
        );
      });
      if (result.removedWorkspaceIds?.length)
        messages.unshift(result.removedWorkspaceIds.length + " 件はすでにアーカイブされました。");
      return messages;
    }
  }
  const moveProject = async (refs: readonly ProjectRef[], id: string | null) => {
    const normalized = [...normalizeFolds(layout.collapsed, index, list.allProjects)];
    if (normalized.some((key, i) => key !== layout.collapsed[i]))
      update((v) => ({ ...v, collapsed: normalized }));
    return host.save(
      refs.reduce((values, ref) => assignProject(values, ref.key, id), host.values),
      host.revision,
    );
  };

  const drop = async ({ active, activatorEvent, collisions }: DragEndEvent) => {
    const source = active.data.current as SortableSlot;
    const target: DropTarget | undefined =
      activatorEvent.type === "mousedown" ? releaseTarget.current : collisions?.[0]?.data?.target;
    if (!source?.reference || !target) return;
    const { reference } = source;
    const next = orderForDrop(layout, source, target);
    if (next) setPendingOrder(next.order);
    try {
      if (target.kind === "category") {
        if (reference.kind === "project") {
          if (!(await moveProject(source.projects ?? [reference], target.id))) return;
        } else {
          await state.perform(reference, { kind: "move", id: target.id });
        }
      }
      // Only persist the new position after a successful category move.
      // Settings failures appear inline with a reload action for revision conflicts.
      if (next) update((v) => ({ ...v, order: next.order }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      if (next) setPendingOrder(undefined);
    }
  };

  const tree: Tree = {
    ...state,
    ...list,
    view,
    colors,
    metrics,
    index,
    details,
    dragged,
    editing,
    editTitle,
    archiving,
    indicators,
    touch,
    selection,
    select,
    archive,
    hints: nav.hints,
    showMenu: setMenu,
    menuOpen: modal,
    menuKey: menu && "reference" in menu ? menu.reference.key : undefined,
    hostLabel: (hostId) => workspaceHostLabel(shownHosts, hostId),
    navigate(route) {
      view.dismiss();
      void openExternalUrl("paseo://" + route).catch((e) => toast.error(String(e)));
    },
    async removeCategory(category) {
      return host.save(deleteCategory(host.values, category.id), host.revision);
    },
    uncategorizedName: host.values.uncategorizedName,
    saving: host.saving || !!pendingOrder,
    toggle(key) {
      update((v) => ({
        ...v,
        collapsed: toggleCollapsed([...normalizeFolds(v.collapsed, index, list.allProjects)], key),
      }));
    },
    more(key) {
      setExpanded((prev) => {
        const next = new Set(prev);
        if (!next.delete(key)) next.add(key);
        return next;
      });
    },
    reveal(block) {
      viewport.current?.measureInWindow((_x, top, _w, height) =>
        block.measureInWindow((_x, y, _w, h) => {
          const delta = Math.min(y - top, y + h - top - height);
          if (delta > 0) scroll.current?.scrollTo({ y: offset.current + delta, animated: true });
        }),
      );
    },
  };
  async function addCategory(name: string) {
    const trimmed = name.trim();
    if (!trimmed || host.saving) return;
    const id = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
    if (
      await host.save(
        { ...host.values, categories: [...categories, { id, name: trimmed }] },
        host.revision,
      )
    ) {
      setAdding(false);
      setDraftName("");
    }
  }

  const filtered = !!(
    list.display.hosts.length ||
    list.display.projects.length ||
    list.display.labelFilter.length
  );
  const disconnected =
    hosts.length > 0 && hosts.every((h) => h.status === "error" || h.status === "offline");
  const empty = !list.pinned.items.length && !list.sections.some((s) => s.groups.length);
  const close = () => setMenu(null);
  const group = menu && "group" in menu ? menu.group : undefined;
  const project = group?.ref;
  const workspace = menu && "reference" in menu ? details.workspace(menu.reference) : undefined;
  const content = (
    <View ref={viewport} style={{ flex: 1 }} collapsable={false}>
      <ScrollView
        ref={scroll}
        scrollEventThrottle={16}
        onScroll={(e) => (offset.current = e.nativeEvent.contentOffset.y)}
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 8 }}
      >
        {children}
        {!!list.pinned.items.length && (
          <View style={{ paddingBottom: metrics.groupPadding }}>
            <SectionTitle
              name="ピン留め"
              tree={tree}
              collapsed={list.pinned.collapsed}
              onPress={() => tree.toggle("pins")}
            />
            <Rows tree={tree} group={list.pinned} id={null} />
          </View>
        )}
        <View style={[horizontal, { paddingRight: touch ? 0 : 2 }]}>
          <SectionTitle
            name="ワークスペース"
            tree={tree}
            collapsed={list.folded}
            onPress={() => tree.toggle("workspaces")}
          />
          <Action
            name="SlidersHorizontal"
            label="表示設定"
            tree={tree}
            onPress={() => setShowDisplay(true)}
          />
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
              <Text style={{ color: colors.accentForeground, fontSize: fontSize?.sm ?? 12 }}>
                追加
              </Text>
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
              <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 }}>
                キャンセル
              </Text>
            </Pressable>
          </View>
        )}

        {list.folded ? (
          list.peek && <WorkspaceRow tree={tree} reference={list.peek} hoisted />
        ) : empty && details.loading && !details.error ? (
          <Loading color={colors.selected} />
        ) : (
          <>
            {empty && filtered && (
              <>
                <Text
                  style={{
                    color: colors.foregroundMuted,
                    fontSize: fontSize?.sm ?? 12,
                    padding: 8,
                  }}
                >
                  一致するワークスペースがありません
                </Text>
                <LinkRow
                  tree={tree}
                  label="フィルターをクリア"
                  press={() => display({ projects: [], hosts: [], labelFilter: [] })}
                />
              </>
            )}
            {empty &&
              !filtered &&
              !details.error &&
              (disconnected ? (
                <LinkRow
                  tree={tree}
                  label="ホストに接続できません。ホスト設定を開く"
                  icon="Server"
                  press={() => tree.navigate("settings/hosts")}
                />
              ) : (
                <LinkRow
                  tree={tree}
                  label="新規ワークスペース"
                  icon="Plus"
                  press={() => tree.navigate("new")}
                />
              ))}
            {(!empty || !filtered) &&
              list.sections.map((section, i) => (
                <Section
                  key={section.id ?? ""}
                  tree={tree}
                  section={section}
                  category={categories[i] ?? null}
                  edit={setEdit}
                />
              ))}
          </>
        )}
        <InsertionLine color={colors.accent} />
      </ScrollView>
    </View>
  );
  return (
    <>
      {Array.from({ length: 9 }, (_, index) => (
        <Jump key={index} index={index} tree={tree} scope={nav.scope} />
      ))}
      {view.layout.platform === "web" ? (
        <DndContext
          sensors={sensors}
          collisionDetection={rowCollision}
          autoScroll={dragAutoScroll}
          onDragStart={() => {
            dragged.current = true;
          }}
          onDragEnd={drop}
        >
          {content}
        </DndContext>
      ) : (
        content
      )}
      {selection && (
        <View
          style={[
            horizontal,
            { padding: 8, gap: 8, borderTopColor: colors.border, borderTopWidth: 1 },
          ]}
        >
          <Text style={{ flex: 1, color: colors.foreground, fontSize: metrics.groupFont }}>
            {selected.length} 件選択中
          </Text>
          {!!selected.length && !archiving.size && (
            <Action
              tree={tree}
              name="Archive"
              label="選択したワークスペースをアーカイブ"
              onPress={() => void archive(selected)}
            />
          )}
          <Action tree={tree} name="X" label="選択を終了" onPress={() => setSelection(undefined)} />
        </View>
      )}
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

      {showDisplay && (
        <DisplayDialog
          theme={view.theme}
          close={() => setShowDisplay(false)}
          display={list.display}
          update={display}
          hosts={hosts}
          projects={list.allProjects}
          labels={list.labels.map((l) => l.title!)}
        />
      )}
      {!!warnings.length && (
        <ArchiveDialog
          theme={view.theme}
          warnings={warnings}
          close={() => setWarnings([])}
          confirm={() =>
            archive(
              warnings.map((w) => w.ref),
              true,
            )
          }
        />
      )}
      {group &&
        project &&
        (menu?.kind === "project" ? (
          <ProjectDialog
            theme={view.theme}
            name={group.name}
            project={project}
            projects={group.projects}
            hostLabel={tree.hostLabel}
            anchor={menu.anchor}
            close={close}
            create={() => {
              close();
              view.navigation.openProject(project);
            }}
            move={() => setMenu({ kind: "moveProject", group })}
            remove={removeProject}
          />
        ) : (
          <MoveDialog
            theme={view.theme}
            target={workspaceTarget(group.name, tree.hostLabel(project.hostId))}
            categories={categories}
            current={index.projectCategory(project)}
            resetLabel={tree.uncategorizedName + "にする"}
            pending={host.saving}
            error={host.saveError}
            move={async (id) => {
              if (await moveProject(group.projects ?? [project], id)) close();
            }}
            close={close}
          />
        ))}
      {menu && "reference" in menu && (
        <WorkspaceDialog
          index={index}
          key={menu.reference.key}
          menu={menu}
          hostLabel={tree.hostLabel(menu.reference.hostId)}
          archive={archive}
          uncategorizedName={tree.uncategorizedName}
          categories={categories}
          theme={view.theme}
          moves={state.moves}
          perform={state.perform}
          close={close}
          branch={workspace?.gitRuntime?.currentBranch ?? workspace?.branch ?? null}
          labels={list.labels
            .filter((l) => l.items.some((w) => w.hostId === menu.reference.hostId))
            .map((l) => l.title!)}
          indicator={list.statuses.get(menu.reference.key)!}
          editInline={
            touch
              ? undefined
              : () => {
                  close();
                  editTitle(menu.reference.key);
                }
          }
          mark={(w) => {
            close();
            if (list.statuses.get(w.ref.key) === "done") state.markUnread(w);
            else state.markRead(w.ref.key);
          }}
          select={() => {
            close();
            select(menu.reference.key, false);
          }}
        />
      )}
    </>
  );
}
