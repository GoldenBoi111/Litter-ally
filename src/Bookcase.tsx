import { useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  Code,
  FileText,
  FilmStrip,
  GlobeSimple,
  Headphones,
  Image as ImageIcon,
  ListBullets,
  Plus,
  PresentationChart,
  SquaresFour,
  Table,
} from '@phosphor-icons/react'
import gsap from 'gsap'
import { motion } from 'motion/react'
import { Button } from './components/ui/button'
import { jacketForId } from './jacketPalette'
import type { ImportedPaper } from './storage'

function SourceKindIcon({ kind }: { kind?: ImportedPaper['sourceKind'] }) {
  const props = { size: 15, weight: 'duotone' as const, 'aria-hidden': true as const }
  switch (kind) {
    case 'video': return <FilmStrip {...props} />
    case 'audio': return <Headphones {...props} />
    case 'web': return <GlobeSimple {...props} />
    case 'image': return <ImageIcon {...props} />
    case 'slides': return <PresentationChart {...props} />
    case 'spreadsheet': return <Table {...props} />
    case 'code': return <Code {...props} />
    case 'markdown':
    case 'text': return <FileText {...props} />
    default: return <BookOpen {...props} />
  }
}

function sourceKindLabel(kind?: ImportedPaper['sourceKind']) {
  switch (kind) {
    case 'video': return 'Video'
    case 'audio': return 'Audio'
    case 'web': return 'Article'
    case 'image': return 'Image'
    case 'slides': return 'Slides'
    case 'spreadsheet': return 'Table'
    case 'code': return 'Code'
    case 'markdown':
    case 'text': return 'Notes'
    case 'topic': return 'Topic'
    default: return 'PDF'
  }
}

function sourceExtent(source: ImportedPaper) {
  if (source.sourceKind === 'topic') return 'Topic inquiry'
  if (source.sourceKind === 'video' || source.sourceKind === 'audio' || (source.sourceKind && source.sourceKind !== 'pdf')) {
    return `${source.pageCount} ${source.pageCount === 1 ? 'section' : 'sections'}`
  }
  return `${source.pageCount} ${source.pageCount === 1 ? 'page' : 'pages'}`
}

function documentParagraphs(source: ImportedPaper) {
  const clean = (source.text || '').replace(/\[Page \d+ of \d+\]\s*/gi, '\n')
  const parts = clean.split(/\n+/).map(line => line.trim()).filter(Boolean)
  if (parts.length) return parts.slice(0, 3)
  return ['Open this folio to inspect its pages alongside Marginalia and sketch on the shared whiteboard.']
}

