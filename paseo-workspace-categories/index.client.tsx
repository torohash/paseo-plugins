import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Categories } from "./client/categories";

export default function contribute(client: PluginClientContext) {
  return client.addSidebarView({
    id: "categories",
    title: "Workspace Categories",
    Component: Categories,
  });
}
