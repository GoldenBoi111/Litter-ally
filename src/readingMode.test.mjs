import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformWithOxc } from 'vite'
import { questionPages, readPaperEvidence } from './paper-text.mjs'

const code = (await transformWithOxc(readFileSync(new URL('./readingMode.ts', import.meta.url), 'utf8'), 'readingMode.ts')).code
const { readingPlan } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)

test('a reading session starts without a diagnostic, course generation or required diagrams', () => {
  const plan = readingPlan('A paper')
  assert.equal(plan.sessions.length, 1)
  assert.deepEqual(plan.sessions[0].sourcePages, [1])
  assert.deepEqual(plan.sessions[0].diagrams, [])
  assert.equal(plan.diagnostic, undefined)
})

test('questions find the relevant passage outside the planned checkpoint', () => {
  const text = '[Page 1]\nIntroduction\n[Page 2]\nEnergy conservation\n[Page 3]\nMethods\n[Page 4]\nEntropy increases in irreversible processes.'
  assert.equal(questionPages(text, 'Explain entropy', 4)[0], 4)
  assert.equal(questionPages(text, 'What does page 2 mean?', 4)[0], 2)
  const pages = questionPages(text, 'Explain entropy on page 999', 4)
  assert.ok(pages.every(page => page >= 1 && page <= 4))
  assert.equal(readPaperEvidence(text, pages, 4)[0].pageNumber, 4)
})
