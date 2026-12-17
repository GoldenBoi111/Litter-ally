import { useEffect, useRef, useState } from 'react'
import type p5 from 'p5'
import { HTMLContainer, Rectangle2d, ShapeUtil, T, type TLShape } from 'tldraw'

export type P5VisualData = {
  title: string
  layout: 'horizontal' | 'vertical'
  steps: string[]
  connections: string[]
}

declare module 'tldraw' {
  interface TLGlobalShapePropsMap {
    'lesson-visual': P5VisualData & { w: number; h: number; shown: number }
  }
}

type P5VisualShape = TLShape<'lesson-visual'>

function VisualCanvas({ data, w, h, shown, restartCount }: { data: P5VisualData; w: number; h: number; shown: number; restartCount: number }) {
  const host = useRef<HTMLDivElement>(null)
  const progress = useRef(shown)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const stepKey = data.steps.join('\u0000')
  const connectionKey = data.connections.join('\u0000')

  useEffect(() => { progress.current = shown }, [shown])

  useEffect(() => {
    if (!host.current) return
    const hostElement = host.current
    let disposed = false
    let instance: p5 | undefined
    setReady(false)
    setFailed(false)
    if (restartCount > 0) progress.current = 0
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const steps = stepKey.split('\u0000')
    const connections = connectionKey.split('\u0000')
    const sketch = (p: p5) => {
      const inset = 24
      const titleH = 35
      const count = steps.length
      const gap = 22
      const nodeW = data.layout === 'horizontal' ? Math.min(190, (w - inset * 2 - gap * (count - 1)) / count) : w - inset * 2
      const nodeH = data.layout === 'horizontal' ? 74 : Math.min(60, (h - titleH - inset * 2 - gap * (count - 1)) / count)
      const startX = data.layout === 'horizontal' ? (w - (nodeW * count + gap * (count - 1))) / 2 : inset
      const startY = data.layout === 'vertical' ? titleH + (h - titleH - (nodeH * count + gap * (count - 1))) / 2 : titleH + 16
      const center = (index: number) => data.layout === 'horizontal'
        ? { x: startX + index * (nodeW + gap) + nodeW / 2, y: startY + nodeH / 2 }
        : { x: startX + nodeW / 2, y: startY + index * (nodeH + gap) + nodeH / 2 }

      p.setup = () => {
        p.pixelDensity(1)
        p.createCanvas(w, h)
        p.frameRate(24)
      }
      p.draw = () => {
        const elapsed = p.millis()
        const visible = reducedMotion ? count : restartCount > 0
          ? Math.min(count, Math.floor(elapsed / 850) + 1)
          : Math.min(count, Math.floor(progress.current * count + 0.001))
        const active = reducedMotion ? -1 : Math.min(visible - 1, Math.floor(elapsed / 850) % Math.max(1, visible))
        p.clear()
        p.noStroke()
        p.fill('#37322e')
        p.textFont('Arial')
        p.textSize(13)
        p.textAlign(p.LEFT, p.CENTER)
        p.text(data.title, inset, 19)

        for (let i = 0; i < visible - 1; i++) {
          const a = center(i), b = center(i + 1)
          const dx = b.x - a.x, dy = b.y - a.y
          const length = Math.hypot(dx, dy) || 1
          const ux = dx / length, uy = dy / length
          const from = { x: a.x + ux * (data.layout === 'horizontal' ? nodeW : nodeH) / 2, y: a.y + uy * (data.layout === 'vertical' ? nodeH : nodeW) / 2 }
          const to = { x: b.x - ux * (data.layout === 'horizontal' ? nodeW : nodeH) / 2, y: b.y - uy * (data.layout === 'vertical' ? nodeH : nodeW) / 2 }
          const lit = active === i || active === i + 1
          p.stroke(lit ? '#3459a8' : '#8c8379')
          p.strokeWeight(lit ? 2.5 : 1.5)
          p.line(from.x, from.y, to.x, to.y)
          const head = 8
          p.noStroke()
          p.fill(lit ? '#3459a8' : '#8c8379')
          p.triangle(to.x, to.y, to.x - ux * head - uy * head * 0.55, to.y - uy * head + ux * head * 0.55, to.x - ux * head + uy * head * 0.55, to.y - uy * head - ux * head * 0.55)
          p.fill('#665e55')
          p.textSize(10)
          p.textAlign(p.CENTER, p.CENTER)
          const labelAt = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
          p.text(connections[i], labelAt.x + (data.layout === 'vertical' ? 24 : 0), labelAt.y + (data.layout === 'horizontal' ? -18 : 0))
        }

        for (let i = 0; i < visible; i++) {
          const x = startX + (data.layout === 'horizontal' ? i * (nodeW + gap) : 0)
          const y = startY + (data.layout === 'vertical' ? i * (nodeH + gap) : 0)
          const lit = i === active
          p.fill(lit ? '#e9efff' : '#fffefa')
          p.stroke(lit ? '#3459a8' : '#5a5048')
          p.strokeWeight(lit ? 2 : 1.25)
          p.rect(x, y, nodeW, nodeH, 8)
          p.noStroke()
          p.fill('#282420')
          p.textSize(12)
          p.textAlign(p.CENTER, p.CENTER)
          p.text(steps[i], x + 9, y + 7, nodeW - 18, nodeH - 14)
        }

        if (reducedMotion || (visible === count && elapsed > 5000)) p.noLoop()
      }
    }
    void import('p5').then(({ default: P5 }) => {
      if (disposed) return
      instance = new P5(sketch, hostElement)
      setReady(true)
    }).catch(() => { if (!disposed) setFailed(true) })
    return () => { disposed = true; instance?.remove() }
  }, [connectionKey, data.layout, data.title, h, restartCount, stepKey, w])

  return <>
    <div ref={host} className="lesson-visual-canvas" aria-hidden="true" />
    {!ready && !failed && <div className="lesson-visual-loading" aria-hidden="true">Preparing visual…</div>}
    {failed && <ol className="lesson-visual-fallback" aria-hidden="true">
      {data.steps.map((step, index) => <li key={index}><span>{step}</span>{data.connections[index] && <small>{data.connections[index]}</small>}</li>)}
    </ol>}
  </>
}

