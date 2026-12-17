import { useEffect, useRef, useState } from 'react'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import type { WidgetData } from './lessonWidgets'
import { READING_STARTERS, type CitationRef, type ReadingAskIntent, type ReadingDetourOrigin, type ReadingPractice, type TranscriptLine } from './readingMode'

function trimPreview(text: string, max = 110) {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`
}

function InlineWidget({ widget, onOpenBoard }: { widget: WidgetData; onOpenBoard?: (question?: string, widget?: WidgetData) => void }) {
  const headers = widget.labels.length ? widget.labels : (widget.kind === 'timeline' ? ['When', 'Event'] : [])
  const unitSuffix = widget.unit ? ` ${widget.unit}` : ''
  return (
    <div className="inline-widget-card" role="region" aria-label={widget.title}>
      <div className="inline-widget-head">
        <strong>{widget.title}</strong>
        {onOpenBoard && (
          <button type="button" className="followup-btn" onClick={() => onOpenBoard(`Walk through "${widget.title}" on the whiteboard.`, widget)}>
            Show on board
          </button>
        )}
      </div>
      {widget.rows.length > 0 ? (
        <div className="inline-widget-table-wrap">
          <table className="inline-widget-table">
            {headers.length > 0 && (
              <thead>
                <tr>{headers.map((header, i) => <th key={i}>{header}</th>)}</tr>
              </thead>
            )}
            <tbody>
              {widget.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : widget.labels.length > 0 && widget.series.length > 0 ? (
        <ul className="inline-widget-list">
          {widget.labels.map((label, index) => (
            <li key={index}>
              <span>{label}</span>
              <b>{widget.series.map(s => `${widget.series.length > 1 ? `${s.name}: ` : ''}${s.values[index] ?? ''}${unitSuffix}`).join(' · ')}</b>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

export function ReadingThread({
  transcript,
  busy,
  hasQuote,
  currentSourceId,
  detourOrigin,
  onReturnFromDetour,
  onAskIntent,
  onPrefetchIntent,
  onStopBusy,
  onCheckPractice,
  onSelectCitation,
  onOpenBoard,
  emptyHint,
}: {
  transcript: TranscriptLine[]
  busy: boolean
  hasQuote: boolean
  currentSourceId?: string
  detourOrigin?: ReadingDetourOrigin | null
  onReturnFromDetour?: () => void
  onAskIntent: (question: string, intent: ReadingAskIntent, opts?: { isDetour?: boolean }) => Promise<boolean | void> | void
  onPrefetchIntent?: (question: string, intent: ReadingAskIntent) => void
  onStopBusy?: () => void
  onCheckPractice: (practiceQuestion: string, attempt: string, practice?: ReadingPractice) => Promise<boolean | void> | void
  onSelectCitation?: (citation: CitationRef) => void
  onOpenBoard?: (question?: string, widget?: WidgetData) => void
  emptyHint?: string
}) {
  const [practiceOpenIndex, setPracticeOpenIndex] = useState<number | null>(null)
  const [attempt, setAttempt] = useState('')
  const [hintShown, setHintShown] = useState(false)
  const autoOpenPracticeRef = useRef(false)
  const historyRef = useRef<HTMLOListElement>(null)

  const latestTutorIndex = transcript.reduce((last, line, index) => line.role === 'Tutor' ? index : last, -1)
  const lastLineText = transcript[transcript.length - 1]?.text || ''

  useEffect(() => {
    const el = historyRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [transcript.length, lastLineText])

  useEffect(() => {
    if (!busy || !onStopBusy) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onStopBusy()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onStopBusy])

  useEffect(() => {
    if (!autoOpenPracticeRef.current) return
    if (latestTutorIndex >= 0 && transcript[latestTutorIndex]?.practice) {
      setPracticeOpenIndex(latestTutorIndex)
      setHintShown(false)
      autoOpenPracticeRef.current = false
    }
  }, [latestTutorIndex, transcript])

  const submitAttempt = async (event: React.FormEvent, practice: ReadingPractice) => {
    event.preventDefault()
    const clean = attempt.trim()
    if (!clean || busy) return
    try {
      const ok = await onCheckPractice(practice.question, clean, practice)
      if (ok !== false) {
        setAttempt('')
        setHintShown(false)
        setPracticeOpenIndex(null)
      }
    } catch {
      // Keep the learner's attempt intact so they can retry on failure.
    }
  }

  return (
    <div className="reading-thread">
      {detourOrigin && onReturnFromDetour && (
        <div className="detour-banner" role="region" aria-label="Prerequisite detour">
          <span>Prerequisite detour from {detourOrigin.label}</span>
          <button type="button" className="detour-return-btn" onClick={onReturnFromDetour} disabled={busy}>
            Return to {detourOrigin.page ? `p. ${detourOrigin.page}` : 'passage'}
          </button>
        </div>
      )}

      <div className="reading-starters" role="group" aria-label="Quick help starters">
        {READING_STARTERS.map(starter => (
          <button
            key={starter.intent}
            type="button"
            className="starter-chip"
            disabled={busy}
            onMouseEnter={() => onPrefetchIntent?.(starter.prompt(hasQuote), starter.intent)}
            onFocus={() => onPrefetchIntent?.(starter.prompt(hasQuote), starter.intent)}
            onClick={() => void onAskIntent(starter.prompt(hasQuote), starter.intent, { isDetour: starter.intent === 'prerequisites' })}
          >
            {starter.label}
          </button>
        ))}
      </div>

      {transcript.length > 0 ? (
        <ol className="lesson-text-history" ref={historyRef} role="log" aria-live="polite">
          {transcript.map((line, index) => {
            const isLatestTutor = !line.pending && line.role === 'Tutor' && index === latestTutorIndex
            const practiceVisible = isLatestTutor && line.practice && practiceOpenIndex === index
            const citations: CitationRef[] = line.citations?.length
              ? line.citations
              : (line.citedPages || []).map(page => ({ page, sourceId: currentSourceId || '', localPage: page }))
            return (
              <li
                className={`lesson-text-line${line.role === 'You' ? ' from-learner' : ''}${line.pending ? ' is-pending' : ''}`}
                key={`${index}-${line.role}`}
              >
                <div className="turn-meta">
                  <b>{line.role === 'You' ? 'You' : 'Tutor'}</b>
                  {line.role === 'Tutor' && line.pending && (
                    <>
                      <span className="turn-stage">{line.pendingStage || 'Thinking…'}</span>
                      {onStopBusy && (
                        <button type="button" className="turn-stop-btn" onClick={onStopBusy}>
                          Stop
                        </button>
                      )}
                    </>
                  )}
                  {line.role === 'You' && (line.sourcePage || line.quote) && (
                    <span className="turn-grounding">
                      {line.sourcePage ? `p. ${line.sourcePage}` : ''}
                      {line.sourcePage && line.quote ? ' · ' : ''}
                      {line.quote ? `“${trimPreview(line.quote, 72)}”` : ''}
                    </span>
                  )}
                  {line.role === 'Tutor' && !line.pending && citations.length > 0 && (
                    <span className="turn-citations" aria-label="Grounded source pages">
                      {citations.map(cite => {
                        const crossSource = Boolean(currentSourceId && cite.sourceId && cite.sourceId !== currentSourceId)
                        const label = crossSource ? `${cite.sourceTitle || 'Source'} · p. ${cite.localPage}` : `p. ${cite.localPage}`
                        return onSelectCitation ? (
                          <button
                            key={`${cite.sourceId}-${cite.page}`}
                            type="button"
                            className="page-cite-chip"
                            onClick={() => onSelectCitation(cite)}
                            title={`Open ${label}`}
                          >
                            {label}
                          </button>
                        ) : (
                          <span key={`${cite.sourceId}-${cite.page}`} className="page-cite-chip">{label}</span>
                        )
                      })}
                    </span>
                  )}
                  {line.role === 'Tutor' && !line.pending && citations.length === 0 && line.citedPages !== undefined && (
                    <span className="turn-grounding">Background</span>
                  )}
                </div>
                {line.pending && !line.text ? (
                  <div className="typing-dots" role="status" aria-label={line.pendingStage || 'Thinking'}>
                    <span /><span /><span />
                  </div>
                ) : line.pending ? (
                  <p>{line.text}<span className="stream-caret" aria-hidden="true" /></p>
                ) : (
                  <p>{line.text}</p>
                )}
                {line.role === 'Tutor' && line.widget && (
                  <InlineWidget widget={line.widget} onOpenBoard={onOpenBoard} />
                )}

                {isLatestTutor && (
                  <div className="turn-followups">
                    {line.missingPrerequisite && (
                      <div className="detour-card">
                        <p><strong>Need first: {line.missingPrerequisite.concept}</strong> — {line.missingPrerequisite.whyFirst}</p>
                        <button
                          type="button"
                          className="followup-btn"
                          disabled={busy}
                          onClick={() => void onAskIntent(line.missingPrerequisite!.prompt, 'prerequisites', { isDetour: true })}
                        >
                          Check {line.missingPrerequisite.concept} first
                        </button>
                      </div>
                    )}

                    <div className="turn-followup-actions">
                      {!line.missingPrerequisite && !line.isDetour && (
                        <button
                          type="button"
                          className="followup-btn"
                          disabled={busy}
                          onClick={() => void onAskIntent(
                            `What foundational idea or earlier step do I need before this makes sense? I am still lost after: "${trimPreview(line.text, 140)}"`,
                            'prerequisites',
                            { isDetour: true },
                          )}
                        >
                          Still lost? Check basics
                        </button>
                      )}

                      {line.practice ? (
                        <button
                          type="button"
                          className="followup-btn"
                          disabled={busy}
                          aria-expanded={Boolean(practiceVisible)}
                          onClick={() => {
                            setPracticeOpenIndex(current => current === index ? null : index)
                            setHintShown(false)
                          }}
                        >
                          {practiceVisible ? 'Hide try one' : 'Let me try one'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="followup-btn"
                          disabled={busy}
                          onClick={() => {
                            autoOpenPracticeRef.current = true
                            void Promise.resolve(onAskIntent('Give me one short question to test if I can apply what you just explained.', 'practice'))
                              .then(ok => { if (ok === false) autoOpenPracticeRef.current = false })
                              .catch(() => { autoOpenPracticeRef.current = false })
                          }}
                        >
                          Let me try one
                        </button>
                      )}

                      {onOpenBoard && (
                        <button
                          type="button"
                          className={line.needsDrawing ? 'followup-btn is-recommended' : 'followup-btn'}
                          disabled={busy}
                          onClick={() => onOpenBoard(`Draw or walk through this visually: ${trimPreview(line.text, 220)}`)}
                        >
                          {line.needsDrawing ? 'Draw this on whiteboard' : 'Open whiteboard'}
                        </button>
                      )}
                    </div>

                    {practiceVisible && line.practice && (
                      <form className="practice-check-box" onSubmit={event => void submitAttempt(event, line.practice!)}>
                        <p className="practice-check-question">{line.practice.question}</p>
                        {line.practice.hint && (
                          <div className="practice-hint-row">
                            <button type="button" className="practice-hint-toggle" onClick={() => setHintShown(open => !open)}>
                              {hintShown ? 'Hide hint' : 'Need a hint?'}
                            </button>
                            {hintShown && <p className="practice-hint-text">{line.practice.hint}</p>}
                          </div>
                        )}
                        <div className="practice-attempt-row">
                          <Input
                            type="text"
                            value={attempt}
                            onChange={event => setAttempt(event.target.value)}
                            placeholder="Write your short answer…"
                            disabled={busy}
                            maxLength={500}
                            aria-label="Practice answer"
                          />
                          <Button type="submit" size="sm" disabled={!attempt.trim() || busy}>
                            {busy ? 'Checking…' : 'Check'}
                          </Button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      ) : emptyHint ? (
        <p className="text-chat-empty">{emptyHint}</p>
      ) : null}
    </div>
  )
}
