import { useEffect, useRef, useState } from 'react'
import { MagnifyingGlassMinus, MagnifyingGlassPlus } from '@phosphor-icons/react'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url'
import { Button } from './components/ui/button'
import { pdfParagraphs } from './pdfSelection.mjs'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

function PdfPageContent({ document, page, width, zoom, onError, onSelect, onRatio }: { document: pdfjs.PDFDocumentProxy; page: number; width: number; zoom: number; onError: (message: string) => void; onSelect: (text: string, page: number) => void; onRatio: (ratio: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const textContainer = useRef<HTMLDivElement>(null)
  const [loading, setLoading] = useState(true)
  const [hasText, setHasText] = useState(true)
  const [size, setSize] = useState({ width, height: width * 1.3 })
  useEffect(() => {
    if (!canvas.current || !textContainer.current) return
    let active = true
    let render: pdfjs.RenderTask | undefined
    let textLayer: pdfjs.TextLayer | undefined
    const host = textContainer.current
    host.replaceChildren()
    setLoading(true)
    void (async () => {
      const pdfPage = await document.getPage(page)
      if (!active || !canvas.current) return
      const original = pdfPage.getViewport({ scale: 1 })
      onRatio(original.height / original.width)
      const viewport = pdfPage.getViewport({ scale: Math.max(0.1, width / original.width) * zoom })
      setSize({ width: viewport.width, height: viewport.height })
      const element = canvas.current
      const density = Math.min(window.devicePixelRatio || 1, 2)
      element.width = Math.ceil(viewport.width * density)
      element.height = Math.ceil(viewport.height * density)
      element.style.width = `${viewport.width}px`
      element.style.height = `${viewport.height}px`
      const context = element.getContext('2d')
      if (!context) throw new Error('This browser could not render the PDF page.')
      render = pdfPage.render({ canvas: element, canvasContext: context, viewport, transform: [density, 0, 0, density, 0, 0] })
      const content = await pdfPage.getTextContent()
      if (!active) return
      host.style.setProperty('--total-scale-factor', String(viewport.scale * pdfPage.userUnit))
      textLayer = new pdfjs.TextLayer({ textContentSource: content, container: host, viewport })
      await Promise.all([render.promise, textLayer.render()])
      if (!active) return
      const items = content.items.filter((item): item is Extract<(typeof content.items)[number], { str: string }> => 'str' in item)
      const groups = pdfParagraphs(items)
      setHasText(groups.length > 0)
      const spans = textLayer.textDivs
      for (const group of groups) {
        const nodes = group.indices.map(index => spans[index]).filter(span => span?.isConnected && span.textContent)
        if (!nodes.length) continue
        const select = () => {
          const selection = window.getSelection()
          const range = window.document.createRange()
          range.setStartBefore(nodes[0]); range.setEndAfter(nodes[nodes.length - 1])
          selection?.removeAllRanges(); selection?.addRange(range)
          onSelect(group.text.slice(0, 1200), page)
        }
        nodes[0].tabIndex = 0
        nodes[0].setAttribute('role', 'button')
        nodes[0].setAttribute('aria-label', `Select passage: ${group.text.slice(0, 100)}`)
        nodes[0].onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select() } }
        for (const node of nodes) node.onclick = () => {
          const selected = window.getSelection()
          if (selected && !selected.isCollapsed && host.closest('.pdf-stage')?.contains(selected.anchorNode) && host.closest('.pdf-stage')?.contains(selected.focusNode)) {
            const pages = [selected.anchorNode, selected.focusNode].map(node => Number((node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('[data-pdf-page]')?.dataset.pdfPage) || page)
            onSelect(selected.toString().trim().slice(0, 1200), Math.min(...pages))
          }
          else select()
        }
      }
      setLoading(false)
    })().catch(error => { if (active) { onError(error instanceof Error ? error.message : 'Page could not load.'); setLoading(false) } })
    return () => { active = false; render?.cancel(); textLayer?.cancel(); host.replaceChildren() }
  }, [document, page, width, zoom, onError, onSelect, onRatio])
  return <div className="pdf-page" aria-busy={loading} style={{ width: size.width, height: size.height }}>
    {loading && <span className="pdf-loading" role="status">Loading page {page}…</span>}
    <canvas ref={canvas} aria-label={`PDF page ${page}`} /><div ref={textContainer} className="pdf-text-layer" aria-label={`Selectable text on page ${page}`} onPointerDown={event => { if (event.button === 0 && !event.shiftKey) window.getSelection()?.removeAllRanges() }} />
    {!loading && !hasText && <p className="pdf-selection-hint">Select a passage from Reading text below.</p>}
  </div>
}

function PdfSheet({ document, page, width, zoom, ratio, root, onError, onSelect }: { document: pdfjs.PDFDocumentProxy; page: number; width: number; zoom: number; ratio: number; root: HTMLDivElement | null; onError: (message: string) => void; onSelect: (text: string, page: number) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [pageRatio, setPageRatio] = useState(ratio)
  useEffect(() => {
    if (!root || !host.current) return
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { root, rootMargin: '100% 0px' })
    observer.observe(host.current)
    return () => observer.disconnect()
  }, [root])
  return <div className="pdf-sheet" ref={host} data-pdf-page={page} style={{ minHeight: width * zoom * pageRatio }}>
    {near ? <PdfPageContent document={document} page={page} width={width} zoom={zoom} onError={onError} onSelect={onSelect} onRatio={setPageRatio} /> : null}
  </div>
}

export function PdfViewer({ data, page, onPageChange, onError, onSelect }: { data: Blob; page: number; onPageChange: (page: number) => void; onError: (message: string) => void; onSelect: (text: string, page: number) => void }) {
  const [document, setDocument] = useState<pdfjs.PDFDocumentProxy>()
  const [zoom, setZoom] = useState(1)
  const [width, setWidth] = useState(0)
  const [ratio, setRatio] = useState(1.3)
  const [error, setError] = useState('')
  const stage = useRef<HTMLDivElement>(null)
  const initialPage = useRef(page)
  const restored = useRef(false)
  const lastPage = useRef(page)
  useEffect(() => {
    let active = true
    let task: pdfjs.PDFDocumentLoadingTask | undefined
    restored.current = false
    setDocument(undefined)
    setError('')
    void data.arrayBuffer().then(async bytes => {
      if (!active) return
      task = pdfjs.getDocument({ data: new Uint8Array(bytes) })
      const pdf = await task.promise
      const first = await pdf.getPage(1)
      const size = first.getViewport({ scale: 1 })
      if (active) { setRatio(size.height / size.width); setDocument(pdf) }
    }).catch(reason => { if (active) { const message = reason instanceof Error ? reason.message : 'This PDF could not open.'; setError(message); onError(message) } })
    return () => { active = false; void task?.destroy() }
  }, [data, onError])
  useEffect(() => {
    const host = stage.current
    if (!host) return
    const resize = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    resize.observe(host)
    return () => resize.disconnect()
  }, [])
  useEffect(() => {
    if (!document || !width || !stage.current || restored.current) return
    const host = stage.current
    const frame = requestAnimationFrame(() => {
      const saved = host.querySelector<HTMLElement>(`[data-pdf-page="${Math.min(initialPage.current, document.numPages)}"]`)
      if (saved) host.scrollTop = saved.offsetTop - 16
      restored.current = true
    })
    return () => cancelAnimationFrame(frame)
  }, [document, width])
  useEffect(() => {
    if (!document || !width || !stage.current || !restored.current || page === lastPage.current) return
    const host = stage.current
    const target = host.querySelector<HTMLElement>(`[data-pdf-page="${Math.min(page, document.numPages)}"]`)
    if (target) {
      lastPage.current = page
      host.scrollTop = target.offsetTop - 16
    }
  }, [document, width, page])
  useEffect(() => {
    const host = stage.current
    if (!host || !document) return
    let frame = 0
    const update = () => {
      frame = 0
      const point = host.scrollTop + host.clientHeight * 0.35
      const sheets = [...host.querySelectorAll<HTMLElement>('[data-pdf-page]')]
      const current = sheets.find(sheet => sheet.offsetTop + sheet.offsetHeight > point) || sheets.at(-1)
      const number = Number(current?.dataset.pdfPage)
      if (number && number !== lastPage.current) { lastPage.current = number; onPageChange(number) }
    }
    const scroll = () => { if (!frame) frame = requestAnimationFrame(update) }
    host.addEventListener('scroll', scroll, { passive: true })
    return () => { host.removeEventListener('scroll', scroll); cancelAnimationFrame(frame) }
  }, [document, onPageChange])
  return <section className="pdf-viewer" aria-label="PDF viewer">
    <div className="pdf-viewer-tools" role="toolbar" aria-label="PDF controls">
      <span className="num">Page {page}{document ? ` of ${document.numPages}` : ''}</span>
      <div className="pdf-zoom-group">
        <Button size="icon-sm" variant="ghost" aria-label="Zoom out" disabled={zoom <= 0.75} onClick={() => setZoom(value => Math.max(0.75, value - 0.25))}>
          <MagnifyingGlassMinus size={16} weight="regular" aria-hidden="true" />
        </Button>
        <output className="num" aria-label="Zoom level">{Math.round(zoom * 100)}%</output>
        <Button size="icon-sm" variant="ghost" aria-label="Zoom in" disabled={zoom >= 3} onClick={() => setZoom(value => Math.min(3, value + 0.25))}>
          <MagnifyingGlassPlus size={16} weight="regular" aria-hidden="true" />
        </Button>
        <Button size="sm" variant="outline" onClick={() => setZoom(1)}>Fit width</Button>
      </div>
    </div>
    <div className="pdf-stage" ref={stage} tabIndex={0} role="region" aria-label="PDF pages" aria-busy={!document && !error}>
      {!document && <p className="pdf-loading" role={error ? 'alert' : 'status'}>{error || 'Opening PDF…'}</p>}
      {document && width > 0 && Array.from({ length: document.numPages }, (_, index) => <PdfSheet key={index + 1} document={document} page={index + 1} width={width} zoom={zoom} ratio={ratio} root={stage.current} onError={onError} onSelect={onSelect} />)}
    </div>
  </section>
}
