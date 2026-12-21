import { useState } from "react";
import { Pressable, Text } from "react-native";
import { useMutation } from "@tanstack/react-query";
import type { PluginTheme } from "@getpaseo/plugin";
import { usePaseo, useWorkspace, type SettingsState, type WorkspaceRef } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import type { categorySettings, Category } from "../shared/categories";

type DialogProps = { theme: PluginTheme; close: () => void };
export type Edit = { kind: "add" } | { kind: "rename" | "delete"; category: Category };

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
  const [draft, setDraft] = useState(edit.kind === "add" ? "" : edit.category.name);
  const name = draft.trim();
  const deleting = edit.kind === "delete";
  const title = { add: "カテゴリを追加", rename: "カテゴリ名を変更", delete: "カテゴリを削除" }[
    edit.kind
  ];
  const { colors, fontSize } = theme;
  const text = { color: colors.foreground, fontSize: fontSize?.base ?? 14 };
  const disabled = settings.saving || !name;
  async function submit() {
    if (disabled) return;
    let categories = values.categories;
    if (edit.kind === "add") {
      const id = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
      categories = [...categories, { id, name }];
    } else if (edit.kind === "rename") {
      categories = categories.map((c) => (c.id === edit.category.id ? { ...c, name } : c));
    } else {
      categories = categories.filter((c) => c.id !== edit.category.id);
    }
    if (await settings.save({ categories }, revision)) close();
  }
  return (
    <Modal
      open
      title={title}
      onOpenChange={(open) => {
        if (!open && !settings.saving) close();
      }}
    >
      <Modal.Content>
        {deleting ? (
          <Text style={text}>
            「{edit.category.name}」を削除しますか？ 所属するワークスペースは未分類に移ります。
          </Text>
        ) : (
          <TextInput
            autoFocus
            accessibilityLabel="カテゴリ名"
            placeholder="カテゴリ名"
            placeholderTextColor={colors.foregroundMuted}
            style={{
              ...text,
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 8,
              padding: 10,
            }}
            value={draft}
            editable={!settings.saving}
            onChangeText={setDraft}
            onSubmitEditing={submit}
          />
        )}
        {settings.saveError && (
          <Text accessibilityRole="alert" style={{ ...text, color: colors.statusDanger }}>
            {settings.saveError}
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
            backgroundColor: deleting ? colors.statusDanger : colors.accent,
            opacity: disabled || pressed ? 0.6 : 1,
          })}
        >
          <Text style={{ ...text, fontWeight: "600", color: colors.accentForeground }}>
            {deleting ? "削除" : "保存"}
          </Text>
        </Pressable>
      </Modal.Content>
    </Modal>
  );
}

export function MoveDialog({
  theme,
  reference,
  categories,
  close,
}: DialogProps & {
  reference: WorkspaceRef;
  categories: Category[];
}) {
  const paseo = usePaseo();
  const workspace = useWorkspace(reference, (w) => ({
    name: w.title ?? w.name,
    id: w.metadata.workspaceCategory,
  }));
  const current = categories.find((c) => c.id === workspace?.id)?.id ?? null;
  const move = useMutation({
    mutationFn: (id: string | null) =>
      paseo.workspaces.ref(reference).setMetadata({ workspaceCategory: id }),
    onSuccess: close,
  });
  const { colors, fontSize } = theme;
  const text = { color: colors.foreground, fontSize: fontSize?.base ?? 14 };
  return (
    <Modal
      open
      title="移動先カテゴリ"
      onOpenChange={(open) => {
        if (!open && !move.isPending) close();
      }}
    >
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 4 }}>
        <Text numberOfLines={2} style={{ ...text, color: colors.foregroundMuted, marginBottom: 8 }}>
          {workspace?.name}
        </Text>
        {move.error && (
          <Text accessibilityRole="alert" style={{ ...text, color: colors.statusDanger }}>
            {move.error.message}
          </Text>
        )}
        {[...categories, null].map((category) => {
          const id = category?.id ?? null;
          const selected = current === id;
          const title = category?.name ?? "未分類にする";
          return (
            <Pressable
              key={id ?? ""}
              accessibilityRole="button"
              accessibilityLabel={title}
              accessibilityState={{ selected }}
              disabled={move.isPending}
              onPress={() => move.mutate(id)}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                padding: 12,
                borderRadius: 8,
                backgroundColor: pressed || selected ? colors.surface2 : undefined,
              })}
            >
              <Text style={{ ...text, flex: 1 }}>{title}</Text>
              {selected && <Icon name="Check" color={colors.accent} size={16} />}
            </Pressable>
          );
        })}
      </Modal.Content>
    </Modal>
  );
}
