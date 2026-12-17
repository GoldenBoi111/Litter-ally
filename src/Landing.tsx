import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BookOpen, Graph, NotePencil } from '@phosphor-icons/react'
import gsap from 'gsap'
import { AnimatePresence, motion } from 'motion/react'
import { Wordmark } from './Logo'

type PreviewTab = 'jackets' | 'reader' | 'board'

const HEADLINE_WORDS = ['Study', 'notes', 'that', 'live', 'inside', 'the', 'document.']

const SAMPLE_DOCS = [
  {
    id: 'reading-list',
    title: 'Heat Transfer & Equilibrium',
    badge: 'PDF · 14 pages',
    frame: '#F68D84',
    chipBg: 'rgba(246, 141, 132, 0.16)',
    lines: 'Fourier’s law relates local flux to temperature gradients across adjacent layers until tea and spoon match.',
    extra: 'Steady state requires net flux entering any interior plane to equal flux leaving it.',
  },
  {
    id: 'lecture-notes',
    title: 'MIT 8.04 Radiation Modes',
    badge: 'Video · 11 sections',
    frame: '#6AC4E8',
    chipBg: 'rgba(106, 196, 232, 0.16)',
    lines: 'Cavity standing waves quantized across wall modes explain blackbody spectra without ultraviolet divergence.',
    extra: 'Includes paused chalkboard frames synced at 04:18 and 11:42.',
  },
  {
    id: 'legal-pad',
    title: 'Carnot Reversible Cycles',
    badge: 'Notes · 6 sections',
    frame: '#F5E78C',
    chipBg: 'rgba(245, 231, 140, 0.42)',
    lines: 'Any ideal engine spanning two thermal reservoirs hits the exact same efficiency ceiling regardless of working gas.',
    extra: 'Linked on pinboard: extends Fourier heat conduction notes.',
  },
] as const

