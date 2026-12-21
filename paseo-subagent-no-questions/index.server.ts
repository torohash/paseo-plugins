import type { PluginServerContext } from "@getpaseo/plugin/server";

const DENY_MESSAGE =
  "Subagents must not ask the user questions. Send the question to the parent agent with send_agent_prompt and continue after receiving the answer.";

export default function contribute(server: PluginServerContext) {
  server.addHook("agent.permission.before", async ({ agent, request }, { paseo }) => {
    if (agent.parentAgentId === null || request.kind !== "question") {
      return;
    }
    await paseo.agents.ref(agent.id).respondToPermission({
      requestId: request.id,
      response: { behavior: "deny", message: DENY_MESSAGE },
    });
  });
  return () => {};
}
