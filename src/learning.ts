import { readApiJson, type ExtractedKnowledgeUpdate, type ImportedPaper, type LearningEvidence, type SourceSegment } from './storage'
import type { TeachingPlan } from './lessonAgent'
import type { WidgetData } from './lessonWidgets'
import type { ReadingAskIntent, ReadingPractice, ReadingPrerequisite, TranscriptLine } from './readingMode'
export type { LearningEvidence } from './storage'

const MAX_COMBINED_PAGES = 300
const MAX_COMBINED_CHARS = 1_500_000

export type OmittedLessonSource = { id: string; title: string; reason: 'omitted' | 'truncated' }

export type CombinedLessonMaterial = {
  title: string
  text: string
  pageCount: number
  sourceKind: ImportedPaper['sourceKind']
  sourceSegments: SourceSegment[]
  omittedSources: OmittedLessonSource[]
}

function splitSourcePages(paper: ImportedPaper): string[] {
  const count = Math.max(1, paper.pageCount || 1)
  const markers = [...paper.text.matchAll(/^\[Page (\d+)(?: of \d+)?\]\s*$/gm)]
  const pages = Array.from({ length: count }, () => '')
  if (!markers.length) { pages[0] = paper.text.trim(); return pages }
  markers.forEach((marker, index) => {
    const page = Number(marker[1])
    if (page < 1 || page > count) return
    pages[page - 1] = paper.text.slice(marker.index! + marker[0].length, markers[index + 1]?.index ?? paper.text.length).trim()
  })
  return pages
}

function serializedCorpusLength(bodies: string[]): number {
  const n = bodies.length
  if (!n) return 0
  const nDigits = String(n).length
  let total = (n - 1) * 2
  for (let i = 0; i < n; i++) total += 12 + String(i + 1).length + nDigits + bodies[i].length
  return total
}

/** Merges the primary source with any extra selected project sources into one bounded, sequentially numbered corpus. */
export function buildCombinedLessonMaterial(primary: ImportedPaper, extraIds: string[], papers: ImportedPaper[]): CombinedLessonMaterial {
  const extras = extraIds.filter(id => id !== primary.id).map(id => papers.find(p => p.id === id)).filter((p): p is ImportedPaper => Boolean(p))
  if (!extras.length) {
    const fallbackPages = primary.sourceSegments?.length ? null : splitSourcePages(primary)
    const rawCount = Math.max(1, primary.pageCount || primary.sourceSegments?.length || 1)
    const count = Math.min(rawCount, MAX_COMBINED_PAGES)
    const sourceSegments: SourceSegment[] = (primary.sourceSegments?.length
      ? primary.sourceSegments.map(seg => ({ ...seg, sourceId: seg.sourceId || primary.id, sourceTitle: seg.sourceTitle || primary.title }))
      : (fallbackPages || []).map((text, i) => ({
        id: `${primary.id}:seg:${i + 1}`, text, locator: { kind: 'pdf-page' as const, page: i + 1 }, sourceId: primary.id, sourceTitle: primary.title,
      }))).slice(0, MAX_COMBINED_PAGES)
    const text = primary.text.length > MAX_COMBINED_CHARS ? primary.text.slice(0, MAX_COMBINED_CHARS) : primary.text
    const truncated = rawCount > MAX_COMBINED_PAGES || primary.text.length > MAX_COMBINED_CHARS
    return {
      title: primary.title,
      text,
      pageCount: count,
      sourceKind: primary.sourceKind,
      sourceSegments,
      omittedSources: truncated ? [{ id: primary.id, title: primary.title, reason: 'truncated' }] : [],
    }
  }
  const sources = [primary, ...extras]
  const rawSegments: Array<{ segment: SourceSegment; body: string }> = []
  const rawBodies: string[] = []
  const includedCount = new Map<string, number>()
  const totalCount = new Map<string, number>()
  const truncatedSourceIds = new Set<string>()
  for (const source of sources) {
    const segments = source.sourceSegments?.length
      ? source.sourceSegments
      : splitSourcePages(source).map((text, i) => ({
        id: `${source.id}:seg:${i + 1}`, text, locator: { kind: 'pdf-page' as const, page: i + 1 },
      }))
    totalCount.set(source.id, segments.length)
    let included = 0
    for (const seg of segments) {
      if (rawSegments.length >= MAX_COMBINED_PAGES) { truncatedSourceIds.add(source.id); break }
      let body = `[Source: ${source.title} · ${seg.locator.kind}]\n${seg.text}`
      const maxFirstBody = MAX_COMBINED_CHARS - 14 // '[Page 1 of 1]\n' is 14 chars
      if (rawSegments.length === 0 && body.length > maxFirstBody) {
        body = body.slice(0, maxFirstBody)
        truncatedSourceIds.add(source.id)
      }
      if (rawSegments.length > 0 && serializedCorpusLength([...rawBodies, body]) > MAX_COMBINED_CHARS) {
        truncatedSourceIds.add(source.id)
        break
      }
      rawBodies.push(body)
      rawSegments.push({ segment: { ...seg, sourceId: source.id, sourceTitle: source.title }, body })
      included += 1
    }
    includedCount.set(source.id, included)
  }
  const omittedSources: OmittedLessonSource[] = sources.flatMap((source): OmittedLessonSource[] => {
    const inc = includedCount.get(source.id) || 0
    const tot = totalCount.get(source.id) || 0
    if (inc === 0 && tot > 0) return [{ id: source.id, title: source.title, reason: 'omitted' as const }]
    if (inc < tot || truncatedSourceIds.has(source.id)) return [{ id: source.id, title: source.title, reason: 'truncated' as const }]
    return []
  })
  const pageCount = Math.max(1, rawSegments.length)
  const text = rawSegments.map((item, idx) => `[Page ${idx + 1} of ${pageCount}]\n${item.body}`).join('\n\n')
  const title = sources.length === 2 ? `${sources[0].title} + ${sources[1].title}` : `${sources[0].title} (+${sources.length - 1} sources)`
  return {
    title, text, pageCount,
    sourceKind: primary.sourceKind === 'topic' && extras.length ? 'text' : primary.sourceKind,
    sourceSegments: rawSegments.map(item => item.segment),
    omittedSources,
  }
}