export function Landing({ children, onSignIn }: { children: ReactNode; onSignIn?: () => void }) {
  const [tab, setTab] = useState<PreviewTab>('jackets')
  const rootRef = useRef<HTMLDivElement>(null)
  const windowRef = useRef<HTMLDivElement>(null)
  const stringPathRef = useRef<SVGPathElement>(null)
  const pinARef = useRef<SVGCircleElement>(null)
  const pinBRef = useRef<SVGCircleElement>(null)
  const tagRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const mm = gsap.matchMedia()
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const ctx = gsap.context(() => {
        gsap.from('.craft-word', {
          y: 28,
          opacity: 0,
          rotateX: -28,
          duration: 0.65,
          stagger: 0.045,
          ease: 'back.out(1.4)',
          clearProps: 'transform,opacity',
        })
        gsap.from('.craft-ls-sub', {
          y: 16,
          opacity: 0,
          duration: 0.55,
          delay: 0.18,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
        })
        gsap.from(windowRef.current, {
          y: 34,
          scale: 0.96,
          opacity: 0,
          duration: 0.72,
          delay: 0.15,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
        })
        gsap.from('#join .auth-card', {
          y: 26,
          opacity: 0,
          duration: 0.65,
          delay: 0.25,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
        })
        gsap.to('.craft-sky-drift', {
          xPercent: 4,
          y: 10,
          duration: 8,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
        })
      }, rootRef)
      return () => ctx.revert()
    })
    return () => mm.revert()
  }, [])

  // Live GSAP choreography inside interactive tabs (highlighter sweep & red-string pin animation)
  useEffect(() => {
    const mm = gsap.matchMedia()
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const ctx = gsap.context(() => {
        if (tab === 'jackets') {
          gsap.from('.craft-mini-card', {
            y: 18,
            scale: 0.95,
            opacity: 0,
            duration: 0.45,
            stagger: 0.07,
            ease: 'back.out(1.5)',
            clearProps: 'transform,opacity',
          })
        } else if (tab === 'reader') {
          gsap.from('.craft-mini-hl', {
            backgroundSize: '0% 100%',
            duration: 0.6,
            delay: 0.12,
            ease: 'power2.out',
          })
          gsap.from('.craft-mini-margin', {
            x: 16,
            opacity: 0,
            duration: 0.45,
            delay: 0.18,
            ease: 'power3.out',
            clearProps: 'transform,opacity',
          })
        } else if (tab === 'board' && stringPathRef.current) {
          const len = stringPathRef.current.getTotalLength()
          gsap.set(stringPathRef.current, { strokeDasharray: len, strokeDashoffset: len })
          const tl = gsap.timeline()
          tl.from([pinARef.current, pinBRef.current], {
            scale: 0,
            transformOrigin: 'center',
            duration: 0.25,
            stagger: 0.08,
            ease: 'back.out(2.5)',
          })
            .to(stringPathRef.current, {
              strokeDashoffset: 0,
              duration: 0.6,
              ease: 'power2.inOut',
            })
            .from(tagRef.current, {
              scale: 0.7,
              y: -6,
              opacity: 0,
              duration: 0.35,
              ease: 'back.out(2.2)',
              clearProps: 'transform,opacity',
            }, '-=0.18')
        }
      }, rootRef)
      return () => ctx.revert()
    })
    return () => mm.revert()
  }, [tab])

  function handleWindowMove(event: React.MouseEvent<HTMLDivElement>) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const el = windowRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const nx = (event.clientX - rect.left) / rect.width - 0.5
    const ny = (event.clientY - rect.top) / rect.height - 0.5
    gsap.to(el, {
      rotateY: nx * 4.5,
      rotateX: -ny * 4.5,
      transformPerspective: 1200,
      duration: 0.35,
      ease: 'power2.out',
      overwrite: 'auto',
    })
  }

  function handleWindowLeave() {
    const el = windowRef.current
    if (!el) return
    gsap.to(el, {
      rotateY: 0,
      rotateX: 0,
      duration: 0.6,
      ease: 'elastic.out(1, 0.55)',
      overwrite: 'auto',
    })
  }

  return (
    <div ref={rootRef} id="top" className="craft-ls">
      <div className="craft-sky-drift" aria-hidden="true" />
      <header className="craft-ls-header">
        <a href="#top" aria-label="Litter-ally home"><Wordmark /></a>
        {onSignIn && (
          <button
            type="button"
            className="craft-ls-signin"
            onClick={() => {
              onSignIn()
              document.getElementById('join')?.scrollIntoView({ behavior: 'smooth' })
            }}
          >
            Sign in
          </button>
        )}
      </header>

      <main className="craft-ls-main">
        <section>
          <h1 className="craft-ls-headline">
            {HEADLINE_WORDS.map((word, index) => (
              <span key={`${word}-${index}`} className="craft-word">{word}</span>
            ))}
          </h1>
          <p className="craft-ls-sub">
            Open PDFs, lectures, and articles as tactile sheets. Select a sentence to ask what it assumes, branch back to earlier pages, and tie related ideas with string.
          </p>

          <div
            ref={windowRef}
            className="craft-window"
            aria-label="Interactive workspace preview"
            onMouseMove={handleWindowMove}
            onMouseLeave={handleWindowLeave}
          >
            <aside className="craft-win-sidebar">
              <div className="craft-win-dots" aria-hidden="true">
                <span style={{ background: '#FF5F57' }} />
                <span style={{ background: '#FEBC2E' }} />
                <span style={{ background: '#28C840' }} />
              </div>
              <nav className="craft-win-nav" aria-label="Preview modes">
                <button type="button" className="craft-win-tab" aria-pressed={tab === 'jackets'} onClick={() => setTab('jackets')}>
                  <BookOpen size={15} weight="duotone" aria-hidden="true" />
                  <span>All Sources</span>
                </button>
                <button type="button" className="craft-win-tab" aria-pressed={tab === 'reader'} onClick={() => setTab('reader')}>
                  <NotePencil size={15} weight="duotone" aria-hidden="true" />
                  <span>Marginalia</span>
                </button>
                <button type="button" className="craft-win-tab" aria-pressed={tab === 'board'} onClick={() => setTab('board')}>
                  <Graph size={15} weight="duotone" aria-hidden="true" />
                  <span>Source Board</span>
                </button>
              </nav>
            </aside>

            <div className="craft-win-stage">
              <AnimatePresence mode="wait">
                {tab === 'jackets' && (
                  <motion.div
                    key="jackets"
                    className="craft-mini-jackets"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.14 }}
                  >
                    {SAMPLE_DOCS.map(doc => (
                      <motion.button
                        key={doc.id}
                        type="button"
                        className="craft-mini-card"
                        style={{ background: doc.frame }}
                        whileHover={{ y: -5, scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        transition={{ type: 'spring', stiffness: 420, damping: 24 }}
                        onClick={() => setTab('reader')}
                      >
                        <span className="craft-mini-card-inner" style={{ background: doc.id === 'legal-pad' ? '#FFFDF2' : '#FFFFFF' }}>
                          <strong>{doc.title}</strong>
                          <span className="craft-mini-pill" style={{ background: doc.chipBg }}>{doc.badge}</span>
                          <span className="craft-mini-lines"><span>{doc.lines}</span><span>{doc.extra}</span></span>
                        </span>
                      </motion.button>
                    ))}
                  </motion.div>
                )}

                {tab === 'reader' && (
                  <motion.div
                    key="reader"
                    className="craft-mini-reader"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.14 }}
                  >
                    <div className="craft-mini-page">
                      <strong style={{ display: 'block', marginBottom: 8, fontFamily: 'var(--font-display)' }}>On Heat Transfer &amp; Equilibrium</strong>
                      <p style={{ marginBottom: 8 }}>Local heat flux equals the negative product of conductivity and gradient.</p>
                      <p><span className="craft-mini-hl">A metal spoon in hot tea warms until net lattice transfer stops.</span></p>
                    </div>
                    <div className="craft-mini-margin">
                      <strong>Why does heat stop moving?</strong>
                      <span style={{ color: 'var(--color-ink-2)' }}>Equal kinetic energy across adjacent planes cancels net flow at equilibrium.</span>
                      <span className="page-cite-chip" style={{ alignSelf: 'flex-start' }}>p. 4 Lattice conduction</span>
                    </div>
                  </motion.div>
                )}

                {tab === 'board' && (
                  <motion.div
                    key="board"
                    className="craft-mini-pinboard"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.14 }}
                  >
                    <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 2 }} viewBox="0 0 520 330" preserveAspectRatio="none">
                      <path ref={stringPathRef} d="M 185 88 Q 252 175 325 118" fill="none" stroke="#E4473A" strokeWidth="2.6" strokeLinecap="round" />
                      <circle ref={pinARef} cx="185" cy="88" r="5" fill="#E4473A" />
                      <circle ref={pinBRef} cx="325" cy="118" r="5" fill="#E4473A" />
                    </svg>
                    <motion.div
                      drag
                      dragConstraints={{ left: -12, right: 32, top: -12, bottom: 32 }}
                      dragElastic={0.25}
                      whileHover={{ scale: 1.03 }}
                      whileDrag={{ scale: 1.05, boxShadow: '0 16px 32px rgba(15,23,42,0.16)' }}
                      className="craft-mini-card"
                      style={{ position: 'absolute', left: '5%', top: 44, width: '34%', height: 150, background: '#F68D84', cursor: 'grab', zIndex: 1 }}
                    >
                      <div className="craft-mini-card-inner">
                        <strong>Fourier Conduction</strong>
                        <span className="craft-mini-pill" style={{ background: 'rgba(246,141,132,.16)' }}>Drag card</span>
                      </div>
                    </motion.div>
                    <div ref={tagRef} className="alm-tag" data-stock="kraft" style={{ position: 'absolute', left: '49%', top: 146, transform: 'translateX(-50%)', zIndex: 3 }}>extends</div>
                    <motion.div
                      drag
                      dragConstraints={{ left: -32, right: 12, top: -22, bottom: 22 }}
                      dragElastic={0.25}
                      whileHover={{ scale: 1.03 }}
                      whileDrag={{ scale: 1.05, boxShadow: '0 16px 32px rgba(15,23,42,0.16)' }}
                      className="craft-mini-card"
                      style={{ position: 'absolute', right: '5%', top: 76, width: '34%', height: 150, background: '#7EC197', cursor: 'grab', zIndex: 1 }}
                    >
                      <div className="craft-mini-card-inner">
                        <strong>Carnot Cycles</strong>
                        <span className="craft-mini-pill" style={{ background: 'rgba(126,193,151,.18)' }}>Drag card</span>
                      </div>
                    </motion.div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </section>

        <aside id="join">{children}</aside>
      </main>

      <div className="craft-punch-strip" aria-hidden="true" />
    </div>
  )
}
