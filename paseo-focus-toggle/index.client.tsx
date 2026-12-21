import type { PluginClientContext } from "@getpaseo/plugin/client";
import { installFocusToggle } from "./client/web";

export default function contribute(client: PluginClientContext) {
  return installFocusToggle({
    focusComposer() {
      const [composer] = client.composers({ focused: true });
      if (!composer) return false;
      composer.focus().catch((error: unknown) => {
        console.warn("[paseo-focus-toggle] Could not focus the message input", error);
      });
      return true;
    },
  });
}
