// Palette contract. Colours are sRGB hex strings ('#rrggbb').

export interface Palette {
  id: string;
  name: string;
  /** 3–7 stops, dark → bright. */
  stops: readonly string[];
  background: string;
  accent: string;
}

/** What the engine, the preset cards and the UI accent consume. */
export interface ResolvedPalette {
  stops: readonly string[];
  background: string;
  accent: string;
}
