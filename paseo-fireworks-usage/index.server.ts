import type { PluginServerContext } from "@getpaseo/plugin/server";
import { usageSource } from "./server/usage";

export default function contribute(server: PluginServerContext) {
  server.registerUsageSource(usageSource());
  return () => {};
}
