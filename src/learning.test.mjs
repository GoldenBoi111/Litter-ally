import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformWithOxc } from 'vite'

const raw = readFileSync(new URL('./learning.ts', import.meta.url), 'utf8')
const compiled = (await transformWithOxc(raw, 'learning.ts')).code
  .replace(/import\s+\{[^}]*\}\s+from\s+['"]\.\/storage['"];?\n?/, 'const readApiJson = async (req) => (await req).json();\n')
const { buildCombinedLessonMaterial, extractTaughtKnowledge, formatCourseJobStage } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
)

const makePaper = (id, title, text, pageCount = 1, sourceSegments = undefined) => ({
  id,
  title,
  fileName: `${id}.txt`,
  sourceKind: 'text',
  sourceUrl: '',
  pdfUrl: '',
  pageCount,
  characterCount: text.length,
  text,
  sourceSegments,
  importedAt: '2026-01-01T00:00:00.000Z',
})

test('buildCombinedLessonMaterial combines extra papers even without precomputed sourceSegments and enforces page/char caps', () => {
  const primary = makePaper('p1', 'Main Paper', 'Primary page one.', 1)
  const extraNoSegments = makePaper('p2', 'Extra Paper', '[Page 1 of 2]\nExtra one\n\n[Page 2 of 2]\nExtra two', 2)
  const hugeExtra = makePaper(
    'p3',
    'Huge Paper',
    'A'.repeat(200_000),
    350,
    Array.from({ length: 350 }, (_, i) => ({
      id: `p3:seg:${i + 1}`,
      text: `Page ${i + 1}`,
      locator: { kind: 'pdf-page', page: i + 1 },
    })),
  )

  const combined = buildCombinedLessonMaterial(primary, ['p2'], [primary, extraNoSegments])
  assert.equal(combined.pageCount, 3)
  assert.match(combined.text, /\[Page 1 of 3\]/)
  assert.match(combined.text, /\[Page 2 of 3\]\n\[Source: Extra Paper .*?\nExtra one/s)
  assert.match(combined.text, /\[Page 3 of 3\]\n\[Source: Extra Paper .*?\nExtra two/s)
  assert.equal(combined.sourceSegments?.length, 3)

  const cappedPages = buildCombinedLessonMaterial(primary, ['p3'], [primary, hugeExtra])
  assert.ok(cappedPages.pageCount <= 300, `expected <= 300 pages, got ${cappedPages.pageCount}`)

  const hugeSingle = makePaper('p4', 'Giant Text', 'X'.repeat(1_600_000), 1)
  const cappedChars = buildCombinedLessonMaterial(hugeSingle, [], [hugeSingle])
  assert.ok(cappedChars.text.length <= 1_500_000, `expected <= 1.5M chars, got ${cappedChars.text.length}`)

  const threeHundredPrimary = makePaper(
    'p5',
    'Full 300',
    Array.from({ length: 300 }, (_, i) => `[Page ${i + 1} of 300]\nP${i + 1}`).join('\n\n'),
    300,
    Array.from({ length: 300 }, (_, i) => ({ id: `p5:seg:${i + 1}`, text: `P${i + 1}`, locator: { kind: 'pdf-page', page: i + 1 } })),
  )
  const withOmittedExtra = buildCombinedLessonMaterial(threeHundredPrimary, ['p2'], [threeHundredPrimary, extraNoSegments])
  assert.ok(withOmittedExtra.omittedSources.some(s => s.id === 'p2' && s.reason === 'omitted'), 'reports silently omitted extra sources')
  assert.ok(withOmittedExtra.text.length <= 1_500_000)
})

test('extractTaughtKnowledge delegates wide checkpoints (>3 sourcePages) to a single server call', async () => {
  const savedFetch = globalThis.fetch
  const requestedPages = []
  globalThis.fetch = async (url, init) => {
    assert.equal(url, '/api/learning/knowledge')
    const body = JSON.parse(init.body)
    requestedPages.push(body.checkpoint.sourcePages)
    return new Response(JSON.stringify({
      propositions: [{ id: 'p1', name: 'P1', statement: 'S1', aliases: [], existingId: null, sourcePages: [1, 4] }],
      chains: [{ premises: ['p1'], conclusion: 'p1', reason: 'r', sourcePages: [1, 4] }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  try {
    const out = await extractTaughtKnowledge({
      paperTitle: 'Wide Paper',
      pageCount: 6,
      text: 'x',
      checkpoint: { title: 'Wide', goal: 'Learn', sourcePages: [1, 2, 3, 4, 5, 2] },
      teacherTranscript: 'Taught all five pages.',
      priorKnowledge: { propositions: [], chains: [] },
    })
    assert.deepEqual(requestedPages, [[1, 2, 3, 4, 5]])
    assert.deepEqual(out.propositions[0].sourcePages, [1, 4])
  } finally {
    globalThis.fetch = savedFetch
  }
})

test('exact 1.5M serialized corpus includes trailing source without overhead misestimation', async () => {
  const docA = makePaper('a', 'Alpha', 'A', 1, [{ id: 'a:1', text: 'X'.repeat(1_000_000), locator: { kind: 'pdf-page', page: 1 } }])
  const headerA = '[Page 1 of 2]\n[Source: Alpha · pdf-page]\n'
  const headerB = '[Page 2 of 2]\n[Source: Beta · pdf-page]\n'
  const used = headerA.length + 1_000_000 + 2 + headerB.length
  const bLen = 1_500_000 - used
  const docB = makePaper('b', 'Beta', 'B', 1, [{ id: 'b:1', text: 'Y'.repeat(bLen), locator: { kind: 'pdf-page', page: 1 } }])
  const exact = buildCombinedLessonMaterial(docA, ['b'], [docA, docB])
  assert.equal(exact.pageCount, 2)
  assert.equal(exact.text.length, 1_500_000)
  assert.equal(exact.omittedSources.length, 0)
})

test('formatCourseJobStage formats human-readable progress labels', () => {
  assert.equal(formatCourseJobStage('reading', { slices: 4, read: 2, cached: 2 }), 'Reading 4 source sections (2 new, 2 cached)…')
  assert.equal(formatCourseJobStage('escalation', { concepts: ['entropy', 'enthalpy'] }), 'Researching background context: entropy, enthalpy…')
  assert.equal(formatCourseJobStage('synthesis'), 'Synthesizing key connections across the material…')
  assert.equal(formatCourseJobStage('replanning'), 'Checking full source coverage…')
  assert.equal(formatCourseJobStage('planned'), 'Finalizing remaining checkpoints…')
})
