import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { inflateRaw } from 'node:zlib'
import { promisify } from 'node:util'

const inflateRawAsync = promisify(inflateRaw)

const PEN_LIMIT = 200
const CACHE_LIMIT = 500
const DEFAULT_NPZ_PATH = join(process.cwd(), 'public', 'pengpt', 'pengpt.npz')
const DEFAULT_RUNTIME_PATH = join(process.cwd(), 'public', 'pengpt', 'runtime.mjs')

function parseNpyBuffer(buffer) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  const major = buffer[6]
  const headerStart = major === 1 ? 10 : 12
  const headerLength = major === 1 ? view.getUint16(8, true) : view.getUint32(8, true)
  const header = buffer.subarray(headerStart, headerStart + headerLength).toString('utf8')
  const descr = header.match(/'descr': '([^']+)'/)?.[1]
  const shapeText = header.match(/'shape': \(([^)]*)\)/)?.[1] || ''
  const shape = shapeText.split(',').map(item => item.trim()).filter(Boolean).map(Number)
  const payload = buffer.subarray(headerStart + headerLength)
  const aligned = Buffer.from(payload)
  if (descr?.[1] === 'U') {
    const stride = Number(descr.slice(2))
    const chars = new Uint32Array(aligned.buffer, aligned.byteOffset, aligned.byteLength / 4)
    const strings = []
    for (let index = 0; index < chars.length; index += stride) {
      const codePoints = Array.from(chars.subarray(index, index + stride)).filter(Boolean)
      strings.push(String.fromCodePoint(...codePoints))
    }
    return { data: strings, shape }
  }
  const ctorMap = {
    '|i1': Int8Array,
    '|u1': Uint8Array,
    '<i2': Int16Array,
    '<i4': Int32Array,
    '<i8': BigInt64Array,
    '<f4': Float32Array,
    '<f8': Float64Array,
  }
  const Ctor = ctorMap[descr]
  if (!Ctor) throw new Error(`Unsupported PenGPT tensor dtype: ${descr}`)
  const typed = new Ctor(aligned.buffer, aligned.byteOffset, aligned.byteLength / Ctor.BYTES_PER_ELEMENT)
  return { data: descr === '<i8' ? Int32Array.from(typed, Number) : typed, shape }
}

async function unpackNpzSection(zipBuffer, section) {
  let eocd = zipBuffer.length - 22
  while (eocd >= 0 && zipBuffer.readUInt32LE(eocd) !== 0x06054b50) eocd--
  if (eocd < 0) throw new Error('Could not read PenGPT model weights directory.')
  const count = zipBuffer.readUInt16LE(eocd + 10)
  const dirOffset = zipBuffer.readUInt32LE(eocd + 16)
  const prefix = `${section}/`
  const entries = {}
  let cursor = dirOffset
  for (let i = 0; i < count; i++) {
    const nameLen = zipBuffer.readUInt16LE(cursor + 28)
    const extraLen = zipBuffer.readUInt16LE(cursor + 30)
    const commentLen = zipBuffer.readUInt16LE(cursor + 32)
    const method = zipBuffer.readUInt16LE(cursor + 10)
    const compSize = zipBuffer.readUInt32LE(cursor + 20)
    const localAt = zipBuffer.readUInt32LE(cursor + 42)
    const rawName = zipBuffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8')
    cursor += 46 + nameLen + extraLen + commentLen
    if (!rawName.startsWith(prefix) || !rawName.endsWith('.npy')) continue
    const localNameLen = zipBuffer.readUInt16LE(localAt + 26)
    const localExtraLen = zipBuffer.readUInt16LE(localAt + 28)
    const dataStart = localAt + 30 + localNameLen + localExtraLen
    const body = zipBuffer.subarray(dataStart, dataStart + compSize)
    const rawTensor = method ? await inflateRawAsync(body) : body
    entries[rawName.slice(prefix.length, -4)] = parseNpyBuffer(rawTensor)
  }
  return entries
}

