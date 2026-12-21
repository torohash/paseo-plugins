Shows account usage for services that do not expose it through Paseo's built-in sources.

Antigravity reads the record written by `antigravity-usage-update` at `$XDG_STATE_HOME/omarchy/agents/usage/antigravity.json`. Fireworks Nexus reads the monthly and 5-hour plan usage for the account of the API key found in `FIREWORKS_NEXUS_API_KEY`, `FIREWORKS_API_KEY`, or `~/.pi/agent/auth.json`. The Fireworks key is sent only to `api.fireworks.ai`.
