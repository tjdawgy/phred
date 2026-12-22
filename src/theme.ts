// Phred's design system: the ONE place for colors, spacing, corner radii and
// font sizes. Every screen uses these (in CSS as var(--…), see cssVariables()).
// vite.config.ts injects them into each HTML page and the manifest, and
// scripts/make-icons.py reads `bg` from here for the app icon.

/** Always dark, calm. One accent (mint). Muted status colors, no harsh red. */
export const colors = {
  bg: '#0B0F14', // app background (also manifest, theme and launch color)
  card: '#151B23',
  cardPressed: '#1A222C',
  border: '#232C37', // subtle 1px borders
  track: '#232C37', // empty part of rings and bars
  text: '#E8EDF2',
  muted: '#8B97A4', // small labels
  faint: '#5D6874',
  accent: '#5FD8C0', // mint/teal
  accentLight: '#BFF0E5', // a lighter part of an accent bar (hand-entered Zone 2)
  onAccent: '#06231E', // text on accent buttons
  good: '#7CC492', // green
  moderate: '#E2B562', // amber
  low: '#E8866E', // coral (used for errors too)
  shadow: 'rgba(0, 0, 0, 0.4)', // toast shadow
  camera: '#000000', // behind the live camera preview (barcode scanner)
  cameraDim: 'rgba(0, 0, 0, 0.55)', // outside the scanner's target box
} as const;

export type Status = 'good' | 'moderate' | 'low';

/** Spacing scale in px. */
export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40 } as const;

export const radius = { card: 18, control: 14, small: 10 } as const;

/** Font sizes in px. Inputs must stay ≥ 16 (stops iOS zooming in). */
export const fontSize = {
  xs: 12, // tiny captions
  sm: 13, // labels (muted)
  body: 16,
  md: 17,
  lg: 20, // card values
  xl: 28, // page titles, big card numbers
  big: 34,
  hero: 56, // readiness number
} as const;

/** Fixed layout sizes in px. */
export const layout = {
  tabBar: 56, // bottom tab bar height, above the home-indicator safe area
} as const;

export const font = {
  family: '-apple-system, BlinkMacSystemFont, system-ui, sans-serif',
  mono: 'ui-monospace, Menlo, monospace',
} as const;

/** Every token as a CSS custom property, e.g. --c-accent, --space-4, --fs-sm, --r-card. */
export function cssVariables(): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(colors)) vars[`--c-${kebab(k)}`] = v;
  for (const [k, v] of Object.entries(space)) vars[`--space-${k}`] = `${v}px`;
  for (const [k, v] of Object.entries(radius)) vars[`--r-${k}`] = `${v}px`;
  for (const [k, v] of Object.entries(fontSize)) vars[`--fs-${k}`] = `${v}px`;
  vars['--tab-bar-h'] = `${layout.tabBar}px`;
  vars['--font'] = font.family;
  vars['--font-mono'] = font.mono;
  return vars;
}

/** A ready-to-inject `:root { … }` block. */
export function cssRootBlock(): string {
  const body = Object.entries(cssVariables())
    .map(([k, v]) => `${k}:${v}`)
    .join(';');
  return `:root{${body}}`;
}

function kebab(s: string): string {
  return s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}
