import { tool } from 'langchain'
import { z } from 'zod'
import { backgroundSearchDomains, isReputableSourceUrl } from '../learning-agent.mjs'
import { paths, shortHash } from './workspace-paths.mjs'

/** One Exa search restricted to reputable scholarly and official sites. Returns [{ title, url, excerpt }]. */
export async function searchBackground({ apiKey, query, numResults = 5, fetchImpl = fetch }) {
  const response = await fetchImpl('https://api.exa.ai/search', {
    method: 'POST', signal: AbortSignal.timeout(30_000),
    headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
    body: JSON.stringify({ query, type: 'auto', numResults, includeDomains: backgroundSearchDomains, contents: { highlights: true } }),
  })
  if (!response.ok) throw new Error(`Background search failed (HTTP ${response.status}).`)
  const result = await response.json()
  return (result.results || []).flatMap(item => item?.url && isReputableSourceUrl(item.url)
    ? [{ title: String(item.title || item.url).slice(0, 200), url: item.url, excerpt: (item.highlights || []).join(' ').trim().slice(0, 900) }]
    : [])
}

/** Free open-reference lookup (Wikipedia + arXiv) used when no Exa key is configured or Exa fails. Returns [{ title, url, excerpt }]. */
export async function searchOpenReference({ query, numResults = 4, fetchImpl = fetch }) {
  const clean = String(query || '').trim()
  if (!clean) return []
  const items = []
  try {
    const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(clean)}&gsrlimit=${Math.min(4, numResults)}&prop=extracts|info&inprop=url&exintro=1&explaintext=1&exchars=900&format=json&origin=*`
    const res = await fetchImpl(wikiUrl, { signal: AbortSignal.timeout(15_000) })
    if (res.ok) {
      const data = await res.json()
      const pages = Object.values(data?.query?.pages || {})
      for (const page of pages) {
        if (page?.fullurl && isReputableSourceUrl(page.fullurl) && page?.extract) {
          items.push({ title: String(page.title || page.fullurl).slice(0, 200), url: page.fullurl, excerpt: String(page.extract).replace(/\s+/g, ' ').trim().slice(0, 900) })
        }
      }
    }
  } catch { /* fall through to secondary reference source */ }
  if (items.length < numResults) {
    try {
      const arxivUrl = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(clean)}&max_results=${Math.min(3, numResults - items.length)}`
      const res = await fetchImpl(arxivUrl, { signal: AbortSignal.timeout(15_000) })
      if (res.ok) {
        const xml = await res.text()
        for (const entry of xml.match(/<entry>[\s\S]*?<\/entry>/g) || []) {
          const url = entry.match(/<id>(https?:\/\/arxiv\.org\/abs\/[^<]+)<\/id>/)?.[1]?.replace(/^http:/, 'https:')
          const title = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1]?.replace(/\s+/g, ' ').trim()
          const summary = entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1]?.replace(/\s+/g, ' ').trim()
          if (url && isReputableSourceUrl(url) && summary) items.push({ title: String(title || url).slice(0, 200), url, excerpt: summary.slice(0, 900) })
        }
      }
    } catch { /* ignore transient arXiv errors */ }
  }
  return items.slice(0, numResults)
}

/**
 * Shared provider policy for both live definitions and course planning:
 * tries Exa when `apiKey` is present, and falls back to `fallbackSearch` when `apiKey` is unset or Exa errors/returns empty.
 */
export async function lookupWithPolicy({ apiKey, query, numResults = 5, fetchImpl = fetch, fallbackSearch = searchOpenReference, stats = null }) {
  let results = []
  if (apiKey) {
    if (stats) stats.exaCalls = (stats.exaCalls || 0) + 1
    try {
      results = await searchBackground({ apiKey, query: `${query} explained`, numResults, fetchImpl })
    } catch {
      if (stats) stats.providerErrors = (stats.providerErrors || 0) + 1
    }
  }
  if (!results.length && fallbackSearch) {
    if (stats) stats.fallbackCalls = (stats.fallbackCalls || 0) + 1
    try {
      results = await fallbackSearch({ query, numResults: Math.min(4, numResults), fetchImpl })
    } catch {
      if (stats) stats.providerErrors = (stats.providerErrors || 0) + 1
    }
  }
  return Array.isArray(results) ? results.filter(item => item?.url && isReputableSourceUrl(item.url)) : []
}

