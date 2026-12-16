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

test('extractTaughtKnowledge batches wide checkpoints (>3 sourcePages) into <=3-page API calls', async () => {
  const savedFetch = globalThis.fetch
  const requestedBatches = []
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body)
    requestedBatches.push(body.checkpoint.sourcePages)
    return new Response(JSON.stringify({
      propositions: [{ id: 'p1', name: 'P1', statement: 'S1', aliases: [], existingId: null, sourcePages: [body.checkpoint.sourcePages[0]] }],
      chains: [{ premises: ['a'], conclusion: 'b', reason: 'r', sourcePages: [body.checkpoint.sourcePages[0]] }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  try {
  const out = await extractTaughtKnowledge({
      paperTitle: 'Wide Paper',
      pageCount: 6,
      text: 'x',
      checkpoint: { title: 'Wide', goal: 'Learn', sourcePages: [1, 2, 3, 4, 5] },
      teacherTranscript: 'Taught all five pages.',
      priorKnowledge: { propositions: [], chains: [] },
    })
    assert.deepEqual(requestedBatches, [[1, 2, 3], [4, 5]])
    assert.deepEqual(out.propositions[0].sourcePages, [1, 4])
  } finally {
    globalThis.fetch = savedFetch
  }
})

test('exact 1.5M serialized corpus includes trailing source without overhead misestimation, and extractTaughtKnowledge isolates batch-local IDs', async () => {
  const docA = makePaper('a', 'Alpha', 'A', 1, [{ id: 'a:1', text: 'X'.repeat(1_000_000), locator: { kind: 'pdf-page', page: 1 } }])
  // Calculate exact remaining bytes for docB so combined text is <= 1,500,000 exact bytes
  const headerA = '[Page 1 of 2]\n[Source: Alpha · pdf-page]\n'
  const headerB = '[Page 2 of 2]\n[Source: Beta · pdf-page]\n'
  const used = headerA.length + 1_000_000 + 2 + headerB.length
  const bLen = 1_500_000 - used
  const docB = makePaper('b', 'Beta', 'B', 1, [{ id: 'b:1', text: 'Y'.repeat(bLen), locator: { kind: 'pdf-page', page: 1 } }])
  const exact = buildCombinedLessonMaterial(docA, ['b'], [docA, docB])
  assert.equal(exact.pageCount, 2)
  assert.equal(exact.text.length, 1_500_000)
  assert.equal(exact.omittedSources.length, 0)

  const savedFetch = globalThis.fetch
  let call = 0
  globalThis.fetch = async () => {
    call += 1
    return new Response(JSON.stringify(call === 1
      ? {
        propositions: [
          { id: 'p1', name: 'Fact One', statement: 'S1', aliases: [], existingId: null, sourcePages: [1] },
          { id: 'p1_b2', name: 'Fact One Extra', statement: 'S1b', aliases: [], existingId: null, sourcePages: [2] },
        ],
        chains: [{ premises: ['p1'], conclusion: 'p1_b2', reason: 'r1', sourcePages: [1] }],
      }
      : {
        propositions: [{ id: 'p1', name: 'Fact Two', statement: 'S2', aliases: [], existingId: null, sourcePages: [4] }],
        chains: [{ premises: ['p1'], conclusion: 'p1', reason: 'r2', sourcePages: [4] }],
      },
    ), { status: 200 })
  }
  try {
    const merged = await extractTaughtKnowledge({
      paperTitle: 'Paper', pageCount: 5, text: 'x',
      checkpoint: { title: 'Wide', goal: 'Learn', sourcePages: [1, 2, 3, 4] },
      teacherTranscript: 'Taught.', priorKnowledge: { propositions: [], chains: [] },
    })
    assert.equal(merged.propositions.length, 3)
    assert.equal(merged.propositions[0].sourcePages.join(','), '1')
    assert.equal(merged.propositions[2].sourcePages.join(','), '4')
    assert.equal(new Set(merged.propositions.map(p => p.id)).size, 3)
    assert.notEqual(merged.chains[0].premises[0], merged.chains[1].premises[0])
    assert.notEqual(merged.chains[0].conclusion, merged.chains[1].premises[0])
  } finally {
    globalThis.fetch = savedFetch
  }
})

test('formatCourseJobStage formats human-readable progress labels', () => {
  assert.equal(formatCourseJobStage('reading', { slices: 4, read: 2, cached: 2 }), 'Reading 4 source sections (2 new, 2 cached)…')
  assert.equal(formatCourseJobStage('escalation', { concepts: ['entropy', 'enthalpy'] }), 'Researching background context: entropy, enthalpy…')
  assert.equal(formatCourseJobStage('synthesis'), 'Synthesizing key connections across the material…')
  assert.equal(formatCourseJobStage('replanning'), 'Checking full source coverage…')
  assert.equal(formatCourseJobStage('planned'), 'Finalizing remaining checkpoints…')
})
