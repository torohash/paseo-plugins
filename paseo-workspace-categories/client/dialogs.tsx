import { useState } from "react";
import { Pressable, Text } from "react-native";
import {
  deleteCategory,
  workspaceCategory,
  workspaceTarget,
  type CategoryIndex,
  type Moves,
  type WorkspaceAction,
} from "./model";
import type { PluginTheme } from "@getpaseo/plugin";
import { useWorkspace, type SettingsState, type WorkspaceRef } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import type { categorySettings, Category } from "../shared/categories";

type DialogProps = { theme: PluginTheme; close: () => void };
export type Edit =
  | { kind: "add" }
  | { kind: "rename"; category: Category | null }
  | { kind: "delete"; category: Category };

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
  const title = { add: "カテゴリを追加", rename: "カテゴリ名を変更", delete: "カテゴリを削除" }[
    edit.kind
  ];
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
    } else {
      if (await settings.save(deleteCategory(values, edit.category.id), revision)) close();
      return;
    }
    if (await settings.save({ ...values, categories, uncategorizedName }, revision)) close();
  }
  return (
    <EditDialog
      theme={theme}
      title={title}
      label="カテゴリ名"
      initialName={edit.kind === "add" ? "" : (edit.category?.name ?? values.uncategorizedName)}
      confirmation={
        edit.kind === "delete"
          ? {
              message: `「${edit.category.name}」を削除しますか？ 所属するプロジェクトは「${values.uncategorizedName}」に戻り、個別指定のワークスペースはプロジェクトの分類に従います。`,
              button: "削除",
            }
          : undefined
      }
      pending={settings.saving}
      error={settings.saveError}
      save={save}
      close={close}
    />
  );
}

export type WorkspaceMenu =
  | { reference: WorkspaceRef; kind: "menu" | "move" }
  | { reference: WorkspaceRef; kind: "archive"; warnings: string[] };

export function WorkspaceDialog({
  theme,
  menu,
  hostLabel,
  archive,
  index,
  categories,
  uncategorizedName,
  moves,
  perform,
  close,
}: DialogProps & {
  menu: WorkspaceMenu;
  hostLabel: string | null;
  archive: (ref: WorkspaceRef, force?: boolean) => Promise<void>;
  index: CategoryIndex;
  categories: Category[];
  uncategorizedName: string;
  moves: Moves;
  perform: (ref: WorkspaceRef, action: WorkspaceAction) => Promise<void>;
}) {
  const { reference } = menu;
  const workspace = useWorkspace(reference);
  const [kind, setKind] = useState<WorkspaceMenu["kind"] | "rename">(menu.kind);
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
  if (workspace && menu.kind === "archive") {
    return (
      <EditDialog
        theme={theme}
        title="ワークスペースをアーカイブ"
        label="ワークスペース名"
        initialName={name}
        confirmation={{
          message: `「${target}」をアーカイブしますか？`,
          button: "アーカイブ",
          warnings: menu.warnings,
        }}
        pending={pending}
        error={error}
        save={() => archive(reference, true)}
        close={close}
      />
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
      options={
        workspace
          ? [
              { title: "カテゴリへ移動", icon: "FolderInput", onPress: () => show("move") },
              { title: "名前を変更", icon: "Pencil", onPress: () => show("rename") },
              {
                title: pinned ? "ピン留めを解除" : "ピン留め",
                icon: pinned ? "PinOff" : "Pin",
                onPress: () => run({ kind: "pin", pinned: !pinned }),
              },
              { title: "アーカイブ", icon: "Archive", onPress: () => archive(reference) },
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

function OptionsDialog({
  theme,
  title,
  target,
  pending,
  error,
  close,
  options,
}: OptionsProps & {
  title: string;
  options: {
    key?: string;
    title: string;
    icon?: string;
    selected?: boolean;
    onPress: () => void;
  }[];
}) {
  const { colors, fontSize } = theme;
  const text = { color: colors.foreground, fontSize: fontSize?.base ?? 14 };
  return (
    <Modal
      open
      title={title}
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 4 }}>
        <Text style={{ ...text, color: colors.foregroundMuted, marginBottom: 8 }}>{target}</Text>
        {error && (
          <Text accessibilityRole="alert" style={{ ...text, color: colors.statusDanger }}>
            {error}
          </Text>
        )}
        {options.map(({ key, title, icon, selected, onPress }) => (
          <Pressable
            key={key ?? title}
            accessibilityRole="button"
            accessibilityLabel={title}
            accessibilityState={{ selected }}
            aria-selected={selected}
            disabled={pending}
            onPress={onPress}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              padding: 12,
              gap: 10,
              borderRadius: 8,
              backgroundColor: pressed || selected ? colors.surface2 : undefined,
            })}
          >
            {icon && <Icon name={icon} color={colors.foregroundMuted} size={16} />}
            <Text style={{ ...text, flex: 1 }}>{title}</Text>
            {selected && <Icon name="Check" color={colors.accent} size={16} />}
          </Pressable>
        ))}
      </Modal.Content>
    </Modal>
  );
}
