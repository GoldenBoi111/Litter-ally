import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowBendDownLeft, ArrowLeft, CaretLeft, CaretRight, SplitHorizontal, Stop, X } from '@phosphor-icons/react'
import { Group, Panel, Separator } from 'react-resizable-panels'
import { Button } from './components/ui/button'
import { loadPaperBinary, type ImportedPaper } from './storage'
import { readPaperPage } from './paper-text.mjs'
import { segmentAtTime } from './reader-context.mjs'
import { ReadingThread } from './ReadingThread'
import type { WidgetData } from './lessonWidgets'
import type { CitationRef, ReadingAskIntent, ReadingDetourOrigin, ReadingPractice, TranscriptLine } from './readingMode'
import { PdfViewer } from './PdfViewer'

export type ReaderMoment = { sourceId: string; page: number; quote: string; seconds?: number; snapshot?: Blob; question?: string; widget?: WidgetData }
export type ReaderInlineAsk = ReaderMoment & { intent?: ReadingAskIntent; practicePrompt?: string; practiceOrigin?: { sourceId?: string; page?: number; sourcePages?: number[]; quote?: string }; isDetour?: boolean }
type Position = { page: number; seconds: number }

function savedPosition(id: string): Position {
  try { const saved = JSON.parse(localStorage.getItem(`reading-position:${id}`) || '{}'); return { page: Number.isInteger(saved.page) && saved.page > 0 ? saved.page : 1, seconds: Number.isFinite(saved.seconds) && saved.seconds >= 0 ? saved.seconds : 0 } } catch { return { page: 1, seconds: 0 } }
}

