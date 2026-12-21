import { useEffect, useRef, useState } from "react";
import { Pressable, Text } from "react-native";
import { ArchiveWarningsError, workspaceCategory, type Moves, type WorkspaceAction } from "./model";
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
  confirmation?: { message: string; button: string };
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
      <Modal.Content>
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
      categories = categories.filter((c) => c.id !== edit.category.id);
    }
    if (await settings.save({ categories, uncategorizedName }, revision)) close();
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
              message: `「${edit.category.name}」を削除しますか？ 所属するワークスペースは「${values.uncategorizedName}」に移ります。`,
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

export type WorkspaceMenu = { reference: WorkspaceRef; kind: "menu" | "move" | "archive" };

export function WorkspaceDialog({
  theme,
  menu,
  categories,
  uncategorizedName,
  moves,
  perform,
  close,
}: DialogProps & {
  menu: WorkspaceMenu;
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
  const [warnings, setWarnings] = useState<string[] | null>(null);
  const attempted = useRef(false);

  async function run(action: WorkspaceAction) {
    if (!workspace || pending) return;
    setPending(true);
    setError(null);
    try {
      await perform(reference, action);
      close();
    } catch (error) {
      if (error instanceof ArchiveWarningsError) {
        setWarnings(error.warnings);
        setPending(false);
        return;
      }
      setError(error instanceof Error ? error.message : String(error));
      setPending(false);
    }
  }

  useEffect(() => {
    if (menu.kind !== "archive" || !workspace || attempted.current) return;
    attempted.current = true;
    void run({ kind: "archive" });
  }, [menu.kind, workspace]);

  const name = workspace ? (workspace.title ?? workspace.name) : "ワークスペースが見つかりません";
  if (workspace && kind === "archive") {
    if (warnings) {
      const { colors, fontSize } = theme;
      const text = { color: colors.foreground, fontSize: fontSize?.base ?? 14 };
      return (
        <Modal
          open
          title="ワークスペースをアーカイブ"
          onOpenChange={(open) => {
            if (!open && !pending) close();
          }}
        >
          <Modal.Content contentContainerStyle={{ padding: 16, gap: 12 }}>
            <Text style={text}>「{name}」をアーカイブしますか？</Text>
            {warnings.map((warning) => (
              <Text key={warning} style={{ ...text, color: colors.foregroundMuted }}>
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
              disabled={pending}
              onPress={() => void run({ kind: "archive", force: true })}
              style={({ pressed }) => ({
                alignItems: "center",
                padding: 12,
                borderRadius: 8,
                backgroundColor: colors.statusDanger,
                opacity: pending || pressed ? 0.6 : 1,
              })}
            >
              <Text style={{ ...text, fontWeight: "600", color: colors.accentForeground }}>
                アーカイブ
              </Text>
            </Pressable>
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
          </Modal.Content>
        </Modal>
      );
    }
    return null;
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

  const { colors, fontSize } = theme;
  const text = { color: colors.foreground, fontSize: fontSize?.base ?? 14 };
  const pinned = !!workspace?.pinnedAt;
  const moving = kind === "move";
  const ids = new Set(categories.map((category) => category.id));
  const current = workspace && workspaceCategory(workspace, ids, moves);

  function option(
    title: string,
    onPress: () => void,
    item: { icon: string } | { id: string | null },
  ) {
    const selected = "id" in item ? current === item.id : undefined;
    return (
      <Pressable
        key={"id" in item ? (item.id ?? "") : title}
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
        {"icon" in item && <Icon name={item.icon} color={colors.foregroundMuted} size={16} />}
        <Text style={{ ...text, flex: 1 }}>{title}</Text>
        {selected && <Icon name="Check" color={colors.accent} size={16} />}
      </Pressable>
    );
  }

  function show(next: typeof kind) {
    setError(null);
    setKind(next);
  }

  return (
    <Modal
      open
      title={moving ? "移動先カテゴリ" : "ワークスペースの操作"}
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 4 }}>
        <Text numberOfLines={2} style={{ ...text, color: colors.foregroundMuted, marginBottom: 8 }}>
          {name}
        </Text>
        {error && (
          <Text accessibilityRole="alert" style={{ ...text, color: colors.statusDanger }}>
            {error}
          </Text>
        )}
        {workspace &&
          (moving ? (
            [...categories, null].map((category) => {
              const id = category?.id ?? null;
              const title = category?.name ?? `${uncategorizedName}にする`;
              return option(title, () => run({ kind: "move", id }), { id });
            })
          ) : (
            <>
              {option("カテゴリへ移動", () => show("move"), { icon: "FolderInput" })}
              {option("名前を変更", () => show("rename"), { icon: "Pencil" })}
              {option(
                pinned ? "ピン留めを解除" : "ピン留め",
                () => run({ kind: "pin", pinned: !pinned }),
                { icon: pinned ? "PinOff" : "Pin" },
              )}
              {option("アーカイブ", () => show("archive"), { icon: "Archive" })}
            </>
          ))}
      </Modal.Content>
    </Modal>
  );
}
