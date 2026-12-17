import { readApiJson, type ImportedPaper, type SourceSegment } from './storage'

const MAX_TEXT = 1_500_000
const SEGMENT_CHARS = 10_000

function record(title: string, fileName: string, kind: NonNullable<ImportedPaper['sourceKind']>, segments: SourceSegment[]): Omit<ImportedPaper, 'id' | 'importedAt'> {
  if (!segments.length || segments.every(segment => !segment.text.trim())) throw new Error('No readable text was found in this file.')
  if (segments.length > 300 || segments.reduce((size, segment) => size + segment.text.length, 0) > MAX_TEXT) throw new Error('The extracted material exceeds the 300 section or 1.5 million character limit.')
  const pageCount = segments.length
  return {
    title, sourceUrl: '', pdfUrl: '', fileName, sourceKind: kind, sourceSegments: segments,
    pageCount, characterCount: segments.reduce((size, segment) => size + segment.text.length, 0),
    text: segments.map((segment, index) => `[Page ${index + 1} of ${pageCount}]\n${segment.text}`).join('\n\n'),
  }
}

function splitText(text: string, maxChars = SEGMENT_CHARS) {
  const lines = text.split(/\r?\n/)
  const chunks: Array<{ text: string; startLine: number; endLine: number }> = []
  let current: string[] = []
  let startLine = 1
  for (const [index, line] of lines.entries()) {
    if (current.join('\n').length + line.length > maxChars && current.length) {
      chunks.push({ text: current.join('\n').trim(), startLine, endLine: index })
      current = []
      startLine = index + 1
    }
    current.push(line)
  }
  if (current.length) chunks.push({ text: current.join('\n').trim(), startLine, endLine: lines.length })
  return chunks.filter(chunk => chunk.text)
}

function parseCsv(text: string) {
  const rows: string[][] = []
  let row: string[] = []
  let value = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '"' && quoted && text[i + 1] === '"') { value += '"'; i++ }
    else if (char === '"') quoted = !quoted
    else if (char === ',' && !quoted) { row.push(value); value = '' }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i++
      row.push(value); rows.push(row); row = []; value = ''
    } else value += char
  }
  if (quoted) throw new Error('The CSV contains an unclosed quoted cell.')
  if (value || row.length) { row.push(value); rows.push(row) }
  return rows
}

export async function importTextSource(file: File): Promise<Omit<ImportedPaper, 'id' | 'importedAt'> | null> {
  const extension = file.name.split('.').pop()?.toLowerCase() || ''
  const kind = extension === 'md' || extension === 'markdown' ? 'markdown'
    : ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'java', 'go', 'rs', 'c', 'h', 'cpp', 'cs', 'rb', 'php', 'sh', 'sql', 'json', 'yaml', 'yml', 'toml', 'xml'].includes(extension) ? 'code'
      : extension === 'csv' ? 'spreadsheet'
        : ['txt', 'text'].includes(extension) || file.type.startsWith('text/') ? 'text' : null
  if (!kind) return null
  if (file.size > MAX_TEXT) throw new Error('This file is larger than the 1.5 MB text import limit.')
  const text = (await file.text()).replace(/^\uFEFF/, '')
  if (!text.trim()) throw new Error('This file is empty.')
  const title = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Untitled material'
  let segments: SourceSegment[]
  if (kind === 'spreadsheet') {
    const rows = parseCsv(text)
    if (rows.length > 20_000 || rows.some(row => row.length > 500)) throw new Error('This CSV exceeds the 20,000 row or 500 column limit.')
    segments = []
    for (let offset = 0; offset < rows.length; offset += 80) {
      const part = rows.slice(offset, offset + 80)
      const colName = (number: number) => { let out = ''; for (; number; number = Math.floor((number - 1) / 26)) out = String.fromCharCode(65 + (number - 1) % 26) + out; return out }
      const endColumn = Math.max(1, ...part.map(row => row.length))
      segments.push({ id: `${file.name}:rows:${offset + 1}-${offset + part.length}`, text: part.map(row => row.map(cell => cell.replace(/\|/g, '\\|')).join(' | ')).join('\n'), locator: { kind: 'spreadsheet-range', sheet: 'CSV', range: `A${offset + 1}:${colName(endColumn)}${offset + part.length}` } })
    }
  } else if (kind === 'markdown') {
    const headings = [...text.matchAll(/^#{1,6}\s+(.+)$/gm)]
    segments = headings.length ? headings.map((heading, index) => {
      const start = heading.index || 0
      const end = headings[index + 1]?.index ?? text.length
      return { id: `${file.name}:section:${index + 1}`, text: text.slice(start, end).trim(), locator: { kind: 'section' as const, heading: heading[1].trim(), anchor: heading[1].trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-') } }
    }) : splitText(text).map((part, index) => ({ id: `${file.name}:section:${index + 1}`, text: part.text, locator: { kind: 'section' as const, startLine: part.startLine, endLine: part.endLine } }))
  } else if (kind === 'code') {
    segments = splitText(text, 160 * 180).map(part => ({ id: `${file.name}:lines:${part.startLine}-${part.endLine}`, text: part.text, locator: { kind: 'code-range' as const, path: file.name, startLine: part.startLine, endLine: part.endLine } }))
  } else {
    segments = splitText(text).map((part, index) => ({ id: `${file.name}:section:${index + 1}`, text: part.text, locator: { kind: 'section' as const, startLine: part.startLine, endLine: part.endLine } }))
  }
  return record(title, file.name, kind, segments)
}

export async function importImageSource(file: File): Promise<Omit<ImportedPaper, 'id' | 'importedAt'> | null> {
  if (!file.type.startsWith('image/')) return null
  if (file.size > 25 * 1024 * 1024) throw new Error('This image exceeds the 25 MB import limit.')
  const form = new FormData()
  form.append('file', file)
  const extracted = await readApiJson<Omit<ImportedPaper, 'id' | 'importedAt'>>(fetch('/api/ingest/image', { method: 'POST', body: form }), 'Server image OCR')
  return { ...extracted, sourceData: file }
}

export async function importMediaSource(file: File, onProgress: (message: string) => void): Promise<Omit<ImportedPaper, 'id' | 'importedAt'> | null> {
  const kind = file.type.startsWith('video/') ? 'video' : file.type.startsWith('audio/') ? 'audio' : null
  if (!kind) return null
  if (file.size > 25 * 1024 * 1024) throw new Error('This media file exceeds the 25 MB import limit.')
  onProgress('Decoding and transcribing media on the server…')
  const form = new FormData()
  form.append('file', file)
  const response = await readApiJson<Omit<ImportedPaper, 'id' | 'importedAt'> & { frames?: Array<{ timeSeconds: number; mimeType: string; data: string }> }>(
    fetch('/api/ingest/media', { method: 'POST', body: form }),
    'Server media transcription',
  )
  const { frames = [], ...material } = response
  const sourceFrames = frames.map(frame => {
    const binary = atob(frame.data)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return { timeSeconds: frame.timeSeconds, data: new Blob([bytes], { type: frame.mimeType || 'image/jpeg' }) }
  })
  return { ...material, sourceData: file, ...(sourceFrames.length ? { sourceFrames } : {}) }
}
