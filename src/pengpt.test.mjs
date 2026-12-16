import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformWithOxc } from 'vite'

const code = (await transformWithOxc(readFileSync(new URL('./pengpt.ts', import.meta.url), 'utf8'), 'pengpt.ts')).code
const { generatePenInk, isPenHandwritable, penInkTip } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)

test('PenGPT keeps only the latest sketch snapshot and preserves separate handwriting words', async () => {
  const savedWorker = globalThis.Worker, savedLocation = globalThis.location
  const posted = []
  let created = 0
  globalThis.location = { href: 'http://localhost/' }
  globalThis.Worker = class {
    constructor() { created += 1 }
    terminate() {}
    postMessage(message) {
      posted.push(message)
      queueMicrotask(() => {
        this.onmessage({ data: { points: new Float32Array([0, 0, 1, 1, 1, 1]) } })
        this.onmessage({ data: { points: new Float32Array([0, 0, 1, 1, 1, 1, 2, 0, 1]) } })
        this.onmessage({ data: { done: true } })
      })
    }
  }
  try {
    const sketch = await generatePenInk('test cat', true)
    assert.equal(sketch.paths.length, 1)
    assert.equal(sketch.paths[0].length, 3)
    assert.equal(sketch.width, 2)
    const hand = await generatePenInk('test words')
    assert.equal(hand.paths.length, 2)
    assert.ok(hand.paths[1][0][0] > hand.paths[0].at(-1)[0])
    assert.ok(hand.height >= 0.29, 'handwriting keeps a stable vertical box height')
    assert.equal(posted.find(m => m.model === 'hand')?.writer, '')
    assert.equal(posted.find(m => m.model === 'hand')?.nAtATime, 1)
    assert.equal(created, 1, 'reuses one persistent worker across inferences')
    const multiline = await generatePenInk('first\nsecond')
    assert.ok(multiline.paths[1][0][1] > multiline.paths[0][0][1], 'newline moves subsequent words down')
    assert.equal(isPenHandwritable('Hot tea flows'), true)
    assert.equal(isPenHandwritable('2x + 3 = 11'), false)
    assert.equal(isPenHandwritable('ΔT = 5°C'), false)
    assert.equal(isPenHandwritable('HTTP request'), false)
    assert.equal(isPenHandwritable('abcdefghijklmnopqrstuvwxyz'), false)
    assert.equal(isPenHandwritable('when i heat'), false)
    assert.deepEqual(penInkTip(hand, 0), hand.paths[0][0])
  } finally { globalThis.Worker = savedWorker; globalThis.location = savedLocation }
})

function zipEntry(name, body) {
  const nameBytes = Buffer.from(name)
  const local = Buffer.alloc(30 + nameBytes.length + body.length)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(nameBytes.length, 26)
  local.writeUInt32LE(body.length, 18)
  local.writeUInt32LE(body.length, 22)
  nameBytes.copy(local, 30)
  body.copy(local, 30 + nameBytes.length)
  return { nameBytes, body, local }
}

function makeZip(entries) {
  let offset = 0
  const locals = []
  const centrals = []
  for (const entry of entries) {
    const { nameBytes, body, local } = zipEntry(entry.name, entry.body)
    locals.push(local)
    const central = Buffer.alloc(46 + nameBytes.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6)
    central.writeUInt32LE(body.length, 20); central.writeUInt32LE(body.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    nameBytes.copy(central, 46)
    centrals.push(central)
    offset += local.length
  }
  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, eocd])
}

function npyInt8(value) {
  const header = `{'descr': '|i1', 'fortran_order': False, 'shape': (1,), } `
  const pad = (16 - ((10 + header.length) % 16)) % 16
  const head = Buffer.from(header + ' '.repeat(pad - 1) + '\n')
  const buf = Buffer.alloc(10 + head.length + 1)
  buf.write('\x93NUMPY', 0, 'latin1')
  buf[6] = 1; buf[7] = 0
  buf.writeUInt16LE(head.length, 8)
  head.copy(buf, 10)
  buf.writeInt8(value, 10 + head.length)
  return buf
}

