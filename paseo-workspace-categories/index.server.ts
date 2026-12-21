import type { RpcInput } from "@getpaseo/plugin";
import { execCommand, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { categorySettings } from "./shared/categories.ts";
import { blockedProject, deletedProject, deleteProjectRpc } from "./shared/project-delete.ts";

const cliFailure = z.object({
  error: z.object({
    code: z.string(),
    message: z.string().min(1),
    details: z.unknown().optional(),
  }),
});

function parseOutput(text: string, message: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new Error(message, { cause });
  }
}

// Paseo writes its JSON error envelope to stderr and exits with status 1.
function handleFailure(error: unknown, { projectId, force }: RpcInput<typeof deleteProjectRpc>) {
  const failure = z
    .object({ code: z.literal(1), stderr: z.string().trim().min(1) })
    .safeParse(error);
  if (!failure.success) throw error;
  const { stderr } = failure.data;
  const parsed = cliFailure.safeParse(parseOutput(stderr, stderr));
  if (!parsed.success) throw new Error(stderr);
  const { code, message, details } = parsed.data.error;
  if (!force && code === "PROJECT_REMOVE_BLOCKED") {
    const result = blockedProject.safeParse(details);
    if (result.success && result.data.projectId === projectId) return result.data;
  }
  throw new Error(message);
}

export function projectDeleteHandler(exec: typeof execCommand, env: NodeJS.ProcessEnv) {
  return async (input: RpcInput<typeof deleteProjectRpc>) => {
    const home = env.PASEO_HOME;
    if (!home) throw new Error("削除先の PASEO_HOME が設定されていません");
    const args = ["--home", home, "--json", "project", "delete", input.projectId];
    if (input.force) args.push("--force");

    let stdout: string;
    try {
      ({ stdout } = await exec(env.PASEO_CLI ?? "paseo", args));
    } catch (error) {
      return handleFailure(error, input);
    }
    const message = "Paseo CLI から対象プロジェクトの削除結果を取得できませんでした";
    const result = deletedProject.safeParse(parseOutput(stdout, message));
    if (!result.success || result.data.projectId !== input.projectId) throw new Error(message);
    return result.data;
  };
}

export default function contribute(server: PluginServerContext) {
  server.registerSettings(categorySettings);
  server.handle(deleteProjectRpc, projectDeleteHandler(execCommand, process.env));
  return () => {};
}
