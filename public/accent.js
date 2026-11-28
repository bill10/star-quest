// The accent: the UI's one glowing colour (Settings → Accent, server/theme.js, DESIGN.md's Accents). Any colour, as a hex;
// the six presets are the accents Star Quest always had, with their exact tokens. From one colour the rule below derives the
// four tokens mock.css uses: --c, --c-hi (hover, Send), --c-lo (pressed) and --on-c (the ink drawn on it), and keeps
// DESIGN.md's requirement: the accent reads as text on the darkest surfaces (6:1 or better on the Raised Plate, the
// lightest of them: the weakest preset, Rose, is 6.1:1), and a near-black ink tinted to its hue reads on it (7:1 or better,
// as mock.css promises for a pressed tool). A colour too dark for that is
// lifted, in lightness only, until it passes, and says so (adjusted). Pure: the server (GET /theme.js, the rim light of an
// SVG Vega) and the pages (Settings' custom colour) share it. Runs in the browser and under node --test (test/accent.test.js).

// Settings' order. A preset is stored in config.json by its name, as before, so an older build still reads it.
export const PRESETS = {
  citron: { name: 'Citron', c: '#dbe64f', hi: '#ebf47c', lo: '#c3cd3b', on: '#14110e' },
  blue: { name: 'Ion blue', c: '#4fc3ff', hi: '#84d6ff', lo: '#2aa9ec', on: '#04131f' },
  grey: { name: 'Space grey', c: '#c4ccd6', hi: '#dde3ea', lo: '#a7b0bc', on: '#12151a' },
  orange: { name: 'Solar orange', c: '#ff9b42', hi: '#ffb671', lo: '#ec8226', on: '#1c0f04' },
  violet: { name: 'Nebula violet', c: '#b993ff', hi: '#cfb4ff', lo: '#a077f2', on: '#140b24' },
  rose: { name: 'Rose', c: '#ff7096', hi: '#ff98b3', lo: '#f0507c', on: '#22060f' },
};
export const DEFAULT_ACCENT = 'grey';
// The surfaces the accent is drawn on as text (mock.css --ground, --surface, --surface-2): it must clear MIN on the
// lightest, and its ink ON_MIN on it. Both are above DESIGN.md's 4.5:1 floor, where every preset already is
export const SURFACES = ['#14110e', '#1d1915', '#26201b'];
export const MIN = 6, ON_MIN = 7;

export const isPreset = a => typeof a === 'string' && Object.hasOwn(PRESETS, a);
// '#abc' or '#aabbcc' (any case) → '#aabbcc', else null
export function hexOf(s) {
  if (typeof s !== 'string') return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map(x => x + x).join('') : m[1];
  return `#${h.toLowerCase()}`;
}
// A value config.json may hold for the accent: a preset's name or a hex. Anything else is null (the theme's own then)
export const accentValue = a => (isPreset(a) ? a : hexOf(a));

const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const toHex = rgb => `#${rgb.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
export function luminance(hex) {
  return rgbOf(hex).map(v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
}
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

function hsl(hex) {
  const [r, g, b] = rgbOf(hex).map(v => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}
function fromHsl(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return toHex([r, g, b].map(v => (v + m) * 255));
}

// The rule, for a colour that is not a preset: lift it until it reads on the Raised Plate; its hover a third of the way
// to white in lightness, its pressed shade 15% darker (and a little less saturated), its ink the hue at 7% lightness (at
// most 75% saturated), darkened further if it would miss ON_MIN
export function derive(hex) {
  const given = hexOf(hex);
  if (!given) return null;
  const [h, s] = hsl(given);
  let c = given, l = hsl(given)[2], adjusted = false;
  const lightest = SURFACES.at(-1);
  while (contrast(c, lightest) < MIN && l < 1) { l = Math.min(1, l + 0.005); c = fromHsl(h, s, l); adjusted = true; }
  let on = fromHsl(h, Math.min(s, 0.75), 0.07);
  for (let ol = 0.06; contrast(on, c) < ON_MIN && ol >= 0; ol -= 0.01) on = fromHsl(h, Math.min(s, 0.75), ol);
  return {
    c, hi: fromHsl(h, s, l + (1 - l) * 0.33), lo: fromHsl(h, s * 0.92, l * 0.85), on,
    ...(adjusted ? { adjusted: true, given } : {}),
  };
}

// The tokens for a stored value (a preset's name or a hex): a preset's exact ones (also for a hex that is a preset's
// colour), else derived. null for anything else
export function tokensOf(value) {
  if (isPreset(value)) { const { c, hi, lo, on } = PRESETS[value]; return { c, hi, lo, on }; }
  const hex = hexOf(value);
  if (!hex) return null;
  const preset = Object.values(PRESETS).find(p => p.c === hex);
  if (preset) { const { c, hi, lo, on } = preset; return { c, hi, lo, on }; }
  return derive(hex);
}