export class P5LessonVisualUtil extends ShapeUtil<P5VisualShape> {
  static override type = 'lesson-visual' as const
  static override props = {
    w: T.number, h: T.number, shown: T.number, title: T.string,
    layout: T.literalEnum('horizontal', 'vertical'), steps: T.arrayOf(T.string), connections: T.arrayOf(T.string),
  }
  override canEdit = () => false
  override hideRotateHandle = () => true
  getDefaultProps(): P5VisualShape['props'] {
    return { w: 560, h: 280, shown: 1, title: '', layout: 'horizontal', steps: [], connections: [] }
  }
  getGeometry(shape: P5VisualShape) {
    return new Rectangle2d({ width: shape.props.w, height: shape.props.h, isFilled: true })
  }
  component(shape: P5VisualShape) {
    return <P5VisualShapeView shape={shape} />
  }
  getIndicatorPath(shape: P5VisualShape) {
    const path = new Path2D()
    path.roundRect(0, 0, shape.props.w, shape.props.h, 8)
    return path
  }
  override getText(shape: P5VisualShape) {
    return `${shape.props.title}\n${shape.props.steps.map((step, i) => `${step}${shape.props.connections[i] ? ` - ${shape.props.connections[i]} ->` : ''}`).join('\n')}`
  }
}

function P5VisualShapeView({ shape }: { shape: P5VisualShape }) {
  const { w, h, shown, ...data } = shape.props
  const [restartCount, setRestartCount] = useState(0)
  return (
    <HTMLContainer className="lesson-visual" style={{ width: w, height: h }}>
      <VisualCanvas data={data} w={w} h={h} shown={shown} restartCount={restartCount} />
      <button className="lesson-visual-restart" type="button" onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); setRestartCount(count => count + 1) }}>Restart visual</button>
      <div className="sr-only" role="img" aria-label={`${data.title}: ${data.steps.join('; ')}`}>
        <ol>{data.steps.map((step, index) => <li key={index}>{step}{index < data.connections.length ? ` - ${data.connections[index]} -` : ''}</li>)}</ol>
      </div>
    </HTMLContainer>
  )
}