import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  hashAccountKey,
  toneFromUsedPct,
  windowFromUsedPct,
  type UsageAccount,
  type UsageDetail,
  type UsageReport,
  type UsageSourceRegistration,
  type UsageWindow,
} from "@getpaseo/plugin/server/usage";

const GATEWAY = "https://api.fireworks.ai";
const USER_AGENT = "paseo-usage";
const TIMEOUT_MS = 5_000;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 250;
const PLAN_LABELS: Record<string, string> = { PRO: "Pro", TEAMS: "Team", ENTERPRISE: "Enterprise" };
const ENV_NAMES = ["FIREWORKS_NEXUS_API_KEY", "FIREWORKS_API_KEY"] as const;

const input = z
  .object({
    source: z.enum(["env", "pi-auth"]),
    name: z.string().optional(),
    path: z.string().optional(),
  })
  .strict();
type Input = z.infer<typeof input>;

function authPath(): string {
  return path.join(homedir(), ".pi", "agent", "auth.json");
}

async function readPiAuthKey(file: string): Promise<string | undefined> {
  try {
    const data = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
    for (const name of ["fireworks", "fireworks-nexus"]) {
      const entry = data[name];
      if (entry !== null && typeof entry === "object") {
        const key = (entry as { key?: unknown }).key;
        if (typeof key === "string" && key !== "") return key;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

async function resolveKey(value: Input): Promise<string | undefined> {
  if (value.source === "env") {
    const name = value.name ?? "";
    const key = process.env[name];
    return key ? key : undefined;
  }
  return readPiAuthKey(value.path ?? authPath());
}

async function discoverCredential(): Promise<Input | undefined> {
  for (const name of ENV_NAMES) {
    if (process.env[name]) return { source: "env", name };
  }
  const file = authPath();
  if (await readPiAuthKey(file)) return { source: "pi-auth", path: file };
  return undefined;
}

function resetIso(value: unknown): string | null {
  if (typeof value !== "string" || value === "") return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function planLabelOf(body: unknown): string | undefined {
  const raw = (body as { nexusPlans?: unknown } | null)?.nexusPlans;
  if (!Array.isArray(raw)) return undefined;
  const plans = raw.filter((plan): plan is Record<string, unknown> => plan !== null && typeof plan === "object");
  const current =
    plans.find((plan) => plan.state === "ACTIVE" || plan.state === "CANCELING") ??
    plans.find((plan) => plan.state !== "ENDED") ??
    plans[0];
  const tier = typeof current?.tier === "string" ? current.tier : "";
  if (tier === "") return undefined;
  return PLAN_LABELS[tier] ?? `${tier.charAt(0)}${tier.slice(1).toLowerCase()}`;
}

export function parseNexusUsage(usageBody: unknown, plansBody?: unknown, observedAt = new Date().toISOString()): UsageReport {
  const root = (usageBody ?? {}) as Record<string, unknown>;
  const overageActive = root.overageStatus === "OVERAGE_STATUS_ACTIVE";
  const windows: UsageWindow[] = [];
  const add = (
    id: string,
    label: string,
    shortLabel: string,
    counter: unknown,
    extra: { durationSeconds?: number; summary?: boolean } = {},
  ): void => {
    const value = (counter ?? {}) as Record<string, unknown>;
    const raw = typeof value.usedPercent === "number" && Number.isFinite(value.usedPercent) ? value.usedPercent : undefined;
    if (raw === undefined) return;
    const used = Math.min(100, Math.max(0, raw));
    windows.push(
      windowFromUsedPct({
        id,
        label,
        shortLabel,
        summary: extra.summary,
        utilizationPct: used,
        durationSeconds: extra.durationSeconds,
        resetsAt: resetIso(value.endTime),
        tone: overageActive && used >= 100 ? "warning" : toneFromUsedPct(used),
      }),
    );
  };
  add("monthly", "Monthly limit", "mo", root.monthly, { summary: true });
  add("rolling", "5-hour limit", "5h", root.rollingWindow, { durationSeconds: 5 * 3600 });
  if (windows.length === 0) return { status: "error", error: "Fireworks Nexus returned no plan usage windows" };
  const details: UsageDetail[] = [];
  if (overageActive) details.push({ id: "overage", label: "Overage", value: "Active", tone: "warning" });
  const planLabel = plansBody === undefined ? undefined : planLabelOf(plansBody);
  return {
    status: "available",
    ...(planLabel === undefined ? {} : { planLabel }),
    observedAt,
    windows,
    ...(details.length === 0 ? {} : { details }),
  };
}

export function fireworksNexusUsageSource(): UsageSourceRegistration {
  return {
    id: "fireworks-nexus",
    label: "Fireworks Nexus",
    providers: ["pi"],
    input,
    refresh: "automatic",
    discover: async (scope): Promise<UsageAccount[]> => {
      if (scope.kind === "session" && scope.provider !== "pi") return [];
      const credential = await discoverCredential();
      if (credential === undefined) return [];
      return [{ key: hashAccountKey(JSON.stringify(credential)), label: "Fireworks Nexus", provider: "pi", input: credential }];
    },
    fetch: async (value): Promise<UsageReport> => {
      const parsed = input.parse(value);
      const key = await resolveKey(parsed);
      if (key === undefined) return { status: "unavailable", problem: { kind: "rejected", status: 401 } };
      const headers = { authorization: `Bearer ${key}`, accept: "application/json", "user-agent": USER_AGENT };
      const get = async (url: string): Promise<{ status: number; body: unknown; headers: Headers }> => {
        let lastError: unknown;
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
          try {
            const response = await fetch(`${GATEWAY}${url}`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
            const text = await response.text();
            let body: unknown;
            try {
              body = JSON.parse(text);
            } catch {
              body = undefined;
            }
            return { status: response.status, body, headers: response.headers };
          } catch (error) {
            lastError = error;
            if (attempt < MAX_ATTEMPTS) {
              await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
            }
          }
        }
        throw lastError;
      };
      const verify = await get("/verifyApiKey");
      if (verify.status === 401 || verify.status === 403) {
        return { status: "unavailable", problem: { kind: "rejected", status: verify.status } };
      }
      if (verify.status !== 200) return { status: "error", error: `Fireworks Nexus answered ${verify.status}` };
      const account = (verify.headers.get("x-fireworks-account-id") ?? "").trim().replace(/^accounts\//u, "");
      const email = (verify.headers.get("x-fireworks-developer-email") ?? "").trim();
      if (account === "") return { status: "error", error: "Fireworks Nexus answered without an account id" };
      let userId: string | undefined;
      if (email !== "") {
        const query = new URLSearchParams({ filter: `email="${email}"`, pageSize: "2" });
        const users = await get(`/v1/accounts/${encodeURIComponent(account)}/users?${query.toString()}`);
        if (users.status === 401 || users.status === 403) {
          return { status: "unavailable", problem: { kind: "rejected", status: users.status } };
        }
        if (users.status !== 200) return { status: "error", error: `Fireworks Nexus answered ${users.status}` };
        const list = (users.body as { users?: unknown } | undefined)?.users;
        const user = Array.isArray(list)
          ? list.find((entry): entry is { name: string } => entry !== null && typeof entry === "object" && typeof (entry as { name?: unknown }).name === "string")
          : undefined;
        userId = user === undefined ? undefined : /^accounts\/[^/\s]+\/users\/([^/\s]+)$/u.exec(user.name)?.[1];
      }
      if (userId === undefined) return { status: "error", error: "Fireworks Nexus could not find the user for this API key" };
      const [usage, plans] = await Promise.all([
        get(`/v1/accounts/${encodeURIComponent(account)}/users/${encodeURIComponent(userId)}/nexusPlanUsage`),
        get(`/v1/accounts/${encodeURIComponent(account)}/nexusPlans?pageSize=10`),
      ]);
      if (usage.status === 401 || usage.status === 403) {
        return { status: "unavailable", problem: { kind: "rejected", status: usage.status } };
      }
      if (usage.status !== 200) return { status: "error", error: `Fireworks Nexus answered ${usage.status}` };
      return parseNexusUsage(usage.body, plans.status === 200 ? plans.body : undefined);
    },
  };
}
