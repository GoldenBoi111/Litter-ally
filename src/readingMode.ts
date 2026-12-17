import type { TeachingPlan } from './lessonAgent'
import type { WidgetData } from './lessonWidgets'

export type ReadingAskIntent = 'explain' | 'simple' | 'prerequisites' | 'example' | 'practice' | 'check_attempt'

export type ReadingPrerequisite = {
  concept: string
  whyFirst: string
  prompt: string
}

export type ReadingPractice = {
  question: string
  hint: string
  originSourceId?: string
  originPage?: number
  originSourcePages?: number[]
  originQuote?: string
}

export type CitationRef = {
  page: number
  sourceId: string
  sourceTitle?: string
  localPage: number
}

export type ReadingDetourOrigin = {
  view: 'reader' | 'lesson'
  sourceId: string
  page: number
  quote?: string
  checkpointIndex?: number
  label: string
}

export type TranscriptLine = {
  role: 'Tutor' | 'You'
  text: string
  quote?: string
  sourcePage?: number
  citedPages?: number[]
  citations?: CitationRef[]
  needsDrawing?: boolean
  missingPrerequisite?: ReadingPrerequisite | null
  practice?: ReadingPractice | null
  widget?: WidgetData | null
  isDetour?: boolean
  pending?: boolean
  pendingStage?: string
}

export const READING_STARTERS: Array<{
  intent: Extract<ReadingAskIntent, 'simple' | 'prerequisites' | 'example'>
  label: string
  prompt: (hasQuote: boolean) => string
}> = [
  {
    intent: 'simple',
    label: 'Explain simply',
    prompt: hasQuote => hasQuote
      ? 'Explain this passage in simple everyday words.'
      : 'Explain this page in simple everyday words.',
  },
  {
    intent: 'prerequisites',
    label: 'What comes first?',
    prompt: hasQuote => hasQuote
      ? 'What foundational ideas or terms do I need to know before this passage makes sense?'
      : 'What foundational ideas or terms do I need to know before this page makes sense?',
  },
  {
    intent: 'example',
    label: 'Walk through an example',
    prompt: hasQuote => hasQuote
      ? 'Walk through one concrete step-by-step example for this passage.'
      : 'Walk through one concrete step-by-step example from this page.',
  },
]

/** A reading session needs source context, without a generated course or diagnostic. */
export function readingPlan(title: string): TeachingPlan {
  return {
    title, thesis: 'Read at your own pace and ask about the parts you want explained.',
    audience: 'Reader', totalMinutes: 0, learningObjectives: [], prerequisites: [], misconceptions: [], finalChallenge: '',
    sessions: [{ title: 'Reading and questions', minutes: 0, goal: 'Explain only what the reader asks about.', concepts: [], activities: [], narration: '', sourcePages: [1], pageFocus: 'The passage or concept in the reader’s question.', diagrams: [], checkForUnderstanding: '' }],
  }
}

export function isReadingPlan(plan: TeachingPlan | null): boolean {
  return Boolean(plan && plan.audience === 'Reader' && plan.totalMinutes === 0 && !plan.conceptMap?.length)
}

/** Keep a practice check grounded in its original pages even when the learner's attempt mentions other page numbers. */
export function pinBoundPages(boundPages: number[] | undefined, matchedPages: number[], pageCount: number): number[] {
  if (!boundPages?.length) return matchedPages.slice(0, 3)
  const validBound = [...new Set(boundPages.filter(page => Number.isInteger(page) && page >= 1 && page <= pageCount))]
  return [...new Set([...validBound, ...matchedPages])].slice(0, 3)
}

/** Map 1-based corpus segment numbers back to their original source and source-local page number. */
export function buildCitationsFromSegments(
  citedPages: number[],
  segments: Array<{ sourceId?: string; sourceTitle?: string; locator?: { kind?: string; page?: number } }> | undefined,
  fallbackSourceId: string,
  fallbackTitle?: string,
): CitationRef[] {
  const unique = [...new Set(citedPages.filter(page => Number.isInteger(page) && page >= 1))].slice(0, 3)
  if (!segments?.length) {
    return unique.map(page => ({ page, sourceId: fallbackSourceId, ...(fallbackTitle ? { sourceTitle: fallbackTitle } : {}), localPage: page }))
  }
  return unique.map(page => {
    const idx = page - 1
    const segment = segments[idx]
    if (!segment) return { page, sourceId: fallbackSourceId, ...(fallbackTitle ? { sourceTitle: fallbackTitle } : {}), localPage: page }
    const sourceId = segment.sourceId || fallbackSourceId
    const sourceTitle = segment.sourceTitle || (sourceId === fallbackSourceId ? fallbackTitle : undefined)
    let localCount = 0
    for (let i = 0; i <= idx; i += 1) {
      if ((segments[i]?.sourceId || fallbackSourceId) === sourceId) localCount += 1
    }
    const localPage = segment.locator?.kind === 'pdf-page' && Number.isInteger(segment.locator.page) && segment.locator.page! >= 1
      ? segment.locator.page!
      : Math.max(1, localCount)
    return { page, sourceId, ...(sourceTitle ? { sourceTitle } : {}), localPage }
  })
}

