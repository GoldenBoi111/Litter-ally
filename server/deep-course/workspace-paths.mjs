import { createHash } from 'node:crypto'

export function sourceId(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

/** A stable project id for a single source when the client did not name a project. */
export function defaultProjectId(text) {
  return `src-${sourceId(text)}`
}

export function slug(value) {
  return String(value).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'concept'
}

export function shortHash(value) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 8)
}

/** Scopes checkpoint 1 and plan files to source content + goal + language level + segmentation. */
export function planCacheKey({ sid, goal = '', languageLevel = null, sourceKind = 'text', pageCount = 1, segmentSignature = '' }) {
  return createHash('sha256')
    .update(JSON.stringify([sid, String(goal || '').trim(), languageLevel ?? null, sourceKind || 'text', pageCount, segmentSignature]))
    .digest('hex')
    .slice(0, 12)
}

export const paths = {
  meta: sid => `/sources/source_${sid}_meta.json`,
  slice: (sid, n) => `/sources/slices/source_${sid}_chunk_${n}.txt`,
  notes: (sid, n) => `/notes/source_${sid}_chunk_${n}_notes.md`,
  synthesis: sid => `/notes/source_${sid}_synthesis.md`,
  ref: (concept, policy = '') => `/external_refs/exa_${slug(concept)}_${shortHash(`${policy}|${String(concept).trim().toLowerCase()}`)}.md`,
  learner: () => '/learner/learner_record.json',
  jobLearner: jobId => `/learner/job_${String(jobId || 'default').replace(/[^A-Za-z0-9_-]/g, '')}.json`,
  checkpoint1: (sid, cid = '') => cid ? `/plan/source_${sid}_${cid}_checkpoint_1.json` : `/plan/source_${sid}_checkpoint_1.json`,
  plan: (sid, cid = '') => cid ? `/plan/source_${sid}_${cid}_teaching_plan.json` : `/plan/source_${sid}_teaching_plan.json`,
  planMeta: (sid, cid = '') => cid ? `/plan/source_${sid}_${cid}_plan_meta.json` : `/plan/source_${sid}_plan_meta.json`,
}