export function Bookcase({ sources, onOpen, onAdd, title = 'All sources' }: { sources: ImportedPaper[]; onOpen: (id: string) => void; onAdd: () => void; title?: string }) {
  const [layout, setLayout] = useState<'grid' | 'list'>('grid')
  const gridRef = useRef<HTMLUListElement>(null)

  useEffect(() => {
    if (layout !== 'grid' || !sources.length) return
    const mm = gsap.matchMedia()
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const ctx = gsap.context(() => {
        gsap.from('.craft-jacket-card', {
          y: 26,
          scale: 0.94,
          opacity: 0,
          rotation: (index: number) => (index % 2 === 0 ? -1.4 : 1.4),
          duration: 0.5,
          stagger: 0.05,
          ease: 'back.out(1.4)',
          clearProps: 'transform,opacity',
        })
      }, gridRef)
      return () => ctx.revert()
    })
    return () => mm.revert()
  }, [layout, sources.length])

  function tiltCard(event: React.MouseEvent<HTMLButtonElement>) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const card = event.currentTarget
    const rect = card.getBoundingClientRect()
    const x = (event.clientX - rect.left) / rect.width
    const y = (event.clientY - rect.top) / rect.height
    card.style.setProperty('--sheen-x', `${Math.round(x * 100)}%`)
    card.style.setProperty('--sheen-y', `${Math.round(y * 100)}%`)
    gsap.to(card, {
      rotateY: (x - 0.5) * 9,
      rotateX: -(y - 0.5) * 9,
      y: -5,
      transformPerspective: 900,
      duration: 0.25,
      ease: 'power2.out',
      overwrite: 'auto',
    })
  }

  function resetCard(event: React.MouseEvent<HTMLButtonElement>) {
    gsap.to(event.currentTarget, {
      rotateY: 0,
      rotateX: 0,
      y: 0,
      duration: 0.55,
      ease: 'elastic.out(1, 0.55)',
      overwrite: 'auto',
    })
  }

  return (
    <section className="bookcase" aria-label={title}>
      <header className="bookcase-heading">
        <div className="bookcase-title-group">
          <h1>{title}</h1>
          <span className="alm-count num">{sources.length}</span>
        </div>

        <div className="bookcase-controls">
          <div className="craft-segmented" role="group" aria-label="Layout view">
            <button
              type="button"
              className="craft-seg-btn"
              aria-pressed={layout === 'grid'}
              aria-label="Document jacket grid"
              onClick={() => setLayout('grid')}
            >
              {layout === 'grid' && <motion.span layoutId="craft-seg-bg" className="craft-seg-pill" transition={{ type: 'spring', stiffness: 460, damping: 32 }} />}
              <SquaresFour size={16} weight="bold" aria-hidden="true" style={{ position: 'relative', zIndex: 1 }} />
            </button>
            <button
              type="button"
              className="craft-seg-btn"
              aria-pressed={layout === 'list'}
              aria-label="Compact list"
              onClick={() => setLayout('list')}
            >
              {layout === 'list' && <motion.span layoutId="craft-seg-bg" className="craft-seg-pill" transition={{ type: 'spring', stiffness: 460, damping: 32 }} />}
              <ListBullets size={16} weight="bold" aria-hidden="true" style={{ position: 'relative', zIndex: 1 }} />
            </button>
          </div>
          <Button onClick={onAdd} className="craft-add-btn">
            <Plus size={15} weight="bold" aria-hidden="true" />
            <span>Add source</span>
          </Button>
        </div>
      </header>

      {sources.length ? (
        layout === 'grid' ? (
          <ul ref={gridRef} className="craft-masonry" aria-label="Indexed source cards">
            {sources.map(source => {
              const jacket = jacketForId(source.id)
              const paragraphs = documentParagraphs(source)
              return (
                <li key={source.id}>
                  <button
                    type="button"
                    className="craft-jacket-card folio-card"
                    style={{ background: jacket.frame }}
                    onMouseMove={tiltCard}
                    onMouseLeave={resetCard}
                    onClick={() => onOpen(source.id)}
                    aria-label={`Open ${source.title}`}
                    title={source.title}
                  >
                    <span className="craft-jacket-inner" style={{ background: jacket.tint }}>
                      <strong className="craft-card-title">{source.title}</strong>
                      <span className="craft-nested-row" style={{ background: jacket.chipBg }}>
                        <span className="folio-kind">
                          <SourceKindIcon kind={source.sourceKind} />
                          <span>{sourceKindLabel(source.sourceKind)}</span>
                        </span>
                        <span className="num">{sourceExtent(source)}</span>
                      </span>
                      <span className="craft-card-preview">
                        {paragraphs.map((line, i) => (
                          <span key={i} className="craft-card-para">{line}</span>
                        ))}
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <motion.ul
            className="folio-ledger"
            aria-label="Indexed source list"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
          >
            {sources.map((source, index) => {
              const jacket = jacketForId(source.id)
              return (
                <li key={source.id}>
                  <button
                    type="button"
                    className="ledger-row folio-card"
                    onClick={() => onOpen(source.id)}
                    aria-label={`Open ${source.title}`}
                  >
                    <span className="craft-swatch-dot" style={{ background: jacket.frame }} aria-hidden="true" />
                    <span className="ledger-row-main">
                      <strong className="ledger-row-title">{source.title}</strong>
                      <span className="ledger-row-sub">
                        <span className="folio-kind">
                          <SourceKindIcon kind={source.sourceKind} />
                          <span>{sourceKindLabel(source.sourceKind)}</span>
                        </span>
                        <span className="num">{sourceExtent(source)}</span>
                      </span>
                    </span>
                    <span className="folio-index num">{String(index + 1).padStart(2, '0')}</span>
                  </button>
                </li>
              )
            })}
          </motion.ul>
        )
      ) : (
        <div className="bookcase-empty">
          <p>Drop a PDF, article URL, video lecture, or question to create your first folio sheet.</p>
          <Button onClick={onAdd}>
            <Plus size={15} weight="bold" aria-hidden="true" />
            <span>Add first source</span>
          </Button>
        </div>
      )}
    </section>
  )
}
