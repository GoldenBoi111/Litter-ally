import { execFile, spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { deflateSync } from 'node:zlib'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'

const execFileAsync = promisify(execFile)

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buffer) {
  let c = 0xffffffff
  for (let i = 0; i < buffer.length; i++) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

/** Encode raw grayscale, RGB, or RGBA pixel data into an uncompressed-dependency PNG buffer. */
export function encodeRawToPng(width, height, data, kind = 3) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || !data?.length) {
    throw new Error('Cannot encode an empty PDF raster image.')
  }
  const len = width * height
  const channels = kind === 1 || data.length === len ? 1 : kind === 2 || data.length === len * 3 ? 3 : 4
  const rgba = Buffer.alloc(len * 4)
  for (let i = 0; i < len; i++) {
    const out = i * 4
    if (channels === 1) {
      const g = data[i]
      rgba[out] = g; rgba[out + 1] = g; rgba[out + 2] = g; rgba[out + 3] = 255
    } else if (channels === 3) {
      const src = i * 3
      rgba[out] = data[src]; rgba[out + 1] = data[src + 1]; rgba[out + 2] = data[src + 2]; rgba[out + 3] = 255
    } else {
      const src = i * 4
      rgba[out] = data[src]; rgba[out + 1] = data[src + 1]; rgba[out + 2] = data[src + 2]; rgba[out + 3] = data[src + 3]
    }
  }
  const stride = width * 4
  const scanlines = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1)
    scanlines[rowStart] = 0
    rgba.copy(scanlines, rowStart + 1, y * stride, (y + 1) * stride)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(scanlines)), pngChunk('IEND', Buffer.alloc(0))])
}

let cachedTesseractBinary
function findTesseractBinary() {
  if (cachedTesseractBinary !== undefined) return cachedTesseractBinary
  const candidates = [
    process.env.TESSERACT_BIN?.trim(),
    'tesseract',
    'C:\\Program Files\\Tesseract-OCR\\tesseract.exe',
  ].filter(Boolean)
  for (const bin of candidates) {
    try {
      const res = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 3_000 })
      if (res.status === 0) { cachedTesseractBinary = bin; return bin }
    } catch { /* try next candidate */ }
  }
  cachedTesseractBinary = null
  return null
}

let cachedPdftoppm
function findPdftoppm() {
  if (cachedPdftoppm !== undefined) return cachedPdftoppm
  try {
    const res = spawnSync('pdftoppm', ['-v'], { encoding: 'utf8', timeout: 3_000 })
    if (res.status === 0 || (res.stderr || '').includes('pdftoppm')) { cachedPdftoppm = 'pdftoppm'; return 'pdftoppm' }
  } catch { /* unavailable */ }
  cachedPdftoppm = null
  return null
}

let cachedGpuOcr
function probeGpuOcr() {
  if (cachedGpuOcr !== undefined) return cachedGpuOcr
  const scriptPath = join(process.cwd(), 'server', 'ocr_gpu.py')
  if (!existsSync(scriptPath)) { cachedGpuOcr = { available: false }; return cachedGpuOcr }
  const candidates = [
    process.env.OCR_GPU_PYTHON?.trim(),
    join(process.cwd(), '.venv', 'Scripts', 'python.exe'),
    join(process.cwd(), '.venv', 'bin', 'python'),
    join(process.cwd(), 'tts-benchmark', 'runtime', 'asr-check', 'Scripts', 'python.exe'),
    'python',
  ].filter(Boolean)
  for (const bin of candidates) {
    try {
      const res = spawnSync(bin, [scriptPath, '--probe'], { encoding: 'utf8', timeout: 4_000 })
      if (res.status !== 0 || !res.stdout) continue
      const parsed = JSON.parse(res.stdout.trim())
      if (parsed?.available) { cachedGpuOcr = { ...parsed, python: bin }; return cachedGpuOcr }
    } catch { /* try next candidate */ }
  }
  cachedGpuOcr = { available: false }
  return cachedGpuOcr
}

let gpuOcrWorker = null
function ensureGpuOcrWorker() {
  const probe = probeGpuOcr()
  if (!probe.available) return null
  if (gpuOcrWorker) return gpuOcrWorker
  const scriptPath = join(process.cwd(), 'server', 'ocr_gpu.py')
  const proc = spawn(probe.python, [scriptPath], { stdio: ['pipe', 'pipe', 'pipe'] })
  const pending = new Map()
  let nextId = 1
  const ready = new Promise((resolve, reject) => {
    const rl = createInterface({ input: proc.stdout })
    rl.on('line', line => {
      let msg
      try { msg = JSON.parse(line) } catch { return }
      if (msg.event === 'ready') { resolve(msg); return }
      const waiter = pending.get(msg.id)
      if (!waiter) return
      pending.delete(msg.id)
      if (msg.error) waiter.reject(new Error(msg.error))
      else waiter.resolve({ text: msg.text || '', segments: msg.segments || [] })
    })
    proc.on('exit', () => {
      gpuOcrWorker = null
      const err = new Error('GPU OCR worker stopped.')
      reject(err)
      for (const waiter of pending.values()) waiter.reject(err)
      pending.clear()
    })
  })
  gpuOcrWorker = {
    async recognize(buffer) {
      await ready
      const id = nextId++
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject })
        proc.stdin.write(JSON.stringify({ id, imageB64: buffer.toString('base64') }) + '\n')
      })
    },
  }
  return gpuOcrWorker
}

