export type PenInk = { paths: number[][][]; width: number; height: number }

const cache = new Map<string, Promise<PenInk>>()
const ready = new Map<string, PenInk>()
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

/** Runs PenGPT handwriting & sketch inference on the server so clients do not download weights or run neural inference. */
export function generatePenInk(text: string, sketch = false, onProgress?: (status: string) => void): Promise<PenInk> {
  const key = `${sketch}:${text}`
  const cached = cache.get(key)
  if (cached) return cached
  onProgress?.(sketch ? 'Generating PenGPT sketch on server…' : 'Generating PenGPT handwriting on server…')
  const result = fetch('/api/pengpt', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, sketch }),
  }).then(async response => {
    const payload = await response.json().catch(() => ({})) as Partial<PenInk> & { error?: string }
    if (!response.ok) throw new Error(payload.error || `The handwriting synthesis service returned HTTP ${response.status}.`)
    const width = typeof payload.width === 'number' ? payload.width : NaN
    const height = typeof payload.height === 'number' ? payload.height : NaN
    if (!Array.isArray(payload.paths) || !payload.paths.length || !Number.isFinite(width) || !Number.isFinite(height)) {
      throw new Error('PenGPT returned empty or invalid ink.')
    }
    return { paths: payload.paths, width, height }
  })
  cache.set(key, result)
  if (!sketch) result.then(ink => { ready.set(text, ink); if (ready.size > 100) ready.delete(ready.keys().next().value!) }, () => {})
  result.catch(() => { if (cache.get(key) === result) cache.delete(key) })
  if (cache.size > 100) cache.delete(cache.keys().next().value!)
  return result
}
