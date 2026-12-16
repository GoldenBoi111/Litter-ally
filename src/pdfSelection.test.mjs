import test from 'node:test'
import assert from 'node:assert/strict'
import { pdfParagraphs } from './pdfSelection.mjs'
import { explanationQuestion } from './reader-context.mjs'

const run = (str, x, y, height = 12) => ({ str, height, transform: [height, 0, 0, height, x, y] })
test('paragraph selection joins text runs and wrapped lines while separating paragraphs and headings', () => {
  const groups = pdfParagraphs([run('A heading', 40, 750, 22), run('A sentence', 40, 710), run('continues here.', 110, 710), run('Its next line.', 40, 695), run('A new paragraph.', 40, 660), run('', 0, 0)])
  assert.deepEqual(groups, [{ indices: [0], text: 'A heading' }, { indices: [1, 2, 3], text: 'A sentence continues here. Its next line.' }, { indices: [4], text: 'A new paragraph.' }])
})
test('a second column starts a fresh selection rather than merging unrelated paragraphs', () => {
  assert.equal(pdfParagraphs([run('Column one.', 40, 200), run('Column two.', 340, 700)]).length, 2)
})
test('the selected quotation and custom question fit the API question limit together', () => {
  const question = explanationQuestion('A'.repeat(300), 2, 'Quote '.repeat(300), undefined, 'Why? '.repeat(100))
  assert.match(question, /My question: Why\?/)
  assert.match(question, /passage I am confused about/)
  assert.ok(question.length < 1950)
})
