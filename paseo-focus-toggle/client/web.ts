import { Platform } from "react-native";

// This plugin typechecks without the DOM library. Declare only what this module uses.
interface DomElement {
  readonly parentElement: DomElement | null;
  readonly tagName: string;
  closest(selector: string): DomElement | null;
  querySelector(selector: string): DomElement | null;
  getClientRects(): { readonly length: number };
  focus(options?: { preventScroll?: boolean }): void;
  blur(): void;
}

interface DomKeyboardEvent {
  readonly key: string;
  readonly code: string;
  readonly keyCode: number;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly repeat: boolean;
  readonly isComposing: boolean;
  readonly defaultPrevented: boolean;
  preventDefault(): void;
  stopImmediatePropagation(): void;
}

type KeyListener = (event: DomKeyboardEvent) => void;

declare const window: {
  addEventListener(type: "keydown", listener: KeyListener, capture: boolean): void;
  removeEventListener(type: "keydown", listener: KeyListener, capture: boolean): void;
};

declare const document: {
  readonly activeElement: DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
};

// Selectors that Paseo's own keyboard handling uses to decide the focus scope.
const TERMINAL = "[data-testid='terminal-surface'], .xterm";
const COMMAND_CENTER = "[data-testid='command-center-panel'], [data-testid='command-center-input']";
const MESSAGE_INPUT = "[data-testid='message-input-root']";
const CHAT_SCROLL = "[data-testid='agent-chat-scroll']";
const MESSAGE_INPUT_FIELD = `${MESSAGE_INPUT} textarea, ${MESSAGE_INPUT} [contenteditable='true']`;

export interface FocusToggleOptions {
  /** Focus the composer of the focused agent. Returns false when there is none. */
  focusComposer(): boolean;
}

function isToggleKey(event: DomKeyboardEvent): boolean {
  if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return false;
  return event.code === "KeyL" || event.key.toLowerCase() === "l";
}

/** The chat scroller in the same pane as `from`. */
function findChatScroll(from: DomElement): DomElement | null {
  for (let node = from.parentElement; node; node = node.parentElement) {
    const scroll = node.querySelector(CHAT_SCROLL);
    if (scroll) return scroll;
  }
  return null;
}

/** A message input on screen, for drafts that `composers()` cannot reach. */
function findVisibleMessageInput(): DomElement | null {
  const fields = document.querySelectorAll(MESSAGE_INPUT_FIELD);
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (field && field.getClientRects().length > 0) return field;
  }
  return null;
}

function leaveMessageInput(active: DomElement, input: DomElement): void {
  const scroll = findChatScroll(input);
  active.blur();
  scroll?.focus({ preventScroll: true });
}

function enterMessageInput(options: FocusToggleOptions): boolean {
  if (options.focusComposer()) return true;
  const field = findVisibleMessageInput();
  if (!field) return false;
  field.focus();
  return true;
}

/**
 * Ctrl+L toggles focus between the message input and the chat.
 * Paseo's built-in "Focus message input" must be unbound from Ctrl+L,
 * because Paseo stops the key event before plugins can see it.
 */
export function installFocusToggle(options: FocusToggleOptions): () => void {
  if (Platform.OS !== "web") return () => {};

  const onKeyDown: KeyListener = (event) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (!isToggleKey(event)) return;

    const active = document.activeElement;
    // Keep Ctrl+L for terminals (clear screen) and the Command Center, as Paseo does.
    if (active?.closest(TERMINAL) || active?.closest(COMMAND_CENTER)) return;

    const input = active?.closest(MESSAGE_INPUT) ?? null;
    if (active && input) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) leaveMessageInput(active, input);
      return;
    }

    if (event.repeat) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (enterMessageInput(options)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };

  window.addEventListener("keydown", onKeyDown, true);
  return () => window.removeEventListener("keydown", onKeyDown, true);
}