export function formatCourseJobStage(stage?: string, detail?: Record<string, unknown> | null): string {
  if (stage === 'reading') {
    const slices = Number(detail?.slices || 0)
    const read = Number(detail?.read || 0)
    const cached = Number(detail?.cached || 0)
    if (slices) return read ? `Reading ${slices} source ${slices === 1 ? 'section' : 'sections'} (${read} new, ${cached} cached)…` : `Reusing cached notes from ${slices} sections…`
    return 'Reading all source sections…'
  }
  if (stage === 'escalation') {
    const concepts = Array.isArray(detail?.concepts) ? detail.concepts.map(String).slice(0, 3) : []
    return concepts.length ? `Researching background context: ${concepts.join(', ')}…` : 'Researching background context…'
  }
  if (stage === 'synthesis') return 'Synthesizing key connections across the material…'
  if (stage === 'replanning') return 'Checking full source coverage…'
  if (stage === 'planned') return 'Finalizing remaining checkpoints…'
  return 'Planning the rest of your course in the background…'
}

export type LearningStatus = 'clear' | 'partial' | 'review'
export const defaultLearningGoal = 'Learn what this material actually says: its specific points, facts, and conclusions, in order.'

export type AnswerReview = {
  status: LearningStatus
  feedback: string
  conceptResults: Array<{ concept: string; status: LearningStatus }>
}

export type PracticeQuestion = {
  question: string
  concepts: string[]
  hint: string
  sourcePages: number[]
}

export type PracticeCheckpoint = { title: string; goal: string; concepts: string[]; sourcePages: number[] }
export type LearningDiagnostic = {
  goal: string
  questions: Array<{ concept: string; question: string }>
  answers?: string[]
}

export async function assessAnswer(input: {
  paperTitle: string
  question: string
  answer: string
  concepts: string[]
  goal: string
  sourcePages: number[]
  paperEvidence: Array<{ pageNumber: number; text: string }>
}) {
  return readApiJson<AnswerReview>(fetch('/api/learning/assess', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  }), 'The learning service')
}

