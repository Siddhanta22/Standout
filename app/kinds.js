// What can go with a request. The page uses this to answer at once, and the server to have the last word.
export const MOST = 5, LARGEST = 10 * 1024 * 1024

const starts = (bytes, ...first) => first.every((b, i) => bytes[i] === b)
const letters = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to))
// Goes by what the file holds, not by what it's called. Null if the agents couldn't read it.
function kindOf(bytes) {
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10)) return 'png'
  if (starts(bytes, 0xff, 0xd8, 0xff)) return 'jpg'
  if (/^GIF8[79]a/.test(letters(bytes, 0, 6))) return 'gif'
  if (letters(bytes, 0, 4) === 'RIFF' && letters(bytes, 8, 12) === 'WEBP') return 'webp'
  if (letters(bytes, 0, 5) === '%PDF-') return 'pdf'
  if (bytes.includes(0)) return null
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return 'text' } catch { return null }
}
const office = (name, bytes) => starts(bytes, 0x50, 0x4b, 3, 4) || starts(bytes, 0xd0, 0xcf, 0x11, 0xe0) || /\.(docx?|xlsx?|pptx?|zip|numbers|pages|key)$/i.test(name)
const secret = (name, bytes) => (/^\.env(\.|$)/i.test(name) && !/example|sample/i.test(name)) || /^\.(npmrc|envrc|netrc)$/i.test(name) || /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(letters(bytes, 0, 5000))

// { kind }, or { problem } in words for the person who added it.
export function check(name, bytes) {
  if (bytes.length > LARGEST) return { problem: 'Each file can be up to 10 MB.' }
  if (secret(name, bytes)) return { problem: `${name} holds private keys, so it can’t be added.` }
  const kind = kindOf(bytes)
  if (kind && !(kind === 'text' && office(name, bytes))) return { kind }
  return { problem: office(name, bytes) ? 'Word, Excel, PowerPoint and zip files can’t be read. Save it as a PDF or CSV, then add that.' : `${name} can’t be read. You can add pictures, PDFs, text, CSV and code.` }
}
export const isPicture = (name) => /\.(png|jpg|gif|webp)$/i.test(name)