test('PenGPT runtime falls back to an explicit tail range when suffix ranges return the prefix', async () => {
  const { part } = await import('../public/pengpt/runtime.mjs')
  const archive = makeZip([
    { name: 'pad/fill.npy', body: Buffer.alloc(70_000) },
    { name: 'hand/meta.npy', body: npyInt8(7) },
  ])
  const ranges = []
  const savedFetch = globalThis.fetch
  globalThis.fetch = async (_url, init) => {
    const spec = init?.headers?.Range || ''
    ranges.push(spec)
    let start = 0, end = archive.length - 1
    if (spec === 'bytes=-65536') {
      start = 0; end = Math.min(65536, archive.length - 1)
    } else {
      const m = spec.match(/bytes=(\d+)-(\d+)/)
      start = Number(m[1]); end = Number(m[2])
    }
    const slice = archive.subarray(start, end + 1)
    return new Response(slice, {
      status: 206,
      headers: { 'content-range': `bytes ${start}-${end}/${archive.length}`, 'content-length': String(slice.length) },
    })
  }
  try {
    const unpacked = await part('http://127.0.0.1:5195/pengpt/test.npz', 'hand', () => {})
    assert.equal(unpacked.meta.data[0], 7)
    assert.ok(ranges.includes('bytes=-65536'))
    assert.ok(ranges.some(r => /^bytes=\d+-\d+$/.test(r) && !r.startsWith('bytes=0-')))
  } finally {
    globalThis.fetch = savedFetch
  }
})

