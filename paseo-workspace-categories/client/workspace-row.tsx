import { useEffect, useRef, useState } from "react";
import { useWindowDimensions, ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  openExternalUrl,
  useHosts,
  useActionScope,
  useActionHandler,
  useWorkspace,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { copyText, Icon, ProjectIcon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import { relativeTime, workspaceTarget } from "./model";
import { statusNames } from "./projection";
import { ProjectBadge, Status } from "./status";
import {
  hoverCard,
  watchCardDismiss,
  rowFocus,
  contextMenu,
  useRowPress,
  type MenuAnchor,
} from "./web";
import type { Tree, Drag } from "./categories";

const centered = { alignItems: "center", justifyContent: "center" } as const;
const horizontal = { flexDirection: "row", alignItems: "center" } as const;

export function Action({
  name,
  label,
  tree,
  onPress,
  size = tree.metrics.actionSize,
}: {
  name: string;
  size?: number;
  label: string;
  tree: Tree;
  onPress: (anchor?: MenuAnchor) => void;
}) {
  const { colors, metrics } = tree;
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      hitSlop={size === 18 ? 4 : undefined}
      accessibilityRole="button"
      accessibilityLabel={label}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={({ nativeEvent }) =>
        onPress(
          tree.touch || !nativeEvent.pageX
            ? undefined
            : { x: nativeEvent.pageX, y: nativeEvent.pageY },
        )
      }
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
        size={metrics.touch ? 18 : size === 18 ? 14 : 15}
        color={hovered ? colors.foreground : colors.foregroundMuted}
      />
    </Pressable>
  );
}

function Timestamp({ date, tree }: { date: string; tree: Tree }) {
  const [label, setLabel] = useState(() => relativeTime(date, Date.now()));
  useEffect(() => {
    if (Date.now() - Date.parse(date) >= 7 * 86400000) return;
    const timer = setInterval(
      () => setLabel(relativeTime(date, Date.now())),
      Date.now() - Date.parse(date) < 3600000 ? 60000 : 3600000,
    );
    return () => clearInterval(timer);
  }, [date]);
  return (
    <Text
      testID="sidebar-workspace-timestamp"
      numberOfLines={1}
      style={{
        color: tree.colors.quiet,
        fontSize: tree.view.theme.fontSize?.sm ?? 12,
        height: 20,
        lineHeight: 20,
        flexShrink: 0,
      }}
    >
      {label}
    </Text>
  );
}

function TitleEditor({ tree, workspace }: { tree: Tree; workspace: PluginWorkspaceSnapshot }) {
  const original = workspace.title ?? workspace.name;
  const [value, setValue] = useState(original);
  const input = useRef<React.ElementRef<typeof TextInput>>(null);
  const settled = useRef(false);
  const toast = useToast();
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  async function commit(cancel = false) {
    if (settled.current) return;
    settled.current = true;
    const title = value.trim();
    try {
      if (!cancel && title && title !== original)
        await tree.perform(workspace.ref, { kind: "rename", title });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      tree.editTitle(undefined);
    }
  }
  return (
    <TextInput
      ref={input}
      selectTextOnFocus
      accessibilityLabel="ワークスペース名"
      autoCapitalize="none"
      autoCorrect={false}
      value={value}
      onChangeText={setValue}
      onBlur={() => void commit()}
      onSubmitEditing={() => void commit()}
      onKeyPress={(event) => {
        if (event.nativeEvent.key === "Escape") void commit(true);
      }}
      style={{
        flex: 1,
        padding: 0,
        height: tree.metrics.titleLine,
        color: tree.colors.foreground,
        fontSize: tree.view.theme.fontSize?.base ?? 14,
      }}
    />
  );
}

function workspaceFacts(tree: Tree, w: PluginWorkspaceSnapshot) {
  const info = tree.details.workspace(w.ref);
  const raw =
    info?.gitRuntime?.currentBranch === undefined
      ? (w.branch ?? info?.branch)
      : info.gitRuntime.currentBranch;
  const branch = raw?.trim() && raw.trim() !== "HEAD" ? raw.trim() : null;
  const pr = info?.githubRuntime?.pullRequest;
  const services = info?.scripts.filter(
    (s) => (s.type ?? "service") === "service" && s.lifecycle === "running",
  );
  const service =
    !tree.view.layout.compact && services?.length
      ? (services.find((s) => s.health === "unhealthy") ?? services[0])
      : null;
  const checks = pr?.checks?.length ? pr.checks : undefined;
  const check = checks
    ? checks.some((c) => c.status === "failure")
      ? "failure"
      : checks.some((c) => c.status === "pending")
        ? "pending"
        : "success"
    : pr?.checksStatus;
  return { info, branch, pr, service, check };
}

function WorkspaceCard({
  tree,
  workspace,
  anchor,
}: {
  tree: Tree;
  workspace: PluginWorkspaceSnapshot;
  anchor: React.RefObject<View | null>;
}) {
  const { colors, view } = tree;
  const hosts = useHosts();
  const { height, width } = useWindowDimensions();
  const [position, show] = useState<MenuAnchor>();
  const [cardHeight, setHeight] = useState(0);
  const scope = useActionScope("hover", { active: !!position });
  useActionHandler("dismiss-card", () => show(undefined), { scope });
  const toast = useToast();
  useEffect(() => {
    let closed = false;
    const timer = setTimeout(
      () =>
        anchor.current?.measureInWindow((x, y, w) => {
          if (!closed) show({ x: x + w, y });
        }),
      600,
    );
    const stop = watchCardDismiss(() => {
      closed = true;
      show(undefined);
    });
    return () => {
      closed = true;
      clearTimeout(timer);
      stop?.();
    };
  }, [anchor]);
  if (!position) return null;
  const { branch, pr, info } = workspaceFacts(tree, workspace);
  const host = hosts.find((h) => h.serverId === workspace.hostId);
  const diff = workspace.diffStat;
  const text = { color: colors.foregroundMuted, fontSize: view.theme.fontSize?.sm ?? 12 };
  async function copy(value: string) {
    try {
      await copyText(value);
      toast.show("コピーしました");
    } catch (error) {
      toast.error(String(error));
    }
  }
  function fact(icon: string, value: string, label?: string, copyValue = value) {
    return (
      <View style={[horizontal, { gap: 8 }]}>
        <Icon name={icon} color={colors.foregroundMuted} size={14} />
        <Text style={[text, { flex: 1, minWidth: 0 }]} numberOfLines={1}>
          {value}
        </Text>
        {label && (
          <Action tree={tree} name="Copy" label={label} onPress={() => void copy(copyValue)} />
        )}
      </View>
    );
  }
  const link = (url: string) => openExternalUrl(url).catch((e) => toast.error(String(e)));
  return hoverCard(
    <View
      role="menu"
      accessibilityLabel={workspace.name + "の詳細"}
      testID="workspace-hover-card"
      onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
      style={{
        position: "absolute",
        left: Math.min(position.x, width - 268),
        top: Math.max(8, Math.min(position.y, height - cardHeight - 8)),
        width: 260,
        backgroundColor: colors.surface1,
        borderColor: colors.border,
        borderWidth: 1,
        borderRadius: 10,
        padding: 12,
        gap: 8,
        boxShadow: "0 4px 18px " + colors.border,
        zIndex: 1000,
      }}
    >
      <Text
        style={{
          color: colors.foreground,
          fontSize: view.theme.fontSize?.base ?? 14,
          fontWeight: "500",
        }}
      >
        {workspace.name}
      </Text>
      {diff &&
        !!(diff.additions || diff.deletions) &&
        fact("FileDiff", "+" + diff.additions + "  −" + diff.deletions)}
      {host && fact("Server", host.label)}
      {branch && fact("GitBranch", branch, "ブランチ名をコピー")}
      {fact(
        "Folder",
        info?.worktreeSlug ?? workspace.directory,
        "パスをコピー",
        workspace.directory,
      )}
      {pr && (
        <Pressable accessibilityRole="link" onPress={() => void link(pr.url)}>
          <Text numberOfLines={2} style={{ ...text, color: colors.accent }}>
            {pr.number ? "#" + pr.number + " " : ""}
            {pr.title}
          </Text>
        </Pressable>
      )}
      {pr?.checks?.map((check, i) => (
        <Pressable
          key={i}
          disabled={!check.url}
          accessibilityRole={check.url ? "link" : "text"}
          onPress={() => check.url && link(check.url)}
        >
          <Text numberOfLines={1} style={text}>
            {
              { success: "✓", failure: "×", pending: "◔", cancelled: "−", skipped: "−" }[
                check.status
              ]
            }{" "}
            {check.name}
          </Text>
        </Pressable>
      ))}
      {info?.scripts
        .filter((s) => s.lifecycle === "running")
        .map((script, i) => (
          <Text key={i} style={text}>
            ● {script.scriptName}
          </Text>
        ))}
    </View>,
  );
}

export function WorkspaceRow({
  reference,
  drag,
  tree,
  hoisted = false,
}: {
  reference: WorkspaceRef;
  drag?: Drag;
  tree: Tree;
  hoisted?: boolean;
}) {
  const w = useWorkspace(reference);
  const [hovered, setHovered] = useState(false);
  const [focus, setFocus] = useState(false);
  const anchor = useRef<View>(null);
  const { metrics, colors, display, touch, selection } = tree;
  const web = tree.view.layout.platform === "web";
  const editing = tree.editing === reference.key;
  const selected = tree.selected === reference.key;
  const busy = tree.archiving.has(reference.key) || !!w?.archivingAt;
  const pending = tree.indicators.has(reference.key) || !!w?.archivingAt;
  const checked = !!selection?.keys.has(reference.key);
  const showHover = hovered && !drag?.isDragging && !editing && !tree.menuOpen;
  const shortcut =
    tree.hints && !selection
      ? tree.shortcuts.slice(0, 9).findIndex((item) => item.key === reference.key) + 1
      : 0;
  const menu = (anchor?: MenuAnchor) => tree.showMenu({ reference, kind: "menu", anchor });
  const press = useRowPress(tree.dragged, (event) => {
    const { shiftKey, ctrlKey, metaKey } = event.nativeEvent as {
      shiftKey?: boolean;
      ctrlKey?: boolean;
      metaKey?: boolean;
    };
    if (selection || (shiftKey && !ctrlKey && !metaKey)) tree.select(reference.key, !!shiftKey);
    else tree.open(reference);
  });
  const checkbox = useActionScope("checkbox", { active: web && !!selection && focus && !busy });
  useActionHandler("toggle-row", () => tree.select(reference.key, false), { scope: checkbox });
  const canPreview = showHover && !touch && !selection && !busy;
  if (!w) return null;
  const { branch, info, service, pr, check } = workspaceFacts(tree, w);
  const title = display.title === "branch" && branch ? branch : w.name;
  const indicator = tree.statuses.get(reference.key) ?? w.indicator;
  const status =
    indicator !== "done" && (indicator === w.indicator ? w.indicatorLabel : statusNames[indicator]);
  const host = tree.hostLabel(reference.hostId);
  const target = workspaceTarget(w.name, host);
  const icon = hoisted && w.project;
  const text = {
    color: colors.foregroundMuted,
    fontSize: tree.view.theme.fontSize?.sm ?? 12,
    lineHeight: metrics.textLine,
  };
  const meta: React.ReactNode[] = [];
  function fact(icon: string, name: string, color = colors.foregroundMuted) {
    meta.push(
      <View key={icon} style={[horizontal, { gap: 4, flexShrink: 1, minWidth: 0 }]}>
        <Icon name={icon} size={12} color={color} />
        {!!name && (
          <Text numberOfLines={1} style={[text, { flexShrink: 1 }]}>
            {name}
          </Text>
        )}
      </View>,
    );
  }
  function chip(key: string, value: string) {
    meta.push(
      <Text
        key={key}
        numberOfLines={1}
        style={[
          text,
          {
            flexShrink: 1,
            paddingHorizontal: 4,
            borderRadius: 4,
            backgroundColor: colors.surface2,
          },
        ]}
      >
        {value}
      </Text>,
    );
  }
  if (display.branch && branch) fact("GitBranch", branch);
  if (display.project && icon && w.projectDisplayName) fact("Folder", w.projectDisplayName);
  if (display.host && host) chip("host", host);
  if (display.changeRequest && pr)
    fact(pr.isMerged ? "GitMerge" : "GitPullRequest", pr.number ? "#" + pr.number : pr.title);
  if (display.checks !== "none" && check && check !== "none") {
    const progress = pr?.checks?.length
      ? pr.checks.filter((c) => c.status !== "pending").length + "/" + pr.checks.length
      : "実行中";
    const summary = {
      success: ["CircleCheck", "成功", colors.attention],
      failure: ["CircleX", "失敗", colors.failed],
      pending: ["Clock", progress, colors.running],
    }[check];
    fact(summary[0], display.checks === "icon" ? "" : summary[1], summary[2]);
  }
  if (display.services && service)
    fact(
      "Radio",
      service.scriptName,
      service.health === "unhealthy" ? colors.failed : colors.attention,
    );
  if (display.labels) for (const label of w.labels) chip("label:" + label, label);
  const label = [
    icon && w.projectDisplayName,
    workspaceTarget(title, host),
    pr?.number && "#" + pr.number,
    service && service.scriptName + (service.health === "unhealthy" ? " 異常" : " 稼働中"),
    status,
  ]
    .filter(Boolean)
    .join("、");
  const showActions =
    !busy &&
    !editing &&
    !selection &&
    !shortcut &&
    (showHover || touch || focus || tree.menuKey === reference.key);
  const lit = selection ? checked : selected;
  const fill =
    lit || drag?.isDragging ? colors.selected : showHover ? colors.hover : colors.sidebar;
  const diff = w.diffStat;
  const showTrailing = !touch || selection;
  return (
    <View
      ref={anchor}
      collapsable={false}
      {...rowFocus(setFocus, !!selection)}
      onPointerEnter={(e) => setHovered(e.nativeEvent.pointerType !== "touch")}
      onPointerLeave={() => setHovered(false)}
      style={{ justifyContent: "center", marginBottom: metrics.itemGap }}
    >
      <View
        {...(!editing && !selection && !busy ? drag?.handle : undefined)}
        {...(!editing && !selection && !busy ? contextMenu(menu) : undefined)}
      >
        <Pressable
          {...(!busy && !editing ? press : undefined)}
          accessibilityRole={selection ? "checkbox" : "button"}
          accessibilityLabel={label}
          accessibilityState={selection ? { checked, busy } : { selected, busy }}
          aria-selected={selection ? undefined : selected}
          aria-checked={selection ? checked : undefined}
          aria-busy={busy}
          onLongPress={
            web || busy || selection || editing
              ? undefined
              : () => tree.showMenu({ reference, kind: "move" })
          }
          hitSlop={{ top: 1, bottom: 1 }}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "flex-start",
            gap: 8,
            borderRadius: 8,
            minHeight: metrics.rowHeight,
            paddingVertical: metrics.rowPadding,
            paddingLeft: 8,
            paddingRight: 12,
            userSelect: "none",
            backgroundColor: pressed ? colors.selected : fill,
          })}
        >
          <View
            style={[
              centered,
              { width: metrics.icon, height: metrics.titleLine, opacity: pending ? 0.55 : 1 },
            ]}
          >
            {selection ? (
              <Icon
                name={checked ? "SquareCheckBig" : "Square"}
                color={checked ? colors.accent : colors.foregroundMuted}
                size={metrics.touch ? 18 : 15}
              />
            ) : icon ? (
              <View>
                <ProjectIcon project={icon} size={metrics.icon} />
                {indicator !== "done" && (
                  <ProjectBadge indicator={indicator} colors={colors} backdrop={fill} />
                )}
              </View>
            ) : (
              <Status indicator={indicator} colors={colors} kind={w.kind} />
            )}
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={[horizontal, { gap: 8 }]}>
              {editing ? (
                <TitleEditor workspace={w} tree={tree} />
              ) : (
                <Text
                  numberOfLines={1}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    color: colors.foreground,
                    fontSize: tree.view.theme.fontSize?.base ?? 14,
                    lineHeight: metrics.titleLine,
                    opacity: pending ? 0.45 : showHover || checked ? 1 : 0.76,
                  }}
                >
                  {title}
                </Text>
              )}
              {display.waitingCount && !!info?.waitingOn && (
                <View style={[horizontal, { gap: 3 }]}>
                  <Icon name="Hourglass" size={12} color={colors.quiet} />
                  <Text style={text}>{info.waitingOn}</Text>
                </View>
              )}
              {display.heartbeats && !!info?.heartbeatCount && (
                <View style={[horizontal, { gap: 3 }]}>
                  <Icon name="HeartPulse" size={12} color={colors.quiet} />
                  <Text style={text}>{info.heartbeatCount}</Text>
                </View>
              )}
              <View
                style={{
                  minWidth: touch && !selection ? 18 : 0,
                  marginRight: showTrailing ? metrics.timeMargin : 0,
                  flexShrink: 0,
                  opacity: pending || shortcut ? 0 : 1,
                }}
              >
                {showTrailing && display.trailing === "timestamp" && w.statusEnteredAt && (
                  <Timestamp key={w.statusEnteredAt} date={w.statusEnteredAt} tree={tree} />
                )}
                {showTrailing &&
                  display.trailing === "diff" &&
                  diff &&
                  !!(diff.additions || diff.deletions) && (
                    <Text style={text}>
                      <Text style={{ color: colors.statusSuccess }}>+{diff.additions}</Text>{" "}
                      <Text style={{ color: colors.statusDanger }}>−{diff.deletions}</Text>
                    </Text>
                  )}
              </View>
            </View>
            {meta.length > 0 && (
              <View
                style={[
                  horizontal,
                  { gap: 8, marginTop: 2, overflow: "hidden", opacity: pending ? 0.55 : 1 },
                ]}
              >
                {meta}
              </View>
            )}
          </View>
        </Pressable>
      </View>
      <View
        style={[
          horizontal,
          {
            position: "absolute",
            right: 10 - (touch ? 16 : 9),
            top: metrics.rowPadding + (metrics.titleLine - (touch ? 32 : 18)) / 2,
            gap: 8,
            backgroundColor: fill,
            borderRadius: 4,
            paddingLeft: showActions ? 5 : 0,
          },
        ]}
      >
        {pending ? (
          <ActivityIndicator
            accessibilityLabel="アーカイブ中"
            size={14}
            color={colors.foregroundMuted}
          />
        ) : shortcut > 0 && shortcut <= 9 ? (
          <Text
            testID="sidebar-shortcut"
            style={[
              text,
              {
                paddingHorizontal: 5,
                borderRadius: 4,
                borderWidth: 1,
                borderColor: colors.surface2,
                backgroundColor: colors.surface0,
              },
            ]}
          >
            {shortcut}
          </Text>
        ) : (
          showActions && (
            <>
              {showHover && !touch && (
                <Action
                  name="Archive"
                  size={18}
                  label={target + "をアーカイブ"}
                  tree={tree}
                  onPress={() => tree.archive([reference])}
                />
              )}
              <Action
                name="EllipsisVertical"
                size={touch ? 32 : 18}
                label={target + "の操作"}
                tree={tree}
                onPress={menu}
              />
            </>
          )
        )}
      </View>
      {canPreview && <WorkspaceCard tree={tree} workspace={w} anchor={anchor} />}
    </View>
  );
}
