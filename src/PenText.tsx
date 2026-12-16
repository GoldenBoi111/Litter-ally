import { useEffect, useState } from 'react'
import { HTMLContainer, Rectangle2d, TextShapeUtil, toRichText, type TLGeometryOpts, type TLTextShape, type SvgExportContext } from 'tldraw'
import { generatePenInk, readPenInk, type PenInk } from './pengpt'

const inkColors: Record<string, string> = { black: '#1f1d1a', grey: '#57534e', 'light-violet': '#a78bfa', violet: '#6d28d9', blue: '#1d4ed8', 'light-blue': '#38bdf8', yellow: '#b45309', orange: '#c2410c', green: '#15803d', 'light-green': '#4ade80', red: '#b91c1c', 'light-red': '#f87171', white: '#ffffff' }

function smoothPath(points: number[][]) {
  const [x0, y0] = points[0]
  const hasSpan = points.some((p, i) => i > 0 && (Math.abs(p[0] - x0) > 1e-4 || Math.abs(p[1] - y0) > 1e-4))
  if (!hasSpan) return `M${x0.toFixed(4)} ${y0.toFixed(4)}L${(x0 + 0.0005).toFixed(4)} ${y0.toFixed(4)}`
  if (points.length < 3) return `M${points.map(p => `${p[0].toFixed(4)} ${p[1].toFixed(4)}`).join('L')}`
  let d = `M${x0.toFixed(4)} ${y0.toFixed(4)}`
  for (let i = 1; i < points.length - 1; i++) {
    const mx = ((points[i][0] + points[i + 1][0]) / 2).toFixed(4)
    const my = ((points[i][1] + points[i + 1][1]) / 2).toFixed(4)
    d += `Q${points[i][0].toFixed(4)} ${points[i][1].toFixed(4)} ${mx} ${my}`
  }
  const last = points[points.length - 1]
  return `${d}L${last[0].toFixed(4)} ${last[1].toFixed(4)}`
}

function Ink({ ink, width, height, progress, color }: { ink: PenInk; width: number; height: number; progress: number; color: string }) {
  const total = ink.paths.reduce((sum, path) => sum + path.length, 0)
  let remaining = Math.ceil(total * progress)
  return <svg width={width} height={height} viewBox={`-0.03 -0.03 ${ink.width + 0.06} ${ink.height + 0.06}`} preserveAspectRatio="xMinYMid meet" style={{ overflow: 'visible' }} aria-hidden="true">
    {ink.paths.map((path, i) => {
      const shown = path.slice(0, Math.max(0, remaining)); remaining -= path.length
      return shown.length ? <path key={i} d={smoothPath(shown)} fill="none" stroke={color} strokeWidth={0.021} strokeLinecap="round" strokeLinejoin="round" /> : null
    })}
  </svg>
}

function PenText({ shape, util, fallback }: { shape: TLTextShape; util: PenTextUtil; fallback: React.ReactNode }) {
  const text = String(shape.meta.penText || '')
  const [ink, setInk] = useState<PenInk | undefined>(() => readPenInk(text))
  useEffect(() => {
    let active = true
    setInk(readPenInk(text))
    generatePenInk(text).then(value => { if (active) setInk(value) }).catch(error => console.error('PenGPT handwriting:', error))
    return () => { active = false }
  }, [text])
  if (!ink) return fallback
  const bounds = util.getGeometry({ ...shape, props: { ...shape.props, richText: toRichText(text) } }, {}).bounds
  return <HTMLContainer style={{ width: bounds.w, height: bounds.h, pointerEvents: 'none' }} aria-label={text}>
    <Ink ink={ink} width={bounds.w} height={bounds.h} progress={Math.min(1, Number(shape.meta.actionProgress || 0) / Math.max(1, text.length))} color={inkColors[shape.props.color] || shape.props.color} />
  </HTMLContainer>
}

export class PenTextUtil extends TextShapeUtil {
  override getGeometry(shape: TLTextShape, opts: TLGeometryOpts) {
    const geom = super.getGeometry(shape, opts)
    const text = String(shape.meta?.penText || '')
    const ink = text ? readPenInk(text) : undefined
    if (!ink) return geom
    const { scale } = shape.props
    const padX = (opts?.context === '@tldraw/arrow-without-arrowhead' ? this.options.extraArrowHorizontalPadding * 2 : 0) * scale
    const height = geom.bounds.h
    const width = height * (ink.width / Math.max(ink.height, 0.01)) + padX
    return new Rectangle2d({
      x: geom.bounds.x,
      width: Math.max(16 * scale, width),
      height,
      isFilled: true,
      isLabel: true,
    })
  }
  override component(shape: TLTextShape) {
    const fallback = super.component(shape)
    return shape.meta.penText ? <PenText shape={shape} util={this} fallback={fallback} /> : fallback
  }
  override toSvg(shape: TLTextShape, ctx: SvgExportContext) {
    if (!shape.meta.penText) return super.toSvg(shape, ctx)
    const ink = readPenInk(String(shape.meta.penText))
    if (!ink) return super.toSvg(shape, ctx)
    const bounds = this.getGeometry({ ...shape, props: { ...shape.props, richText: toRichText(String(shape.meta.penText)) } }, {}).bounds
    return <Ink ink={ink} width={bounds.w} height={bounds.h} progress={Math.min(1, Number(shape.meta.actionProgress || 0) / Math.max(1, String(shape.meta.penText).length))} color={inkColors[shape.props.color] || shape.props.color} />
  }
}
