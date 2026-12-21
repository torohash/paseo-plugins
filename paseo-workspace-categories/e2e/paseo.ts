import { expect, test as base, type TestInfo } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const plugin = fileURLToPath(new URL("../", import.meta.url));
const pluginId = "paseo-workspace-categories";

interface Workspace {
  workspaceId: string;
  cwd: string;
  projectId: string;
  metadata: { workspaceCategory?: string };
  archivedAt: string | null;
}

interface Paseo {
  url: string;
  serverId: string;
  projectIds(): string[];
  workspace(id?: string): Workspace;
  createProject(name: string, title: string, remote?: string): { workspaceId: string };
  renameWorkspace(id: string, title: string): void;
  createWorktree(branch: string, background?: boolean): { workspaceId: string; cwd: string };
  settings(): {
    categories: { id: string; name: string }[];
    uncategorizedName: string;
    projectCategories: Record<string, string>;
  };
}

async function withPaseo(
  use: (paseo: Paseo) => Promise<void>,
  info: TestInfo,
  project: string,
  origin?: string,
) {
  const root = mkdtempSync(join(tmpdir(), "paseo-categories-"));
  const home = join(root, "daemon-home");
  const repo = join(root, project);
  // Never inherit a host, workspace, agent, or Git configuration from the caller.
  const env = { PATH: process.env.PATH, HOME: root, PASEO_HOME: home };
  function run(command: string, ...args: string[]) {
    return execFileSync(command, args, { cwd: root, env, encoding: "utf8", timeout: 40_000 });
  }
  function cli(...args: string[]) {
    return JSON.parse(run("paseo", "--home", home, "--json", ...args));
  }
  function read(...path: string[]) {
    return JSON.parse(readFileSync(join(home, ...path), "utf8"));
  }
  function createProject(name: string, title: string, remote?: string) {
    const path = join(root, name);
    run("git", "init", "-q", "-b", "main", path);
    if (remote) run("git", "-C", path, "remote", "add", "origin", remote);
    run(
      "git", "-C", path,
      "-c", "user.name=E2E", "-c", "user.email=e2e@example.com",
      "commit", "--allow-empty", "-m", "Initial commit",
    );
    return cli("workspace", "create", "--isolation", "local", "--path", path, "--title", title);
  }

  try {
    mkdirSync(home);
    const config = {
      daemon: {
        listen: "127.0.0.1:0",
        relay: { enabled: false },
        cors: origin ? { allowedOrigins: [origin] } : undefined,
      },
      features: { webUi: { enabled: true }, dictation: { enabled: false } },
      pluginsEnabled: true,
    };
    writeFileSync(join(home, "config.json"), JSON.stringify(config));
    const daemon = cli("daemon", "start", "--timeout", "30");
    expect(daemon.home).toBe(home);
    expect(daemon.listen).toMatch(/^127\.0\.0\.1:[1-9]\d*$/);
    expect(cli("plugin", "install", plugin)).toMatchObject({ id: pluginId, status: "running" });
    const { workspaceId } = createProject(project, "Drag me");

    await use({
      url: `http://${daemon.listen}/`,
      serverId: read("paseo.pid").serverId,
      projectIds: () => cli("project", "ls").map((p: { projectId: string }) => p.projectId),
      createProject,
      renameWorkspace(id, title) {
        cli("workspace", "rename", id, title);
      },
      createWorktree(branch, background = false) {
        return cli(
          "workspace", "create", "--isolation", "worktree", "--path", repo,
          "--title", branch, "--new-branch", branch, ...(background ? ["--background"] : []),
        );
      },
      workspace(id = workspaceId) {
        const workspaces: Workspace[] = read("projects", "workspaces.v2.json");
        const workspace = workspaces.find((item) => item.workspaceId === id);
        if (!workspace) throw new Error(`Workspace ${id} missing from ${home}`);
        return workspace;
      },
      settings: () => read("plugin-settings", pluginId, "categories.json").values,
    });
  } finally {
    try {
      if (existsSync(join(home, "paseo.pid"))) {
        expect(cli("daemon", "stop", "--force").action).toBe("stopped");
      }
      const log = join(home, "daemon.log");
      if (info.status !== info.expectedStatus && existsSync(log)) {
        await info.attach("daemon.log", { path: log, contentType: "text/plain" });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
}

export const test = base.extend<{ paseo: Paseo; remote: Paseo }>({
  paseo: async ({}, use, info) => withPaseo(use, info, "example"),
  remote: async ({ paseo }, use, info) => withPaseo(use, info, "remote", new URL(paseo.url).origin),
});
