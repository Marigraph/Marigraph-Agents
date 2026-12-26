// A small picture of a coin's price trust for its own website or README. It follows the live mark.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]), TONE = { Firm: '#7fd0b5', Fair: '#9fc3ea', Thin: '#e4c27a', Weak: '#ef8fb1', 'No price': '#8193ad' };
export function badge(t) {
  const name = [...String(t.symbol || 'Coin').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')].slice(0, 12).join(''), text = t.level ? `${t.level} of 10, ${t.word.toLowerCase()}` : 'no price';
  const W = 300, notch = Array.from({ length: 10 }, (_, i) => { const h = i % 5 === 4 ? 16 : 10; return `<rect x="${14 + i * 8}" y="${46 - h}" width="5" height="${h}" fill="${i < t.level ? TONE[t.word] : '#3a4d70'}"/>`; }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="58" viewBox="0 0 ${W} 58" role="img" aria-label="${esc(`${name}: price trust ${text}, by Marigraph`)}"><rect width="${W}" height="58" rx="5" fill="#14284b"/><g font-family="system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif"><text x="14" y="21" font-size="13" fill="#c3d2da">${esc(name)} price trust</text>${notch}<text x="106" y="45" font-size="16" font-weight="600" fill="#fff">${text}</text><text x="${W - 14}" y="21" font-size="11" text-anchor="end" fill="#a9bac7">marigraph.dev</text></g></svg>`;
}