test('PenGPT text, sketches, and arrow labels never overlap existing text', async () => {
  const { readFileSync } = await import('node:fs')
  const { transformWithOxc } = await import('vite')
  const stub = source => `data:text/javascript,${encodeURIComponent(source)}`
  const placementCode = (await transformWithOxc(readFileSync(new URL('./lessonPlacement.ts', import.meta.url), 'utf8'), 'src/lessonPlacement.ts')).code
  let agentCode = (await transformWithOxc(readFileSync(new URL('./lessonAgent.ts', import.meta.url), 'utf8'), 'src/lessonAgent.ts')).code
  agentCode = agentCode
    .replace(/from ["']tldraw["']/, `from ${JSON.stringify(stub('export const createShapeId = v => `shape:${v}`; export const toRichText = v => v'))}`)
    .replace(/from ["']@tldraw\/tlschema["']/, `from ${JSON.stringify(stub('export const compressLegacySegments = v => v'))}`)
    .replace(/from ["']\.\.\/server\/agent-actions\.mjs["']/, `from ${JSON.stringify(new URL('../server/agent-actions.mjs', import.meta.url).href)}`)
    .replace(/from ["']\.\/storage["']/, `from ${JSON.stringify(stub('export const knowledgeNodeId = v => v; export const readApiJson = v => v'))}`)
    .replace(/from ["']\.\/lessonWidgets["']/, `from ${JSON.stringify(stub('export const getWidgetSize = (_a, w, h) => ({ w, h })'))}`)
    .replace(/from ["']\.\/lessonPlacement["']/, `from ${JSON.stringify(`data:text/javascript;base64,${Buffer.from(placementCode).toString('base64')}`)}`)
    .replace(/from ["']\.\/pengpt["']/, `from ${JSON.stringify(stub('const ink = { paths: [[[0,0],[200,100]]], width: 200, height: 100 }; export const generatePenInk = async () => ink; export const readPenInk = () => ink; export const isPenHandwritable = () => true; export const penInkTip = () => [200, 100]'))}`)
  const { applyTeachingBeat } = await import(`data:text/javascript;base64,${Buffer.from(agentCode).toString('base64')}`)
  globalThis.requestAnimationFrame ??= cb => setTimeout(cb, 0)

  const shapes = new Map()
  const boundsOf = shape => {
    if (shape.type === 'text') {
      const txt = String(shape.props.richText || '')
      const scale = shape.props.scale || 1
      return { x: shape.x, y: shape.y, w: Math.max(16, txt.length * 14 + 1) * scale, h: 24 * scale }
    }
    if (shape.type === 'draw') {
      const pts = shape.props.segments.flatMap(s => s.points)
      const xs = pts.map(p => p.x), ys = pts.map(p => p.y)
      return { x: shape.x + Math.min(...xs), y: shape.y + Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + 12, h: Math.max(...ys) - Math.min(...ys) + 12 }
    }
    return { x: shape.x || 0, y: shape.y || 0, w: 40, h: 40 }
  }
  const editor = {
    getCurrentPageShapes: () => [...shapes.values()],
    getShape: id => shapes.get(id),
    getContainer: () => ({ querySelector: () => null, ownerDocument: { fonts: { ready: Promise.resolve() } } }),
    run: fn => fn(),
    createShape: s => shapes.set(s.id, { ...s }),
    updateShape: u => {
      const cur = shapes.get(u.id)
      shapes.set(u.id, { ...cur, ...u, props: { ...cur?.props, ...u.props }, meta: u.meta ?? cur?.meta })
    },
    deleteShape: id => shapes.delete(id),
    getCurrentTheme: () => ({}),
    getColorMode: () => 'light',
    textMeasure: { measureText: text => ({ w: text.length * 14, h: 24 }) },
    getShapeUtil: () => ({
      getText: s => String(s.props?.richText || ''),
      options: { getDefaultDisplayValues: () => ({ lineHeight: 1.35, fontWeight: 'normal', fontStyle: 'normal', fontFamily: 'sans', fontSize: 24 }) },
    }),
    getViewportPageBounds: () => ({ minX: 0, minY: 0, maxX: 5000, maxY: 5000 }),
    getViewportScreenBounds: () => ({ w: 1280, h: 800 }),
    zoomToBounds: () => undefined,
    getShapePageBounds: s => boundsOf(s),
    getShapesPageBounds: ids => {
      const boxes = ids.map(id => shapes.get(id)).filter(Boolean).map(boundsOf)
      if (!boxes.length) return null
      const minX = Math.min(...boxes.map(b => b.x)), minY = Math.min(...boxes.map(b => b.y))
      const maxX = Math.max(...boxes.map(b => b.x + b.w)), maxY = Math.max(...boxes.map(b => b.y + b.h))
      return { x: minX, y: minY, w: maxX - minX, h: maxY - minY, midX: (minX + maxX) / 2, midY: (minY + maxY) / 2 }
    },
  }

  // Beat with closely spaced PenGPT labels connected by a wide arrow label, plus a sketch at the same origin
  await applyTeachingBeat(editor, {
    beatId: 'heat_flow', context: 'Explain conduction.', speech: 'Heat moves from hot tea to the spoon.',
    pauseMs: 0, waitForLearner: true, placement: 'new-section', anchorBeatId: '',
    actions: [
      { _type: 'text', id: 'tea', atMs: 0, x: 20, y: 100, text: 'Hot tea', color: 'red', size: 'l' },
      { _type: 'arrow', id: 'flow', atMs: 100, from: { x: 120, y: 120 }, to: { x: 350, y: 120 }, label: 'heat by conduction', color: 'orange', bend: 0, both: false },
      { _type: 'text', id: 'spoon', atMs: 200, x: 360, y: 100, text: 'Cool metal spoon', color: 'blue', size: 'l' },
      { _type: 'sketch', id: 'mug', atMs: 300, x: 20, y: 100, w: 300, h: 150, prompt: 'a mug of tea', color: 'black' },
    ],
  }, { lessonId: 'paper', checkpointIndex: 0, signal: new AbortController().signal, pace: 0 })

  // A follow-up revisit beat trying to write at the exact same coordinates must also clear all existing text
  await applyTeachingBeat(editor, {
    beatId: 'revisit_note', context: 'Add a note.', speech: 'Temperatures match.',
    pauseMs: 0, waitForLearner: true, placement: 'revisit', anchorBeatId: 'heat_flow',
    actions: [
      { _type: 'text', id: 'eq', atMs: 0, x: 20, y: 100, text: 'Equal temperature', color: 'black', size: 'l' },
    ],
  }, { lessonId: 'paper', checkpointIndex: 0, signal: new AbortController().signal, pace: 0 })

  const boxes = [...shapes.values()].filter(s => s.type === 'text' || s.type === 'draw').map(s => ({ id: s.id, ...boundsOf(s) }))
  assert.equal(boxes.length, 5)
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j]
      const overlapX = a.x < b.x + b.w && a.x + a.w > b.x
      const overlapY = a.y < b.y + b.h && a.y + a.h > b.y
      assert.equal(overlapX && overlapY, false, `Expected ${a.id} (${JSON.stringify(a)}) not to overlap ${b.id} (${JSON.stringify(b)})`)
    }
  }
})
