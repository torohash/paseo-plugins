import { useEffect, useState } from "react";
import {
  getPaseoClient,
  type PluginHostSummary,
  type ProjectRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import type { PaseoProject, PaseoWorkspace } from "@getpaseo/client";
import { useToast } from "@getpaseo/plugin/client/ui";

// The entity hooks own row identity, selection and status. The directory SDK also
// supplies cross-host project equivalence and facts omitted from plugin snapshots.
interface Directory {
  projects: Map<string, PaseoProject>;
  workspaces: Map<string, PaseoWorkspace>;
}

export function useHostDetails(hosts: readonly PluginHostSummary[]) {
  const toast = useToast();
  const [directories, setDirectories] = useState(new Map<string, Directory>());
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let disposed = false;
    const cleanup: (() => void)[] = [];
    setError(undefined);
    async function connect(host: PluginHostSummary) {
      const api = getPaseoClient(host.serverId);
      const directory: Directory = { projects: new Map(), workspaces: new Map() };
      let ready = false;
      function publish() {
        if (!disposed && ready)
          setDirectories((prev) => new Map(prev).set(host.serverId, directory));
      }
      // Updates received during pagination take precedence over the fetched page.
      const changed = new Set<string>();
      const projectsChanged = new Set<string>();
      cleanup.push(
        api.projects.subscribe((event) => {
          const id = event.kind === "upsert" ? event.project.projectId : event.projectId;
          if (!ready) projectsChanged.add(id);
          if (event.kind === "upsert") directory.projects.set(id, event.project);
          else directory.projects.delete(id);
          publish();
        }),
      );
      cleanup.push(
        api.workspaces.subscribe((event) => {
          const id = event.kind === "upsert" ? event.workspace.id : event.id;
          if (!ready) changed.add(id);
          if (event.kind === "upsert") directory.workspaces.set(id, event.workspace);
          else directory.workspaces.delete(id);
          publish();
        }),
      );
      const { projects } = await api.projects.list();
      if (disposed) return;
      for (const p of projects)
        if (!projectsChanged.has(p.projectId)) directory.projects.set(p.projectId, p);
      const first = await api.workspaces.list({
        includeBackground: true,
        page: { limit: 200 },
        subscribe: {},
      });
      if (disposed) return first.subscription.release();
      cleanup.push(() => void first.subscription.release().catch((e) => toast.error(String(e))));
      let page: Awaited<ReturnType<typeof api.workspaces.list>> = first;
      while (!disposed) {
        for (const w of page.entries) if (!changed.has(w.id)) directory.workspaces.set(w.id, w);
        const cursor = page.pageInfo.nextCursor;
        if (!cursor) break;
        page = await api.workspaces.list({ includeBackground: true, page: { limit: 200, cursor } });
      }
      changed.clear();
      projectsChanged.clear();
      ready = true;
      publish();
    }
    for (const host of hosts) {
      if (host.status !== "online") continue;
      void connect(host).catch((e) => {
        if (!disposed) setError(host.label + " — " + String(e));
      });
    }
    return () => {
      disposed = true;
      for (const release of cleanup) release();
    };
  }, [hosts, revision, toast]);
  return {
    error,
    reload: () => setRevision((n) => n + 1),
    loading: hosts.some(
      (h) => !directories.has(h.serverId) && ["connecting", "online", "idle"].includes(h.status),
    ),
    workspace: (ref: WorkspaceRef) => directories.get(ref.hostId)?.workspaces.get(ref.id),
    project: (ref: ProjectRef) => directories.get(ref.hostId)?.projects.get(ref.id),
  };
}