/** Parse Tesseract TSV rows into grouped paragraph segments with bounding boxes. */
export function parseTesseractTsv(tsv) {
  const blocks = new Map()
  const lines = String(tsv || '').split(/\r?\n/).slice(1)
  for (const row of lines) {
    if (!row) continue
    const cols = row.split('\t')
    if (cols.length < 12) continue
    const level = Number(cols[0])
    if (level !== 5) continue
    const blockNum = cols[2]
    const parNum = cols[3]
    const word = (cols[11] || '').trim()
    if (!word) continue
    const x0 = Number(cols[6]) || 0
    const y0 = Number(cols[7]) || 0
    const w = Number(cols[8]) || 0
    const h = Number(cols[9]) || 0
    const key = `${blockNum}:${parNum}`
    const current = blocks.get(key) || { words: [], x0: Infinity, y0: Infinity, x1: 0, y1: 0 }
    current.words.push(word)
    current.x0 = Math.min(current.x0, x0)
    current.y0 = Math.min(current.y0, y0)
    current.x1 = Math.max(current.x1, x0 + w)
    current.y1 = Math.max(current.y1, y0 + h)
    blocks.set(key, current)
  }
  return [...blocks.values()].map((group, index) => ({
    id: `image:paragraph:${index + 1}`,
    text: group.words.join(' ').trim(),
    locator: {
      kind: 'image-region',
      x: Number.isFinite(group.x0) ? group.x0 : 0,
      y: Number.isFinite(group.y0) ? group.y0 : 0,
      width: Math.max(1, group.x1 - (Number.isFinite(group.x0) ? group.x0 : 0)),
      height: Math.max(1, group.y1 - (Number.isFinite(group.y0) ? group.y0 : 0)),
    },
  })).filter(segment => segment.text)
}