export function normalizeWordBatches(words, text, sketch) {
  const paths = []
  const lineBreaks = new Set()
  if (!sketch) {
    let count = 0
    for (const line of text.split(/\r?\n/)) {
      const n = line.trim().split(/\s+/).filter(Boolean).length
      if (n > 0) {
        if (count > 0) lineBreaks.add(count)
        count += n
      }
    }
  }
  let x = 0
  let y = 0
  for (const [index, word] of words.entries()) {
    if (lineBreaks.has(index)) { x = 0; y += 0.34 }
    let lo = Infinity
    let hi = -Infinity
    for (let i = 0; i < word.length; i += 3) {
      lo = Math.min(lo, word[i])
      hi = Math.max(hi, word[i])
    }
    let path = []
    for (let i = 0; i < word.length; i += 3) {
      if (word[i + 2] === 1) path.push([word[i] - lo + x, word[i + 1] + y])
      else if (path.length) { paths.push(path); path = [] }
    }
    if (path.length) paths.push(path)
    if (Number.isFinite(hi - lo)) x += hi - lo + 0.125
  }
  const flat = paths.flat()
  if (!flat.length || flat.some(point => !point.every(Number.isFinite))) {
    throw new Error('PenGPT returned empty or invalid ink.')
  }
  const minX = Math.min(...flat.map(p => p[0]))
  const maxX = Math.max(...flat.map(p => p[0]))
  const rawMinY = Math.min(...flat.map(p => p[1]))
  const rawMaxY = Math.max(...flat.map(p => p[1]))
  const minY = sketch ? rawMinY : Math.min(-0.22, rawMinY)
  const maxY = sketch ? rawMaxY : Math.max(0.08 + y, rawMaxY)
  return {
    paths: paths.map(path => path.map(([px, py]) => [px - minX, py - minY])),
    width: maxX - minX || 1,
    height: maxY - minY || 1,
  }
}

export function probePenGpuPython() {
  const candidates = [
    process.env.PEN_GPU_PYTHON?.trim(),
    join(process.cwd(), '.venv', 'Scripts', 'python.exe'),
    join(process.cwd(), '.venv', 'bin', 'python'),
    join(process.cwd(), 'tts-benchmark', 'runtime', 'asr-check', 'Scripts', 'python.exe'),
    'python',
  ].filter(Boolean)
  const scriptPath = join(process.cwd(), 'server', 'pengpt_gpu.py')
  if (!existsSync(scriptPath)) return { available: false, reason: 'missing script' }
  for (const bin of candidates) {
    try {
      const probe = spawnSync(bin, [scriptPath, '--probe'], { encoding: 'utf8', timeout: 4_000 })
      if (probe.status !== 0 || !probe.stdout) continue
      const parsed = JSON.parse(probe.stdout.trim())
      if (parsed?.cuda) return { available: true, python: bin, device: parsed.device }
    } catch { /* try next candidate */ }
  }
  return { available: false, device: 'cpu-wasm-simd' }
}

function createCudaWorker(pythonBin, npzPath) {
  const scriptPath = join(process.cwd(), 'server', 'pengpt_gpu.py')
  const proc = spawn(pythonBin, [scriptPath], {
    env: { ...process.env, PENGPT_NPZ_PATH: npzPath },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const pending = new Map()
  let nextId = 1
  let closed = false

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
      else waiter.resolve(msg.ink)
    })
    proc.on('exit', code => {
      closed = true
      const err = new Error(`PenGPT CUDA worker exited (${code ?? 'unknown'}).`)
      reject(err)
      for (const waiter of pending.values()) waiter.reject(err)
      pending.clear()
    })
  })

  async function generate(text, sketch) {
    await ready
    if (closed) throw new Error('PenGPT CUDA worker stopped.')
    const id = nextId++
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      proc.stdin.write(JSON.stringify({ id, op: 'generate', text, sketch }) + '\n')
    })
  }

  function close() {
    closed = true
    proc.kill()
  }

  return { ready, generate, close }
}

function diskCachePath(cacheDir, key) {
  const hash = createHash('sha256').update(key).digest('hex')
  return join(cacheDir, `${hash}.json`)
}

