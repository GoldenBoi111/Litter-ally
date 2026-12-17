const MAX_PAGE_TEXT = 12_000

function questionTermStem(term) {
  if (term.length < 6) return term
  return term.replace(/(?:ing|ied|ies|ed|es|ly|s)$/u, '')
}

/** Prefer explicit page references, then passages matching the reader's question, preserving preferred reader pages. */
export function questionPages(text, question, pageCount, preferredPages = []) {
  const explicit = [...question.matchAll(/\bpages?\s+(\d+)/gi)].map(match => Number(match[1])).filter(page => page >= 1 && page <= pageCount)
  const terms = [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || [])].filter(term => !['what', 'this', 'that', 'explain', 'please', 'about', 'does', 'with', 'from', 'these', 'could', 'would', 'simple', 'simply', 'words', 'example', 'first', 'understand', 'passage', 'selection'].includes(term))
  const validPreferred = [...new Set((Array.isArray(preferredPages) ? preferredPages : []).filter(page => Number.isInteger(page) && page >= 1 && page <= pageCount))]
  const ranked = Array.from({ length: pageCount }, (_, index) => {
    const page = index + 1, content = readRawPageBody(text, page, pageCount).toLowerCase()
    const score = terms.reduce((sum, term) => {
      if (content.includes(term)) return sum + 2
      const stem = questionTermStem(term)
      return stem.length >= 4 && stem !== term && content.includes(stem) ? sum + 1 : sum
    }, 0)
    return { page, score }
  }).sort((a, b) => b.score - a.score || a.page - b.page)
  const matched = ranked.filter(item => item.score > 0).map(item => item.page)
  const fallback = ranked.map(item => item.page)
  if (!explicit.length && validPreferred.length) {
    // Keep up to two strongest keyword matches alongside the page the reader is looking at so cross-references and local context both arrive.
    return [...new Set([...matched.slice(0, 2), ...validPreferred, ...matched, ...fallback])].slice(0, 3)
  }
  return [...new Set([...explicit, ...matched, ...validPreferred, ...fallback])].slice(0, 3)
}

function readRawPageBody(text, pageNumber, pageCount) {
  const marker = new RegExp(`^\\[Page ${pageNumber}(?: of \\d+)?\\]\\s*$`, 'm').exec(text)
  if (!marker) return ''
  const start = marker.index + marker[0].length
  const next = /^\[Page \d+(?: of \d+)?\]\s*$/gm
  next.lastIndex = start
  const end = next.exec(text)?.index ?? text.length
  return text.slice(start, end).trim()
}

function selectWindow(pageText, focusQuery = '') {
  if (pageText.length <= MAX_PAGE_TEXT) return { body: pageText, truncated: false }
  const terms = [...new Set(String(focusQuery || '').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || [])]
    .filter(t => !['what', 'this', 'that', 'explain', 'please', 'about', 'does', 'with', 'from', 'these', 'could', 'would'].includes(t))
  if (terms.length) {
    const lower = pageText.toLowerCase()
    const step = 1500
    let bestPos = 0, bestScore = -1
    let bestTailPos = -1, bestTailScore = 0
    for (let pos = 0; pos < pageText.length; pos += step) {
      const slice = lower.slice(pos, pos + MAX_PAGE_TEXT)
      const score = terms.reduce((sum, term) => sum + (slice.includes(term) ? 1 : 0), 0)
      if (score > bestScore) { bestScore = score; bestPos = pos }
      if (pos >= MAX_PAGE_TEXT * 0.5 && score > bestTailScore) { bestTailScore = score; bestTailPos = pos }
    }
    if (bestScore > 0) {
      // Find an actual match offset inside a window so the matching passage itself is never sliced off the edge.
      const matchOffsetIn = fromPos => {
        let earliest = -1
        for (const term of terms) {
          const hit = lower.indexOf(term, fromPos)
          if (hit >= fromPos && hit < fromPos + MAX_PAGE_TEXT && (earliest < 0 || hit < earliest)) earliest = hit
        }
        return earliest >= 0 ? earliest : fromPos
      }
      // When the same term appears in both opening and tail, keep opening + slice centered on actual tail match offset.
      if (bestPos < MAX_PAGE_TEXT * 0.5 && bestTailPos >= MAX_PAGE_TEXT * 0.5 && bestTailScore >= bestScore) {
        const half = Math.floor((MAX_PAGE_TEXT - 120) * 0.45)
        const hitAt = matchOffsetIn(bestTailPos)
        const tailStart = Math.max(half, Math.min(pageText.length - half, hitAt - Math.floor(half / 3)))
        return {
          body: `${pageText.slice(0, half)}\n[...earlier section matched; showing later match...]\n${pageText.slice(tailStart, tailStart + half)}\n[Page text truncated.]`,
          truncated: false,
        }
      }
      const hitAt = matchOffsetIn(bestPos)
      const centered = hitAt > MAX_PAGE_TEXT * 0.5 ? Math.max(0, hitAt - Math.floor(MAX_PAGE_TEXT / 3)) : bestPos
      const start = centered > 0 && centered + MAX_PAGE_TEXT > pageText.length ? Math.max(0, pageText.length - MAX_PAGE_TEXT) : centered
      const prefix = start > 0 ? '[...earlier text on this page...]\n' : ''
      const suffix = start + MAX_PAGE_TEXT < pageText.length ? '\n[Page text truncated.]' : ''
      return { body: `${prefix}${pageText.slice(start, start + MAX_PAGE_TEXT)}${suffix}`, truncated: false }
    }
  }
  const headLen = Math.floor((MAX_PAGE_TEXT - 120) * 0.52)
  const tailLen = (MAX_PAGE_TEXT - 120) - headLen
  return {
    body: `${pageText.slice(0, headLen)}\n[...middle omitted; showing opening and tail of long page...]\n${pageText.slice(-tailLen)}`,
    truncated: false,
  }
}

export function readPaperPage(text, pageNumber, pageCount, focusQuery = '') {
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > pageCount) {
    return `Page number must be between 1 and ${pageCount}.`
  }
  const marker = new RegExp(`^\\[Page ${pageNumber}(?: of \\d+)?\\]\\s*$`, 'm').exec(text)
  if (!marker) return `Text for page ${pageNumber} is unavailable. Open its rendered page or re-import the paper.`
  const pageText = readRawPageBody(text, pageNumber, pageCount)
  if (!pageText) return `No readable text was extracted for page ${pageNumber}. Open its rendered page or re-import the paper.`
  if (pageText.length <= MAX_PAGE_TEXT) return `[Page ${pageNumber} of ${pageCount}]\n${pageText}`
  if (!focusQuery) {
    return `[Page ${pageNumber} of ${pageCount}]\n${selectWindow(pageText, '').body}\n[Page text truncated.]`
  }
  return `[Page ${pageNumber} of ${pageCount}]\n${selectWindow(pageText, focusQuery).body}`
}

export function readPaperEvidence(text, pageNumbers, pageCount, focusQuery = '') {
  return [...new Set(pageNumbers)].map(pageNumber => ({
    pageNumber,
    text: readPaperPage(text, pageNumber, pageCount, focusQuery),
  })).filter(page => page.text.startsWith(`[Page ${page.pageNumber} of `))
}
