import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformWithOxc } from 'vite'

let compiled = (await transformWithOxc(readFileSync(new URL('../src/hybridTutor.ts', import.meta.url), 'utf8'), 'src/hybridTutor.ts')).code
const stub = source => `data:text/javascript,${encodeURIComponent(source)}`
compiled = compiled
  .replace(/from ["']@ricky0123\/vad-web["']/, `from ${JSON.stringify(stub('export const MicVAD = {}'))}`)
  .replace(/from ["']\.\/lessonAgent["']/, `from ${JSON.stringify(stub('export const formatCheckpointBrief = () => ""; export const readTeachingBeat = value => value'))}`)
  .replace(/from ["']\.\/voice-turn\.mjs["']/, `from ${JSON.stringify(stub('export const canContinueAfterUnrecognizedInterruption = () => false; export const shouldInterruptOnSpeechStart = () => false'))}`)
  .replace(/from ["']\.\/storage["']/, `from ${JSON.stringify(stub('export const checkApiResponse = () => undefined'))}`)
compiled = compiled.replace(/from ["']\.\/voiceSocket["']/, `from ${JSON.stringify(stub('export const openVoiceSocket = () => undefined'))}`)
const { HybridTutor } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)

test('reader explanations send the source image and request spoken board actions', () => {
  const tutor = new HybridTutor({ onTranscript: () => undefined, onStatus: () => undefined })
  tutor.closed = false
  tutor.respond = async () => undefined
  tutor.ask('Explain the selected passage.', { imageUrl: 'data:image/png;base64,AAAA', explainOnBoard: true })
  assert.equal(tutor.explainOnBoard, true)
  assert.equal(tutor.selectionPending, false)
  const content = tutor.input.at(-1).content
  assert.match(content[0].text, /speech and meaningful board actions/)
  assert.equal(content[1].image_url, 'data:image/png;base64,AAAA')
  tutor.ask('A normal follow-up')
  assert.equal(tutor.explainOnBoard, false)
})

test('whiteboard ink begins with speech playback, not while TTS is still loading', async () => {
  const savedWindow = globalThis.window
  globalThis.window = globalThis
  const events = []
  const tutor = new HybridTutor({
    presentTeachingBeat: async () => { events.push('draw'); return { actions: [{ state: 'complete' }] } },
    onStatus: () => undefined, onTranscript: () => undefined,
  })
  tutor.closed = false
  tutor.speak = async (_text, _turn, onStart) => {
    await new Promise(resolve => setTimeout(resolve, 30))
    events.push('audio')
    onStart()
    return true
  }
  await tutor.queueTeachingBeat({ beatId: 'first', speech: 'Hello.', context: 'Writing', pauseMs: 0, actions: [{ _type: 'stroke', id: 'mark' }] }, 0)
  assert.deepEqual(events, [])
  await tutor.speechQueue
  globalThis.window = savedWindow
  assert.deepEqual(events, ['audio', 'draw'])
})

test('an answer stops automatic continuation even if the model asks to keep teaching', async () => {
  const requests = []
  const tutor = new HybridTutor({ drawDiagram: (...args) => { requests.push(args); return Promise.resolve('Drawn') }, onStatus: () => undefined, onTranscript: () => undefined })
  tutor.closed = false
  tutor.queueTeachingBeat = async () => undefined
  const result = await tutor.executeTool('present_teaching_beat', JSON.stringify({ beatId: 'answer', speech: 'This sentence describes how energy is conserved.', context: 'Answer', pauseMs: 0, waitForLearner: false, actions: [] }))
  assert.equal(result.continueAutomatically, false)
  assert.deepEqual(requests, [], 'answers do not create unsolicited diagrams')
  await tutor.executeTool('draw_lesson_diagram', JSON.stringify({ diagramIndex: 0, request: 'Explain this mechanism' }))
  assert.equal(requests.length, 1, 'requested diagrams remain available')
})

test('resume, section selection and board activity wait for a question', () => {
  const statuses = []
  const tutor = new HybridTutor({ onStatus: (...args) => statuses.push(args) })
  tutor.closed = false
  tutor.paused = true
  tutor.vad = { start: () => Promise.resolve() }
  tutor.micMuted = true
  tutor.respond = () => assert.fail('Reading must not start an unsolicited answer')
  const brief = { checkpoint: { title: 'A passage' }, checkpointIndex: 0 }
  tutor.resume(brief)
  tutor.continueFromCheckpointBrief(brief)
  tutor.offerBoardHelp()
  assert.ok(statuses.length >= 3)
  assert.ok(statuses.every(([status]) => status === 'listening'))
})

test('spoken questions do not instruct the tutor to resume a lecture', () => {
  const tutor = new HybridTutor({ onTranscript: () => undefined })
  tutor.closed = false
  tutor.respond = async () => undefined
  tutor.acceptTranscript('Why is this term squared?', tutor.turnId)
  assert.match(tutor.input.at(-1).content, /Explain only what I asked about/)
  assert.doesNotMatch(tutor.input.at(-1).content, /resume the current lesson/)
})

test('a learner question sends the marked canvas crop to the voice tutor', async () => {
  let input
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (_url, options) => {
    input = JSON.parse(options.body).input
    return new Response('data: {"type":"output","output":[]}\n\n', { headers: { 'content-type': 'text/event-stream' } })
  }
  try {
    const tutor = new HybridTutor({
      getSelection: () => ({ mode: 'recent-user-mark', bounds: { x: 10, y: 20, w: 100, h: 70 }, shapes: [{ id: 'circle', type: 'draw', text: '', owner: 'user', bounds: { x: 10, y: 20, w: 100, h: 70 } }] }),
      getSelectionImage: async () => 'data:image/png;base64,AAAA',
      getWhiteboardContext: () => '{}',
      onStatus: () => undefined, onTranscript: () => undefined,
    })
    tutor.closed = false
    tutor.title = 'Lesson'
    tutor.brief = { checkpoint: { title: 'Concept' } }
    tutor.input = [{ type: 'message', role: 'user', content: 'What is this?' }]
    tutor.selectionPending = true
    await tutor.respond()
    const reference = input.find(item => Array.isArray(item.content) && item.content.some(part => part.type === 'input_image'))
    assert.ok(reference, 'the voice request includes the circled region')
    assert.equal(reference.content.find(part => part.type === 'input_image').image_url, 'data:image/png;base64,AAAA')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('a beat drawing failure keeps error status instead of reverting to listening', async () => {
  const savedWindow = globalThis.window
  globalThis.window = globalThis
  const originalFetch = globalThis.fetch
  const statuses = []
  const callPayload = JSON.stringify({ beatId: 'b1', speech: 'Look at the tea.', context: 'Explain', pauseMs: 0, waitForLearner: true, actions: [{ _type: 'stroke', id: 's1' }] })
  globalThis.fetch = async () => new Response(
    `data: ${JSON.stringify({ type: 'tool', call: { type: 'function_call', id: 'fc1', call_id: 'c1', name: 'present_teaching_beat', arguments: callPayload } })}\n\n` +
    `data: ${JSON.stringify({ type: 'output', output: [] })}\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  )
  try {
    const tutor = new HybridTutor({
      presentTeachingBeat: async () => { throw new Error('PenGPT boom') },
      getWhiteboardContext: () => '{}',
      onStatus: (status, detail) => statuses.push([status, detail]),
      onTranscript: () => undefined,
    })
    tutor.closed = false
    tutor.title = 'Heat'
    tutor.brief = { checkpoint: { title: 'Conduction' } }
    tutor.input = [{ type: 'message', role: 'user', content: 'Explain' }]
    tutor.speak = async (_text, _turn, onStart) => { onStart(); return true }
    await tutor.respond()
    await tutor.speechQueue
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.deepEqual(statuses.at(-1), ['error', 'PenGPT boom'])
  } finally {
    globalThis.fetch = originalFetch
    globalThis.window = savedWindow
  }
})

test('syncTranscript keeps inline HTTP turns and metadata when returning to voice', () => {
  let published = []
  const tutor = new HybridTutor({ onStatus: () => undefined, onTranscript: lines => { published = lines } })
  tutor.closed = false
  tutor.respond = async () => undefined
  tutor.transcripts = [{ role: 'You', text: 'First voice prompt' }, { role: 'Tutor', text: 'First voice reply' }]

  const practiceTurn = {
    role: 'Tutor',
    text: 'Inline explanation',
    citedPages: [3],
    practice: { question: 'What changed?', hint: 'Rate', originPage: 3 },
  }
  const merged = [...tutor.transcripts, { role: 'You', text: 'Inline ask', sourcePage: 3 }, practiceTurn]
  tutor.syncTranscript(merged)
  // Calling syncTranscript again must not duplicate turns in tutor.input.
  tutor.syncTranscript(merged)

  const addedMessages = tutor.input.filter(item => item.type === 'message')
  assert.deepEqual(addedMessages.map(m => ({ role: m.role, content: m.content })), [
    { role: 'user', content: 'Inline ask' },
    { role: 'assistant', content: 'Inline explanation' },
  ])

  tutor.ask('Voice follow-up')
  assert.equal(published.length, 5)
  assert.equal(published[3].practice.originPage, 3)
  assert.equal(published[4].text, 'Voice follow-up')
})
