// Persona sigils: a small, colourful badge per persona so a seat can be recognised at a glance.
// A sigil is { shape, a, b, glyph }: a shape filled with a two-colour gradient and one white glyph.
// Pure string output, so the same code runs in the room (browser) and the bridge (Node).

const SHAPES = {
  circle: '<circle cx="16" cy="16" r="15"/>',
  hex: '<polygon points="16,1 29.5,8.5 29.5,23.5 16,31 2.5,23.5 2.5,8.5"/>',
  shield: '<path d="M16 1 L29 5 V15 C29 23 23.5 28.5 16 31 C8.5 28.5 3 23 3 15 V5 Z"/>',
  diamond: '<polygon points="16,0.5 31.5,16 16,31.5 0.5,16"/>',
  square: '<rect x="1.5" y="1.5" width="29" height="29" rx="8"/>',
};
export const SIGIL_SHAPES = Object.keys(SHAPES);

const PALETTE = [['#ff6b6b', '#c0392b'], ['#ffb347', '#e67e22'], ['#f7d154', '#c9a227'], ['#7bd389', '#2e8b57'], ['#4ecdc4', '#1a8f87'],
  ['#5dade2', '#1f618d'], ['#a29bfe', '#6c5ce7'], ['#fd79a8', '#c2185b'], ['#b2bec3', '#57606f'], ['#e17055', '#8e3b2a']];
const GLYPHS = ['✦', '◆', '✧', '☉', '✶', '❖', '✺', '◉'];

const hash = (s = '') => { let h = 2166136261; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A steady sigil for anything without its own: the same id always gives the same badge. */
export function fallbackSigil(id = '') {
  const h = hash(id);
  const [a, b] = PALETTE[h % PALETTE.length];
  return { shape: SIGIL_SHAPES[(h >>> 4) % SIGIL_SHAPES.length], a, b, glyph: GLYPHS[(h >>> 8) % GLYPHS.length] };
}

/** The sigil as an inline SVG string. `label` becomes its accessible name. */
export function sigilSvg(sigil, { size = 28, label = '', id = '' } = {}) {
  const s = sigil || fallbackSigil(id || label);
  const gid = `sg-${hash(`${id}|${s.a}|${s.b}|${s.shape}`).toString(36)}`;
  const shape = (SHAPES[s.shape] || SHAPES.circle).replace('/>', ` fill="url(#${gid})" stroke="rgba(255,255,255,.55)" stroke-width="1"/>`);
  const fs = s.shape === 'diamond' ? 12.5 : 15;
  return `<svg class="sigil" viewBox="0 0 32 32" width="${size}" height="${size}" role="img" aria-label="${attr(label || 'Persona sigil')}" xmlns="http://www.w3.org/2000/svg">`
    + `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${attr(s.a)}"/><stop offset="1" stop-color="${attr(s.b)}"/></linearGradient></defs>`
    + shape
    + `<text x="16" y="16" dy=".36em" text-anchor="middle" font-size="${fs}" font-weight="700" fill="#fff" font-family="Georgia, 'Segoe UI Symbol', 'Apple Symbols', serif">${attr(s.glyph || '✦')}</text></svg>`;
}
