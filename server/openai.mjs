export function openAIResponsesUrl() {
  const base = process.env.OPENAI_BASE_URL?.trim().replace(/\/+$/, '') || 'https://api.openai.com/v1'
  return `${base}/responses`
}

/** Extracts the partially streamed string value of a top-level JSON string property such as `"answer"`. */
export function extractPartialJsonStringField(rawJson, fieldName = 'answer') {
  const keyPattern = new RegExp(`"${fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s*:\\s*"`)
  const match = keyPattern.exec(rawJson)
  if (!match) return ''
  let out = ''
  let index = match.index + match[0].length
  while (index < rawJson.length) {
    const ch = rawJson[index]
    if (ch === '"') break
    if (ch === '\\') {
      if (index + 1 >= rawJson.length) break
      const next = rawJson[index + 1]
      if (next === 'n') { out += '\n'; index += 2; continue }
      if (next === 'r') { out += '\r'; index += 2; continue }
      if (next === 't') { out += '\t'; index += 2; continue }
      if (next === '"' || next === '\\' || next === '/') { out += next; index += 2; continue }
      if (next === 'u') {
        if (index + 6 > rawJson.length) break
        const hex = rawJson.slice(index + 2, index + 6)
        const code = Number.parseInt(hex, 16)
        if (Number.isFinite(code)) out += String.fromCharCode(code)
        index += 6
        continue
      }
      out += next
      index += 2
      continue
    }
    out += ch
    index += 1
  }
  return out
}

export async function createStructuredResponse({ apiKey, model, instructions, input, name, schema, timeoutMs = 90_000, refusalMessage = 'The model declined this request.', reasoningEffort = 'low', signal }) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
  const response = await fetch(openAIResponsesUrl(), {
    method: 'POST', signal: combinedSignal,
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model, instructions, input, reasoning: { effort: reasoningEffort },
      text: { format: { type: 'json_schema', name, strict: true, schema } },
    }),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error?.message || `OpenAI returned HTTP ${response.status}.`)
  for (const item of result.output || []) for (const content of item.content || []) {
    if (content.type === 'refusal') throw new Error(content.refusal || refusalMessage)
    if (content.type === 'output_text') return JSON.parse(content.text)
  }
  throw new Error('OpenAI returned no structured response.')
}

export async function createStreamingStructuredResponse({
  apiKey,
  model,
  instructions,
  input,
  name,
  schema,
  timeoutMs = 90_000,
  refusalMessage = 'The model declined this request.',
  reasoningEffort = 'low',
  signal,
  onAnswerText,
}) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
  const response = await fetch(openAIResponsesUrl(), {
    method: 'POST',
    signal: combinedSignal,
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: true,
      instructions,
      input,
      reasoning: { effort: reasoningEffort },
      text: { format: { type: 'json_schema', name, strict: true, schema } },
    }),
  })
  if (!response.ok || !response.body) {
    const result = await response.json().catch(() => ({}))
    throw new Error(result.error?.message || `OpenAI returned HTTP ${response.status}.`)
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let sseBuffer = ''
  let jsonText = ''
  let lastSentAnswer = ''
  let completedOutput = null

  const processEvent = event => {
    if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
      jsonText += event.delta
      const partial = extractPartialJsonStringField(jsonText, 'answer')
      if (partial && partial !== lastSentAnswer) {
        lastSentAnswer = partial
        onAnswerText?.(partial)
      }
    } else if (event.type === 'response.refusal.delta' || event.type === 'response.refusal.done') {
      throw new Error(event.refusal || refusalMessage)
    } else if (event.type === 'response.output_text.done' && typeof event.text === 'string') {
      jsonText = event.text
    } else if (event.type === 'response.completed' && event.response) {
      completedOutput = event.response
    } else if (event.type === 'error' || event.type === 'response.failed') {
      throw new Error(event.error?.message || event.message || 'The model stream failed.')
    }
  }

  while (true) {
    const { done, value } = await reader.read()
    sseBuffer += decoder.decode(value || new Uint8Array(), { stream: !done })
    const blocks = sseBuffer.split(/\r?\n\r?\n/)
    sseBuffer = blocks.pop() || ''
    for (const block of blocks) {
      for (const line of block.split(/\r?\n/)) {
        if (!line.startsWith('data: ')) continue
        const raw = line.slice(6).trim()
        if (!raw || raw === '[DONE]') continue
        let parsed
        try { parsed = JSON.parse(raw) } catch { continue }
        processEvent(parsed)
      }
    }
    if (done) break
  }

  if (jsonText.trim()) return JSON.parse(jsonText)
  for (const item of completedOutput?.output || []) {
    for (const content of item.content || []) {
      if (content.type === 'refusal') throw new Error(content.refusal || refusalMessage)
      if (content.type === 'output_text' && typeof content.text === 'string') return JSON.parse(content.text)
    }
  }
  throw new Error('OpenAI returned no structured response.')
}
