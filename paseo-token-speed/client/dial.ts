// The dial stays still as readings change. Only the live state adds color.
export function dial(color = "currentColor") {
  return {
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round">
      <path d="M3.34 19 A10 10 0 1 1 20.66 19" stroke-opacity="0.32"/>
      <path d="M3.34 19 A10 10 0 0 1 17 5.34" stroke="${color}"/>
      <path d="M12 14 L15 8.8" stroke-width="2.4"/>
      <circle cx="12" cy="14" r="2.2" fill="currentColor" stroke="none"/>
    </svg>`,
  };
}
