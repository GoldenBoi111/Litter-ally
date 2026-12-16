export function extractWebPage(buffer, sourceUrl, { maxTextChars = 1_500_000, maxPages = 300 } = {}) {
  const html = buffer.toString('utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|svg|nav|footer|header|form|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
  const sections = [...html.matchAll(/<h([1-6])\b([^>]*)>([\s\S]*?)<\/h\1>/gi)]
  const decode = value => value.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/g, "'")
  const plain = value => decode(value
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => `\n“${inner.replace(/<\/?(?:p|div|br)\b[^>]*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}”\n`)
    .replace(/<br\s*\/?>|<\/(?:p|li|tr|div)>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim()
  const segments = sections.length ? sections.map((heading, index) => {
    const start = heading.index || 0
    const end = sections[index + 1]?.index ?? html.length
    const title = plain(heading[3])
    const id = heading[2].match(/\bid=["']([^"']+)["']/i)?.[1]
    return { id: `${sourceUrl}#${id || index + 1}`, text: plain(html.slice(start, end)), locator: { kind: 'section', heading: title, ...(id ? { anchor: id } : {}) } }
  }).filter(segment => segment.text) : plain(html).match(/[\s\S]{1,10000}/g)?.map((text, index) => ({ id: `${sourceUrl}#section-${index + 1}`, text, locator: { kind: 'section', startLine: index + 1 } })) || []
  const combined = segments.map(segment => segment.text).join('\n')
  if (!segments.length) throw new Error('The web page has no readable text.')
  if (combined.length > maxTextChars || segments.length > maxPages) throw new Error('The web page exceeds the 300-section, 1.5 million character import limit.')
  const title = plain(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || new URL(sourceUrl).hostname).slice(0, 300)
  const text = segments.map((segment, index) => `[Page ${index + 1} of ${segments.length}]\n${segment.text}`).join('\n\n')
  return { title, sourceUrl, pdfUrl: '', fileName: '', sourceKind: 'web', sourceSegments: segments, pageCount: segments.length, characterCount: combined.length, text }
}

export function isAccessInterstitial(text = '') {
  const sample = String(text || '').replace(/^\[Page \d+(?: of \d+)?\]\s*/gm, '').trim()
  if (!sample) return true
  const head = sample.slice(0, 2500)
  const quotedAttribution = /["“'‘][^"”'’]{0,120}(?:verify\s+(?:that\s+)?you\s+are\s+(?:a\s+)?human|enable\s+(?:all\s+)?cookies|(?:solve|complete)\s+(?:the\s+)?captcha|(?:please\s+)?accept\s+(?:all\s+)?cookies(?:\s+to\s+continue)?)[.!?…\s]*["”'’]/i.test(head)
  if (quotedAttribution && sample.length > 300) return false
  const directiveGate = /(?:^|\n|\.\s+)(?:checking\s+your\s+browser|please\s+(?:enable\s+(?:all\s+)?(?:javascript|cookies)|wait\b[^.\n]{0,40}\bredirect|(?:complete|solve)\s+(?:the\s+|this\s+)?(?:captcha|security\s+check)|accept\s+(?:all\s+)?cookies(?:\s+to\s+continue)?)|enable\s+javascript\s+and\s+cookies|cookies?\s+(?:are\s+required|must\s+be\s+enabled)|accept\s+(?:all\s+)?cookies\s+to\s+continue|(?:solve|complete)\s+(?:the\s+)?captcha\s+to\s+continue|verify\s+(?:that\s+)?you\s+are\s+(?:a\s+)?human|attention\s+required!\s*\|\s*cloudflare|pardon\s+our\s+interruption)/i.test(sample.length < 700 ? head : head.slice(0, 300))
  if (directiveGate && sample.length < 4000) return true
  const shortBlock = /^(?:access\s+denied|request\s+blocked|just\s+a\s+moment\.\.\.|verify\s+(?:that\s+)?you\s+are\s+(?:a\s+)?human|please\s+(?:solve|complete)\s+(?:the\s+)?captcha|please\s+accept\s+(?:all\s+)?cookies)/im.test(head)
  return shortBlock && sample.length < 1500
}
