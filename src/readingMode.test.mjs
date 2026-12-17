import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformWithOxc } from 'vite'
import { questionPages, readPaperEvidence } from './paper-text.mjs'
import { buildReadingAskInstructions, normalizeReadingAskResult, sanitizeAskIntent } from '../server/reading-ask.mjs'

const code = (await transformWithOxc(readFileSync(new URL('./readingMode.ts', import.meta.url), 'utf8'), 'readingMode.ts')).code
const { readingPlan, READING_STARTERS, sanitizeTranscriptLine, buildCitationsFromSegments, pinBoundPages, sanitizeDetourOrigin } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)

test('a reading session starts without a diagnostic, course generation or required diagrams', () => {
  const plan = readingPlan('A paper')
  assert.equal(plan.sessions.length, 1)
  assert.deepEqual(plan.sessions[0].sourcePages, [1])
  assert.deepEqual(plan.sessions[0].diagrams, [])
  assert.equal(plan.diagnostic, undefined)
})

test('questions find the relevant passage outside the planned checkpoint and preserve preferred reader pages', () => {
  const text = '[Page 1]\nIntroduction\n[Page 2]\nEnergy conservation\n[Page 3]\nMethods\n[Page 4]\nEntropy increases in irreversible processes.'
  assert.equal(questionPages(text, 'Explain entropy', 4)[0], 4)
  assert.equal(questionPages(text, 'What does page 2 mean?', 4)[0], 2)
  assert.equal(questionPages(text, 'Why is this so confusing?', 4, [3])[0], 3)
  assert.deepEqual(questionPages(text, 'How does entropy work here?', 4, [3]).slice(0, 2), [4, 3])
  assert.equal(questionPages(text, 'Why do energies stay constant?', 4)[0], 2)
  const pages = questionPages(text, 'Explain entropy on page 999', 4)
  assert.ok(pages.every(page => page >= 1 && page <= 4))
  assert.equal(readPaperEvidence(text, pages, 4)[0].pageNumber, 4)
})

test('reading starters and transcript sanitizer preserve grounding, practice origins, detour origins, and inline widgets', () => {
  assert.equal(READING_STARTERS.length, 3)
  assert.match(READING_STARTERS[0].prompt(true), /passage/i)
  assert.match(READING_STARTERS[1].prompt(false), /page/i)

  const sanitized = sanitizeTranscriptLine({
    role: 'Tutor',
    text: 'Try thinking of flux as flow through a surface.',
    sourcePage: 2,
    citedPages: [2, 2, 0, -1],
    citations: [{ page: 4, sourceId: 'doc-b', sourceTitle: 'Source B', localPage: 1 }],
    needsDrawing: true,
    isDetour: true,
    missingPrerequisite: { concept: 'Vector flux', whyFirst: 'Needed before Gauss law', prompt: 'Explain flux first' },
    practice: { question: 'Which way does flux point?', hint: 'Outward normal', originSourceId: 'doc-a', originPage: 10, originSourcePages: [10, 11], originQuote: 'flux direction' },
    widget: { kind: 'table', title: 'Comparison', labels: ['Metric', 'Value'], series: [], rows: [['Flux', '5']], unit: '' },
  })
  assert.deepEqual(sanitized?.citedPages, [2])
  assert.deepEqual(sanitized?.citations, [{ page: 4, sourceId: 'doc-b', sourceTitle: 'Source B', localPage: 1 }])
  assert.equal(sanitized?.needsDrawing, true)
  assert.equal(sanitized?.isDetour, true)
  assert.equal(sanitized?.missingPrerequisite?.concept, 'Vector flux')
  assert.equal(sanitized?.practice?.originPage, 10)
  assert.deepEqual(sanitized?.practice?.originSourcePages, [10, 11])
  assert.equal(sanitized?.practice?.originQuote, 'flux direction')
  assert.equal(sanitized?.widget?.kind, 'table')
  assert.deepEqual(sanitized?.widget?.rows, [['Flux', '5']])
  assert.equal(sanitizeTranscriptLine({ role: 'Invalid', text: 'x' }), null)

  const bgOnly = sanitizeTranscriptLine({ role: 'Tutor', text: 'Outside background.', citedPages: [] })
  assert.deepEqual(bgOnly?.citedPages, [])

  const detour = sanitizeDetourOrigin({ view: 'reader', sourceId: 'doc-a', page: 10, quote: 'hard eq', label: 'p. 10 selection' })
  assert.deepEqual(detour, { view: 'reader', sourceId: 'doc-a', page: 10, quote: 'hard eq', label: 'p. 10 selection' })
  assert.equal(sanitizeDetourOrigin({ view: 'bad', sourceId: 'doc-a', page: 1, label: 'x' }), null)
})

test('pinBoundPages keeps original practice pages even when the attempt cites other pages', () => {
  const attemptMatches = questionPages('[Page 1]\na\n[Page 2]\nb\n[Page 3]\nc\n[Page 10]\nanswer', 'Compare page 1, page 2, and page 3', 10, [10])
  assert.deepEqual(attemptMatches, [1, 2, 3])
  const pinned = pinBoundPages([10], attemptMatches, 10)
  assert.deepEqual(pinned, [10, 1, 2])
})