export function createPenGptService({ npzPath = DEFAULT_NPZ_PATH, runtimePath = DEFAULT_RUNTIME_PATH, cacheDir } = {}) {
  const cache = new Map()
  const gpuProbe = probePenGpuPython()
  let wasmPromise = null
  let cudaWorker = null
  let queue = Promise.resolve()
  let warmed = false

  async function ensureWasmModels() {
    if (!wasmPromise) {
      wasmPromise = (async () => {
        if (!existsSync(npzPath)) throw new Error('PenGPT weights file was not found on the server.')
        const [runtimeMod, weightsBuf] = await Promise.all([
          import(pathToFileURL(runtimePath).href),
          readFile(npzPath),
        ])
        const { Pen, Words, accelerate, mulberry } = runtimeMod
        const [handSection, sketchSection, wordsSection] = await Promise.all([
          unpackNpzSection(weightsBuf, 'hand'),
          unpackNpzSection(weightsBuf, 'sketch'),
          unpackNpzSection(weightsBuf, 'words'),
        ])
        const hand = new Pen(handSection)
        const sketch = new Pen(sketchSection)
        const words = new Words(wordsSection)
        await accelerate(hand).catch(() => {})
        await accelerate(sketch).catch(() => {})
        const encoded = new Map()
        sketch.encoder = prompt => {
          const hit = encoded.get(prompt)
          if (hit) return hit
          const vec = words.encode(prompt)
          encoded.set(prompt, vec)
          if (encoded.size > 128) encoded.delete(encoded.keys().next().value)
          return vec
        }
        warmed = true
        return { hand, sketch, mulberry }
      })().catch(error => {
        wasmPromise = null
        throw error
      })
    }
    return wasmPromise
  }

  async function ensureBackend() {
    if (gpuProbe.available) {
      try {
        if (!cudaWorker) cudaWorker = createCudaWorker(gpuProbe.python, npzPath)
        await cudaWorker.ready
        warmed = true
        return { mode: 'cuda', worker: cudaWorker }
      } catch {
        cudaWorker?.close?.()
        cudaWorker = null
      }
    }
    return { mode: 'wasm', models: await ensureWasmModels() }
  }

  async function readDiskCache(key) {
    if (!cacheDir) return null
    try {
      const raw = await readFile(diskCachePath(cacheDir, key), 'utf8')
      const parsed = JSON.parse(raw)
      return parsed && Array.isArray(parsed.paths) ? parsed : null
    } catch {
      return null
    }
  }

  async function writeDiskCache(key, ink) {
    if (!cacheDir) return
    try {
      await mkdir(cacheDir, { recursive: true })
      await writeFile(diskCachePath(cacheDir, key), JSON.stringify(ink))
    } catch { /* non-fatal cache write error */ }
  }

  async function compute(text, isSketch) {
    const diskHit = await readDiskCache(`${isSketch}:${text}`)
    if (diskHit) return diskHit
    const backend = await ensureBackend()
    let ink
    if (backend.mode === 'cuda') {
      ink = await backend.worker.generate(text, isSketch)
    } else {
      const { hand, sketch, mulberry } = backend.models
      const pen = isSketch ? sketch : hand
      const words = []
      const rng = mulberry(0)
      const gen = isSketch
        ? pen.draw(text, undefined, 0, undefined, rng, null, null, null, { guidance: 2 })
        : pen.write(text, '', 0, undefined, 0, 1)
      for await (const chunk of gen) {
        if (isSketch) words[0] = chunk
        else words.push(chunk)
      }
      ink = normalizeWordBatches(words, text, isSketch)
    }
    await writeDiskCache(`${isSketch}:${text}`, ink)
    return ink
  }

  function generate(rawText, sketch = false) {
    const text = typeof rawText === 'string' ? rawText.trim() : ''
    if (!text || text.length > PEN_LIMIT) {
      return Promise.reject(new Error(`PenGPT text must be 1 to ${PEN_LIMIT} characters.`))
    }
    const isSketch = Boolean(sketch)
    const key = `${isSketch}:${text}`
    const memHit = cache.get(key)
    if (memHit) return memHit

    // Check persistent disk cache before queuing behind uncached inference.
    const promise = (async () => {
      const diskHit = await readDiskCache(key)
      if (diskHit) return diskHit
      const queued = queue.then(() => compute(text, isSketch))
      queue = queued.then(() => {}, () => {})
      return queued
    })()

    cache.set(key, promise)
    promise.catch(() => { if (cache.get(key) === promise) cache.delete(key) })
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value)
    return promise
  }

  function warm() {
    void ensureBackend().catch(() => {})
  }

  function status() {
    return {
      ready: warmed,
      backend: gpuProbe.available ? 'cuda-gpu' : 'server-wasm-simd',
      gpu: gpuProbe,
      diskCache: Boolean(cacheDir),
    }
  }

  function close() {
    cudaWorker?.close?.()
    cudaWorker = null
  }

  return { generate, warm, status, close }
}
