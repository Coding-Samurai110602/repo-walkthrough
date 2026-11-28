// Colour maths for the map and the code panel: WCAG 2.x relative luminance and contrast ratio, mixing,
// and lifting a colour until it reaches a contrast ratio on a background. Pure; tested in
// web/test/viewer/colour.test.js. Formula: https://www.w3.org/TR/WCAG21/#dfn-contrast-ratio

/** "#rgb", "#rrggbb" or "#rrggbbaa" (alpha ignored) to [r, g, b] in 0..255, or null. */
export function hexToRgb(hex) {
  if (typeof hex !== "string") return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(hex.trim());
  if (!m) return null;
  let s = m[1];
  if (s.length === 3) s = s.split("").map(c => c + c).join("");
  return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16));
}
export const rgbToHex = rgb => "#" + rgb.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("").toUpperCase();

export function luminance(rgb) {
  const [r, g, b] = rgb.map(v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Contrast ratio of two hex colours, 1..21. */
export function contrast(a, b) {
  const la = luminance(hexToRgb(a)), lb = luminance(hexToRgb(b));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
/** a + (b - a) * t per channel, on [r, g, b] arrays. */
export const mixRgb = (a, b, t) => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * t);
/** A translucent colour over a background, as the opaque colour you see. */
export const over = (fg, alpha, bg) => rgbToHex(mixRgb(hexToRgb(bg), hexToRgb(fg), alpha));

/** fg itself if it already reaches `min` on bg; else fg mixed toward white (dark bg) or black (light bg),
 *  in small steps, until it does. Keeps the hue family, so a lifted comment still reads as a comment. */
export function ensureContrast(fg, bg, min = 4.5) {
  const f = hexToRgb(fg), b = hexToRgb(bg);
  if (!f || !b) return null;
  if (contrast(fg, bg) >= min) return rgbToHex(f);
  const to = luminance(b) < 0.18 ? [255, 255, 255] : [0, 0, 0];
  for (let t = 0.05; t <= 1.0001; t += 0.05) {
    const c = rgbToHex(mixRgb(f, to, t));
    if (contrast(c, bg) >= min) return c;
  }
  return rgbToHex(to);
}
