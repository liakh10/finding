// The mark: the closed cinnabar figure of a finding (ratio 2:3) on night ink. Used for the favicon, the header and the card.
import { figurePoints } from './bench.js';

const d = (size, pad) => {
  const pts = figurePoints(0, 100, 240);
  // the figure spans about 0.31..0.69 of its square; scale it to fill the mark with a margin
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const s = (size - 2 * pad) / Math.max(maxX - minX, maxY - minY);
  const ox = (size - (maxX - minX) * s) / 2, oy = (size - (maxY - minY) * s) / 2;
  return pts.map((p, i) => `${i ? 'L' : 'M'}${(ox + (p[0] - minX) * s).toFixed(2)} ${(oy + (p[1] - minY) * s).toFixed(2)}`).join('') + 'Z';
};

/** inline mark for the header (currentColor ground is transparent; the figure is cinnabar) */
export function markSVG({ size = 24 } = {}) {
  return `<svg class="mark" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><path d="${d(64, 6)}" fill="none" stroke="#e0452c" stroke-width="3.2" stroke-linejoin="round"/></svg>`;
}

export function faviconSVG() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#10161a"/><path d="${d(64, 10)}" fill="none" stroke="#e0452c" stroke-width="3.6" stroke-linejoin="round"/></svg>\n`;
}

export function markPath(size, pad) { return d(size, pad); }