export async function requestLearningDiagnostic(input: {
  paperTitle: string
  sourceKind?: string
  learningGoal?: string
  pageCount: number
  text: string
  knowledge: Array<{ concept: string; status: LearningStatus }>
  evidence?: LearningEvidence[]
  priorKnowledge?: { propositions: Array<{ id: string; concept: string; statement: string }>; reasoningLinks: Array<{ source: string; target: string; relationType: 'explicit' | 'inferred'; reason: string }> }
}) {
  return readApiJson<LearningDiagnostic>(fetch('/api/teach', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...input, title: input.paperTitle, stage: 'diagnose' }),
  }), 'The learning service')
}

export async function requestAdaptivePlan(input: {
  paperTitle: string
  sourceKind?: string
  pageCount: number
  text: string
  knowledge: Array<{ concept: string; status: LearningStatus }>
  evidence?: LearningEvidence[]
  priorKnowledge?: { propositions: Array<{ id: string; concept: string; statement: string }>; reasoningLinks: Array<{ source: string; target: string; relationType: 'explicit' | 'inferred'; reason: string }> }
  diagnostic: LearningDiagnostic
  answers: string[]
}) {
  return readApiJson<import('./lessonAgent').TeachingPlan>(fetch('/api/teach', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...input, title: input.paperTitle, stage: 'plan' }),
  }), 'The learning service')
}

/** Hybrid planning (server/deep-course): checkpoint 1 now, plus a background job that plans checkpoints 2..N. */
export type CourseJobStatus = {
  id: string
  status: 'running' | 'done' | 'failed'
  stage: string
  detail?: Record<string, unknown> | null
  stats?: Record<string, unknown> | null
  error?: string
}

export async function requestFastPlan(input: {
  paperTitle: string
  sourceKind?: string
  pageCount: number
  text: string
  learningGoal: string
  projectId?: string | null
  languageLevel?: number
  force?: boolean
  knowledge: Array<{ concept: string; status: LearningStatus }>
  evidence?: LearningEvidence[]
  priorKnowledge?: { propositions: Array<{ id: string; concept: string; statement: string }>; reasoningLinks: Array<{ source: string; target: string; relationType: 'explicit' | 'inferred'; reason: string }> }
}) {
  const { paperTitle, projectId, ...rest } = input
  return readApiJson<{ plan: TeachingPlan; jobId: string | null; projectId: string }>(fetch('/api/course/fast', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...rest, title: paperTitle, ...(projectId ? { projectId } : {}) }),
  }), 'The planning service')
}

export async function readCourseJob(jobId: string) {
  return readApiJson<CourseJobStatus>(fetch(`/api/course/jobs/${encodeURIComponent(jobId)}`), 'The planning service')
}

/** Merges the background checkpoints after the learner's current plan; the server always keeps checkpoint 1. */
export async function mergeCourseJob(jobId: string, input: { currentPlan: TeachingPlan; completedCount: number; pageCount: number }) {
  return readApiJson<TeachingPlan>(fetch(`/api/course/jobs/${encodeURIComponent(jobId)}/merge`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  }), 'The planning service')
}

export type DiagnosticTurn = { role: 'tutor' | 'learner'; text: string }
export type DiagnosticReply = { done: boolean; question: string; lastAnswerSignal: 'understood' | 'struggled' | 'neutral'; signalReason: string; summary: string }

/** One turn of the diagnostic conversation. With no learner turns yet, the server answers instantly with the opening question. */
export async function requestDiagnosticTurn(input: { paperTitle: string; sourceKind?: string; pageCount: number; text: string; projectId?: string | null; turns: DiagnosticTurn[]; languageGuide: string }) {
  const { paperTitle, projectId, ...rest } = input
  return readApiJson<DiagnosticReply>(fetch('/api/course/diagnose', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...rest, title: paperTitle, ...(projectId ? { projectId } : {}) }),
  }), 'The diagnostic agent')
}

/** Hands the diagnostic's findings to the background planner while it is still working. */
export async function shareDiagnosticWithPlanner(jobId: string, input: { languageLevel: number; diagnosticSummary: string }) {
  return readApiJson<{ ok: boolean; plannerStillRunning: boolean }>(fetch(`/api/course/jobs/${encodeURIComponent(jobId)}/learner`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  }), 'The planning service')
}