test('buildCitationsFromSegments maps combined-corpus segment numbers back to original source and local page', () => {
  const segments = [
    { sourceId: 'doc-a', sourceTitle: 'Paper A', locator: { kind: 'pdf-page', page: 1 } },
    { sourceId: 'doc-a', sourceTitle: 'Paper A', locator: { kind: 'pdf-page', page: 2 } },
    { sourceId: 'doc-a', sourceTitle: 'Paper A', locator: { kind: 'pdf-page', page: 3 } },
    { sourceId: 'doc-b', sourceTitle: 'Paper B', locator: { kind: 'pdf-page', page: 1 } },
    { sourceId: 'doc-b', sourceTitle: 'Paper B', locator: { kind: 'pdf-page', page: 2 } },
  ]
  const citations = buildCitationsFromSegments([4, 2], segments, 'doc-a', 'Paper A')
  assert.deepEqual(citations, [
    { page: 4, sourceId: 'doc-b', sourceTitle: 'Paper B', localPage: 1 },
    { page: 2, sourceId: 'doc-a', sourceTitle: 'Paper A', localPage: 2 },
  ])
})

test('server reading ask helpers preserve empty background citations, restrict cited pages, and clear practice on attempt checks', () => {
  assert.equal(sanitizeAskIntent('prerequisites'), 'prerequisites')
  assert.equal(sanitizeAskIntent('unknown'), 'explain')
  assert.match(buildReadingAskInstructions('Rules', 'prerequisites'), /comes BEFORE/i)

  const normalized = normalizeReadingAskResult({
    answer: 'Work is force times distance.',
    citedPages: [2, 99],
    needsDrawing: false,
    missingPrerequisite: { concept: 'Force', whyFirst: 'Work depends on force', prompt: 'What is force?' },
    practice: { question: 'Compute work for 5 N over 2 m.', hint: 'Multiply' },
  }, [2, 3], 3, 'explain')
  assert.deepEqual(normalized.citedPages, [2])
  assert.equal(normalized.missingPrerequisite?.concept, 'Force')
  assert.equal(normalized.practice?.question, 'Compute work for 5 N over 2 m.')

  const backgroundOnly = normalizeReadingAskResult({
    answer: 'Probability uses ratios.',
    citedPages: [],
    needsDrawing: true,
    practice: { question: 'Ignored', hint: '' },
  }, [1, 8], 8, 'check_attempt')
  assert.deepEqual(backgroundOnly.citedPages, [])
  assert.equal(backgroundOnly.needsDrawing, false)
  assert.equal(backgroundOnly.practice, null)
  assert.equal(sanitizeTranscriptLine({ role: 'Tutor', text: 'partial...', pending: true, pendingStage: 'Thinking…' }), null)
})

test('askReadingTutor streams SSE stage/delta events and reuses starter prefetch cache', async () => {
  const storageModule = `data:text/javascript;base64,${Buffer.from(
    'export async function readApiJson(promise, serviceName) { const res = await promise; if (!res.ok) throw new Error(`${serviceName} returned ${res.status}`); return res.json(); }',
  ).toString('base64')}`
  const learningCode = (await transformWithOxc(readFileSync(new URL('./learning.ts', import.meta.url), 'utf8'), 'learning.ts')).code
    .replace(/from ['"]\.\/storage['"]/g, `from ${JSON.stringify(storageModule)}`)
  const { askReadingTutor, prefetchReadingStarter } = await import(`data:text/javascript;base64,${Buffer.from(learningCode).toString('base64')}`)
  const prevFetch = globalThis.fetch
  const encoder = new TextEncoder()
  let fetchCount = 0
  let sentBody = null
  globalThis.fetch = async (_url, init) => {
    fetchCount += 1
    sentBody = JSON.parse(init.body)
    if (init.headers?.accept?.includes('text/event-stream')) {
      const sse = [
        'data: {"type":"stage","stage":"Reading p. 1…"}\n\n',
        'data: {"type":"delta","answer":"Short "}\n\n',
        'data: {"type":"delta","answer":"Short answer."}\n\n',
        'data: {"type":"done","result":{"answer":"Short answer.","citedPages":[1],"needsDrawing":false,"missingPrerequisite":null,"practice":null,"canvasWidget":null}}\n\n',
      ]
      return new Response(new ReadableStream({
        start(controller) {
          for (const chunk of sse) controller.enqueue(encoder.encode(chunk))
          controller.close()
        },
      }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    }
    return new Response(JSON.stringify({
      answer: 'Prepared starter.', citedPages: [1], needsDrawing: false, missingPrerequisite: null, practice: null, canvasWidget: null,
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }

  try {
    const stages = []
    const deltas = []
    const checkpoint = { id: 'c1', title: 'Intro', goal: 'Understand', concepts: [], diagrams: [], pageFocus: '', sourcePages: [1] }
    const streamed = await askReadingTutor({
      title: 'Paper A',
      question: 'Why?',
      checkpoint,
      paperEvidence: [{ pageNumber: 1, text: 'Heat flows.' }],
      history: [{ role: 'You', text: 'Hi' }, { role: 'Tutor', text: 'partial', pending: true }],
    }, {
      onStage: s => stages.push(s),
      onDelta: d => deltas.push(d),
    })
    assert.deepEqual(stages, ['Reading p. 1…'])
    assert.deepEqual(deltas, ['Short ', 'Short answer.'])
    assert.equal(streamed.answer, 'Short answer.')
    assert.deepEqual(sentBody.history, [{ role: 'You', text: 'Hi' }])

    const countBeforePrefetch = fetchCount
    const starterInput = {
      title: 'Paper A',
      question: 'Explain p. 1 simply',
      checkpoint,
      paperEvidence: [{ pageNumber: 1, text: 'Heat flows.' }],
      sourcePage: 1,
      intent: 'simple',
    }
    prefetchReadingStarter(starterInput)
    const cachedResult = await askReadingTutor(starterInput)
    assert.equal(cachedResult.answer, 'Prepared starter.')
    assert.equal(fetchCount, countBeforePrefetch + 1)

    const aborted = new AbortController()
    aborted.abort()
    await assert.rejects(() => askReadingTutor(starterInput, { signal: aborted.signal }), { name: 'AbortError' })
  } finally {
    globalThis.fetch = prevFetch
  }
})
