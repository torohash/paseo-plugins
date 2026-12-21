import assert from "node:assert/strict";
import test from "node:test";
import { projectDeleteHandler } from "../index.server.ts";
import { deleteProjectRpc } from "../shared/project-delete.ts";
import { deleteProject, registerProjectDeletion } from "../client/project-delete.ts";

const projectId = "prj_123";
const input = { projectId, force: false };
const home = "/tmp/daemon home";
const env = { PASEO_HOME: home, PASEO_HOST: "unrelated:1234" };
const deleted = { projectId, removedWorkspaceIds: ["wks_1", "wks_2"] };
const blocked = {
  projectId,
  blocked: [
    {
      workspaceId: "wks_1",
      warnings: [{ message: "Dirty worktree" }, { message: "Running agent" }],
    },
    { workspaceId: "wks_2", warnings: [{ message: "Active job", plugin: { name: "Jobs" } }] },
  ],
};

for (const invalid of [
  { ...input, projectId: "" },
  { ...input, projectId: "--force" },
  { ...input, force: "false" },
]) {
  test(`rejects invalid deletion input ${JSON.stringify(invalid)}`, () => {
    assert.throws(() => deleteProjectRpc.input.parse(invalid));
  });
}

test("deletes once without force using the daemon home even with PASEO_HOST set", async (t) => {
  const exec = t.mock.fn(async () => ({ stdout: JSON.stringify(deleted) }));
  const remove = projectDeleteHandler(exec, env);
  assert.deepEqual(await remove(input), deleted);
  assert.deepEqual(
    exec.mock.calls.map((c) => c.arguments),
    [["paseo", ["--home", home, "--json", "project", "delete", projectId]]],
  );
});

test("confirmation adds --force and uses the daemon's bundled CLI", async (t) => {
  const exec = t.mock.fn(async () => ({ stdout: JSON.stringify(deleted) }));
  const remove = projectDeleteHandler(exec, { ...env, PASEO_CLI: "/opt/Paseo/bin/paseo" });
  await remove({ ...input, force: true });
  assert.deepEqual(
    exec.mock.calls.map((c) => c.arguments),
    [
      [
        "/opt/Paseo/bin/paseo",
        ["--home", home, "--json", "project", "delete", projectId, "--force"],
      ],
    ],
  );
});

test("missing daemon home prevents deletion on an unintended host", async (t) => {
  const exec = t.mock.fn();
  await assert.rejects(projectDeleteHandler(exec, {})(input), /PASEO_HOME/);
  assert.equal(exec.mock.callCount(), 0);
});

function cliError(code, message, details) {
  return Object.assign(new Error("Command failed"), {
    code: 1,
    stderr: JSON.stringify({ error: { code, message, details } }),
  });
}

test("a blocked deletion returns every workspace warning without retrying", async (t) => {
  const exec = t.mock.fn(async () => {
    throw cliError("PROJECT_REMOVE_BLOCKED", "Project removal blocked", blocked);
  });
  const result = await projectDeleteHandler(exec, env)(input);
  assert.deepEqual(deleteProjectRpc.output.parse(result), blocked);
  assert.equal(exec.mock.callCount(), 1);
});

test("a late warning preserves the IDs already archived by Paseo", async () => {
  const partial = { ...blocked, removedWorkspaceIds: ["wks_0"] };
  const remove = projectDeleteHandler(async () => {
    throw cliError("PROJECT_REMOVE_BLOCKED", "Project removal blocked", partial);
  }, env);
  assert.deepEqual(deleteProjectRpc.output.parse(await remove(input)), partial);
});

for (const [name, error, message, force = false] of [
  ["ordinary CLI failure", cliError("PROJECT_DELETE_FAILED", "Busy"), "Busy"],
  [
    "wrong project",
    cliError("PROJECT_REMOVE_BLOCKED", "Wrong ID", { ...blocked, projectId: "other" }),
    "Wrong ID",
  ],
  [
    "no warnings",
    cliError("PROJECT_REMOVE_BLOCKED", "Missing warnings", { projectId, blocked: [] }),
    "Missing warnings",
  ],
  [
    "blocked force",
    cliError("PROJECT_REMOVE_BLOCKED", "Still blocked", blocked),
    "Still blocked",
    true,
  ],
  ["process error", new Error("spawn paseo ENOENT"), "spawn paseo ENOENT"],
  ["plain stderr", Object.assign(new Error(), { code: 1, stderr: "CLI failed\n" }), "CLI failed"],
  [
    "unexpected exit",
    Object.assign(cliError("PROJECT_REMOVE_BLOCKED", "Blocked", blocked), { code: 2 }),
    "Command failed",
  ],
]) {
  test(`${name} surfaces an error instead of offering force`, async () => {
    const remove = projectDeleteHandler(async () => {
      throw error;
    }, env);
    await assert.rejects(remove({ projectId, force }), { message });
  });
}

for (const stdout of ["invalid", "{}", JSON.stringify({ ...deleted, projectId: "other" })]) {
  test(`does not accept an invalid success response: ${stdout}`, async () => {
    const remove = projectDeleteHandler(async () => ({ stdout }), env);
    await assert.rejects(remove(input), /削除結果/);
  });
}

function install(t, serverId) {
  const rpc = t.mock.fn(async () => deleted);
  const hosts = { list: async () => ({ self: { serverId } }) };
  const stop = registerProjectDeletion({ paseo: { hosts }, rpc });
  t.after(stop);
  return { rpc, stop };
}

test("force uses the project host's RPC even when another host has the same project ID", async (t) => {
  const local = install(t, "local");
  const remote = install(t, "remote");
  await deleteProject({ id: projectId, hostId: "remote" }, true);
  assert.equal(local.rpc.mock.callCount(), 0);
  assert.deepEqual(
    remote.rpc.mock.calls.map((c) => c.arguments),
    [[deleteProjectRpc, { projectId, force: true }]],
  );
});

test("a disconnected installation cannot redirect confirmation to the sidebar host", async (t) => {
  const local = install(t, "local");
  const remote = install(t, "remote");
  remote.stop();
  await assert.rejects(deleteProject({ id: projectId, hostId: "remote" }, true), /対象ホスト/);
  assert.equal(local.rpc.mock.callCount(), 0);
  assert.equal(remote.rpc.mock.callCount(), 0);
});