export async function requestAdaptiveRevision(input: {
  paperTitle: string
  sourceKind?: string
  pageCount: number
  text: string
  currentPlan: TeachingPlan
  completedCount: number
  knowledge: Array<{ concept: string; status: LearningStatus }>
  evidence?: LearningEvidence[]
  priorKnowledge: {
    propositions: Array<{ id: string; concept: string; statement: string }>
    chains: Array<{ id: string; premises: string[]; conclusion: string; reason: string }>
  }
}) {
  return readApiJson<TeachingPlan>(fetch('/api/teach', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...input, title: input.paperTitle, stage: 'revise' }),
  }), 'The learning service')
}

export async function requestPracticeQuestion(input: {
  paperTitle: string
  checkpoint: PracticeCheckpoint
  paperEvidence: Array<{ pageNumber: number; text: string }>
  knowledge: Array<{ concept: string; status: LearningStatus }>
  previousQuestions: string[]
  evidence?: LearningEvidence[]
  priorKnowledge?: {
    propositions: Array<{ id: string; concept: string; statement: string }>
    chains: Array<{ id: string; premises: string[]; conclusion: string; reason: string }>
  }
}) {
  return readApiJson<PracticeQuestion>(fetch('/api/learning/practice', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  }), 'The learning service')
}

export type ReadingAskResult = {
  answer: string
  citedPages: number[]
  needsDrawing: boolean
  missingPrerequisite: ReadingPrerequisite | null
  practice: ReadingPractice | null
  canvasWidget?: WidgetData | null
}

export type AskReadingTutorInput = {
  title: string
  question: string
  checkpoint: TeachingPlan['sessions'][number]
  paperEvidence: Array<{ pageNumber: number; text: string }>
  selection?: unknown
  selectionImage?: string
  history?: TranscriptLine[]
  quote?: string
  sourcePage?: number
  intent?: ReadingAskIntent
  practicePrompt?: string
}

export type AskReadingTutorOptions = {
  signal?: AbortSignal
  onStage?: (stage: string) => void
  onDelta?: (partialAnswer: string) => void
  stream?: boolean
}

const STARTER_PREFETCH_INTENTS = new Set<ReadingAskIntent>(['simple', 'prerequisites', 'example'])
const MAX_STARTER_PREFETCH_ENTRIES = 24
const starterPrefetchCache = new Map<string, Promise<ReadingAskResult>>()

function starterCacheKey(input: AskReadingTutorInput): string | null {
  if (!input.intent || !STARTER_PREFETCH_INTENTS.has(input.intent)) return null
  if (input.selectionImage || input.practicePrompt) return null
  const pages = input.paperEvidence.map(item => item.pageNumber).join(',')
  return JSON.stringify([
    input.title,
    input.checkpoint.title,
    input.intent,
    input.sourcePage ?? 0,
    (input.quote || '').slice(0, 160),
    input.question.trim(),
    pages,
  ])
}

function setStarterPrefetch(key: string, promise: Promise<ReadingAskResult>): void {
  if (starterPrefetchCache.size >= MAX_STARTER_PREFETCH_ENTRIES) {
    const oldest = starterPrefetchCache.keys().next().value
    if (oldest !== undefined) starterPrefetchCache.delete(oldest)
  }
  starterPrefetchCache.set(key, promise)
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'))
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('The operation was aborted.', 'AbortError'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      value => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      reason => {
        signal.removeEventListener('abort', onAbort)
        reject(reason)
      },
    )
  })
}

