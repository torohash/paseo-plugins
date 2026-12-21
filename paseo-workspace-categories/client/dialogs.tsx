import { useRef, useState } from "react";
import type { MenuAnchor } from "./web";
import {
  Pressable,
  Text,
  View,
  useWindowDimensions,
  Modal as NativeModal,
  ScrollView,
} from "react-native";
import {
  workspaceCategory,
  workspaceTarget,
  type CategoryIndex,
  type Moves,
  type WorkspaceAction,
  type Preferences,
} from "./model";
import type { PluginTheme, PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import {
  useWorkspace,
  type PluginHostSummary,
  type Group,
  type ProjectRef,
  type SettingsState,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { copyText, Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import type { categorySettings, Category } from "../shared/categories";

type DialogProps = { theme: PluginTheme; close: () => void };
export type Edit = { kind: "add" } | { kind: "rename"; category: Category | null };

function EditDialog({
  theme,
  title,
  label,
  initialName,
  confirmation,
  pending,
  error,
  save,
  close,
}: DialogProps & {
  title: string;
  label: string;
  initialName: string;
  confirmation?: { message: string; button: string; warnings?: string[] };
  pending: boolean;
  error: string | null;
  save: (name: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(initialName);
  const name = draft.trim();
  const { colors, fontSize } = theme;
  const text = { color: colors.foreground, fontSize: fontSize?.base ?? 14 };
  const disabled = pending || (!confirmation && !name);
  function submit() {
    if (!disabled) return save(name);
  }
  return (
    <Modal
      open
      title={title}
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <Modal.Content
        contentContainerStyle={confirmation?.warnings ? { padding: 16, gap: 12 } : undefined}
      >
        {confirmation ? (
          <Text style={text}>{confirmation.message}</Text>
        ) : (
          <TextInput
            autoFocus
            accessibilityLabel={label}
            placeholder={label}
            placeholderTextColor={colors.foregroundMuted}
            style={{
              ...text,
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 8,
              padding: 10,
            }}
            value={draft}
            editable={!pending}
            onChangeText={setDraft}
            onSubmitEditing={submit}
          />
        )}
        {confirmation?.warnings?.map((warning, index) => (
          <Text key={index} style={{ ...text, color: colors.foregroundMuted }}>
            {warning}
          </Text>
        ))}
        {error && (
          <Text accessibilityRole="alert" style={{ ...text, color: colors.statusDanger }}>
            {error}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          disabled={disabled}
          onPress={submit}
          style={({ pressed }) => ({
            alignItems: "center",
            padding: 12,
            borderRadius: 8,
            backgroundColor: confirmation ? colors.statusDanger : colors.accent,
            opacity: disabled || pressed ? 0.6 : 1,
          })}
        >
          <Text style={{ ...text, fontWeight: "600", color: colors.accentForeground }}>
            {confirmation?.button ?? "保存"}
          </Text>
        </Pressable>
        {confirmation?.warnings && (
          <Pressable
            accessibilityRole="button"
            disabled={pending}
            onPress={close}
            style={({ pressed }) => ({
              alignItems: "center",
              padding: 12,
              borderRadius: 8,
              backgroundColor: pressed ? colors.surface2 : colors.surface1,
            })}
          >
            <Text style={text}>キャンセル</Text>
          </Pressable>
        )}
      </Modal.Content>
    </Modal>
  );
}

export function CategoryDialog({
  theme,
  edit,
  settings,
  close,
}: DialogProps & {
  edit: Edit;
  settings: Extract<SettingsState<typeof categorySettings.schema>, { status: "ready" }>;
}) {
  const [{ values, revision }] = useState(settings);
  const title = edit.kind === "add" ? "カテゴリを追加" : "カテゴリ名を変更";
  async function save(name: string) {
    let { categories, uncategorizedName } = values;
    if (edit.kind === "add") {
      const id = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
      categories = [...categories, { id, name }];
    } else if (edit.kind === "rename") {
      const { category } = edit;
      if (category) {
        categories = categories.map((c) => (c.id === category.id ? { ...c, name } : c));
      } else {
        uncategorizedName = name;
      }
    }
    if (await settings.save({ ...values, categories, uncategorizedName }, revision)) close();
  }
  return (
    <EditDialog
      theme={theme}
      title={title}
      label="カテゴリ名"
      initialName={edit.kind === "add" ? "" : (edit.category?.name ?? values.uncategorizedName)}
      pending={settings.saving}
      error={settings.saveError}
      save={save}
      close={close}
    />
  );
}

export function ProjectDialog({
  theme,
  name,
  project,
  projects,
  hostLabel,
  anchor,
  create,
  move,
  remove,
  close,
}: DialogProps & {
  name: string;
  project: ProjectRef;
  projects?: readonly ProjectRef[];
  hostLabel: (hostId: string) => string | null;
  anchor?: MenuAnchor;
  create: () => void;
  move: () => void;
  remove: (ref: ProjectRef, force: boolean) => Promise<string[] | undefined>;
}) {
  const [chooseHost, setChooseHost] = useState(false);
  const [confirmation, setConfirmation] = useState<{ ref: ProjectRef; warnings: string[] }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = (ref: ProjectRef) => workspaceTarget(name, hostLabel(ref.hostId));
  async function run(ref: ProjectRef, force = false) {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const warnings = await remove(ref, force);
      if (warnings) setConfirmation({ ref, warnings });
      else close();
    } catch (error) {
      setConfirmation(undefined);
      const reason = error instanceof Error ? error.message : String(error);
      setError(`プロジェクトを削除できませんでした。\n${reason}`);
    } finally {
      setPending(false);
    }
  }

  const dialog = { theme, close, pending, error };
  if (confirmation) {
    return (
      <EditDialog
        {...dialog}
        title="プロジェクトを削除"
        label="プロジェクト名"
        initialName=""
        confirmation={{
          message: `「${target(confirmation.ref)}」を削除しますか？配下のワークスペースはすべてアーカイブされ、プロジェクトのディレクトリは残ります。`,
          button: pending ? "削除中…" : "削除",
          warnings: confirmation.warnings,
        }}
        save={() => run(confirmation.ref, true)}
      />
    );
  }
  if (chooseHost && projects) {
    return (
      <OptionsDialog
        {...dialog}
        title="削除するプロジェクトのホストを選択"
        target={name}
        options={projects.map((ref) => ({
          key: ref.key,
          title: hostLabel(ref.hostId) ?? ref.hostId,
          icon: "Server",
          onPress: () => run(ref),
        }))}
      />
    );
  }
  return (
    <OptionsDialog
      {...dialog}
      title="プロジェクトの操作"
      target={projects ? name : target(project)}
      anchor={anchor}
      options={[
        { title: "新規ワークスペース", icon: "Plus", onPress: create },
        { title: "カテゴリへ移動", icon: "FolderInput", onPress: move },
        {
          title: pending ? "削除中…" : "プロジェクトを削除",
          icon: "Trash2",
          destructive: true,
          onPress: () => (projects ? setChooseHost(true) : run(project)),
        },
      ]}
    />
  );
}

export type WorkspaceMenu = { reference: WorkspaceRef; kind: "menu" | "move"; anchor?: MenuAnchor };

export function WorkspaceDialog({
  theme,
  menu,
  hostLabel,
  archive,
  branch,
  indicator,
  labels,
  editInline,
  mark,
  select,
  index,
  categories,
  uncategorizedName,
  moves,
  perform,
  close,
}: DialogProps & {
  menu: WorkspaceMenu;
  hostLabel: string | null;
  archive: (refs: WorkspaceRef[]) => Promise<void>;
  branch: string | null;
  indicator: WorkspaceIndicator;
  labels: readonly string[];
  editInline?: () => void;
  mark: (workspace: PluginWorkspaceSnapshot) => void;
  select: () => void;
  index: CategoryIndex;
  categories: Category[];
  uncategorizedName: string;
  moves: Moves;
  perform: (ref: WorkspaceRef, action: WorkspaceAction) => Promise<unknown>;
}) {
  const { reference } = menu;
  const workspace = useWorkspace(reference);
  const [kind, setKind] = useState<WorkspaceMenu["kind"] | "rename" | "labels">(menu.kind);
  const [label, setLabel] = useState("");
  const toast = useToast();
  async function copy(text: string) {
    try {
      await copyText(text);
      toast.show("コピーしました");
      close();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  }
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: WorkspaceAction) {
    if (!workspace || pending) return;
    setPending(true);
    setError(null);
    try {
      await perform(reference, action);
      close();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
      setPending(false);
    }
  }

  const name = workspace ? (workspace.title ?? workspace.name) : "ワークスペースが見つかりません";
  const target = workspaceTarget(name, hostLabel);
  if (workspace && kind === "labels") {
    const assign = (name: string, assigned: boolean) => run({ kind: "label", name, assigned });
    const names = [...new Set([...labels, ...workspace.labels])];
    const trimmed = label.trim();
    return (
      <OptionsDialog
        theme={theme}
        title="ラベル"
        target={target}
        pending={pending}
        error={error}
        close={close}
        options={names
          .filter((name) => name.toLowerCase().includes(trimmed.toLowerCase()))
          .map((name) => ({
            title: name,
            selected: workspace.labels.includes(name),
            onPress: () => assign(name, !workspace.labels.includes(name)),
          }))}
      >
        <TextInput
          autoFocus
          accessibilityLabel="ラベル名"
          placeholder="ラベルを検索・作成"
          value={label}
          onChangeText={setLabel}
          editable={!pending}
          style={{ color: theme.colors.foreground, padding: 10 }}
          onSubmitEditing={() => {
            if (trimmed) void assign(trimmed, true);
          }}
        />
        {trimmed && !names.some((n) => n.toLowerCase() === trimmed.toLowerCase()) && (
          <Pressable
            accessibilityRole="button"
            disabled={pending}
            onPress={() => assign(trimmed, true)}
          >
            <Text style={{ color: theme.colors.foreground, padding: 10 }}>「{trimmed}」を作成</Text>
          </Pressable>
        )}
      </OptionsDialog>
    );
  }
  if (workspace && kind === "rename") {
    return (
      <EditDialog
        theme={theme}
        title="ワークスペース名を変更"
        label="ワークスペース名"
        initialName={name}
        pending={pending}
        error={error}
        save={(title) => run({ kind: "rename", title })}
        close={close}
      />
    );
  }

  const dialog = { theme, target, pending, error, close };
  if (workspace && kind === "move") {
    return (
      <MoveDialog
        {...dialog}
        categories={categories}
        current={workspaceCategory(workspace, index, moves)}
        resetLabel={
          index.projectCategory(workspace.project)
            ? "プロジェクトのカテゴリに戻す"
            : `${uncategorizedName}にする`
        }
        move={(id) => run({ kind: "move", id })}
      />
    );
  }

  function show(next: typeof kind) {
    setError(null);
    setKind(next);
  }

  const pinned = !!workspace?.pinnedAt;
  return (
    <OptionsDialog
      {...dialog}
      title="ワークスペースの操作"
      anchor={menu.anchor}
      options={
        workspace
          ? [
              { title: "パスをコピー", icon: "Copy", onPress: () => copy(workspace.directory) },
              ...(branch
                ? [{ title: "ブランチ名をコピー", icon: "Copy", onPress: () => copy(branch) }]
                : []),
              {
                title: "名前を変更",
                icon: "Pencil",
                onPress: editInline ?? (() => show("rename")),
              },
              ...(indicator === "done" || indicator === "attention" || indicator === "failed"
                ? [
                    {
                      title: indicator === "done" ? "未読にする" : "既読にする",
                      icon: indicator === "done" ? "Circle" : "CircleCheck",
                      onPress: () => mark(workspace),
                    },
                  ]
                : []),
              {
                title: pinned ? "ピン留めを解除" : "ピン留め",
                icon: pinned ? "PinOff" : "Pin",
                onPress: () => run({ kind: "pin", pinned: !pinned }),
              },
              { title: "ラベル", icon: "Tag", onPress: () => show("labels") },
              { title: "カテゴリへ移動", icon: "FolderInput", onPress: () => show("move") },
              { title: "選択", icon: "SquareCheckBig", onPress: select },
              { title: "アーカイブ", icon: "Archive", onPress: () => archive([reference]) },
            ]
          : []
      }
    />
  );
}

type OptionsProps = DialogProps & { target: string; pending: boolean; error: string | null };

export function MoveDialog({
  categories,
  current,
  resetLabel,
  move,
  ...dialog
}: OptionsProps & {
  categories: Category[];
  current: string | null;
  resetLabel: string;
  move: (id: string | null) => void;
}) {
  return (
    <OptionsDialog
      {...dialog}
      title="移動先カテゴリ"
      options={[...categories, null].map((category) => {
        const id = category?.id ?? null;
        return {
          key: id ?? "",
          title: category?.name ?? resetLabel,
          selected: current === id,
          onPress: () => move(id),
        };
      })}
    />
  );
}

export function OptionsDialog({
  theme,
  title,
  target,
  pending,
  error,
  close,
  options,
  anchor,
  children,
}: OptionsProps & {
  children?: React.ReactNode;
  anchor?: MenuAnchor;
  title: string;
  options: {
    key?: string;
    title: string;
    icon?: string;
    selected?: boolean;
    destructive?: boolean;
    onPress: () => void;
  }[];
}) {
  const { colors, fontSize } = theme;
  const text = { color: colors.foreground, fontSize: fontSize?.base ?? 14 };
  const { height, width } = useWindowDimensions();
  const [highlight, setHighlight] = useState<string>();
  const buttons = useRef<(View | null)[]>([]);
  const content = (
    <>
      {!anchor && (
        <Text style={{ ...text, color: colors.foregroundMuted, marginBottom: 8 }}>{target}</Text>
      )}
      {error && (
        <Text accessibilityRole="alert" style={{ ...text, color: colors.statusDanger }}>
          {error}
        </Text>
      )}
      {children}
      {options.map(({ key, title, icon, selected, destructive, onPress }, i) => (
        <Pressable
          key={key ?? title}
          ref={(node) => {
            buttons.current[i] = node;
          }}
          onHoverIn={() => setHighlight(key ?? title)}
          onHoverOut={() => setHighlight(undefined)}
          onFocus={() => setHighlight(key ?? title)}
          onBlur={() => setHighlight(undefined)}
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityState={{ selected }}
          aria-selected={selected}
          disabled={pending}
          onPress={onPress}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 12,
            paddingVertical: anchor ? 7 : 12,
            gap: 10,
            borderRadius: 8,
            backgroundColor:
              pressed || selected || highlight === (key ?? title) ? colors.surface2 : undefined,
          })}
        >
          {icon && (
            <Icon
              name={icon}
              color={destructive ? colors.statusDanger : colors.foregroundMuted}
              size={16}
            />
          )}
          <Text style={{ ...text, flex: 1, color: destructive ? colors.statusDanger : text.color }}>
            {title}
          </Text>
          {selected && <Icon name="Check" color={colors.accent} size={16} />}
        </Pressable>
      ))}
    </>
  );
  if (anchor) {
    const menuWidth = Math.min(260, width - 16);
    const itemHeight = Math.max(34, text.fontSize + 20);
    const menuHeight = options.length * itemHeight + (error ? 60 : 0) + 12;
    const left = Math.max(8, Math.min(anchor.x, width - menuWidth - 8));
    const top = Math.max(8, Math.min(anchor.y, height - menuHeight - 8));
    return (
      <NativeModal
        visible
        transparent
        onRequestClose={() => {
          if (!pending) close();
        }}
      >
        <Pressable accessible={false} disabled={pending} onPress={close} style={{ flex: 1 }} />
        <View
          accessibilityLabel={title + " " + target}
          style={{
            position: "absolute",
            left,
            top,
            width: menuWidth,
            maxHeight: height - 16,
            backgroundColor: colors.surface1,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.border,
            boxShadow: "0 4px 18px " + colors.border,
            padding: 5,
          }}
          {...{
            onKeyDown: (event: { key: string; target: unknown; preventDefault(): void }) => {
              const dir = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
              if (!dir || !options.length) return;
              event.preventDefault();
              const current = buttons.current.findIndex((node) => node === event.target);
              buttons.current[
                ((current < 0 && dir < 0 ? 0 : current) + dir + options.length) % options.length
              ]?.focus();
            },
          }}
        >
          <ScrollView keyboardShouldPersistTaps="handled">{content}</ScrollView>
        </View>
      </NativeModal>
    );
  }
  return (
    <Modal
      open
      title={title}
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 4 }}>{content}</Modal.Content>
    </Modal>
  );
}

export function ArchiveDialog({
  theme,
  close,
  warnings,
  confirm,
}: DialogProps & {
  warnings: { ref: WorkspaceRef; name: string; messages: string[] }[];
  confirm: () => Promise<void>;
}) {
  return (
    <EditDialog
      theme={theme}
      title="ワークスペースをアーカイブ"
      label="ワークスペース名"
      initialName=""
      confirmation={{
        message:
          warnings.length === 1
            ? "「" + warnings[0].name + "」をアーカイブしますか？"
            : warnings.length + " 件のワークスペースをアーカイブしますか？",
        button: "アーカイブ",
        warnings: warnings.flatMap(({ name, messages }) =>
          warnings.length === 1 ? messages : [name, ...messages],
        ),
      }}
      pending={false}
      error={null}
      save={confirm}
      close={close}
    />
  );
}

export function DisplayDialog({
  theme,
  close,
  display,
  update,
  hosts,
  projects,
  labels,
}: DialogProps & {
  display: Preferences;
  update: (change: Partial<Preferences>) => void;
  hosts: readonly PluginHostSummary[];
  projects: readonly Group<ProjectRef>[];
  labels: readonly string[];
}) {
  const { colors, fontSize } = theme;
  const { group, sort } = display;
  function choices(title: string, options: [string, string, boolean, () => void][]) {
    return (
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: fontSize?.sm ?? 12, color: colors.foregroundMuted }}>{title}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {options.map(([id, name, selected, onPress]) => (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityLabel={name}
              aria-selected={selected}
              accessibilityState={{ selected }}
              onPress={onPress}
              style={({ pressed }) => ({
                borderRadius: 6,
                paddingHorizontal: 10,
                paddingVertical: 8,
                backgroundColor: pressed || selected ? colors.surface2 : colors.surface1,
              })}
            >
              <Text
                style={{
                  color: selected ? colors.foreground : colors.foregroundMuted,
                  fontSize: fontSize?.base ?? 14,
                }}
              >
                {selected ? "✓ " : ""}
                {name}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    );
  }
  function choose(
    field: "sort" | "group" | "title" | "trailing" | "checks",
    title: string,
    options: Record<string, string>,
  ) {
    const current = field === "sort" && !(sort in options) ? "created" : display[field];
    return choices(
      title,
      Object.entries(options).map(([key, label]) => [
        key,
        label,
        current === key,
        () => update({ [field]: key }),
      ]),
    );
  }
  function filter(
    field: "hosts" | "projects" | "labelFilter",
    title: string,
    entries: [string, string][],
  ) {
    const current = display[field];
    return choices(
      title,
      entries.map(([id, name]) => [
        id,
        name,
        current.includes(id),
        () =>
          update({
            [field]: current.includes(id) ? current.filter((key) => key !== id) : [...current, id],
          }),
      ]),
    );
  }
  const items = {
    branch: "ブランチ",
    project: "プロジェクト名",
    host: "ホスト名",
    changeRequest: "プルリクエスト",
    services: "サービス",
    labels: "ラベル",
    waitingCount: "待機数",
    heartbeats: "ハートビート",
    showBackground: "バックグラウンド",
  } as const;
  return (
    <Modal
      open
      title="表示設定"
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 16 }}>
        {choose("group", "グループ化", {
          project: "プロジェクト",
          status: "ステータス",
          none: "なし",
        })}
        {group !== "status" &&
          choose("sort", "並び順", {
            ...(group === "project"
              ? { manual: "手動" }
              : { status: "ステータス順", statusChange: "ステータス変更順" }),
            created: "作成順",
            lastPrompt: "最終プロンプト順",
          })}
        {choose("title", "タイトル", { title: "ワークスペース名", branch: "ブランチ名" })}
        {choose("trailing", "行末", { timestamp: "時刻", diff: "変更行数", none: "表示しない" })}
        {choose("checks", "CI", {
          iconAndText: "アイコンとテキスト",
          icon: "アイコン",
          none: "非表示",
        })}
        {choices(
          "行に表示",
          Object.entries(items).map(([key, label]) => {
            const item = key as keyof typeof items;
            return [key, label, display[item], () => update({ [key]: !display[item] })];
          }),
        )}
        {hosts.length > 1 &&
          filter(
            "hosts",
            "ホスト",
            hosts.map((h) => [h.serverId, h.label]),
          )}
        {projects.flatMap((g) => g.items).length > 1 &&
          filter(
            "projects",
            "プロジェクトで絞り込み",
            projects.flatMap((g) =>
              g.items.map((ref): [string, string] => [
                ref.key,
                g.key +
                  (g.items.length > 1
                    ? " (" + hosts.find((h) => h.serverId === ref.hostId)?.label + ")"
                    : ""),
              ]),
            ),
          )}
        {(labels.length > 0 || display.labelFilter.length > 0) &&
          filter("labelFilter", "ラベルで絞り込み", [
            ["", "ラベルなし"],
            ...labels.map((label): [string, string] => [label.toLowerCase(), label]),
            ...display.labelFilter
              .filter((key) => key && !labels.some((label) => label.toLowerCase() === key))
              .map((key): [string, string] => [key, key]),
          ])}
        {(display.projects.length > 0 ||
          display.hosts.length > 0 ||
          display.labelFilter.length > 0) &&
          choices("絞り込み", [
            [
              "reset",
              "フィルターをクリア",
              false,
              () => update({ hosts: [], projects: [], labelFilter: [] }),
            ],
          ])}
      </Modal.Content>
    </Modal>
  );
}
