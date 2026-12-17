import { execFile, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const MAX_MEDIA_SECONDS = 600
const CHUNK_SECONDS = 30
const SAMPLE_RATE = 16_000
const MAX_TEXT = 1_500_000

let cachedFfmpeg
function findFfmpeg() {
  if (cachedFfmpeg !== undefined) return cachedFfmpeg
  const candidates = [process.env.FFMPEG_BIN?.trim(), 'ffmpeg'].filter(Boolean)
  for (const bin of candidates) {
    try {
      const res = spawnSync(bin, ['-version'], { encoding: 'utf8', timeout: 3_000 })
      if (res.status === 0) { cachedFfmpeg = bin; return bin }
    } catch { /* try next */ }
  }
  cachedFfmpeg = null
  return null
}

let cachedFfprobe
function findFfprobe() {
  if (cachedFfprobe !== undefined) return cachedFfprobe
  const siblingPaths = []
  const resolvedFfmpeg = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['ffmpeg'], { encoding: 'utf8', timeout: 3_000 })
  for (const line of String(resolvedFfmpeg.stdout || '').split(/\r?\n/)) {
    const clean = line.trim()
    if (!clean) continue
    const ext = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
    const candidate = join(dirname(clean), ext)
    if (existsSync(candidate)) siblingPaths.push(candidate)
  }
  const candidates = [process.env.FFPROBE_BIN?.trim(), ...siblingPaths, 'ffprobe'].filter(Boolean)
  for (const bin of candidates) {
    try {
      const res = spawnSync(bin, ['-version'], { encoding: 'utf8', timeout: 3_000 })
      if (res.status === 0) { cachedFfprobe = bin; return bin }
    } catch { /* try next */ }
  }
  cachedFfprobe = null
  return null
}

async function probeMedia(filePath) {
  const ffprobe = findFfprobe()
  if (ffprobe) {
    try {
      const { stdout } = await execFileAsync(ffprobe, [
        '-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath,
      ], { timeout: 20_000 })
      const info = JSON.parse(stdout || '{}')
      const duration = Number(info?.format?.duration || 0)
      const streams = Array.isArray(info?.streams) ? info.streams : []
      const hasVideo = streams.some(s => s?.codec_type === 'video')
      const hasAudio = streams.some(s => s?.codec_type === 'audio')
      if (duration > 0) return { duration, hasVideo, hasAudio }
    } catch { /* fall back to decoding length below */ }
  }
  return null
}

export function slicePcmIntoChunks(pcmBytes, { chunkSeconds = CHUNK_SECONDS, sampleRate = SAMPLE_RATE } = {}) {
  const bytesPerSample = 4
  const chunkBytes = chunkSeconds * sampleRate * bytesPerSample
  const minBytes = Math.floor(0.1 * sampleRate) * bytesPerSample
  const slices = []
  let chunkIndex = 0
  for (let offset = 0; offset < pcmBytes.length; offset += chunkBytes) {
    const endByte = Math.min(pcmBytes.length, offset + chunkBytes)
    const slice = pcmBytes.subarray(offset, endByte - ((endByte - offset) % bytesPerSample))
    if (slice.length < minBytes) continue
    const startSec = chunkIndex * chunkSeconds
    const endSec = startSec + slice.length / (sampleRate * bytesPerSample)
    slices.push({ startSeconds: startSec, endSeconds: Number(endSec.toFixed(2)), body: slice })
    chunkIndex += 1
  }
  return slices
}