async function readReadingAskSse(response: Response, options?: AskReadingTutorOptions): Promise<ReadingAskResult> {
  if (!response.body) {
    return readApiJson<ReadingAskResult>(Promise.resolve(response), 'The learning service')
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let finalResult: ReadingAskResult | null = null

  const processBlock = (block: string) => {
    const dataLines = block
      .split(/\r?\n/)
      .filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart())
    if (!dataLines.length) return
    const raw = dataLines.join('\n').trim()
    if (!raw || raw === '[DONE]') return
    let event: Record<string, unknown>
    try {
      event = JSON.parse(raw) as Record<string, unknown>
    } catch {
      return
    }
    if (event.type === 'stage' && typeof event.stage === 'string') {
      options?.onStage?.(event.stage)
    } else if (event.type === 'delta') {
      const text = typeof event.answer === 'string' ? event.answer : (typeof event.delta === 'string' ? event.delta : '')
      if (text) options?.onDelta?.(text)
    } else if (event.type === 'done' && event.result && typeof event.result === 'object') {
      finalResult = event.result as ReadingAskResult
    } else if (event.type === 'error') {
      const message = typeof event.error === 'string' && event.error.trim()
        ? event.error
        : 'The learning service could not finish this answer.'
      throw new Error(message)
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (value) buffer += decoder.decode(value, { stream: true })
      const blocks = buffer.split(/\r?\n\r?\n/)
      buffer = blocks.pop() ?? ''
      for (const block of blocks) {
        if (block.trim()) processBlock(block)
      }
      if (done) break
    }
    buffer += decoder.decode()
    if (buffer.trim()) processBlock(buffer)
  } finally {
    reader.releaseLock()
  }

  if (!finalResult) {
    throw new Error('The learning service ended before finishing the answer.')
  }
  return finalResult
}

async function fetchReadingTutor(input: AskReadingTutorInput, options?: AskReadingTutorOptions): Promise<ReadingAskResult> {
  const wantStream = options?.stream !== false
  const response = await fetch('/api/teach/ask', {
    method: 'POST',
    signal: options?.signal,
    headers: {
      'content-type': 'application/json',
      ...(wantStream ? { accept: 'text/event-stream, application/json' } : {}),
    },
    body: JSON.stringify({
      ...input,
      stream: wantStream,
      history: (input.history || [])
        .filter(line => !line.pending)
        .slice(-6)
        .map(line => ({ role: line.role, text: line.text })),
    }),
  })
  const contentType = response.headers?.get?.('content-type') || ''
  if (response.ok && contentType.includes('text/event-stream')) {
    return readReadingAskSse(response, options)
  }
  return readApiJson<ReadingAskResult>(Promise.resolve(response), 'The learning service')
}

export function prefetchReadingStarter(input: AskReadingTutorInput): void {
  const key = starterCacheKey(input)
  if (!key || starterPrefetchCache.has(key)) return
  const promise = fetchReadingTutor(input, { stream: false }).catch(error => {
    starterPrefetchCache.delete(key)
    throw error
  })
  setStarterPrefetch(key, promise)
  void promise.catch(() => undefined)
}

export async function askReadingTutor(
  input: AskReadingTutorInput,
  options?: AskReadingTutorOptions,
): Promise<ReadingAskResult> {
  const key = starterCacheKey(input)
  if (key && starterPrefetchCache.has(key)) {
    options?.onStage?.('Opening prepared answer…')
    try {
      return await raceWithSignal(starterPrefetchCache.get(key)!, options?.signal)
    } catch (error) {
      if ((error as { name?: string } | null)?.name === 'AbortError') throw error
      starterPrefetchCache.delete(key)
    }
  }
  return fetchReadingTutor(input, options)
}

export async function extractTaughtKnowledge(input: {
  paperTitle: string
  pageCount: number
  text: string
  checkpoint: { title: string; goal: string; sourcePages: number[] }
  teacherTranscript: string
  priorKnowledge: {
    propositions: Array<{ id: string; concept: string; statement: string }>
    chains: Array<{ id: string; premises: string[]; conclusion: string; reason: string }>
  }
}): Promise<ExtractedKnowledgeUpdate> {
  const uniquePages = [...new Set(input.checkpoint.sourcePages.filter(p => Number.isInteger(p) && p >= 1 && p <= input.pageCount))]
  if (!uniquePages.length) return { propositions: [], chains: [] }
  return readApiJson<ExtractedKnowledgeUpdate>(fetch('/api/learning/knowledge', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...input, title: input.paperTitle, checkpoint: { ...input.checkpoint, sourcePages: uniquePages } }),
  }), 'The learning service')
}
