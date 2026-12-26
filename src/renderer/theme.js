/**
 * BoomCursor — renderer/theme.js
 * -------------------------------------------------------------
 * Tokens visuels Canvas du design system « Arcade Papier Premium ».
 * Pendant Canvas des variables CSS de styles/theme.css : une seule
 * source de vérité pour les couleurs et les polices des rendus.
 */

export const COLORS = {
  ink: '#1b1712',
  paper: '#f2ede3',
  card: '#f7f3ea',
  cream: '#f2ede3',
  white: '#ffffff',
  orange: '#e8590c',
  orangeDeep: '#d9480f',
  red: '#c92a2a',
  redBright: '#e02424',
  bordeaux: '#991b1b',
  chevron: '#991b1b',
  yellow: '#facc15',
  aoeFill: '#fdba74',
  stickDark: '#b91c1c',
  stickLight: '#ef4444',
  stickHighlight: '#fca5a5',
  zoneFill: '#fff5f5',
  hatch: 'rgba(224,36,36,0.28)',
  laserWarn: '#e02424',
  laserGlow: '#ef4444',
  laserCore: '#fff7ed',
};

/* Mode contraste élevé / daltonien : palette mutée en direct.
   Les rendus lisent COLORS à chaque frame (arena, hazards, laser),
   donc le basculement est immédiat, sans rechargement. */
let highContrast = false;

export function isHighContrast() {
  return highContrast;
}

export function setHighContrast(value) {
  highContrast = !!value;
  const c = COLORS;
  if (highContrast) {
    // Zone sûre bleue, danger orange profond hachuré dense,
    // laser bleu/blanc — aucun couple rouge/vert trompeur.
    c.zoneFill = '#dceaff';
    c.redBright = '#c2410c';
    c.bordeaux = '#1e3a8a';
    c.chevron = '#1d4ed8';
    c.hatch = 'rgba(194,65,12,0.52)';
    c.aoeFill = '#fdba74';
    c.laserWarn = '#1e3a8a';
    c.laserGlow = '#2563eb';
    c.laserCore = '#ffffff';
  } else {
    c.zoneFill = '#fff5f5';
    c.redBright = '#e02424';
    c.bordeaux = '#7f1d1d';
    c.chevron = '#991b1b';
    c.hatch = 'rgba(224,36,36,0.28)';
    c.aoeFill = '#fdba74';
    c.laserWarn = '#e02424';
    c.laserGlow = '#e8590c';
    c.laserCore = '#fff7ed';
  }
}

export const FONTS = {
  display: '"Bricolage Grotesque", "Arial Black", ui-sans-serif, system-ui, sans-serif',
  ui: 'Manrope, Inter, "Segoe UI", system-ui, sans-serif',
  mono: '"JetBrains Mono", ui-monospace, Menlo, monospace',
};

export const FONT_UI = FONTS.ui;
export const FONT_DISPLAY = FONTS.display;
export const FONT_MONO = FONTS.mono;
