import test from 'node:test'
import assert from 'node:assert/strict'
import { segmentAtTime, explanationQuestion } from './reader-context.mjs'

const segments = [
  { text: 'First idea', locator: { kind: 'time-range', startSeconds: 0, endSeconds: 30 } },
  { text: 'Second idea', locator: { kind: 'time-range', startSeconds: 30, endSeconds: 60 } },
  { text: 'Third idea', locator: { kind: 'time-range', startSeconds: 90, endSeconds: 120 } },
]

test('the video moment maps to its actual transcript segment, including boundaries and gaps', () => {
  assert.equal(segmentAtTime(segments, 15), 1)
  assert.equal(segmentAtTime(segments, 30), 2)
  assert.equal(segmentAtTime(segments, 95), 3)
  assert.equal(segmentAtTime(segments, 68), 2)
  assert.equal(segmentAtTime(segments, 200), 3)
  assert.equal(segmentAtTime([], 0), 1)
})

test('the explanation carries the exact page, selected passage and paused timestamp', () => {
  const book = explanationQuestion('Thermodynamics', 12, 'Entropy increases.')
  assert.match(book, /page 12/)
  assert.match(book, /Entropy increases\./)
  assert.match(book, /source placed on the whiteboard directly/)
  const video = explanationQuestion('Lecture', 3, '', 95.7)
  assert.match(video, /1:35 \(source segment 3\)/)
  assert.match(video, /then let me return to reading/)
  assert.ok(explanationQuestion('Book', 1, 'x'.repeat(2000)).length < 1800)
})
