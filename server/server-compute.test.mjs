import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeKnowledgeBatches } from './knowledge-extract.mjs'
import { slicePcmIntoChunks } from './media-ingest.mjs'
import { encodeRawToPng, parseTesseractTsv } from './ocr.mjs'
import { createPenGptService, normalizeWordBatches } from './pengpt.mjs'

test('server knowledge merger isolates colliding batch-local IDs and deduplicates reasoning chains', () => {
  const merged = mergeKnowledgeBatches([
    {
      propositions: [
        { id: 'p1', name: 'Fact One', statement: 'S1', aliases: ['F1'], existingId: null, sourcePages: [1] },
        { id: 'p1_b2', name: 'Fact One Extra', statement: 'S1b', aliases: [], existingId: null, sourcePages: [2] },
      ],
      chains: [{ premises: ['p1'], conclusion: 'p1_b2', reason: 'r1', sourcePages: [1] }],
    },
    {
      propositions: [
        { id: 'p1', name: 'Fact Two', statement: 'S2', aliases: [], existingId: null, sourcePages: [4] },
        { id: 'p2', name: 'Fact One', statement: 'S1 dup', aliases: ['Alias'], existingId: null, sourcePages: [4] },
      ],
      chains: [{ premises: ['p1'], conclusion: 'p1', reason: 'r2', sourcePages: [4] }],
    },
  ])
  assert.equal(merged.propositions.length, 3)
  assert.deepEqual(merged.propositions[0].sourcePages, [1, 4])
  assert.deepEqual(merged.propositions[0].aliases, ['F1', 'Alias'])
  assert.equal(new Set(merged.propositions.map(p => p.id)).size, 3)
  assert.notEqual(merged.chains[0].premises[0], merged.chains[1].premises[0])
})

test('server OCR encodes PDF raster buffers to valid PNGs and parses Tesseract TSV into paragraph regions', () => {
  const png = encodeRawToPng(2, 2, Uint8Array.from([255, 0, 255, 0]), 1)
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  const tsv = [
    'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext',
    '5\t1\t1\t1\t1\t1\t10\t20\t30\t12\t95\tHeat',
    '5\t1\t1\t1\t1\t2\t45\t20\t40\t12\t92\tflows',
  ].join('\n')
  const segments = parseTesseractTsv(tsv)
  assert.equal(segments.length, 1)
  assert.equal(segments[0].text, 'Heat flows')
  assert.deepEqual(segments[0].locator, { kind: 'image-region', x: 10, y: 20, width: 75, height: 12 })
})

test('server media slicer splits PCM audio into 30s chunks and skips short trailing silence', () => {
  const sampleBytes = 16_000 * 4
  const buf = Buffer.alloc(31 * sampleBytes)
  const chunks = slicePcmIntoChunks(buf, { chunkSeconds: 30, sampleRate: 16_000 })
  assert.equal(chunks.length, 2)
  assert.equal(chunks[0].startSeconds, 0)
  assert.equal(chunks[0].endSeconds, 30)
  assert.equal(chunks[1].startSeconds, 30)
  assert.equal(chunks[1].endSeconds, 31)
})

test('server PenGPT normalizes word strokes, caches to disk, and serves warm ink server-side', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const sample = normalizeWordBatches([new Float32Array([0, 0, 1, 1, 0, 1])], 'hi', false)
  assert.equal(sample.paths.length, 1)
  assert.ok(sample.height >= 0.29)

  const cacheDir = mkdtempSync(join(tmpdir(), 'pengpt-cache-test-'))
  try {
    const svc = createPenGptService({ cacheDir })
    const ink = await svc.generate('Hi', false)
    assert.ok(ink.paths.length >= 1)
    assert.ok(ink.width > 0 && ink.height > 0)
    assert.equal(svc.status().diskCache, true)

    // Fresh service instance must hit disk cache without running cold inference
    const svc2 = createPenGptService({ cacheDir })
    const t0 = performance.now()
    const cached = await svc2.generate('Hi', false)
    const elapsedMs = performance.now() - t0
    assert.deepEqual(cached, ink)
    assert.ok(elapsedMs < 250, `Expected disk cache hit to be fast, took ${elapsedMs}ms`)
  } finally {
    rmSync(cacheDir, { recursive: true, force: true })
  }
})

test('OPENAI_BASE_URL configures custom local or GPU LLM inference endpoint cleanly', async () => {
  const { openAIResponsesUrl } = await import('./openai.mjs')
  const prev = process.env.OPENAI_BASE_URL
  try {
    process.env.OPENAI_BASE_URL = 'http://127.0.0.1:8000/v1/'
    assert.equal(openAIResponsesUrl(), 'http://127.0.0.1:8000/v1/responses')
    delete process.env.OPENAI_BASE_URL
    assert.equal(openAIResponsesUrl(), 'https://api.openai.com/v1/responses')
  } finally {
    if (prev !== undefined) process.env.OPENAI_BASE_URL = prev
    else delete process.env.OPENAI_BASE_URL
  }
})

test('extractPartialJsonStringField and createStreamingStructuredResponse emit incremental answer text before JSON finishes', async () => {
  const { extractPartialJsonStringField, createStreamingStructuredResponse } = await import('./openai.mjs')
  assert.equal(extractPartialJsonStringField('{"citedPages":[1],"answer":"Heat \\"flows\\"\\nfast'), 'Heat "flows"\nfast')
  assert.equal(extractPartialJsonStringField('{"citedPages":[1],"answer":"Done."}'), 'Done.')
  assert.equal(extractPartialJsonStringField('{"citedPages":[1]}'), '')

  const prevFetch = globalThis.fetch
  const encoder = new TextEncoder()
  const chunks = [
    'data: {"type":"response.output_text.delta","delta":"{\\"answer\\":\\"Hello "}\n\n',
    'data: {"type":"response.output_text.delta","delta":"world!\\",\\"citedPages\\":[2]}"}\n\n',
    'data: {"type":"response.completed","response":{"output_text":"{\\"answer\\":\\"Hello world!\\",\\"citedPages\\":[2]}"}}\n\n',
  ]
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } })

  try {
    const partials = []
    const parsed = await createStreamingStructuredResponse({
      apiKey: 'test-key',
      model: 'gpt-5.4-mini',
      input: 'Hi',
      name: 'test_schema',
      schema: { type: 'object', properties: { answer: { type: 'string' }, citedPages: { type: 'array', items: { type: 'integer' } } }, required: ['answer', 'citedPages'], additionalProperties: false },
      onAnswerText: text => partials.push(text),
    })
    assert.deepEqual(partials, ['Hello ', 'Hello world!'])
    assert.deepEqual(parsed, { answer: 'Hello world!', citedPages: [2] })
  } finally {
    globalThis.fetch = prevFetch
  }
})