function useNarrowViewport(breakpoint = 960) {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth <= breakpoint)
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint}px)`)
    const update = () => setNarrow(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [breakpoint])
  return narrow
}

export function SourceReader({ source, transcript = [], detourOrigin = null, initialRestore = null, onDetourChange, onReturnFromDetour, onOpenSourcePage, onBack, onExplain, onAskInline, onPrefetchInline, onStopInline, onPrepareExplain }: {
  source: ImportedPaper
  transcript?: TranscriptLine[]
  detourOrigin?: ReadingDetourOrigin | null
  initialRestore?: { sourceId: string; page: number; quote?: string } | null
  onDetourChange?: (origin: ReadingDetourOrigin | null) => void
  onReturnFromDetour?: (origin: ReadingDetourOrigin) => void
  onOpenSourcePage?: (citation: CitationRef) => void
  onBack: () => void
  onExplain: (moment: ReaderMoment) => void
  onAskInline?: (ask: ReaderInlineAsk) => Promise<boolean | void> | void
  onPrefetchInline?: (ask: ReaderInlineAsk) => void
  onStopInline?: () => void
  onPrepareExplain?: () => void
}) {
  const [material, setMaterial] = useState(source)
  const [position, setPosition] = useState(() => initialRestore && initialRestore.sourceId === source.id ? { page: initialRestore.page, seconds: 0 } : savedPosition(source.id))
  const [url, setUrl] = useState('')
  const [poster, setPoster] = useState<string>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [quote, setQuote] = useState(() => initialRestore && initialRestore.sourceId === source.id ? (initialRestore.quote || '') : '')
  const [selectedPage, setSelectedPage] = useState<number | undefined>(() => initialRestore && initialRestore.sourceId === source.id && initialRestore.quote ? initialRestore.page : undefined)
  const [question, setQuestion] = useState('')
  const [capturing, setCapturing] = useState(false)
  const [inlineBusy, setInlineBusy] = useState(false)
  const [inlineError, setInlineError] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const content = useRef<HTMLElement>(null)
  const page = Math.min(Math.max(1, position.page), Math.max(1, source.pageCount))
  const visiblePage = useRef(page)
  visiblePage.current = page
  const media = source.sourceKind === 'video' || source.sourceKind === 'audio'
  const narrow = useNarrowViewport()

  useEffect(() => {
    let active = true, objectUrl = '', posterUrl = ''
    setLoading(true); setError('')
    loadPaperBinary(source.id).then(paper => {
      if (!active) return
      setMaterial(paper)
      if (paper.sourceFrames?.[0]) { posterUrl = URL.createObjectURL(paper.sourceFrames[0].data); setPoster(posterUrl) }
      if (paper.sourceData) { objectUrl = URL.createObjectURL(paper.sourceData); setUrl(objectUrl) }
      setLoading(false)
    }).catch(reason => { if (active) { setError(reason instanceof Error ? reason.message : 'Source could not open.'); setLoading(false) } })
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); if (posterUrl) URL.revokeObjectURL(posterUrl) }
  }, [source.id, retry])

  useEffect(() => {
    try { localStorage.setItem(`reading-position:${source.id}`, JSON.stringify(position)) } catch { /* Storage unavailable. */ }
  }, [source.id, position])

  useEffect(() => {
    const rememberSelection = () => {
      const selection = window.getSelection()
      if (selection && !selection.isCollapsed && selection.anchorNode && selection.focusNode && content.current?.contains(selection.anchorNode) && content.current.contains(selection.focusNode)) {
        setQuote(selection.toString().trim().slice(0, 1200))
        const pages = [selection.anchorNode, selection.focusNode].map(node => Number((node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('[data-pdf-page]')?.dataset.pdfPage) || visiblePage.current)
        setSelectedPage(Math.min(...pages))
        video.current?.pause(); audio.current?.pause()
      }
    }
    document.addEventListener('selectionchange', rememberSelection)
    return () => document.removeEventListener('selectionchange', rememberSelection)
  }, [])

  const text = readPaperPage(material.text, page, material.pageCount).replace(/^\[Page[^\n]*\]\n/, '')
  const selectPdfPassage = useCallback((selectedText: string, pageNo: number) => { setQuote(selectedText); setSelectedPage(pageNo) }, [])
  const scrollPdfPage = useCallback((pageNo: number) => setPosition(value => value.page === pageNo ? value : { ...value, page: pageNo }), [])

  const jumpToPage = (next: number, restoredQuote?: { quote: string; selectedPage?: number }) => {
    if (restoredQuote) {
      setQuote(restoredQuote.quote)
      setSelectedPage(restoredQuote.selectedPage)
    }
    const clamped = Math.min(Math.max(1, next), Math.max(1, source.pageCount))
    const locator = material.sourceSegments?.[clamped - 1]?.locator
    const seconds = media && locator?.kind === 'time-range' ? locator.startSeconds : position.seconds
    const player = video.current || audio.current
    if (media && player) player.currentTime = seconds
    setPosition({ page: clamped, seconds })
    content.current?.scrollTo({ top: 0 })
  }

  const goToPage = (next: number) => {
    setQuote(''); setSelectedPage(undefined); setQuestion(''); window.getSelection()?.removeAllRanges()
    jumpToPage(next)
  }

  const activePage = quote && selectedPage ? selectedPage : page
  const askInline = async (askedQuestion: string, intent: ReadingAskIntent = 'explain', opts?: { isDetour?: boolean; practicePrompt?: string; practiceOrigin?: { sourceId?: string; page?: number; sourcePages?: number[]; quote?: string } }): Promise<boolean> => {
    const clean = askedQuestion.trim()
    if (!clean || inlineBusy || !onAskInline) return false
    setInlineError('')
    setInlineBusy(true)
    const shouldStartDetour = Boolean(opts?.isDetour && !detourOrigin)
    if (shouldStartDetour) {
      onDetourChange?.({
        view: 'reader',
        sourceId: source.id,
        page: activePage,
        ...(quote ? { quote } : {}),
        label: quote ? `p. ${activePage} selection` : `p. ${activePage}`,
      })
    }
    try {
      const element = video.current || audio.current
      if (element) element.pause()
      const completed = await onAskInline({
        sourceId: source.id,
        page: opts?.practiceOrigin?.page ?? activePage,
        quote: opts?.practiceOrigin?.quote ?? quote,
        question: clean,
        ...(media ? { seconds: element?.currentTime ?? position.seconds } : {}),
        intent,
        practicePrompt: opts?.practicePrompt,
        practiceOrigin: opts?.practiceOrigin,
        isDetour: opts?.isDetour,
      })
      if (completed === false) {
        if (shouldStartDetour) onDetourChange?.(null)
        return false
      }
      if (intent === 'explain') setQuestion('')
      return true
    } catch (reason) {
      if (shouldStartDetour) onDetourChange?.(null)
      setInlineError(reason instanceof Error ? reason.message : 'Could not answer this question. Try again.')
      return false
    } finally {
      setInlineBusy(false)
    }
  }

  const explainWithQuestion = async (overrideQuestion?: string, widget?: WidgetData) => {
    if (capturing) return
    onPrepareExplain?.()
    setCapturing(true)
    try {
      let snapshot: Blob | undefined
      const element = video.current || audio.current
      if (element) {
        element.pause()
        if (element instanceof HTMLVideoElement && element.videoWidth) {
          const canvas = document.createElement('canvas')
          canvas.width = element.videoWidth; canvas.height = element.videoHeight
          canvas.getContext('2d')?.drawImage(element, 0, 0)
          snapshot = await new Promise<Blob | undefined>(resolve => canvas.toBlob(blob => resolve(blob || undefined), 'image/jpeg', 0.9))
        }
      }
      onExplain({ sourceId: source.id, page: activePage, quote, question: (overrideQuestion ?? question).trim() || undefined, ...(media ? { seconds: element?.currentTime ?? position.seconds } : {}), snapshot, ...(widget ? { widget } : {}) })
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not open this moment on the whiteboard.') }
    finally { setCapturing(false) }
  }

  const openBoard = (overrideQuestion?: string, widget?: WidgetData) => {
    void explainWithQuestion(overrideQuestion, widget)
  }

  const documentPane = (
    <article className="reader-document" ref={content}>
      {loading && <p className="reader-status-msg" role="status">Opening source…</p>}
      {error && (
        <p className="reader-error-msg" role="alert">
          <span>{error}</span>
          <Button size="sm" variant="outline" onClick={() => setRetry(value => value + 1)}>Try again</Button>
        </p>
      )}
      {!loading && media && url && (source.sourceKind === 'video'
        ? <video ref={video} controls src={url} poster={poster} onLoadedMetadata={event => { event.currentTarget.currentTime = position.seconds }} onTimeUpdate={event => { const seconds = event.currentTarget.currentTime; setPosition({ seconds, page: segmentAtTime(material.sourceSegments || [], seconds) }) }} />
        : <audio ref={audio} controls src={url} onLoadedMetadata={event => { event.currentTarget.currentTime = position.seconds }} onTimeUpdate={event => { const seconds = event.currentTarget.currentTime; setPosition({ seconds, page: segmentAtTime(material.sourceSegments || [], seconds) }) }} />)}
      {!loading && media && !url && <p className="reader-status-msg">The media file is unavailable. The saved transcript remains readable below.</p>}
      {!loading && material.pdfData && <PdfViewer data={material.pdfData} page={page} onError={setError} onSelect={selectPdfPassage} onPageChange={scrollPdfPage} />}
      {!loading && material.pdfData && quote && (
        <div className="reader-selected-strip">
          <Button size="sm" variant="outline" onClick={() => { const field = document.getElementById('reader-question'); field?.scrollIntoView({ block: 'center' }); field?.focus({ preventScroll: true }) }}>
            <ArrowBendDownLeft size={14} weight="bold" aria-hidden="true" />
            <span>Ask about selection</span>
          </Button>
        </div>
      )}
      {!loading && source.sourceKind === 'image' && url && <img className="reader-image" src={url} alt={source.title} />}
      {!loading && (material.pdfData ? (
        <details className="reader-transcription">
          <summary>Reading text</summary>
          <div className="reader-page-text">
            {text.split(/\n\s*\n/).filter(Boolean).map((paragraph, index) => (
              <div key={index} className="reading-paragraph" data-selected={quote === paragraph.slice(0, 1200)}>
                <p onClick={event => { const selection = window.getSelection(); if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode) && event.currentTarget.contains(selection.focusNode)) setQuote(selection.toString().trim().slice(0, 1200)); else { setQuote(paragraph.slice(0, 1200)); setSelectedPage(page) } }}>{paragraph}</p>
                <Button size="sm" variant="outline" aria-pressed={quote === paragraph.slice(0, 1200)} onClick={() => { setQuote(paragraph.slice(0, 1200)); setSelectedPage(page) }}>Select passage</Button>
              </div>
            ))}
          </div>
        </details>
      ) : (
        <div className="reader-sheet">
          {media && <h2>Transcript</h2>}
          <div className="reader-page-text"><p>{text}</p></div>
        </div>
      ))}

      {!material.pdfData && (
        <footer className="reader-pagination">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => goToPage(page - 1)}>
            <CaretLeft size={15} weight="bold" aria-hidden="true" />
            <span>Previous</span>
          </Button>
          <label>
            <span>{media ? 'Section' : 'Page'}</span>
            <input aria-label={media ? 'Transcript section' : 'Page number'} className="num" type="number" min={1} max={source.pageCount} value={page} onChange={event => { const number = Number(event.target.value); if (Number.isInteger(number) && number >= 1 && number <= source.pageCount) goToPage(number) }} />
            <span className="num">of {source.pageCount}</span>
          </label>
          <Button variant="outline" size="sm" disabled={page >= source.pageCount} onClick={() => goToPage(page + 1)}>
            <span>Next</span>
            <CaretRight size={15} weight="bold" aria-hidden="true" />
          </Button>
        </footer>
      )}
    </article>
  )

  const companionPane = (
    <aside className="reader-help" aria-label="Reading companion">
      <div className="reader-help-head">
        <h2>Marginalia</h2>
        <span className="num">p. {activePage}</span>
      </div>
      {quote && (
        <div className="reader-selection-card">
          <div className="reader-selection-head">
            <span>Attached passage (p. {activePage})</span>
            <button type="button" className="reader-clear-selection" onClick={() => { setQuote(''); setSelectedPage(undefined); window.getSelection()?.removeAllRanges() }} aria-label="Clear selection">
              <X size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
          <blockquote aria-label="Selected passage">{quote}</blockquote>
        </div>
      )}
      {onAskInline && (
        <ReadingThread
          transcript={transcript}
          busy={loading || inlineBusy}
          hasQuote={Boolean(quote)}
          currentSourceId={source.id}
          detourOrigin={detourOrigin}
          onReturnFromDetour={() => {
            if (!detourOrigin) return
            const origin = detourOrigin
            onDetourChange?.(null)
            if (origin.view === 'reader' && origin.sourceId === source.id) {
              jumpToPage(origin.page, { quote: origin.quote || '', selectedPage: origin.quote ? origin.page : undefined })
            } else {
              onReturnFromDetour?.(origin)
            }
          }}
          onAskIntent={(asked, intent, opts) => askInline(asked, intent, opts)}
          onPrefetchIntent={(asked, intent) => onPrefetchInline?.({ sourceId: source.id, page: activePage, quote, question: asked, intent })}
          onStopBusy={onStopInline}
          onCheckPractice={(practiceQuestion, attempt, practice?: ReadingPractice) => askInline(attempt, 'check_attempt', {
            practicePrompt: practiceQuestion,
            practiceOrigin: {
              sourceId: practice?.originSourceId || source.id,
              page: practice?.originPage ?? activePage,
              sourcePages: practice?.originSourcePages,
              quote: practice?.originQuote ?? quote,
            },
          })}
          onSelectCitation={cite => {
            if (!cite.sourceId || cite.sourceId === source.id) jumpToPage(cite.localPage)
            else onOpenSourcePage?.(cite)
          }}
          onOpenBoard={(boardQuestion, widget) => openBoard(boardQuestion, widget)}
          emptyHint="Choose a starter above or ask directly beside this passage."
        />
      )}
      {inlineError && <p className="lesson-text-error" role="alert">{inlineError}</p>}
      <div className="reader-composer">
        <label className="reader-question-label" htmlFor="reader-question">Question {quote ? `(p. ${activePage} selection)` : `(p. ${page})`}</label>
        <textarea
          id="reader-question"
          className="reader-question"
          value={question}
          onChange={event => setQuestion(event.target.value)}
          maxLength={500}
          rows={3}
          placeholder={quote ? 'Ask about this selection…' : 'Ask about this page, or pick a starter…'}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && onAskInline && question.trim()) {
              event.preventDefault()
              void askInline(question, 'explain')
            }
          }}
        />
        <div className="reader-help-actions">
          {onAskInline && (
            <Button variant="default" onClick={() => void askInline(question || `Explain ${quote ? 'this selection' : `page ${page}`} clearly.`, 'explain')} disabled={loading || inlineBusy}>
              {inlineBusy ? 'Answering…' : quote ? 'Ask about selection' : 'Ask beside passage'}
            </Button>
          )}
          {inlineBusy && onStopInline && (
            <Button type="button" variant="outline" onClick={onStopInline}>
              <Stop size={15} weight="fill" aria-hidden="true" />
              <span>Stop</span>
            </Button>
          )}
          <Button variant={onAskInline ? 'outline' : 'default'} onClick={() => void explainWithQuestion()} disabled={loading || capturing || inlineBusy}>
            <SplitHorizontal size={16} weight="duotone" aria-hidden="true" />
            <span>{capturing ? 'Opening…' : onAskInline ? 'Explain on whiteboard' : quote ? 'Explain selection' : 'Explain page'}</span>
          </Button>
        </div>
      </div>
    </aside>
  )

  return (
    <section className="source-reader">
      <header className="reader-toolbar">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft size={15} weight="bold" aria-hidden="true" />
          <span>Library</span>
        </Button>
        <h1>{source.title}</h1>
        <span className="reader-toolbar-meta num">p. {page} / {source.pageCount}</span>
      </header>
      {narrow ? (
        <div className="reader-layout-stack">
          {documentPane}
          {companionPane}
        </div>
      ) : (
        <Group orientation="horizontal" className="reader-split-group">
          <Panel defaultSize="66%" minSize="42%" className="reader-split-panel">
            {documentPane}
          </Panel>
          <Separator className="alm-split-separator" />
          <Panel defaultSize="34%" minSize="260px" maxSize="52%" className="reader-split-panel">
            {companionPane}
          </Panel>
        </Group>
      )}
    </section>
  )
}
