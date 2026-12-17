export function segmentAtTime(segments, seconds) {
  const containing = segments.findIndex(segment => segment.locator.kind === 'time-range' && seconds >= segment.locator.startSeconds && seconds < segment.locator.endSeconds)
  if (containing >= 0) return containing + 1
  let nearest = 0, distance = Infinity
  segments.forEach((segment, index) => {
    if (segment.locator.kind !== 'time-range') return
    const delta = Math.min(Math.abs(seconds - segment.locator.startSeconds), Math.abs(seconds - segment.locator.endSeconds))
    if (delta < distance) { distance = delta; nearest = index }
  })
  return nearest + 1
}

export function explanationQuestion(title, page, quote, seconds, question = '') {
  const asked = question.trim().slice(0, 500)
  const passage = quote.slice(0, 1200 - asked.length)
  const location = seconds === undefined ? `page ${page}` : `the video at ${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')} (source segment ${page})`
  return `Help me understand ${location} of "${title.slice(0, 200)}".${passage ? ` This is the passage I am confused about: "${passage}".` : ' Explain the key idea in this part and any unfamiliar terms.'}${asked ? ` My question: ${asked}` : ''} Use the source placed on the whiteboard directly, pointing to the relevant details. Answer just this question, then let me return to reading.`
}
