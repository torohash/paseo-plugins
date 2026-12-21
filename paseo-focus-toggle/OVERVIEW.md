Ctrl+L toggles keyboard focus between the message input and the chat of the focused agent.

- With the message input focused, Ctrl+L leaves the input and focuses the chat, so the arrow keys, Page Up, Page Down, Home, and End scroll the conversation.
- Anywhere else, Ctrl+L focuses the message input of the focused agent.
- In a terminal and in the Command Center, Ctrl+L keeps its usual behavior.

## Setup

Paseo binds Ctrl+L to "Focus message input" and handles the key before plugins see it. Remove that binding in Settings > Shortcuts so this plugin receives Ctrl+L.

## Limits

The plugin works in the desktop and web apps only. It reads no data and sends nothing over the network.
