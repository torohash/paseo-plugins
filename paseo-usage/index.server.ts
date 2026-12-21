import type { PluginServerContext } from "@getpaseo/plugin/server";
import { antigravityUsageSource } from "./server/antigravity";
import { fireworksNexusUsageSource } from "./server/fireworks";

export default function contribute(server: PluginServerContext) {
  server.registerUsageSource(antigravityUsageSource());
  server.registerUsageSource(fireworksNexusUsageSource());
  return () => {};
}
