export function hasCoarsePointer() {
  const scope = globalThis as unknown as { matchMedia(query: string): { matches: boolean } };
  return scope.matchMedia("(pointer: coarse)").matches;
}
