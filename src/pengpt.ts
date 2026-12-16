export type PenInk = { paths: number[][][]; width: number; height: number }

let queue = Promise.resolve()
const cache = new Map<string, Promise<PenInk>>()
const ready = new Map<string, PenInk>()
let persistent: { ctor: typeof Worker; worker: Worker } | null = null
export const readPenInk = (text: string) => ready.get(text)

/** Use PenGPT for clean English prose; keep equations, symbols, acronyms, and long tokens in crisp typed draw font. */
export function isPenHandwritable(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed || trimmed.length > 90) return false
  if (/[^\x20-\x7E\r\n]/.test(trimmed)) return false
  if (/[=+<>*^_{}|\\]/.test(trimmed) || /[A-Z]{4,}/.test(trimmed) || /\bi\b/.test(trimmed)) return false
  return !trimmed.split(/\s+/).some(word => word.length > 15)
}

/** Normalized coordinates ([0..width], [0..height]) of the live pen tip at fraction 0..1. */
export function penInkTip(ink: PenInk, fraction: number): [number, number] | null {
  const points = ink.paths.flat()
  if (!points.length) return null
  const clamped = Math.max(0, Math.min(1, fraction))
  const index = Math.min(points.length - 1, Math.max(0, Math.round((points.length - 1) * clamped)))
  return [points[index][0], points[index][1]]
}

/** Inference runs serialized over a persistent warm worker so weights stay loaded between labels. */
export function generatePenInk(text: string, sketch = false, onProgress?: (status: string) => void): Promise<PenInk> {
  const key = `${sketch}:${text}`
  const cached = cache.get(key)
  if (cached) return cached
  const result = queue.then(() => new Promise<PenInk>((resolve, reject) => {
    const WorkerCtor = globalThis.Worker
    if (!persistent || persistent.ctor !== WorkerCtor) {
      persistent?.worker.terminate?.()
      persistent = { ctor: WorkerCtor, worker: new WorkerCtor('/pengpt/runtime.mjs', { type: 'module' }) }
    }
    const { worker } = persistent
    const words: Float32Array[] = []
    let lastReport = 0
    onProgress?.(sketch ? 'Preparing PenGPT sketch…' : 'Preparing PenGPT handwriting…')
    const timer = setTimeout(() => finish(new Error('PenGPT generation timed out.'), true), 120_000)
    function finish(error?: Error, dropWorker = false) {
      clearTimeout(timer)
      worker.onmessage = null
      worker.onerror = null
      if (dropWorker && persistent?.worker === worker) {
        worker.terminate?.()
        persistent = null
      }
      if (error) { reject(error); return }
      const paths: number[][][] = []
      const lineBreaks = new Set<number>()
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
      let x = 0, y = 0
      for (const [index, word] of words.entries()) {
        if (lineBreaks.has(index)) { x = 0; y += 0.34 }
        let lo = Infinity, hi = -Infinity
        for (let i = 0; i < word.length; i += 3) { lo = Math.min(lo, word[i]); hi = Math.max(hi, word[i]) }
        let path: number[][] = []
        for (let i = 0; i < word.length; i += 3) {
          if (word[i + 2] === 1) path.push([word[i] - lo + x, word[i + 1] + y])
          else if (path.length) { paths.push(path); path = [] }
        }
        if (path.length) paths.push(path)
        if (Number.isFinite(hi - lo)) x += hi - lo + 0.125
      }
      const points = paths.flat()
      if (!points.length || points.some(p => !p.every(Number.isFinite))) { reject(new Error('PenGPT returned empty or invalid ink.')); return }
      const minX = Math.min(...points.map(p => p[0])), maxX = Math.max(...points.map(p => p[0]))
      const rawMinY = Math.min(...points.map(p => p[1])), rawMaxY = Math.max(...points.map(p => p[1]))
      const minY = sketch ? rawMinY : Math.min(-0.22, rawMinY)
      const maxY = sketch ? rawMaxY : Math.max(0.08 + y, rawMaxY)
      resolve({ paths: paths.map(path => path.map(([px, py]) => [px - minX, py - minY])), width: maxX - minX || 1, height: maxY - minY || 1 })
    }
    worker.onerror = event => finish(new Error(event.message || 'PenGPT could not start.'), true)
    worker.onmessage = ({ data }) => {
      if (data.error) finish(new Error(data.error), true)
      else if (data.progress && data.total > 0) {
        const now = Date.now()
        if (now - lastReport > 250 || data.got >= data.total) {
          lastReport = now
          const pct = Math.min(100, Math.round((data.got / data.total) * 100))
          onProgress?.(sketch ? `Loading PenGPT drawing weights (${pct}%)…` : `Loading PenGPT handwriting weights (${pct}%)…`)
        }
      }
      // Sketch messages are cumulative snapshots; handwriting messages are separate words.
      else if (data.points) {
        if (words.length === 0) onProgress?.(sketch ? 'Generating PenGPT sketch…' : 'Generating PenGPT handwriting…')
        if (sketch) words[0] = data.points
        else words.push(data.points)
      }
      else if (data.done) finish()
    }
    worker.postMessage({ id: 1, file: new URL('/pengpt/pengpt.npz', location.href).href, model: sketch ? 'sketch' : 'hand', ...(sketch ? { words: 'words', draw: 1, tune: { guidance: 2 } } : { writer: '', nAtATime: 1 }), text, temperature: 0, seed: 0 })
  }))
  queue = result.then(() => {}, () => {})
  cache.set(key, result)
  if (!sketch) result.then(ink => { ready.set(text, ink); if (ready.size > 100) ready.delete(ready.keys().next().value!) }, () => {})
  result.catch(() => cache.delete(key))
  if (cache.size > 100) cache.delete(cache.keys().next().value!)
  return result
}