/**
 * One gate for every background reference lookup in a job. Limits are enforced here, never left to a prompt:
 * - each reader may search at most `perReader` times (tier 1); past that the tool tells it to escalate
 * - the whole job may spend at most `budget` searches (tier 2, used by the coordinator for escalations)
 * - results are cached on disk per normalized concept + policy, and parallel asks for the same concept cost one search.
 */
export function createExaBroker({ apiKey, workspace, budget = 5, perReader = 1, fetchImpl = fetch, fallbackSearch = null }) {
  const inFlight = new Map()
  const perReaderUsed = new Map()
  const policy = apiKey ? '' : (fallbackSearch ? 'open' : 'none')
  const stats = { apiCalls: 0, exaCalls: 0, fallbackCalls: 0, providerErrors: 0, cacheHits: 0, deduped: 0, refused: 0, escalations: 0 }

  const keyFor = concept => `${policy}|${String(concept || '').trim().toLowerCase()}`
  const refPath = concept => paths.ref(concept, policy)

  async function cached(concept) {
    const text = await workspace.read(refPath(concept))
    return text === null ? null : text
  }

  async function callSearch(concept) {
    stats.apiCalls++
    const results = await lookupWithPolicy({ apiKey, query: concept, numResults: 5, fetchImpl, fallbackSearch, stats })
    if (!results.length) return null
    const lines = [`# ${concept}`, '']
    for (const item of results) lines.push(`## ${item.title}`, item.url, item.excerpt, '')
    const markdown = lines.join('\n').trim()
    await workspace.write(refPath(concept), markdown)
    return markdown
  }

  /** Cache, then in-flight, then budget. Returns markdown, or null when unresolved or budget spent. */
  async function lookup(concept) {
    const key = shortHash(keyFor(concept))
    const hit = await cached(concept)
    if (hit !== null) { stats.cacheHits++; return hit }
    if (inFlight.has(key)) { stats.deduped++; return inFlight.get(key) }
    if ((!apiKey && !fallbackSearch) || stats.apiCalls >= budget) { stats.refused++; return null }
    const pending = callSearch(concept).finally(() => inFlight.delete(key))
    inFlight.set(key, pending)
    return pending
  }

  /** The search tool handed to one reader. Its own cap is counted atomically per reader id after the cache check. */
  function readerTool(readerId) {
    return tool(async ({ concept }) => {
      const known = await cached(concept)
      if (known !== null) { stats.cacheHits++; return known }
      const used = perReaderUsed.get(readerId) || 0
      if (used >= perReader) {
        stats.refused++
        return `LIMIT_ESCALATION: your search for this slice is used up. Do not search again; list "${concept}" in missingConcepts so the coordinator can resolve it.`
      }
      perReaderUsed.set(readerId, used + 1)
      const result = await lookup(concept)
      return result ?? `LIMIT_ESCALATION: background lookup returned nothing or budget is spent. List "${concept}" in missingConcepts.`
    }, {
      name: 'search_background',
      description: 'Look up one background concept the slice assumes but does not explain, in scholarly and official sources. You get one search; use it only for a concept the reader cannot follow the slice without.',
      schema: z.object({ concept: z.string().min(3).max(120) }),
    })
  }

  /** Coordinator escalation: resolve concepts readers could not, de-duplicated, within the job budget. */
  async function resolve(concepts) {
    stats.escalations++
    const unique = [...new Map(concepts.map(c => [shortHash(keyFor(c)), c])).values()]
    const resolved = [], unresolved = []
    for (const concept of unique) {
      const result = await lookup(concept)
      if (result) resolved.push({ concept, path: refPath(concept) })
      else unresolved.push(concept)
    }
    return { resolved, unresolved, budgetLeft: Math.max(0, budget - stats.apiCalls) }
  }

  return { readerTool, resolve, lookup, stats }
}
