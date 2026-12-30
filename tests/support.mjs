import fs from 'node:fs'
import path from 'node:path'
export function workspace(t) {
  fs.mkdirSync('.build', { recursive: true })
  const dir = fs.mkdtempSync(path.resolve('.build/session-'))
  t.after(() => {
    if (path.dirname(dir) === path.resolve('.build') && path.basename(dir).startsWith('session-'))
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
  })
  return dir
}
export function pdf(label) {
  let out = '%PDF-1.4\n'
  const stream = 'BT /F1 12 Tf 30 100 Td (' + label + ') Tj ET'
  const refs = []
  for (const obj of [
    '/Type /Catalog /Pages 2 0 R',
    '/Type /Pages /Count 1 /Kids [3 0 R]',
    '/Type /Page /Parent 2 0 R /MediaBox [0 0 260 180] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R',
    '/Type /Font /Subtype /Type1 /BaseFont /Helvetica',
    '/Length ' + stream.length,
  ]) {
    refs.push(out.length)
    out +=
      refs.length +
      ' 0 obj\n<< ' +
      obj +
      ' >>\n' +
      (refs.length === 5 ? 'stream\n' + stream + '\nendstream\n' : '') +
      'endobj\n'
  }
  const x = out.length
  out +=
    'xref\n0 6\n0000000000 65535 f \n' +
    refs.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' +
    x +
    '\n%%EOF\n'
  return Buffer.from(out)
}
