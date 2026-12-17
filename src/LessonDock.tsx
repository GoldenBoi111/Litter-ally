import { useEffect, useRef, useState } from 'react'
import { CaretLeft, CaretRight, ChatText, ClosedCaptioning, MapTrifold, Microphone, PaperPlaneRight, Pause, Play, Stop, VideoCamera, X } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import type { TeachingPlan } from './lessonAgent'
import type { TutorStatus } from './hybridTutor'
import { isReadingPlan, type CitationRef, type ReadingAskIntent, type ReadingDetourOrigin, type ReadingPractice, type TranscriptLine } from './readingMode'
import { ReadingThread } from './ReadingThread'

const CC_KEY = 'litterally-captions'

function captionTail(text: string, max = 150) {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  const cut = clean.slice(-max)
  return '…' + cut.slice(cut.indexOf(' ') + 1)
}

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
}

function mediaTime(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
}

export function LessonDock({ plan, planBusy, checkpointIndex, status, detail, micMuted, transcript, currentSourceId, detourOrigin, onDetourChange, onReturnFromDetour, onSelectCitation, videoSegments, showReturnToTutor, onReturnToTutor, onBuild, onAsk, onPrefetchAsk, onStopAsk, onStart, onPause, onResume, onStop, onSelectCheckpoint, onTalkStart, onTalkEnd, onShowVideoSegment, notice }: {
  notice?: React.ReactNode
  plan: TeachingPlan | null
  planBusy: boolean
  checkpointIndex: number
  status: TutorStatus
  detail: string
  micMuted: boolean
  transcript: TranscriptLine[]
  currentSourceId?: string
  detourOrigin?: ReadingDetourOrigin | null
  onDetourChange?: (origin: ReadingDetourOrigin | null) => void
  onReturnFromDetour?: (origin: ReadingDetourOrigin) => void
  onSelectCitation?: (citation: CitationRef) => void
  videoSegments: Array<{ pageNumber: number; sourceTitle: string; text: string; startSeconds: number; endSeconds: number }>
  showReturnToTutor: boolean
  onReturnToTutor: () => void
  onBuild: () => void
  onAsk: (question: string, options?: { intent?: ReadingAskIntent; practicePrompt?: string; practiceOrigin?: { sourceId?: string; page?: number; sourcePages?: number[]; quote?: string }; isDetour?: boolean }) => Promise<boolean | void> | void
  onPrefetchAsk?: (question: string, options?: { intent?: ReadingAskIntent }) => void
  onStopAsk?: () => void
  onStart: () => void
  onPause: () => void
  onResume: () => void
  onStop: () => void
  onSelectCheckpoint: (index: number) => void
  onTalkStart: () => void
  onTalkEnd: () => void
  onShowVideoSegment: (pageNumber: number) => Promise<void>
}) {
  const [captions, setCaptions] = useState(() => localStorage.getItem(CC_KEY) !== 'off')
  const [textOpen, setTextOpen] = useState(true)
  const [mapOpen, setMapOpen] = useState(false)
  const [videoOpen, setVideoOpen] = useState(false)
  const [videoError, setVideoError] = useState('')
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const waiting = status === 'connecting' || status === 'drawing'
  const showWaiting = waiting
  useEffect(() => { localStorage.setItem(CC_KEY, captions ? 'on' : 'off') }, [captions])

  const live = ['connecting', 'listening', 'speaking', 'drawing'].includes(status)
  const talking = live && !micMuted
  const spaceHeld = useRef(false)
  const latest = useRef({ live, onTalkStart, onTalkEnd })
  latest.current = { live, onTalkStart, onTalkEnd }

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTyping(e.target) || !latest.current.live) return
      e.preventDefault(); e.stopPropagation()
      if (e.repeat || spaceHeld.current) return
      spaceHeld.current = true
      latest.current.onTalkStart()
    }
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || !spaceHeld.current) return
      e.preventDefault(); e.stopPropagation()
      spaceHeld.current = false
      latest.current.onTalkEnd()
    }
    const blur = () => { if (spaceHeld.current) { spaceHeld.current = false; latest.current.onTalkEnd() } }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', blur)
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); window.removeEventListener('blur', blur) }
  }, [])

  const last = [...transcript].reverse().find(line => line.role === 'Tutor')
  const total = plan?.sessions.length || 0
  const checkpoint = plan?.sessions[checkpointIndex]
  const conceptsById = new Map((plan?.conceptMap || []).map(concept => [concept.id, concept]))

  const askQuick = async (question: string, options?: { intent?: ReadingAskIntent; practicePrompt?: string; practiceOrigin?: { sourceId?: string; page?: number; sourcePages?: number[]; quote?: string }; isDetour?: boolean }): Promise<boolean> => {
    const clean = question.trim()
    if (!clean || sending) return false
    setSending(true); setSendError('')
    const shouldStartDetour = Boolean(options?.isDetour && !detourOrigin && currentSourceId)
    if (shouldStartDetour && currentSourceId) {
      onDetourChange?.({
        view: 'lesson',
        sourceId: currentSourceId,
        page: checkpoint?.sourcePages?.[0] || 1,
        checkpointIndex,
        label: checkpoint?.title || 'current passage',
      })
    }
    try {
      const completed = await onAsk(clean, options)
      if (completed === false) {
        if (shouldStartDetour) onDetourChange?.(null)
        return false
      }
      return true
    }
    catch (error) {
      if (shouldStartDetour) onDetourChange?.(null)
      setSendError(error instanceof Error ? error.message : 'Message could not be sent. Try again.')
      return false
    } finally { setSending(false) }
  }

  const sendMessage = async (event: React.FormEvent) => {
    event.preventDefault()
    const question = message.trim()
    if (!question || sending) return
    setSending(true); setSendError('')
    try {
      const completed = await onAsk(question)
      if (completed !== false) setMessage('')
    }
    catch (error) { setSendError(error instanceof Error ? error.message : 'Message could not be sent. Try again.') }
    finally { setSending(false) }
  }

  return (
    <aside className="lesson-bar" aria-label="Reading companion">
      <div className="lesson-dock" role="toolbar" aria-label="Lesson controls">
        <div className="dock-row dock-main-row">
          {!plan ? (
            <button type="button" className="dock-primary" disabled={planBusy} onClick={onBuild}>{planBusy ? 'Preparing outline…' : 'Build reading outline'}</button>
          ) : (
            <>
              <button type="button" aria-label="Previous part" disabled={checkpointIndex <= 0} onClick={() => onSelectCheckpoint(checkpointIndex - 1)}>
                <CaretLeft size={15} weight="bold" aria-hidden="true" />
              </button>
              <span className="dock-step" title={checkpoint?.title}>
                <span className="num">{checkpointIndex + 1}/{total}</span> {checkpoint?.title}
              </span>
              <button type="button" aria-label="Next part" disabled={checkpointIndex >= total - 1} onClick={() => onSelectCheckpoint(checkpointIndex + 1)}>
                <CaretRight size={15} weight="bold" aria-hidden="true" />
              </button>
              {isReadingPlan(plan) && (
                <button type="button" className="dock-primary dock-outline-trigger" disabled={planBusy} onClick={onBuild}>
                  {planBusy ? 'Preparing outline…' : 'Build reading outline'}
                </button>
              )}
            </>
          )}
        </div>
        <div className="dock-row dock-utility-row">
          {videoSegments.length > 0 && (
            <button type="button" aria-expanded={videoOpen} aria-controls="lesson-video-transcript" onClick={() => { setTextOpen(false); setMapOpen(false); setVideoOpen(open => !open) }}>
              <VideoCamera size={15} weight="duotone" aria-hidden="true" />
              <span>Video</span>
            </button>
          )}
          {plan && (
            <button type="button" aria-expanded={mapOpen} aria-controls="lesson-knowledge-map" onClick={() => { setTextOpen(false); setVideoOpen(false); setMapOpen(open => !open) }}>
              <MapTrifold size={15} weight="duotone" aria-hidden="true" />
              <span>Outline</span>
            </button>
          )}
          {status === 'paused' && (
            <button type="button" className="dock-primary" onClick={onResume}>
              <Play size={14} weight="fill" aria-hidden="true" />
              <span>Resume</span>
            </button>
          )}
          {!live && status !== 'paused' && (
            <button type="button" className="dock-primary" onClick={onStart}>
              <Microphone size={15} weight="duotone" aria-hidden="true" />
              <span>{status === 'error' ? 'Restart voice' : 'Connect voice'}</span>
            </button>
          )}
          {live && (
            <button type="button" className="dock-primary" onClick={onPause}>
              <Pause size={14} weight="fill" aria-hidden="true" />
              <span>Pause</span>
            </button>
          )}
          {(live || status === 'paused') && (
            <button type="button" aria-label="Stop" onClick={onStop}>
              <Stop size={13} weight="fill" aria-hidden="true" />
            </button>
          )}
          {showReturnToTutor && <button type="button" onClick={onReturnToTutor}>Return to tutor</button>}
          <button type="button" aria-pressed={captions} title="Captions" onClick={() => setCaptions(c => !c)}>
            <ClosedCaptioning size={15} weight="duotone" aria-hidden="true" />
            <span>CC</span>
          </button>
          <button type="button" aria-expanded={textOpen} aria-controls="lesson-text-chat" onClick={() => { setMapOpen(false); setVideoOpen(false); setTextOpen(open => !open) }}>
            <ChatText size={15} weight="duotone" aria-hidden="true" />
            <span>Ask</span>
          </button>
        </div>
      </div>

      {notice}

      {videoOpen && (
        <section id="lesson-video-transcript" className="lesson-map lesson-video-transcript" aria-label="Video transcript timestamps">
          <header className="lesson-map-header">
            <div><strong>Video clips</strong><span className="num">{videoSegments.length}</span></div>
            <button type="button" aria-label="Close video transcript" onClick={() => setVideoOpen(false)}><X size={16} strokeWidth={1.75} aria-hidden="true" /></button>
          </header>
          <ol className="lesson-video-segments">
            {videoSegments.map(segment => (
              <li key={`${segment.pageNumber}-${segment.startSeconds}`}>
                <button type="button" onClick={() => { setVideoError(''); void onShowVideoSegment(segment.pageNumber).catch(reason => setVideoError(reason instanceof Error ? reason.message : 'Could not open this video moment.')) }}>
                  <time className="num">{mediaTime(segment.startSeconds)} to {mediaTime(segment.endSeconds)}</time>
                  <span>{segment.text}</span>
                </button>
              </li>
            ))}
          </ol>
          {videoError && <p className="lesson-video-error" role="alert">{videoError}</p>}
        </section>
      )}

      {mapOpen && plan && (
        <section id="lesson-knowledge-map" className="lesson-map" aria-label="Lesson knowledge map">
          <header className="lesson-map-header">
            <div><strong>Reading outline</strong><span className="num">{checkpointIndex + 1} / {total}</span></div>
            <button type="button" aria-label="Close lesson map" onClick={() => setMapOpen(false)}><X size={16} strokeWidth={1.75} aria-hidden="true" /></button>
          </header>
          <ol className="lesson-map-steps">
            {plan.sessions.map((session, index) => {
              const current = index === checkpointIndex
              const concepts = session.conceptIds?.map(id => conceptsById.get(id)).filter((item): item is NonNullable<typeof plan.conceptMap>[number] => Boolean(item)) || []
              const fallbackConcepts = concepts.length ? [] : session.concepts
              const edges = concepts.flatMap(concept => concept.prerequisites.flatMap(link => {
                const prerequisite = conceptsById.get(link.id)
                return prerequisite ? [`${prerequisite.name} → ${concept.name}`] : []
              }))
              return (
                <li key={`${index}-${session.title}`} className={current ? 'is-current' : index < checkpointIndex ? 'is-earlier' : ''}>
                  <button type="button" className="lesson-map-step" aria-current={current ? 'step' : undefined} onClick={() => onSelectCheckpoint(index)}>
                    <span className="lesson-map-step-head">
                      <span className="lesson-map-number num">{String(index + 1).padStart(2, '0')}</span>
                      <strong>{session.title}</strong>
                      <span className="lesson-map-state">{current ? 'Here' : index < checkpointIndex ? 'Earlier' : index === checkpointIndex + 1 ? 'Next' : ''}</span>
                    </span>
                    {(concepts.length > 0 || fallbackConcepts.length > 0) && (
                      <span className="lesson-map-concepts">
                        {concepts.map(concept => <span className="lesson-map-node" key={concept.id}>{concept.name}</span>)}
                        {fallbackConcepts.map(concept => <span className="lesson-map-node" key={concept}>{concept}</span>)}
                      </span>
                    )}
                    {current && <span className="lesson-map-focus">{session.pageFocus || session.goal}</span>}
                    {edges.length > 0 && <span className="lesson-map-links">{edges.map(edge => <span key={edge}>{edge}</span>)}</span>}
                  </button>
                </li>
              )
            })}
          </ol>
        </section>
      )}

      <AnimatePresence>
        {textOpen && (
          <motion.section
            id="lesson-text-chat"
            className="lesson-text-chat"
            aria-label="Text conversation with tutor"
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
          <ReadingThread
            transcript={transcript}
            busy={sending}
            hasQuote={Boolean(checkpoint?.pageFocus)}
            currentSourceId={currentSourceId}
            detourOrigin={detourOrigin}
            onReturnFromDetour={() => {
              if (!detourOrigin) return
              const origin = detourOrigin
              onDetourChange?.(null)
              onReturnFromDetour?.(origin)
            }}
            onAskIntent={(question, intent, opts) => askQuick(question, { intent, isDetour: opts?.isDetour })}
            onPrefetchIntent={(question, intent) => onPrefetchAsk?.(question, { intent })}
            onStopBusy={onStopAsk}
            onCheckPractice={(practiceQuestion, attempt, practice?: ReadingPractice) => askQuick(attempt, {
              intent: 'check_attempt',
              practicePrompt: practiceQuestion,
              practiceOrigin: practice ? { sourceId: practice.originSourceId, page: practice.originPage, sourcePages: practice.originSourcePages, quote: practice.originQuote } : undefined,
            })}
            onSelectCitation={onSelectCitation}
          />
          {sendError && <p className="lesson-text-error" role="alert">{sendError}</p>}
          <div className="lesson-composer">
            <form className="lesson-text-form" onSubmit={sendMessage}>
              <label className="lesson-text-label" htmlFor="lesson-text-message">Question</label>
              <textarea id="lesson-text-message" value={message} onChange={event => setMessage(event.target.value)} placeholder="Ask about what is on the board…" rows={2} disabled={sending} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} />
              {sending && onStopAsk ? (
                <button type="button" className="lesson-stop-btn" onClick={onStopAsk} aria-label="Stop response" title="Stop response (Esc)">
                  <Stop size={15} weight="fill" aria-hidden="true" />
                </button>
              ) : (
                <button type="submit" disabled={!message.trim() || sending} aria-label={sending ? 'Sending question' : 'Send question'}>
                  <PaperPlaneRight size={15} weight="bold" aria-hidden="true" />
                </button>
              )}
            </form>
          </div>
          </motion.section>
        )}
      </AnimatePresence>

      {live && (
        <motion.button
          type="button"
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.97 }}
          className={`talk-pill ${talking ? 'is-talking' : ''} ${status === 'speaking' ? 'tutor-speaking' : ''}`}
          aria-label="Hold to talk (or hold the Space bar)"
          onPointerDown={e => { e.preventDefault(); onTalkStart() }}
          onPointerUp={onTalkEnd}
          onPointerLeave={() => { if (talking && !spaceHeld.current) onTalkEnd() }}
        >
          <span className="talk-icon" aria-hidden="true"><Microphone size={16} weight="duotone" /></span>
          {talking
            ? <span className="talk-copy"><b>Listening…</b> release to send</span>
            : <span className="talk-copy"><kbd className="keycap">Space</kbd><span><b>Hold to talk</b>{status === 'speaking' ? ' · interrupts speech' : ''}</span></span>}
          {(talking || status === 'speaking') && (
            <span className="talk-wave" aria-hidden="true"><i /><i /><i /><i /></span>
          )}
        </motion.button>
      )}

      {showWaiting ? (
        <div className="lesson-waiting" role="status" aria-live="polite">
          <span>{status === 'drawing' ? 'Working on the board…' : detail || 'Thinking…'}</span>
        </div>
      ) : status === 'error' && detail ? (
        <div className="lesson-captions" role="alert">
          <p className="lesson-captions-detail">{detail}</p>
        </div>
      ) : captions && (last || detail) && (
        <div className="lesson-captions" role="log" aria-live="polite" aria-label="Tutor captions">
          {last ? <p>{captionTail(last.text)}</p> : <p className="lesson-captions-detail">{detail}</p>}
        </div>
      )}
    </aside>
  )
}
