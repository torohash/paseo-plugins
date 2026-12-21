import type { PluginServerContext } from "@getpaseo/plugin/server";
import { categorySettings } from "./shared/categories";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(categorySettings);
  return () => {};
}
