import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from './components/ui/button'
import { loadPaperBinary, type ImportedPaper } from './storage'
import { readPaperPage } from './paper-text.mjs'
import { segmentAtTime } from './reader-context.mjs'

import { PdfViewer } from './PdfViewer'
export type ReaderMoment = { sourceId: string; page: number; quote: string; seconds?: number; snapshot?: Blob; question?: string }
type Position = { page: number; seconds: number }

function savedPosition(id: string): Position {
  try { const saved = JSON.parse(localStorage.getItem(`reading-position:${id}`) || '{}'); return { page: Number.isInteger(saved.page) && saved.page > 0 ? saved.page : 1, seconds: Number.isFinite(saved.seconds) && saved.seconds >= 0 ? saved.seconds : 0 } } catch { return { page: 1, seconds: 0 } }
}

export function SourceReader({ source, onBack, onExplain, onPrepareExplain }: { source: ImportedPaper; onBack: () => void; onExplain: (moment: ReaderMoment) => void; onPrepareExplain?: () => void }) {
  const [material, setMaterial] = useState(source)
  const [position, setPosition] = useState(() => savedPosition(source.id))
  const [url, setUrl] = useState('')
  const [poster, setPoster] = useState<string>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [quote, setQuote] = useState('')
  const [selectedPage, setSelectedPage] = useState<number>()
  const [question, setQuestion] = useState('')
  const [capturing, setCapturing] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const content = useRef<HTMLElement>(null)
  const page = Math.min(Math.max(1, position.page), Math.max(1, source.pageCount))
  const visiblePage = useRef(page)
  visiblePage.current = page
  const media = source.sourceKind === 'video' || source.sourceKind === 'audio'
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
  useEffect(() => { try { localStorage.setItem(`reading-position:${source.id}`, JSON.stringify(position)) } catch { /* The reader still works when storage is unavailable. */ } }, [source.id, position])
  useEffect(() => {
    const rememberSelection = () => {
      const selection = window.getSelection()
      if (selection && !selection.isCollapsed && selection.anchorNode && selection.focusNode && content.current?.contains(selection.anchorNode) && content.current.contains(selection.focusNode)) {
        setQuote(selection.toString().trim().slice(0, 1200));
        const pages = [selection.anchorNode, selection.focusNode].map(node => Number((node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('[data-pdf-page]')?.dataset.pdfPage) || visiblePage.current)
        setSelectedPage(Math.min(...pages))
        video.current?.pause(); audio.current?.pause()
      }
    }
    document.addEventListener('selectionchange', rememberSelection)
    return () => document.removeEventListener('selectionchange', rememberSelection)
  }, [])
  const text = readPaperPage(material.text, page, material.pageCount).replace(/^\[Page[^\n]*\]\n/, '')
  const selectPdfPassage = useCallback((text: string, page: number) => { setQuote(text); setSelectedPage(page) }, [])
  const scrollPdfPage = useCallback((page: number) => setPosition(value => value.page === page ? value : { ...value, page }), [])
  const explain = async () => {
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
      onExplain({ sourceId: source.id, page: quote && selectedPage ? selectedPage : page, quote, question: question.trim() || undefined, ...(media ? { seconds: element?.currentTime ?? position.seconds } : {}), snapshot })
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not open this moment on the whiteboard.') }
    finally { setCapturing(false) }
  }
  const goToPage = (next: number) => {
    setQuote(''); setQuestion(''); window.getSelection()?.removeAllRanges()
    const locator = material.sourceSegments?.[next - 1]?.locator
    const seconds = media && locator?.kind === 'time-range' ? locator.startSeconds : position.seconds
    const player = video.current || audio.current
    if (media && player) player.currentTime = seconds
    setPosition({ page: next, seconds })
    content.current?.closest('.source-reader')?.scrollTo({ top: 0 })
  }
  return <section className="source-reader">
    <header className="reader-toolbar"><Button variant="ghost" onClick={onBack}>Bookcase</Button><h1>{source.title}</h1></header>
    <div className="reader-layout"><article className="reader-document" ref={content}>
      {loading && <p role="status">Opening your source…</p>}
      {error && <p role="alert">{error} <Button size="sm" onClick={() => setRetry(value => value + 1)}>Try again</Button></p>}
      {!loading && media && url && (source.sourceKind === 'video' ? <video ref={video} controls src={url} poster={poster} onLoadedMetadata={event => { event.currentTarget.currentTime = position.seconds }} onTimeUpdate={event => { const seconds = event.currentTarget.currentTime; setPosition({ seconds, page: segmentAtTime(material.sourceSegments || [], seconds) }) }} /> : <audio ref={audio} controls src={url} onLoadedMetadata={event => { event.currentTarget.currentTime = position.seconds }} onTimeUpdate={event => { const seconds = event.currentTarget.currentTime; setPosition({ seconds, page: segmentAtTime(material.sourceSegments || [], seconds) }) }} />)}
      {!loading && media && !url && <p>The recording is unavailable. You can still read its saved transcript below.</p>}
      {!loading && material.pdfData && <PdfViewer data={material.pdfData} page={page} onError={setError} onSelect={selectPdfPassage} onPageChange={scrollPdfPage} />}
      {!loading && material.pdfData && quote && <div className="reader-selected-strip"><Button size="sm" variant="outline" onClick={() => { const field = document.getElementById('reader-question'); field?.scrollIntoView({ block: 'center' }); field?.focus({ preventScroll: true }) }}>Ask</Button></div>}
      {!loading && source.sourceKind === 'image' && url && <img className="reader-image" src={url} alt={source.title} />}
      {!loading && (material.pdfData ? <details className="reader-transcription"><summary>Reading text</summary><div className="reader-page-text">{text.split(/\n\s*\n/).filter(Boolean).map((paragraph, index) => <div key={index} className="reading-paragraph" data-selected={quote === paragraph.slice(0, 1200)}><p onClick={event => { const selection = window.getSelection(); if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode) && event.currentTarget.contains(selection.focusNode)) setQuote(selection.toString().trim().slice(0, 1200)); else { setQuote(paragraph.slice(0, 1200)); setSelectedPage(page) } }}>{paragraph}</p><Button size="sm" variant="outline" aria-pressed={quote === paragraph.slice(0, 1200)} onClick={() => { setQuote(paragraph.slice(0, 1200)); setSelectedPage(page) }}>Select passage</Button></div>)}</div></details> : <div className="reader-page-text">{media && <h2>Transcript</h2>}<p>{text}</p></div>)}
    </article><aside className="reader-help">{quote && <><blockquote aria-label="Selected passage">{quote}</blockquote><Button size="sm" variant="ghost" onClick={() => { setQuote(''); setSelectedPage(undefined); window.getSelection()?.removeAllRanges() }}>Clear selection</Button></>}<label className="reader-question-label" htmlFor="reader-question">Question</label><textarea id="reader-question" className="reader-question" value={question} onChange={event => setQuestion(event.target.value)} maxLength={500} rows={3} placeholder="Ask about this passage" /><Button onClick={() => void explain()} disabled={loading || capturing}>{capturing ? 'Opening...' : quote ? 'Explain selection' : 'Explain page'}</Button></aside></div>

    {!material.pdfData && <footer className="reader-pagination"><Button variant="outline" disabled={page <= 1} onClick={() => goToPage(page - 1)}>Previous</Button><label>{media ? 'Transcript section' : 'Page'} <input aria-label={media ? 'Transcript section' : 'Page number'} type="number" min={1} max={source.pageCount} value={page} onChange={event => { const number = Number(event.target.value); if (Number.isInteger(number) && number >= 1 && number <= source.pageCount) { goToPage(number) } }} /> of {source.pageCount}</label><Button variant="outline" disabled={page >= source.pageCount} onClick={() => goToPage(page + 1)}>Next</Button></footer>}
  </section>
}
