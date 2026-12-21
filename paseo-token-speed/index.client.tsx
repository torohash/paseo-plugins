import type { PluginClientContext, PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import { usePaseo } from "@getpaseo/plugin/client";
import { ComposerPill } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { dial } from "./client/dial";
import { createMeter, type Speed } from "./client/speed";

// The host can remount the composer between streaming and idle states.
// Keep only numeric readings, scoped to this plugin installation.
const recent = new Map<string, Speed>();

function TokenSpeed({ agentId, host, theme }: PluginComposerPillItemProps) {
  const key = JSON.stringify([host.id, agentId]);
  const paseo = usePaseo();
  const [speed, setSpeed] = useState<Speed | null>(null);
  const [last, setLast] = useState(false);
  const [characters, setCharacters] = useState(false);

  useEffect(() => {
    let measure = createMeter();
    let messageId: string | undefined;
    let finishTimer: ReturnType<typeof setTimeout> | undefined;
    function reset() {
      clearTimeout(finishTimer);
      measure = createMeter();
      messageId = undefined;
      setSpeed(recent.get(key) ?? null);
      setLast(recent.has(key));
    }

    reset();
    const stop = paseo.agents.ref(agentId).timeline.subscribe(({ event }) => {
      switch (event.type) {
        case "replacement":
        case "rewind":
          recent.delete(key);
          reset();
          return;
        case "turn_started":
        case "turn_failed":
        case "turn_canceled":
        case "subscription_restored":
        case "error":
          reset();
          return;
        case "timeline": {
          const { item } = event;
          if (item.type !== "assistant_message") return;
          if (item.messageId !== messageId) {
            reset();
            messageId = item.messageId;
          }
          const next = measure(item.text, Date.now());
          if (!next) return;
          recent.delete(key);
          recent.set(key, next);
          if (recent.size > 32) recent.delete(recent.keys().next().value!);
          setSpeed(next);
          setLast(false);
          clearTimeout(finishTimer);
          finishTimer = setTimeout(() => setLast(true), 4000);
        }
      }
    });
    void stop.ready.catch(() => stop());
    return () => {
      stop();
      clearTimeout(finishTimer);
    };
  }, [paseo, agentId, key]);

  const live = speed && !last;
  const unit = characters ? "字/秒" : "tok/s";
  const value = speed ? (characters ? speed.chars : speed.tokens) : "—";
  const description = characters
    ? "文字数/秒 · タップでトークン表示"
    : "推定トークン数/秒 · タップで文字数表示";
  return (
    <ComposerPill
      icon={dial(live ? theme.colors.statusSuccess : undefined)}
      label={`${value} ${unit}`}
      title={`${last ? "前回の" : ""}${description}`}
      onPress={() => setCharacters((value) => !value)}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  return client.addComposerPillItem({ id: "speed", title: "Token Speed", Component: TokenSpeed });
}
