import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const projectId = z.string().regex(/^[^-\s\0][^\s\0]*$/);
const removedWorkspaceIds = z.array(z.string());
const warning = z.object({
  message: z.string().min(1),
  plugin: z.object({ name: z.string() }).optional(),
});
const blockedWorkspace = z.object({
  workspaceId: z.string().min(1),
  warnings: z.array(warning).min(1),
});

export const deletedProject = z.object({ projectId, removedWorkspaceIds });
export const blockedProject = z.object({
  projectId,
  removedWorkspaceIds: removedWorkspaceIds.optional(),
  blocked: z.array(blockedWorkspace).min(1),
});

export const deleteProjectRpc = defineRpc({
  name: "project.delete",
  input: z.object({ projectId, force: z.boolean() }),
  output: z.union([blockedProject, deletedProject]),
});