async function recognizeWithNativeTesseract(imageBuffer, { tsv = false, ext = 'png' } = {}) {
  const bin = findTesseractBinary()
  if (!bin) return null
  const dir = await mkdtemp(join(tmpdir(), 'paper-ocr-'))
  try {
    const filePath = join(dir, `input.${ext}`)
    await writeFile(filePath, imageBuffer)
    const args = [filePath, 'stdout', '-l', 'eng', '--psm', '3']
    if (tsv) args.push('tsv')
    const { stdout } = await execFileAsync(bin, args, { maxBuffer: 12 * 1024 * 1024, timeout: 60_000 })
    return String(stdout || '')
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

let jsOcrQueue = Promise.resolve()
async function recognizeWithTesseractJs(imageBuffer, { withBlocks = false } = {}) {
  const run = jsOcrQueue.then(async () => {
    const { createWorker } = await import('tesseract.js')
    const worker = await createWorker('eng')
    try {
      const { data } = await worker.recognize(imageBuffer, {}, withBlocks ? { blocks: true } : undefined)
      return data
    } finally {
      await worker.terminate().catch(() => {})
    }
  })
  jsOcrQueue = run.then(() => {}, () => {})
  return run
}

function extFromMime(mimeType = '') {
  if (/jpe?g/i.test(mimeType)) return 'jpg'
  if (/webp/i.test(mimeType)) return 'webp'
  if (/gif/i.test(mimeType)) return 'gif'
  if (/bmp/i.test(mimeType)) return 'bmp'
  return 'png'
}

export async function recognizeImageBuffer(imageBuffer, mimeType = 'image/png') {
  if (!Buffer.isBuffer(imageBuffer) || !imageBuffer.length) throw new Error('An image buffer is required for OCR.')
  const gpuWorker = ensureGpuOcrWorker()
  if (gpuWorker) {
    try {
      const result = await gpuWorker.recognize(imageBuffer)
      if (Array.isArray(result.segments)) return result.segments
    } catch { /* fall through to CPU OCR */ }
  }
  const ext = extFromMime(mimeType)
  const nativeTsv = await recognizeWithNativeTesseract(imageBuffer, { tsv: true, ext })
  if (nativeTsv !== null) {
    return parseTesseractTsv(nativeTsv)
  }
  const data = await recognizeWithTesseractJs(imageBuffer, { withBlocks: true })
  const paragraphs = data?.blocks?.flatMap(block => block.paragraphs) || []
  return paragraphs.filter(paragraph => paragraph?.text?.trim()).map((paragraph, index) => ({
    id: `image:paragraph:${index + 1}`,
    text: paragraph.text.trim(),
    locator: {
      kind: 'image-region',
      x: paragraph.bbox.x0,
      y: paragraph.bbox.y0,
      width: Math.max(1, paragraph.bbox.x1 - paragraph.bbox.x0),
      height: Math.max(1, paragraph.bbox.y1 - paragraph.bbox.y0),
    },
  }))
}

async function renderPageImagesWithPdftoppm(pdfBuffer, pageNumber) {
  const bin = findPdftoppm()
  if (!bin) return null
  const dir = await mkdtemp(join(tmpdir(), 'paper-pdfocr-'))
  try {
    const pdfPath = join(dir, 'doc.pdf')
    const outPrefix = join(dir, 'page')
    await writeFile(pdfPath, pdfBuffer)
    await execFileAsync(bin, ['-png', '-r', '150', '-f', String(pageNumber), '-l', String(pageNumber), pdfPath, outPrefix], { timeout: 60_000 })
    const { readdirSync } = await import('node:fs')
    const files = readdirSync(dir).filter(f => f.startsWith('page-') && f.endsWith('.png')).sort()
    if (!files.length) return null
    return [await readFile(join(dir, files[0]))]
  } catch {
    return null
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

function getPageObj(store, id) {
  return new Promise(resolve => {
    try {
      if (store.has(id)) return resolve(store.get(id))
      store.get(id, value => resolve(value))
      setTimeout(() => resolve(null), 500)
    } catch {
      resolve(null)
    }
  })
}

async function extractPdfPageImages(pdf, pageNumber) {
  const page = await pdf.getPage(pageNumber)
  const ops = await page.getOperatorList()
  const OPS = pdfjs.OPS
  const images = []
  const seen = new Set()
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i]
    const args = ops.argsArray[i]
    if (fn === OPS.paintInlineImageXObject && args?.[0]?.data) {
      const img = args[0]
      images.push(encodeRawToPng(img.width, img.height, img.data, img.kind || 3))
    } else if ((fn === OPS.paintImageXObject || fn === OPS.paintImageMaskXObject) && typeof args?.[0] === 'string') {
      const name = args[0]
      if (seen.has(name)) continue
      seen.add(name)
      const img = await getPageObj(name.startsWith('g_') ? pdf.commonObjs : page.objs, name)
      if (img?.data && img.width && img.height) {
        images.push(encodeRawToPng(img.width, img.height, img.data, img.kind || 3))
      }
    }
  }
  return images
}

async function ocrBufferPlainText(buffer) {
  const gpuWorker = ensureGpuOcrWorker()
  if (gpuWorker) {
    try {
      const result = await gpuWorker.recognize(buffer)
      if (typeof result.text === 'string' && result.text.trim()) return result.text.trim()
    } catch { /* fall through to CPU OCR */ }
  }
  const nativeText = await recognizeWithNativeTesseract(buffer, { tsv: false, ext: 'png' })
  if (nativeText !== null) return nativeText.trim()
  const data = await recognizeWithTesseractJs(buffer, { withBlocks: false })
  return String(data?.text || '').trim()
}

export async function recognizeScannedPdfPages(pdfBuffer, scannedPages, { concurrency = 4 } = {}) {
  if (!scannedPages?.length) return {}
  const task = pdfjs.getDocument({ data: new Uint8Array(pdfBuffer), useWorkerFetch: false, isEvalSupported: false })
  const recognized = {}
  try {
    const pdf = await task.promise
    let cursor = 0
    const workerCount = Math.min(Math.max(1, concurrency), scannedPages.length)
    await Promise.all(Array.from({ length: workerCount }, async () => {
      while (cursor < scannedPages.length) {
        const pageNumber = scannedPages[cursor++]
        let pageBuffers = await renderPageImagesWithPdftoppm(pdfBuffer, pageNumber)
        if (!pageBuffers?.length) pageBuffers = await extractPdfPageImages(pdf, pageNumber)
        if (!pageBuffers?.length) continue
        const textParts = []
        for (const imgBuf of pageBuffers) {
          const recognizedText = await ocrBufferPlainText(imgBuf)
          if (recognizedText) textParts.push(recognizedText)
        }
        if (textParts.length) recognized[pageNumber] = textParts.join('\n').trim()
      }
    }))
    return recognized
  } finally {
    await task.destroy()
  }
}

export function ocrCapabilities() {
  const gpu = probeGpuOcr()
  const tesseractBin = findTesseractBinary()
  const pdftoppmBin = findPdftoppm()
  return {
    backend: gpu.available ? `gpu-${gpu.backend}` : tesseractBin ? 'native-tesseract' : 'node-tesseract-js',
    pdfRasterizer: pdftoppmBin ? 'pdftoppm' : 'pdfjs-xobject-png',
    gpu: gpu.available ? gpu : false,
  }
}
