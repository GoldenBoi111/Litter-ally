import { readApiJson, type ExtractedKnowledgeUpdate, type ImportedPaper, type LearningEvidence, type SourceSegment } from './storage'
import type { TeachingPlan } from './lessonAgent'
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
  const batches: number[][] = []
  for (let i = 0; i < uniquePages.length; i += 3) batches.push(uniquePages.slice(i, i + 3))
  const propositions = new Map<string, ExtractedKnowledgeUpdate['propositions'][number]>()
  const canonicalToMergedId = new Map<string, string>()
  const usedIds = new Set<string>()
  let uniqueSeq = 0
  const chains = new Map<string, ExtractedKnowledgeUpdate['chains'][number]>()
  for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
    const sourcePages = batches[batchIndex]
    const part = await readApiJson<ExtractedKnowledgeUpdate>(fetch('/api/learning/knowledge', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...input, title: input.paperTitle, checkpoint: { ...input.checkpoint, sourcePages } }),
    }), 'The learning service')
    const batchItems = part.propositions || []
    const batchRawIds = new Set(batchItems.map(x => x.id))
    const localIdMap = new Map<string, string>()
    for (const p of batchItems) {
      const canonicalKey = p.existingId ? `existing:${p.existingId}` : `name:${p.name.trim().toLowerCase()}`
      let mergedId = canonicalToMergedId.get(canonicalKey)
      if (!mergedId) {
        let candidate = p.existingId || p.id
        while (usedIds.has(candidate) || (candidate !== p.id && batchRawIds.has(candidate))) candidate = `${p.id}__b${batchIndex + 1}_${++uniqueSeq}`
        mergedId = candidate
        usedIds.add(mergedId)
        canonicalToMergedId.set(canonicalKey, mergedId)
      }
      localIdMap.set(p.id, mergedId)
      const existing = propositions.get(mergedId)
      if (existing) {
        existing.sourcePages = [...new Set([...existing.sourcePages, ...p.sourcePages])]
        existing.aliases = [...new Set([...existing.aliases, ...p.aliases])].slice(0, 8)
      } else {
        propositions.set(mergedId, { ...p, id: mergedId, sourcePages: [...p.sourcePages], aliases: [...p.aliases] })
      }
    }
    for (const c of part.chains || []) {
      const premises = c.premises.map(id => localIdMap.get(id) || id)
      const conclusion = localIdMap.get(c.conclusion) || c.conclusion
      const key = `${premises.join('|')}=>${conclusion}`
      const existing = chains.get(key)
      if (existing) existing.sourcePages = [...new Set([...existing.sourcePages, ...c.sourcePages])]
      else chains.set(key, { ...c, premises, conclusion, sourcePages: [...c.sourcePages] })
    }
  }
  return { propositions: [...propositions.values()], chains: [...chains.values()] }
}
