import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PluginClientContext, ProjectRef } from "@getpaseo/plugin/client";
import { deleteProjectRpc } from "../shared/project-delete.ts";

// Paseo evaluates one client bundle per installation but mounts only one sidebar.
// Only the installation's own client.rpc can reach its daemon's plugin server.
type DeleteProject = (
  input: RpcInput<typeof deleteProjectRpc>,
) => Promise<RpcOutput<typeof deleteProjectRpc>>;
type Lookup = (hostId: string) => Promise<DeleteProject>;
const key = Symbol.for("paseo-workspace-categories.project.delete");
const shared = globalThis as typeof globalThis & { [key]?: Set<Lookup> };
const installations = (shared[key] ??= new Set<Lookup>());

export function registerProjectDeletion(client: PluginClientContext) {
  let serverId: string | undefined;
  const lookup: Lookup = async (hostId) => {
    serverId ??= (await client.paseo.hosts.list()).self.serverId;
    if (serverId !== hostId)
      throw new Error("対象ホストで Workspace Categories を有効にしてください");
    return (input) => client.rpc(deleteProjectRpc, input);
  };
  installations.add(lookup);
  return () => {
    installations.delete(lookup);
  };
}

export async function deleteProject(ref: ProjectRef, force: boolean) {
  // Resolve the host before issuing any command, including a confirmed retry.
  const remove = await Promise.any([...installations].map((lookup) => lookup(ref.hostId))).catch(
    (error: AggregateError) => {
      throw new Error([...new Set(error.errors.map((e) => e.message))].join("\n"));
    },
  );
  return remove({ projectId: ref.id, force });
}
