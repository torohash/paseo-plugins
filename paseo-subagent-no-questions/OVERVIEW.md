# Subagent No Questions

Denies question permission requests from subagents so they do not wait for the user. The subagent receives a message telling it to ask its parent agent with `send_agent_prompt` instead. Agents created directly by the user are unaffected.
