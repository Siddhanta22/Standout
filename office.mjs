// Small helpers for reading the files Office makes.
export const plain = (xml) => xml.replace(/<[^>]*>/g, '').replace(/&(lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (_, c) => ({ lt: '<', gt: '>', quot: '"', apos: "'" })[c.toLowerCase()] ?? String.fromCodePoint(Math.min(/^#x/i.test(c) ? parseInt(c.slice(2), 16) : +c.slice(1), 0x10ffff))).replace(/&amp;/g, '&')
export const escaped = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const attribute = (tag, name) => { const v = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]; return v === undefined ? v : plain(v) }

// How a number looks with its format, such as £22.50 for 22.5. Undefined for formats this doesn't know.
export const BUILT_IN = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%' }
export function dressed(value, code) {
  if (typeof value !== 'number' || !code || code === 'General') return undefined
  const parts = code.split(';'), part = value < 0 && parts[1] ? parts[1] : value === 0 && parts[2] ? parts[2] : parts[0], own = part !== parts[0] || value >= 0
  const text = part.replace(/\[\$([^\]-]*)[^\]]*\]/g, '"$1"').replace(/\[[^\]]*\]|_.|\*./g, ''), pieces = text.match(/"[^"]*"|\\.|[#0,.?]+|[^"\\#0,.?]+/g) ?? [], at = pieces.findIndex((p) => /^[#0,.?]+$/.test(p) && /[#0?]/.test(p))
  if (at < 0 || pieces.some((p, i) => i !== at && !/^["\\]/.test(p) && /[a-z@/?#0]/i.test(p))) return undefined
  const digits = pieces[at], [whole, after = ''] = digits.split('.'), least = (after.match(/0/g) ?? []).length
  const number = (Math.abs(value) * (/%/.test(text) ? 100 : 1)).toLocaleString('en-US', { useGrouping: whole.includes(','), minimumFractionDigits: least, maximumFractionDigits: after.length })
  return `${own ? '' : '-'}${pieces.map((p, i) => (i === at ? number : p.startsWith('"') ? p.slice(1, -1) : p.startsWith('\\') ? p[1] : p)).join('')}`.trim()
}