export function sanitizeDetourOrigin(value: unknown): ReadingDetourOrigin | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  if ((raw.view !== 'reader' && raw.view !== 'lesson') || typeof raw.sourceId !== 'string' || !raw.sourceId.trim()) return null
  if (typeof raw.page !== 'number' || !Number.isInteger(raw.page) || raw.page < 1) return null
  if (typeof raw.label !== 'string' || !raw.label.trim()) return null
  return {
    view: raw.view,
    sourceId: raw.sourceId.slice(0, 200),
    page: raw.page,
    ...(typeof raw.quote === 'string' && raw.quote.trim() ? { quote: raw.quote.slice(0, 1200) } : {}),
    ...(typeof raw.checkpointIndex === 'number' && Number.isInteger(raw.checkpointIndex) && raw.checkpointIndex >= 0 ? { checkpointIndex: raw.checkpointIndex } : {}),
    label: raw.label.slice(0, 120),
  }
}

function sanitizeWidget(value: unknown): WidgetData | null {
  if (!value || typeof value !== 'object') return null
  const w = value as Record<string, unknown>
  const kinds = new Set(['table', 'bar', 'line', 'pie', 'stats', 'timeline'])
  if (typeof w.kind !== 'string' || !kinds.has(w.kind) || typeof w.title !== 'string' || !w.title.trim()) return null
  if (!Array.isArray(w.labels) || !Array.isArray(w.series) || !Array.isArray(w.rows)) return null
  return {
    kind: w.kind as WidgetData['kind'],
    title: w.title.slice(0, 80),
    labels: w.labels.slice(0, 12).map(v => String(v).slice(0, 60)),
    series: w.series.slice(0, 4).flatMap(item => item && typeof item === 'object' && typeof (item as Record<string, unknown>).name === 'string' && Array.isArray((item as Record<string, unknown>).values)
      ? [{ name: String((item as Record<string, unknown>).name).slice(0, 60), values: ((item as Record<string, unknown>).values as unknown[]).slice(0, 12).map(Number).filter(Number.isFinite) }]
      : []),
    rows: w.rows.slice(0, 10).map(row => Array.isArray(row) ? row.slice(0, 6).map(cell => String(cell).slice(0, 120)) : []),
    unit: typeof w.unit === 'string' ? w.unit.slice(0, 12) : '',
  }
}

export function sanitizeTranscriptLine(line: unknown): TranscriptLine | null {
  if (!line || typeof line !== 'object') return null
  const value = line as Record<string, unknown>
  if (value.pending === true) return null
  if ((value.role !== 'Tutor' && value.role !== 'You') || typeof value.text !== 'string') return null
  const clean: TranscriptLine = { role: value.role, text: value.text }
  if (typeof value.quote === 'string' && value.quote.trim()) clean.quote = value.quote.slice(0, 1200)
  if (typeof value.sourcePage === 'number' && Number.isInteger(value.sourcePage) && value.sourcePage >= 1) clean.sourcePage = value.sourcePage
  if (Array.isArray(value.citedPages)) {
    const pages = [...new Set(value.citedPages.filter((page): page is number => typeof page === 'number' && Number.isInteger(page) && page >= 1))].slice(0, 3)
    clean.citedPages = pages
  }
  if (Array.isArray(value.citations)) {
    const citations = value.citations.slice(0, 3).flatMap(entry => {
      if (!entry || typeof entry !== 'object') return []
      const item = entry as Record<string, unknown>
      if (typeof item.page !== 'number' || !Number.isInteger(item.page) || item.page < 1) return []
      if (typeof item.sourceId !== 'string' || !item.sourceId.trim()) return []
      if (typeof item.localPage !== 'number' || !Number.isInteger(item.localPage) || item.localPage < 1) return []
      return [{
        page: item.page,
        sourceId: item.sourceId.slice(0, 200),
        ...(typeof item.sourceTitle === 'string' && item.sourceTitle.trim() ? { sourceTitle: item.sourceTitle.slice(0, 200) } : {}),
        localPage: item.localPage,
      }]
    })
    if (citations.length) clean.citations = citations
  }
  if (typeof value.needsDrawing === 'boolean') clean.needsDrawing = value.needsDrawing
  if (value.isDetour === true) clean.isDetour = true
  const prereq = value.missingPrerequisite as Record<string, unknown> | null | undefined
  if (prereq && typeof prereq === 'object' && typeof prereq.concept === 'string' && prereq.concept.trim() && typeof prereq.whyFirst === 'string' && prereq.whyFirst.trim() && typeof prereq.prompt === 'string' && prereq.prompt.trim()) {
    clean.missingPrerequisite = { concept: prereq.concept.slice(0, 100), whyFirst: prereq.whyFirst.slice(0, 240), prompt: prereq.prompt.slice(0, 240) }
  }
  const practice = value.practice as Record<string, unknown> | null | undefined
  if (practice && typeof practice === 'object' && typeof practice.question === 'string' && practice.question.trim()) {
    const originPages = Array.isArray(practice.originSourcePages)
      ? [...new Set(practice.originSourcePages.filter((p): p is number => typeof p === 'number' && Number.isInteger(p) && p >= 1))].slice(0, 3)
      : undefined
    clean.practice = {
      question: practice.question.slice(0, 320),
      hint: typeof practice.hint === 'string' ? practice.hint.slice(0, 240) : '',
      ...(typeof practice.originSourceId === 'string' && practice.originSourceId.trim() ? { originSourceId: practice.originSourceId.slice(0, 200) } : {}),
      ...(typeof practice.originPage === 'number' && Number.isInteger(practice.originPage) && practice.originPage >= 1 ? { originPage: practice.originPage } : {}),
      ...(originPages?.length ? { originSourcePages: originPages } : {}),
      ...(typeof practice.originQuote === 'string' && practice.originQuote.trim() ? { originQuote: practice.originQuote.slice(0, 1200) } : {}),
    }
  }
  const widget = sanitizeWidget(value.widget)
  if (widget) clean.widget = widget
  return clean
}