export async function ingestMediaBuffer({
  buffer,
  fileName,
  mimeType = '',
  voiceUrl,
  fetchFn = fetch,
}) {
  const ffmpeg = findFfmpeg()
  if (!ffmpeg) {
    throw new Error('Server FFmpeg is unavailable to decode audio/video files.')
  }
  const kind = mimeType.startsWith('video/') || /\.(mp4|webm|mov|mkv|avi)$/i.test(fileName) ? 'video' : 'audio'
  const dir = await mkdtemp(join(tmpdir(), 'paper-media-'))
  try {
    const ext = extname(fileName) || (kind === 'video' ? '.mp4' : '.mp3')
    const inputPath = join(dir, `source${ext}`)
    const pcmPath = join(dir, 'audio_16k.f32le')
    await writeFile(inputPath, buffer)

    const probed = await probeMedia(inputPath)
    if (probed && (!Number.isFinite(probed.duration) || probed.duration < 0.1 || probed.duration > MAX_MEDIA_SECONDS)) {
      throw new Error('Media transcription is limited to 10 minutes per file.')
    }

    await execFileAsync(ffmpeg, [
      '-y', '-v', 'error', '-i', inputPath,
      '-vn', '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 'f32le', pcmPath,
    ], { timeout: 120_000 })

    const pcmBytes = await readFile(pcmPath)
    const totalSeconds = pcmBytes.length / (SAMPLE_RATE * 4)
    if (!Number.isFinite(totalSeconds) || totalSeconds < 0.1 || totalSeconds > MAX_MEDIA_SECONDS) {
      throw new Error('Media transcription is limited to 10 minutes per file.')
    }

    const slices = slicePcmIntoChunks(pcmBytes)
    const hasVideo = probed?.hasVideo ?? (kind === 'video')
    const concurrency = Math.min(Number(process.env.MEDIA_TRANSCRIBE_CONCURRENCY || 3), Math.max(1, slices.length))
    const sliceOutputs = new Array(slices.length)
    let cursor = 0

    await Promise.all(Array.from({ length: concurrency }, async () => {
      while (cursor < slices.length) {
        const index = cursor++
        const chunk = slices[index]
        const frameSeconds = hasVideo ? Number(((chunk.startSeconds + chunk.endSeconds) / 2).toFixed(2)) : undefined
        const framePath = hasVideo ? join(dir, `frame_${index}.jpg`) : ''
        const [upstream] = await Promise.all([
          fetchFn(`${voiceUrl}/source-transcribe`, {
            method: 'POST',
            headers: { 'content-type': 'application/octet-stream' },
            body: chunk.body,
            signal: AbortSignal.timeout(120_000),
          }).catch(() => null),
          hasVideo
            ? execFileAsync(ffmpeg, [
                '-y', '-v', 'error', '-ss', String(frameSeconds), '-i', inputPath,
                '-vframes', '1', '-vf', "scale='min(1600,iw)':'min(1600,ih)':force_original_aspect_ratio=decrease",
                '-q:v', '4', framePath,
              ], { timeout: 30_000 }).catch(() => {})
            : Promise.resolve(),
        ])
        if (!upstream) throw new Error('Start the local voice services to transcribe audio and video files.')
        const result = await upstream.json().catch(() => ({}))
        if (!upstream.ok) throw new Error(result.error || result.message || 'The server transcription service is unavailable.')
        const text = typeof result.text === 'string' ? result.text.trim() : ''
        let frame = null
        if (hasVideo && existsSync(framePath)) {
          const jpg = await readFile(framePath)
          if (jpg.length) frame = { timeSeconds: frameSeconds, mimeType: 'image/jpeg', data: jpg.toString('base64') }
        }
        sliceOutputs[index] = { chunk, text, frameSeconds, frame }
      }
    }))

    const segments = []
    const frames = []
    for (const item of sliceOutputs) {
      if (!item) continue
      if (item.frame) frames.push(item.frame)
      if (item.text) {
        segments.push({
          id: `${fileName}:time:${item.chunk.startSeconds}-${item.chunk.endSeconds}`,
          text: item.text,
          locator: {
            kind: 'time-range',
            startSeconds: item.chunk.startSeconds,
            endSeconds: item.chunk.endSeconds,
            ...(item.frameSeconds === undefined ? {} : { frameSeconds: item.frameSeconds }),
          },
        })
      }
    }

    if (!segments.length) throw new Error('Server speech recognition did not find speech in this file.')
    const characterCount = segments.reduce((sum, s) => sum + s.text.length, 0)
    if (segments.length > 300 || characterCount > MAX_TEXT) {
      throw new Error('The transcribed material exceeds the 300 section or 1.5 million character limit.')
    }
    const pageCount = segments.length
    const title = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Untitled recording'
    const text = segments.map((s, i) => `[Page ${i + 1} of ${pageCount}]\n${s.text}`).join('\n\n')
    return {
      title,
      sourceUrl: '',
      pdfUrl: '',
      fileName,
      sourceKind: kind,
      sourceSegments: segments,
      pageCount,
      characterCount,
      text,
      frames,
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

export function mediaCapabilities() {
  return {
    backend: findFfmpeg() ? 'server-ffmpeg' : 'unavailable',
    ffprobe: Boolean(findFfprobe()),
  }
}
