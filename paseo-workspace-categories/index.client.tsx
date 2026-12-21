import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Categories } from "./client/categories";
import { registerProjectDeletion } from "./client/project-delete";
import { navigationModifier } from "./client/web";

export default function contribute(client: PluginClientContext) {
  const stops = [
    client.addSidebarView({
      id: "categories",
      title: "Workspace Categories",
      Component: Categories,
    }),
  ];
  const mod = navigationModifier();
  const bind = (id: string, title: string, combo: string, scope = "categories") => {
    stops.push(client.addAction({ id, title, context: "global" }));
    stops.push(client.addKeybinding({ action: id, combo, when: { scope } }));
  };
  for (let i = 1; i <= 9; i++) bind("jump." + i, "ワークスペース " + i, mod + "+" + i);
  bind("previous", "前のワークスペース", mod + "+[");
  bind("next", "次のワークスペース", mod + "+]");
  bind("dismiss-card", "詳細を閉じる", "Escape", "hover");
  bind("toggle-row", "選択を切り替え", "Space", "checkbox");
  bind(
    "archive-selection",
    "選択したワークスペースをアーカイブ",
    "Mod+Shift+Backspace",
    "selection",
  );
  bind("cancel-selection", "選択を終了", "Escape", "selection");
  stops.push(registerProjectDeletion(client));
  return async () => {
    for (const stop of stops.reverse()) await stop();
  };
}
