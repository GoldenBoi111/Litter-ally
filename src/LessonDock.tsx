import { useEffect, useRef, useState } from 'react'
import type { TeachingPlan } from './lessonAgent'
import type { TutorStatus } from './hybridTutor'
import { isReadingPlan } from './readingMode'

const CC_KEY = 'litterally-captions'

/** Roughly two caption lines: the newest words of what the tutor is saying. */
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

/** Lesson controls (top of the canvas, clear of tldraw's bottom toolbar), live captions, and hold-Space-to-talk. */
export function LessonDock({ plan, planBusy, checkpointIndex, status, detail, micMuted, transcript, videoSegments, showReturnToTutor, onReturnToTutor, onBuild, onAsk, onStart, onPause, onResume, onStop, onSelectCheckpoint, onTalkStart, onTalkEnd, onShowVideoSegment, notice }: {
  notice?: React.ReactNode
  plan: TeachingPlan | null
  planBusy: boolean
  checkpointIndex: number
  status: TutorStatus
  detail: string
  micMuted: boolean
  transcript: Array<{ role: 'Tutor' | 'You'; text: string }>
  videoSegments: Array<{ pageNumber: number; sourceTitle: string; text: string; startSeconds: number; endSeconds: number }>
  showReturnToTutor: boolean
  onReturnToTutor: () => void
  onBuild: () => void
  onAsk: (question: string) => Promise<void>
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
  const [showWaiting, setShowWaiting] = useState(false)
  useEffect(() => { localStorage.setItem(CC_KEY, captions ? 'on' : 'off') }, [captions])
  useEffect(() => {
    if (!waiting) { setShowWaiting(false); return }
    const timeout = window.setTimeout(() => setShowWaiting(true), 650)
    return () => window.clearTimeout(timeout)
  }, [waiting])

  const live = ['connecting', 'listening', 'speaking', 'drawing'].includes(status)
  const talking = live && !micMuted
  const spaceHeld = useRef(false)
  const latest = useRef({ live, onTalkStart, onTalkEnd })
  latest.current = { live, onTalkStart, onTalkEnd }

  // Hold Space anywhere on the lesson to talk; it also cuts the tutor off mid-sentence.
  // Capture phase so tldraw's own Space (hand tool) never sees it.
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
  const sendMessage = async (event: React.FormEvent) => {
    event.preventDefault()
    const question = message.trim()
    if (!question || sending) return
    setSending(true); setSendError('')
    try { await onAsk(question); setMessage('') }
    catch (error) { setSendError(error instanceof Error ? error.message : 'Message could not be sent. Try again.') }
    finally { setSending(false) }
  }

  return (
    <>
      <aside className="lesson-bar" aria-label="Reading companion">
      <div className="lesson-dock" role="toolbar" aria-label="Lesson controls">
        <div className="dock-row dock-main-row">
        {!plan ? (
          <button className="dock-primary" disabled={planBusy} onClick={onBuild}>{planBusy ? 'Preparing outline…' : 'Build reading outline'}</button>
        ) : (
          <>
            <button aria-label="Previous part" disabled={checkpointIndex <= 0} onClick={() => onSelectCheckpoint(checkpointIndex - 1)}>Previous</button>
            <span className="dock-step" title={checkpoint?.title}>{checkpointIndex + 1}/{total} · {checkpoint?.title}</span>
            <button aria-label="Next part" disabled={checkpointIndex >= total - 1} onClick={() => onSelectCheckpoint(checkpointIndex + 1)}>Next</button>
            {isReadingPlan(plan) && (
              <button className="dock-primary" disabled={planBusy} onClick={onBuild}>{planBusy ? 'Preparing outline…' : 'Build reading outline'}</button>
            )}
          </>
        )}
        </div>
        <div className="dock-row dock-utility-row">
        {videoSegments.length > 0 && <button aria-expanded={videoOpen} aria-controls="lesson-video-transcript" onClick={() => { setTextOpen(false); setMapOpen(false); setVideoOpen(open => !open) }}>Video</button>}
        {plan && <button aria-expanded={mapOpen} aria-controls="lesson-knowledge-map" onClick={() => { setTextOpen(false); setVideoOpen(false); setMapOpen(open => !open) }}>Map</button>}
        {status === 'paused' && <button className="dock-primary" onClick={onResume}>Resume</button>}
        {!live && status !== 'paused' && <button className="dock-primary" onClick={onStart}>{status === 'error' ? 'Restart tutor' : 'Connect voice'}</button>}
        {live && <button className="dock-primary" onClick={onPause}>Pause</button>}
        {(live || status === 'paused') && <button aria-label="Stop" onClick={onStop}>■</button>}
        {showReturnToTutor && <button onClick={onReturnToTutor}>Return to tutor</button>}
        <span className="dock-sep" />
        <button aria-pressed={captions} title="Captions" onClick={() => setCaptions(c => !c)}>CC</button>
        <button aria-expanded={textOpen} aria-controls="lesson-text-chat" onClick={() => { setMapOpen(false); setVideoOpen(false); setTextOpen(open => !open) }}>Ask about this</button>
        </div>
      </div>

      {notice}
      {videoOpen && <section id="lesson-video-transcript" className="lesson-map lesson-video-transcript" aria-label="Video transcript timestamps">
        <header className="lesson-map-header">
          <div><strong>Video transcript</strong><span>{videoSegments.length} clips</span></div>
          <button aria-label="Close video transcript" onClick={() => setVideoOpen(false)}>×</button>
        </header>
        <ol className="lesson-video-segments">
          {videoSegments.map(segment => <li key={`${segment.pageNumber}-${segment.startSeconds}`}>
            <button onClick={() => { setVideoError(''); void onShowVideoSegment(segment.pageNumber).catch(reason => setVideoError(reason instanceof Error ? reason.message : 'Could not open this video moment.')) }}>
              <time>{mediaTime(segment.startSeconds)} to {mediaTime(segment.endSeconds)}</time>
              <span>{segment.text}</span>
            </button>
          </li>)}
        </ol>
        {videoError && <p className="lesson-video-error" role="alert">{videoError}</p>}
      </section>}

      {mapOpen && plan && <section id="lesson-knowledge-map" className="lesson-map" aria-label="Lesson knowledge map">
        <header className="lesson-map-header">
          <div><strong>Reading outline</strong><span>{checkpointIndex + 1} of {total}</span></div>
          <button aria-label="Close lesson map" onClick={() => setMapOpen(false)}>×</button>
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
            return <li key={`${index}-${session.title}`} className={current ? 'is-current' : index < checkpointIndex ? 'is-earlier' : ''}>
              <button className="lesson-map-step" aria-current={current ? 'step' : undefined} onClick={() => onSelectCheckpoint(index)}>
                <span className="lesson-map-step-head"><span className="lesson-map-number">{index + 1}</span><strong>{session.title}</strong><span className="lesson-map-state">{current ? 'Here' : index < checkpointIndex ? 'Earlier' : index === checkpointIndex + 1 ? 'Next' : ''}</span></span>
                <span className="lesson-map-concepts">{concepts.map(concept => <span className="lesson-map-node" key={concept.id}>{concept.name}</span>)}{fallbackConcepts.map(concept => <span className="lesson-map-node" key={concept}>{concept}</span>)}</span>
                {current && <span className="lesson-map-focus"><b>Look out for</b> {session.pageFocus || session.goal}</span>}
                {edges.length > 0 && <span className="lesson-map-links">{edges.map(edge => <span key={edge}>{edge}</span>)}</span>}
              </button>
            </li>
          })}
        </ol>
      </section>}

      {textOpen && <section id="lesson-text-chat" className="lesson-text-chat" aria-label="Text conversation with tutor">
        <ol className="lesson-text-history" role="log" aria-live="polite">
          {transcript.length ? transcript.map((line, index) => <li className={line.role === 'You' ? 'from-learner' : ''} key={`${index}-${line.text}`}><b>{line.role === 'You' ? 'You' : 'Tutor'}</b><p>{line.text}</p></li>) : null}
        </ol>
        {sendError && <p className="lesson-text-error" role="alert">{sendError}</p>}
        <div className="lesson-composer">
        <form className="lesson-text-form" onSubmit={sendMessage}>
          <label className="lesson-text-label" htmlFor="lesson-text-message">Question</label>
          <textarea id="lesson-text-message" value={message} onChange={event => setMessage(event.target.value)} placeholder="What does this passage mean?" rows={2} disabled={sending} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} />
          <button type="submit" disabled={!message.trim() || sending}>{sending ? 'Sending…' : 'Send'}</button>
        </form>
        </div>
      </section>}

      {live && (
        <button
          className={`talk-pill ${talking ? 'is-talking' : ''} ${status === 'speaking' ? 'tutor-speaking' : ''}`}
          aria-label="Hold to talk (or hold the Space bar)"
          onPointerDown={e => { e.preventDefault(); onTalkStart() }}
          onPointerUp={onTalkEnd}
          onPointerLeave={() => { if (talking && !spaceHeld.current) onTalkEnd() }}
        >
          <span className="talk-orb" aria-hidden="true">
            <i /><i /><i /><i /><i />
          </span>
          {talking
            ? <span className="talk-copy"><b>Listening…</b> release to send</span>
            : <span className="talk-copy"><span className="keycap">Space</span><span><b>Hold to talk</b>{status === 'speaking' ? ' · cuts in anytime' : ''}</span></span>}
        </button>
      )}

      {showWaiting ? (
        <div className="lesson-waiting" role="status" aria-live="polite">
          <span className="lesson-waiting-spinner" aria-hidden="true" />
          <span>{status === 'drawing' ? 'Working on the board…' : detail || 'Thinking…'}</span>
        </div>
      ) : status === 'error' && detail ? (
        // Start failures (e.g. a blocked microphone) must be visible even with captions off, or Start just looks like it reset.
        <div className="lesson-captions" role="alert">
          <p className="lesson-captions-detail">{detail}</p>
        </div>
      ) : captions && (last || detail) && (
        <div className="lesson-captions" role="log" aria-live="polite" aria-label="Tutor captions">
          {last ? <p>{captionTail(last.text)}</p> : <p className="lesson-captions-detail">{detail}</p>}
        </div>
      )}
      </aside>
    </>
  )
}
