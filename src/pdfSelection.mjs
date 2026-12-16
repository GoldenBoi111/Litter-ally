/** Group adjacent PDF text runs using line spacing in the document's own coordinates. */
export function pdfParagraphs(items) {
  const groups = []
  let current
  let previous
  for (const [index, item] of items.entries()) {
    if (!item.str.trim()) continue
    const height = Math.max(1, item.height || Math.abs(item.transform[3]))
    const gap = previous ? previous.transform[5] - item.transform[5] : 0
    const lineHeight = previous ? Math.max(height, previous.height || Math.abs(previous.transform[3])) : height
    if (!current || gap > lineHeight * 1.65 || gap < -lineHeight * 0.6 || Math.abs(height - current.height) > current.height * 0.3) {
      current = { indices: [], text: '', height }
      groups.push(current)
    }
    current.indices.push(index)
    current.text += (current.text ? ' ' : '') + item.str.trim()
    previous = item
  }
  return groups.map(({ indices, text }) => ({ indices, text }))
}
