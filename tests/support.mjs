import fs from 'node:fs'
import path from 'node:path'
export function workspace(context) {
  fs.mkdirSync('.build', { recursive: true })
  const sessionDir = fs.mkdtempSync(path.resolve('.build/session-'))
  context.after(() => {
    if (
      path.dirname(sessionDir) === path.resolve('.build') &&
      path.basename(sessionDir).startsWith('session-')
    )
      fs.rmSync(sessionDir, { recursive: true, force: true, maxRetries: 4 })
  })
  return sessionDir
}
export function pdf(label) {
  let pdfText = '%PDF-1.4\n'
  const stream = 'BT /F1 12 Tf 30 100 Td (' + label + ') Tj ET'
  const objectOffsets = []
  for (const pdfObject of [
    '/Type /Catalog /Pages 2 0 R',
    '/Type /Pages /Count 1 /Kids [3 0 R]',
    '/Type /Page /Parent 2 0 R /MediaBox [0 0 260 180] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R',
    '/Type /Font /Subtype /Type1 /BaseFont /Helvetica',
    '/Length ' + stream.length,
  ]) {
    objectOffsets.push(pdfText.length)
    pdfText +=
      objectOffsets.length +
      ' 0 obj\n<< ' +
      pdfObject +
      ' >>\n' +
      (objectOffsets.length === 5 ? 'stream\n' + stream + '\nendstream\n' : '') +
      'endobj\n'
  }
  const xrefOffset = pdfText.length
  pdfText +=
    'xref\n0 6\n0000000000 65535 f \n' +
    objectOffsets.map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' +
    xrefOffset +
    '\n%%EOF\n'
  return Buffer.from(pdfText)
}
