const WINDOW_MS = 1000;
const UPDATE_MS = 150;
const FIRST_MS = 100;
const GAP_MS = 500;

export type Speed = { tokens: number; chars: number };

// Heuristic for mixed Japanese and English. No model tokenizer or message storage.
function count(text: string) {
  let chars = 0;
  let tokens = 0;
  for (const char of text) {
    chars++;
    const code = char.codePointAt(0)!;
    if (code < 128) tokens += 0.25;
    else if (code >= 0x3040 && code <= 0x30ff) tokens += 0.6;
    else tokens += code > 0xffff ? 2 : 1;
  }
  return { chars, tokens };
}

export function createMeter() {
  const samples: { time: number; chars: number; tokens: number }[] = [];
  let lastUpdate: number | undefined;

  return (text: string, time: number): Speed | undefined => {
    if (!text) return;
    const prev = samples[samples.length - 1];
    if (!prev || time < prev.time || time - prev.time > GAP_MS) {
      // The arrival of the first chunk starts the clock. Its own duration is unknown.
      samples.length = 0;
      samples.push({ time, chars: 0, tokens: 0 });
      lastUpdate = undefined;
      return;
    }
    const delta = count(text);
    const chars = prev.chars + delta.chars;
    const tokens = prev.tokens + delta.tokens;
    samples.push({ time, chars, tokens });
    if (lastUpdate !== undefined && time - lastUpdate < UPDATE_MS) return;
    while (samples[0].time < time - WINDOW_MS) samples.shift();
    const start = samples[0];
    if (time - start.time < FIRST_MS) return;
    lastUpdate = time;
    const seconds = (time - start.time) / 1000;
    return {
      tokens: Math.round((tokens - start.tokens) / seconds),
      chars: Math.round((chars - start.chars) / seconds),
    };
  };
}
