import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { searchOpenReference, createExaBroker, lookupWithPolicy } from './deep-course/exa-broker.mjs'
import { Workspace, paths, planCacheKey, shortHash, sourceId } from './deep-course/workspace.mjs'
import { FAST_PATH_MAX_CHARS, runDeepPlan } from './deep-course/engine.mjs'
import { createBackgroundSearchTool, isReputableSourceUrl, planSchema } from './learning-agent.mjs'
import { mergeRevisedTeachingPlan } from './lesson-plan.mjs'
import { readPaperEvidence } from '../src/paper-text.mjs'
import { extractWebPage, isAccessInterstitial } from './web-extract.mjs'

async function makeWorkspace(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litterally-research-test-'))
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }) })
  return new Workspace({ dataDir: dir, userId: 'u1', projectId: 'p1' })
}

test('searchOpenReference parses Wikipedia and arXiv results and filters non-reputable URLs', async () => {
  const fetchImpl = async url => {
    const href = String(url)
    if (href.includes('en.wikipedia.org')) {
      return new Response(JSON.stringify({
        query: {
          pages: {
            1: {
              title: 'Thermal conduction',
              fullurl: 'https://en.wikipedia.org/wiki/Thermal_conduction',
              extract: 'Heat transfer between objects in contact.',
            },
          },
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (href.includes('export.arxiv.org')) {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>https://arxiv.org/abs/2401.00001</id>
    <title>Conduction Basics</title>
    <summary>Heat flows from hot tea to metal spoon.</summary>
  </entry>
  <entry>
    <id>https://spam.invalid/bad</id>
    <title>Spam Result</title>
    <summary>Should be filtered out.</summary>
  </entry>
</feed>`
      return new Response(xml, { status: 200, headers: { 'content-type': 'application/atom+xml' } })
    }
    throw new Error(`Unexpected URL: ${href}`)
  }

  const results = await searchOpenReference({ query: 'thermal conduction', numResults: 4, fetchImpl })
  assert.equal(results.length, 2)
  assert.equal(results[0].url, 'https://en.wikipedia.org/wiki/Thermal_conduction')
  assert.match(results[0].excerpt, /Heat transfer between objects/)
  assert.equal(results[1].url, 'https://arxiv.org/abs/2401.00001')
  assert.equal(results.some(r => r.url.includes('spam.invalid')), false)
})

test('createExaBroker uses fallbackSearch when Exa key is empty and caches results', async t => {
  const workspace = await makeWorkspace(t)
  let fallbackCalls = 0
  const fallbackSearch = async ({ query }) => {
    fallbackCalls += 1
    return [{ title: 'Heat conduction', url: 'https://en.wikipedia.org/wiki/Thermal_conduction', excerpt: `Answer for ${query}` }]
  }
  const broker = createExaBroker({ apiKey: '', workspace, fallbackSearch })
  const r1 = broker.readerTool('r1')
  const first = await r1.invoke({ concept: 'Thermal conduction' })
  assert.match(first, /https:\/\/en\.wikipedia\.org\/wiki\/Thermal_conduction/)
  assert.equal(fallbackCalls, 1)

  const cached = await broker.readerTool('r2').invoke({ concept: 'Thermal conduction' })
  assert.match(cached, /https:\/\/en\.wikipedia\.org\/wiki\/Thermal_conduction/)
  assert.equal(fallbackCalls, 1, 'second lookup uses cached reference')

  const secondConcept = await r1.invoke({ concept: 'Heat capacity' })
  assert.match(secondConcept, /LIMIT_ESCALATION/)
  await broker.resolve(['Heat capacity'])
  assert.equal(fallbackCalls, 2)
})

test('learning-agent reputable domains, background fallback search, and optional checkpoint diagrams work', async () => {
  assert.equal(isReputableSourceUrl('https://en.wikipedia.org/wiki/Thermodynamics'), true)
  assert.equal(isReputableSourceUrl('https://developer.mozilla.org/en-US/docs/Web'), true)
  assert.equal(isReputableSourceUrl('https://openstax.org/books/physics'), true)
  assert.equal(isReputableSourceUrl('http://en.wikipedia.org/wiki/Http'), false)
  assert.equal(isReputableSourceUrl('https://random-blog.example.com/post'), false)

  const sourcesByUrl = new Map()
  const tool = createBackgroundSearchTool('', sourcesByUrl, async ({ query }) => [
    { title: 'MDN Docs', url: 'https://developer.mozilla.org/en-US/docs/Web', excerpt: `Snippet for ${query}` },
  ])
  const output = await tool.invoke({ query: 'web workers' })
  assert.match(output, /MDN Docs/)
  assert.equal(sourcesByUrl.get('https://developer.mozilla.org/en-US/docs/Web')?.title, 'MDN Docs')

  const parsed = planSchema.parse({
    title: 'Single Text Lesson',
    thesis: 'Heat flows down a temperature gradient.',
    audience: 'Beginners',
    totalMinutes: 20,
    learningObjectives: ['Explain conduction'],
    prerequisites: [],
    conceptMap: [
      { id: 'heat', name: 'Heat flow', explanation: 'Energy moves from hot to cold.', sourcePages: [1], prerequisites: [] },
      { id: 'eq', name: 'Equilibrium', explanation: 'Temperatures match.', sourcePages: [1], prerequisites: [] },
    ],
    sessions: [
      {
        title: 'Intro',
        minutes: 10,
        goal: 'Understand heat flow',
        concepts: ['Heat flow'],
        conceptIds: ['heat'],
        activities: ['Explain it aloud'],
        narration: 'n'.repeat(160),
        sourcePages: [1],
        pageFocus: 'Page 1 intro',
        diagrams: [],
        checkForUnderstanding: 'Why does a spoon warm up?',
        backgroundNotes: '',
        backgroundSources: [],
      },
      {
        title: 'Equilibrium',
        minutes: 10,
        goal: 'Understand thermal equilibrium',
        concepts: ['Equilibrium'],
        conceptIds: ['eq'],
        activities: [],
        narration: 'm'.repeat(160),
        sourcePages: [1],
        pageFocus: 'Page 1 conclusion',
        diagrams: [],
        checkForUnderstanding: 'When does heat flow stop?',
        backgroundNotes: '',
        backgroundSources: [],
      },
    ],
    misconceptions: [],
    finalChallenge: '',
  })
  assert.equal(parsed.sessions[0].diagrams.length, 0)
})

test('mergeRevisedTeachingPlan preserves completed prefix and keeps follow-up instruction on uncovered pages', () => {
  const current = {
    title: 'Course',
    conceptMap: [
      { id: 'c1', name: 'One', prerequisites: [] },
      { id: 'c2', name: 'Two', prerequisites: [] },
    ],
    sessions: [
      { title: 'S1', goal: 'G1', concepts: ['One'], conceptIds: ['c1'], sourcePages: [1], diagrams: [] },
      { title: 'S2', goal: 'G2', concepts: ['Two'], conceptIds: ['c2'], sourcePages: [2], diagrams: [] },
    ],
  }
  const revision = {
    title: 'Course',
    conceptMap: [
      { id: 'c1', name: 'One', prerequisites: [] },
      { id: 'c2', name: 'Two', prerequisites: [] },
    ],
    sessions: [
      { title: 'S2a', goal: 'Apply One on new page', concepts: ['One'], conceptIds: ['c1'], sourcePages: [3], diagrams: [], narration: 'New teaching.', activities: [] },
      { title: 'S2b', goal: 'Real next', concepts: ['Two'], conceptIds: ['c2'], sourcePages: [4], diagrams: [] },
    ],
  }
  const merged = mergeRevisedTeachingPlan(current, revision, 1)
  assert.equal(merged.sessions.length, 3)
  assert.deepEqual(merged.sessions[0].sourcePages, [1], 'completed checkpoint is never mutated')
  assert.deepEqual(merged.sessions[1].sourcePages, [4])
  assert.deepEqual(merged.sessions[2].sourcePages, [3], 'uncovered follow-up session is preserved with its teaching content')
})

test('runDeepPlan runs deterministic 4-stage pipeline without coordinatorModel and respects goal/level cache when reusePlan is enabled', async t => {
  const workspace = await makeWorkspace(t)
  const first = {
    title: 'Heat Course',
    conceptMap: [{ id: 'heat', name: 'Heat', explanation: 'Energy transfer.', sourcePages: [1], prerequisites: [] }],
    sessions: [{
      title: 'Start',
      minutes: 10,
      goal: 'Learn heat',
      concepts: ['Heat'],
      conceptIds: ['heat'],
      activities: [],
      narration: 'n'.repeat(160),
      sourcePages: [1],
      pageFocus: 'Page 1',
      diagrams: [],
      checkForUnderstanding: 'Check',
      backgroundNotes: '',
      backgroundSources: [],
    }],
  }
  let synthesizeCalls = 0
  let plannerCalls = 0

  const onePageOut = await runDeepPlan({
    apiKey: 'k',
    model: 'm',
    readerModel: 'm',
    title: 'Heat Course',
    text: '[Page 1 of 1]\nHeat moves from hot to cold.',
    pageCount: 1,
    sourceKind: 'text',
    goal: 'Learn basics',
    languageLevel: 5,
    workspace,
    fallbackSearch: async () => [],
    steps: {
      dispatchReaders: async ({ workspace: ws, sid }) => {
        await ws.write(paths.checkpoint1(sid), first)
        return { batches: 1, concepts: ['heat'] }
      },
      runSynthesis: async () => {
        synthesizeCalls += 1
        return { throughLine: 'Heat transfer' }
      },
      runPlanner: async ({ workspace: ws, sid, cid }) => {
        plannerCalls += 1
        const next = { ...first, sessions: [] }
        await ws.write(paths.plan(sid, cid), next)
        await ws.write(paths.planMeta(sid, cid), { sid, goal: 'Learn basics', languageLevel: 5, sourceKind: 'text', pageCount: 1, checkpointHash: sourceId(JSON.stringify(first)) })
        return next
      },
    },
  })
  assert.equal(onePageOut.plan.sessions.length, 0, '1-page non-topic keeps 0 follow-up checkpoints')
  assert.equal(synthesizeCalls, 1)
  assert.equal(plannerCalls, 1)

  const cachedOut = await runDeepPlan({
    apiKey: 'k',
    model: 'm',
    readerModel: 'm',
    title: 'Heat Course',
    text: '[Page 1 of 1]\nHeat moves from hot to cold.',
    pageCount: 1,
    sourceKind: 'text',
    goal: 'Learn basics',
    languageLevel: 5,
    reusePlan: true,
    workspace,
    fallbackSearch: async () => [],
    steps: {
      dispatchReaders: async () => { throw new Error('should not re-run readers on cache hit') },
      runSynthesis: async () => { throw new Error('should not re-run synthesis on cache hit') },
      runPlanner: async () => { throw new Error('should not re-run planner on cache hit') },
    },
  })
  assert.equal(cachedOut.plan.title, 'Heat Course')

  await runDeepPlan({
    apiKey: 'k',
    model: 'm',
    readerModel: 'm',
    title: 'Heat Course',
    text: '[Page 1 of 1]\nHeat moves from hot to cold.',
    pageCount: 1,
    sourceKind: 'text',
    goal: 'Focus on metals',
    languageLevel: 5,
    reusePlan: true,
    workspace,
    fallbackSearch: async () => [],
    steps: {
      dispatchReaders: async () => ({ batches: 1 }),
      runSynthesis: async () => {
        synthesizeCalls += 1
        return { throughLine: 'Metals' }
      },
      runPlanner: async () => {
        plannerCalls += 1
        return { ...first, sessions: [] }
      },
    },
  })
  assert.equal(synthesizeCalls, 2, 'changing goal invalidates final plan cache')
  assert.equal(plannerCalls, 2)
})

test('paths.ref avoids slug collisions, lookupWithPolicy falls back on Exa 429, and readerTool enforces perReader under parallel calls', async t => {
  assert.notEqual(paths.ref('C++'), paths.ref('C#'))
  assert.notEqual(planCacheKey({ sid: 's1', goal: 'A', languageLevel: 5, sourceKind: 'text', pageCount: 2 }),
    planCacheKey({ sid: 's1', goal: 'B', languageLevel: 5, sourceKind: 'text', pageCount: 2 }))

  const stats = { exaCalls: 0, fallbackCalls: 0, providerErrors: 0 }
  const results = await lookupWithPolicy({
    apiKey: 'exa-key',
    query: 'C++ templates',
    fetchImpl: async url => {
      if (String(url).includes('api.exa.ai')) return new Response('rate limited', { status: 429 })
      if (String(url).includes('en.wikipedia.org')) {
        return new Response(JSON.stringify({
          query: { pages: { 1: { title: 'Template (C++)', fullurl: 'https://en.wikipedia.org/wiki/Template_(C%2B%2B)', extract: 'Generic programming.' } } },
        }), { status: 200 })
      }
      return new Response('', { status: 404 })
    },
    fallbackSearch: searchOpenReference,
    stats,
  })
  assert.equal(stats.exaCalls, 1)
  assert.equal(stats.providerErrors, 1)
  assert.equal(stats.fallbackCalls, 1)
  assert.equal(results[0].url, 'https://en.wikipedia.org/wiki/Template_(C%2B%2B)')

  const workspace = await makeWorkspace(t)
  const broker = createExaBroker({
    apiKey: '',
    workspace,
    budget: 5,
    perReader: 1,
    fallbackSearch: async ({ query }) => [{ title: query, url: 'https://en.wikipedia.org/wiki/Thermal_conduction', excerpt: `Info: ${query}` }],
  })
  const reader = broker.readerTool('same-reader')
  const [rA, rB] = await Promise.all([
    reader.invoke({ concept: 'alpha concept' }),
    reader.invoke({ concept: 'beta concept' }),
  ])
  const limited = [rA, rB].filter(r => r.includes('LIMIT_ESCALATION'))
  assert.equal(limited.length, 1, 'parallel calls on the same reader atomically respect perReader=1')
})

test('runDeepPlan strips invented approved-domain URLs in follow-up planner and plans tail for oversized single-page sources', async t => {
  const workspace = await makeWorkspace(t)
  const longSinglePage = `[Page 1 of 1]\n${'Long technical body. '.repeat(Math.ceil((FAST_PATH_MAX_CHARS + 5000) / 19))}`
  const sid = sourceId(longSinglePage)
  const cid = planCacheKey({ sid, goal: 'Understand all of it', languageLevel: 5, sourceKind: 'text', pageCount: 1 })
  await workspace.write(paths.ref('Heat flow', 'open'), '# Heat flow\n\n## Verified Wiki\nhttps://en.wikipedia.org/wiki/Heat_transfer\nHeat moves from warm to cool.')
  await workspace.write(paths.checkpoint1(sid, cid), {
    title: 'Long Doc',
    thesis: 't',
    audience: 'a',
    totalMinutes: 20,
    learningObjectives: ['Learn part 1'],
    prerequisites: [],
    conceptMap: [{ id: 'part1', name: 'Opening', explanation: 'Opening section.', sourcePages: [1], prerequisites: [] }],
    sessions: [{
      title: 'Opening',
      minutes: 10,
      goal: 'Opening',
      concepts: ['Opening'],
      conceptIds: ['part1'],
      activities: [],
      narration: 'n'.repeat(160),
      sourcePages: [1],
      pageFocus: 'Opening chunk',
      diagrams: [],
      checkForUnderstanding: 'Check',
      backgroundNotes: '',
      backgroundSources: [],
    }],
    misconceptions: [],
    finalChallenge: '',
  })

  const seenNames = []
  const { plan } = await runDeepPlan({
    apiKey: 'k',
    model: 'm',
    readerModel: 'm',
    title: 'Long Doc',
    text: longSinglePage,
    pageCount: 1,
    sourceKind: 'text',
    goal: 'Understand all of it',
    languageLevel: 5,
    cid,
    workspace,
    fallbackSearch: async () => [],
    structuredCall: async ({ name }) => {
      seenNames.push(name)
      if (name.startsWith('source-reader-')) {
        return { notes: 'Detailed notes for [p. 1] covering the rest of the single page.', keyConcepts: [{ name: 'Tail', summary: 'Tail details.', pages: [1] }], missingConcepts: [] }
      }
      if (name === 'synthesis') {
        return { throughLine: 'Opening to tail continuation.', synthesis: 'Synthesizes the full long page from [p. 1] opening through the remaining tail.' }
      }
      if (name === 'planner') {
        return {
          title: 'Long Doc',
          thesis: 't',
          audience: 'a',
          totalMinutes: 20,
          learningObjectives: ['Cover tail'],
          prerequisites: [],
          conceptMap: [{ id: 'tail', name: 'Tail mechanics', explanation: 'Covers the remainder past 24k chars.', sourcePages: [1], prerequisites: [{ id: 'part1', reason: 'Follows opening.', evidencePages: [1], relationType: 'explicit' }] }],
          sessions: [{
            title: 'Rest of Document',
            minutes: 10,
            goal: 'Cover the tail of page 1',
            concepts: ['Tail mechanics'],
            conceptIds: ['tail'],
            activities: [],
            narration: 'm'.repeat(160),
            sourcePages: [1],
            pageFocus: 'Tail past opening excerpt',
            diagrams: [],
            checkForUnderstanding: 'Summarize the tail.',
            backgroundNotes: 'See verified ref.',
            backgroundSources: [
              { title: 'Verified Wiki', url: 'https://en.wikipedia.org/wiki/Heat_transfer', relevance: 'Verified background.' },
              { title: 'Invented Wiki', url: 'https://en.wikipedia.org/wiki/Totally_Invented_Fake_Article_XYZ', relevance: 'Should be stripped.' },
            ],
          }],
          misconceptions: [],
          finalChallenge: '',
        }
      }
      throw new Error(`Unexpected call: ${name}`)
    },
  })

  assert.ok(seenNames.includes('planner'), 'oversized single-page source still schedules tail planning')
  assert.equal(plan.sessions.length, 1)
  assert.deepEqual(
    plan.sessions[0].backgroundSources.map(s => s.url),
    ['https://en.wikipedia.org/wiki/Heat_transfer'],
    'invented URLs on approved domains are stripped from follow-up checkpoints',
  )
})

test('same-page substantive follow-up survives merge, cached citations are revalidated, diagnostic-personalized plans are isolated, and oversized multi-page tails plan follow-ups', async t => {
  const current = {
    title: 'T',
    conceptMap: [{ id: 'c1', name: 'Intro', prerequisites: [] }],
    sessions: [{ title: 'Opening', goal: 'Learn basics', concepts: ['Intro'], conceptIds: ['c1'], sourcePages: [1], activities: ['Read'], diagrams: [] }],
  }
  const revision = {
    title: 'T',
    conceptMap: [{ id: 'c1', name: 'Intro', prerequisites: [] }],
    sessions: [{ title: 'Deep Example on Page 1', goal: 'Worked example', concepts: ['Intro'], conceptIds: ['c1'], sourcePages: [1], activities: ['Solve'], narration: 'Worked step-by-step example.', diagrams: [] }],
  }
  const merged = mergeRevisedTeachingPlan(current, revision, 1)
  assert.equal(merged.sessions.length, 2, 'substantive same-page follow-up is preserved')
  merged.sessions[0].activities.push('Mutated')
  assert.deepEqual(current.sessions[0].activities, ['Read'], 'completed prefix is deep-cloned')

  const workspace = await makeWorkspace(t)
  const textWithBlankP2 = `[Page 1 of 2]\n${'Long detail. '.repeat(Math.ceil((FAST_PATH_MAX_CHARS + 3000) / 13))}\n\n[Page 2 of 2]\n`
  const sid = sourceId(textWithBlankP2)
  const cid = planCacheKey({ sid, goal: 'G', languageLevel: 4, sourceKind: 'text', pageCount: 2 })
  await workspace.write(paths.checkpoint1(sid, cid), {
    title: 'Long Two-Page',
    thesis: 't',
    audience: 'a',
    totalMinutes: 20,
    learningObjectives: ['Cover page 1'],
    prerequisites: [],
    conceptMap: [{ id: 'p1', name: 'Open', explanation: 'Opening.', sourcePages: [1], prerequisites: [] }],
    sessions: [{
      title: 'Open', minutes: 10, goal: 'Open', concepts: ['Open'], conceptIds: ['p1'],
      activities: [], narration: 'n'.repeat(160), sourcePages: [1], pageFocus: 'p1', diagrams: [], checkForUnderstanding: 'c', backgroundNotes: '', backgroundSources: [],
    }],
    misconceptions: [],
    finalChallenge: '',
  })

  await workspace.write(paths.jobLearner('job-diag'), { diagnosticSummary: 'Struggles with notation.' })
  await workspace.write(paths.ref('Allowed', 'open'), '# Allowed\n\n## Verified\nhttps://en.wikipedia.org/wiki/Thermodynamics\nLaw of conservation.')

  let plannerCalls = 0
  const structuredCall = async ({ name }) => {
    if (name.startsWith('source-reader-')) return { notes: 'Notes [p. 1] tail section.', keyConcepts: [{ name: 'Tail', summary: 'Tail.', pages: [1] }], missingConcepts: [] }
    if (name === 'synthesis') return { throughLine: 'Full page 1.', synthesis: 'Synthesizes full opening and tail of page 1.' }
    if (name === 'planner') {
      plannerCalls += 1
      return {
        title: 'Long Two-Page', thesis: 't', audience: 'a', totalMinutes: 20, learningObjectives: ['Tail'], prerequisites: [],
        conceptMap: [{ id: 'tail', name: 'Tail', explanation: 'Rest of page 1.', sourcePages: [1], prerequisites: [] }],
        sessions: [{
          title: 'Tail', minutes: 10, goal: 'Cover tail', concepts: ['Tail'], conceptIds: ['tail'],
          activities: [], narration: 'm'.repeat(160), sourcePages: [1], pageFocus: 'tail', diagrams: [], checkForUnderstanding: 'c', backgroundNotes: '', backgroundSources: [],
        }],
        misconceptions: [], finalChallenge: '',
      }
    }
    throw new Error(`Unexpected ${name}`)
  }

  const job1 = await runDeepPlan({
    apiKey: 'k', model: 'm', readerModel: 'm', title: 'Long Two-Page', text: textWithBlankP2, pageCount: 2,
    sourceKind: 'text', goal: 'G', languageLevel: 4, cid, jobId: 'job-diag', reusePlan: true, workspace, fallbackSearch: async () => [], structuredCall,
  })
  assert.equal(plannerCalls, 1)
  assert.equal(job1.plan.sessions.length, 1, 'oversized opening page followed by blank page still schedules tail planning')

  // Personalized diagnostic plan is stored separately so ordinary jobs never read it mid-write or across requests.
  const diagCid = `${cid}_${shortHash('Struggles with notation.|4')}`
  const savedWithInvented = await workspace.readJson(paths.plan(sid, diagCid))
  assert.ok(savedWithInvented, 'diagnostic-personalized plan is stored under its own key')
  assert.equal(await workspace.readJson(paths.plan(sid, cid)), null, 'generic shared cache stays clean')
  savedWithInvented.sessions[0].backgroundSources = [{ title: 'Fake', url: 'https://en.wikipedia.org/wiki/Fake_Cached_URL', relevance: 'bad' }]
  await workspace.write(paths.plan(sid, diagCid), savedWithInvented)

  const cachedFiltered = await runDeepPlan({
    apiKey: 'k', model: 'm', readerModel: 'm', title: 'Long Two-Page', text: textWithBlankP2, pageCount: 2,
    sourceKind: 'text', goal: 'G', languageLevel: 4, cid, jobId: 'job-diag', reusePlan: true, workspace, fallbackSearch: async () => [], structuredCall,
  })
  assert.equal(plannerCalls, 1, 'matching diagnosticHash reuses cached plan')
  assert.equal(cachedFiltered.plan.sessions[0].backgroundSources.length, 0, 'cached invented URL is stripped on reuse')

  await runDeepPlan({
    apiKey: 'k', model: 'm', readerModel: 'm', title: 'Long Two-Page', text: textWithBlankP2, pageCount: 2,
    sourceKind: 'text', goal: 'G', languageLevel: 4, cid, jobId: 'job-nodiag', reusePlan: true, workspace, fallbackSearch: async () => [], structuredCall,
  })
  assert.equal(plannerCalls, 2, 'job with no diagnostic does not reuse a diagnostic-tailored plan cache')

  // Same-title same-goal follow-up with distinct narration survives mergeRevisedTeachingPlan
  const sameGoalFollowup = mergeRevisedTeachingPlan(
    { ...current, sessions: [{ title: 'Opening', goal: 'Learn basics', concepts: ['Intro'], conceptIds: ['c1'], sourcePages: [1], activities: ['Read'], narration: 'Initial opening.', diagrams: [] }] },
    { ...revision, sessions: [{ title: 'Opening', goal: 'Learn basics', concepts: ['Intro'], conceptIds: ['c1'], sourcePages: [1], activities: ['Try quiz'], narration: 'Deeper worked example.', diagrams: [] }] },
    1,
  )
  assert.equal(sameGoalFollowup.sessions.length, 2, 'same-page same-title/goal follow-up with new narration is preserved')

  // Missing checkpointHash in savedMeta cannot reuse cache when checkpoint1 exists
  const staleMeta = await workspace.readJson(paths.planMeta(sid, diagCid))
  delete staleMeta.checkpointHash
  await workspace.write(paths.planMeta(sid, diagCid), staleMeta)
  await runDeepPlan({
    apiKey: 'k', model: 'm', readerModel: 'm', title: 'Long Two-Page', text: textWithBlankP2, pageCount: 2,
    sourceKind: 'text', goal: 'G', languageLevel: 4, cid, jobId: 'job-diag', reusePlan: true, workspace, fallbackSearch: async () => [], structuredCall,
  })
  assert.equal(plannerCalls, 3, 'missing checkpointHash refuses cache reuse when checkpoint snapshot exists')

  // Null savedMeta (missing planMeta file) also refuses cache reuse when checkpoint1 exists
  const plainCid = planCacheKey({ sid, goal: '', languageLevel: null, sourceKind: 'text', pageCount: 2 })
  await workspace.write(paths.checkpoint1(sid, plainCid), {
    title: 'Long Two-Page', thesis: 't', audience: 'a', totalMinutes: 20, learningObjectives: ['Open'], prerequisites: [],
    conceptMap: [{ id: 'p1', name: 'Open', explanation: 'Opening.', sourcePages: [1], prerequisites: [] }],
    sessions: [{ title: 'Open', minutes: 10, goal: 'Open', concepts: ['Open'], conceptIds: ['p1'], activities: [], narration: 'n'.repeat(160), sourcePages: [1], pageFocus: 'p1', diagrams: [], checkForUnderstanding: 'c', backgroundNotes: '', backgroundSources: [] }],
    misconceptions: [], finalChallenge: '',
  })
  await workspace.write(paths.plan(sid, plainCid), savedWithInvented)
  await runDeepPlan({
    apiKey: 'k', model: 'm', readerModel: 'm', title: 'Long Two-Page', text: textWithBlankP2, pageCount: 2,
    sourceKind: 'text', goal: '', cid: plainCid, reusePlan: true, workspace, fallbackSearch: async () => [], structuredCall,
  })
  assert.equal(plannerCalls, 4, 'null savedMeta refuses cache reuse when checkpoint snapshot exists')

  // Late diagnostic arriving after runDeepPlan starts preserves its level and routes output to personalized planCid
  await workspace.write(paths.jobLearner('job-late'), { languageLevel: 2, diagnosticSummary: 'Late arrived.' })
  await runDeepPlan({
    apiKey: 'k', model: 'm', readerModel: 'm', title: 'Long Two-Page', text: textWithBlankP2, pageCount: 2,
    sourceKind: 'text', goal: 'G', languageLevel: 5, cid, jobId: 'job-late', reusePlan: false, workspace, fallbackSearch: async () => [], structuredCall,
  })
  const keptLearner = await workspace.readJson(paths.jobLearner('job-late'))
  assert.equal(keptLearner.languageLevel, 2, 'job diagnostic languageLevel is not overwritten by request level')
  const lateCid = `${cid}_${shortHash('Late arrived.|2')}`
  assert.ok(await workspace.readJson(paths.plan(sid, lateCid)), 'late diagnostic writes to personalized planCid')

  // Focused excerpt recovers match at offset 14,000 even when term also appears at opening
  const pageWithTwoHits = `entropy opens here. ${'a'.repeat(13_980)}entropy closes at offset 14000.${'b'.repeat(2000)}`
  const doc = `[Page 1 of 1]\n${pageWithTwoHits}`
  const evidence = readPaperEvidence(doc, [1], 1, 'entropy')
  assert.match(evidence[0].text, /entropy closes at offset 14000/)
})

test('web extraction preserves blockquotes and interstitial detector rejects gates without blocking articles quoting them', () => {
  assert.equal(isAccessInterstitial('Verify you are a human'), true)
  assert.equal(isAccessInterstitial('Please accept all cookies to continue.'), true)
  assert.equal(isAccessInterstitial('Please solve the CAPTCHA to continue.'), true)

  const articleHtml = `<html><head><title>Accessibility Note</title></head><body><h1>Dark patterns on the web</h1><blockquote><p>Please accept all cookies to continue.</p></blockquote><p>Cookies are required only for session state. ${'Designers should document clear landmarks and avoid deceptive consent overlays. '.repeat(6)}</p></body></html>`
  const extracted = extractWebPage(Buffer.from(articleHtml, 'utf8'), 'https://example.com/article')
  assert.equal(isAccessInterstitial(extracted.text), false, 'article containing a punctuated blockquote of a consent banner followed by prose is not rejected')
})
