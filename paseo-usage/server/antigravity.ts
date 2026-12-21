import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  hashAccountKey,
  toneFromUsedPct,
  windowFromUsedPct,
  type UsageReport,
  type UsageSourceRegistration,
  type UsageWindow,
} from "@getpaseo/plugin/server/usage";

function recordPath(): string {
  const stateHome = process.env.XDG_STATE_HOME || path.join(homedir(), ".local", "state");
  return path.join(stateHome, "omarchy", "agents", "usage", "antigravity.json");
}

const STALE_AFTER_MS = 60 * 60 * 1000;

const input = z.object({ path: z.string().min(1) }).strict();

const record = z.object({
  updatedAt: z.string().optional(),
  tierLabel: z.string().optional(),
  usageStatusText: z.string().optional(),
  authHelpText: z.string().optional(),
  limits: z
    .array(
      z.object({
        label: z.string(),
        title: z.string(),
        percent: z.number(),
        resetsAt: z.string().optional(),
      }),
    )
    .default([]),
});
type Limit = z.infer<typeof record>["limits"][number];

interface WindowKind {
  short: string;
  durationSeconds?: number;
  summary: boolean;
}

function windowKind(limit: Limit): WindowKind {
  if (/^weekly/i.test(limit.label)) return { short: "wk", durationSeconds: 7 * 86400, summary: true };
  if (/5-hour/i.test(limit.label)) return { short: "5h", durationSeconds: 5 * 3600, summary: false };
  return { short: limit.title.split(" · ").pop() ?? limit.label, summary: false };
}

function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "window"
  );
}

function toWindows(limits: Limit[]): UsageWindow[] {
  const groups = new Set(limits.map((limit) => limit.title.split(" · ")[0]));
  const includeGroup = groups.size > 1;
  const taken = new Set<string>();
  return limits.map((limit) => {
    const group = limit.title.split(" · ")[0];
    const kind = windowKind(limit);
    let id = slug(limit.title);
    for (let n = 2; taken.has(id); n++) id = `${slug(limit.title)}-${n}`;
    taken.add(id);
    const used = Math.min(100, Math.max(0, limit.percent * 100));
    return windowFromUsedPct({
      id,
      label: limit.title,
      shortLabel: includeGroup ? `${group} ${kind.short}` : kind.short,
      summary: kind.summary,
      utilizationPct: used,
      durationSeconds: kind.durationSeconds,
      resetsAt: limit.resetsAt ? limit.resetsAt : null,
      tone: toneFromUsedPct(used),
    });
  });
}

async function readRecord(file: string): Promise<UsageReport> {
  let text: string;
  let mtime: Date;
  try {
    [text, mtime] = await Promise.all([readFile(file, "utf8"), stat(file).then((s) => s.mtime)]);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return {
        status: "error",
        error: `${file} がありません。antigravity-usage-update と systemd の antigravity-usage.path を確認してください。`,
      };
    throw error;
  }

  const data = record.parse(JSON.parse(text));
  const problem = [data.usageStatusText, data.authHelpText].filter(Boolean).join(": ");
  if (data.limits.length === 0)
    return { status: "error", error: problem || "antigravity.json に利用枠がありません。" };

  const details: NonNullable<Extract<UsageReport, { status: "available" }>["details"]> = [];
  const credits = data.tierLabel?.match(/^([\d.,]+)\s+G1 credits$/);
  if (credits) details.push({ id: "g1-credits", label: "G1 credits", value: credits[1] });
  if (problem) details.push({ id: "status", label: "前回の取得", value: problem, tone: "warning" });
  const age = Date.now() - mtime.getTime();
  if (age > STALE_AFTER_MS)
    details.push({
      id: "stale",
      label: "更新",
      value: `${Math.round(age / 60000)} 分間更新されていません`,
      tone: "warning",
    });

  return {
    status: "available",
    observedAt: problem ? undefined : (data.updatedAt ?? mtime.toISOString()),
    windows: toWindows(data.limits),
    details,
  };
}

export function antigravityUsageSource(): UsageSourceRegistration {
  return {
    id: "antigravity-omarchy",
    label: "Antigravity (auto)",
    icon: "icon.svg",
    providers: ["antigravity"],
    input,
    refresh: "automatic",
    discover: async (scope) => {
      if (scope.kind === "session" && scope.provider !== "antigravity") return [];
      const file = recordPath();
      return [{ key: hashAccountKey(file), provider: "antigravity", input: { path: file } }];
    },
    fetch: async (value) => readRecord(input.parse(value).path),
  };
}
