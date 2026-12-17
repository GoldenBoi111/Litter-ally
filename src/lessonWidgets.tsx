import { PenTextUtil } from './PenText'
import { useMemo } from 'react'
import { HTMLContainer, Rectangle2d, ShapeUtil, T, type TLShape } from 'tldraw'
import { Paper } from '@/components/ui/paper'
import { stroke } from '@/lib/ink/pen'
import { makeRng } from '@/lib/ink/rng'
import { paint, type PaintKey } from '@/lib/ink/paint'
import type { PenName, Pt } from '@/lib/ink/types'
import type { StockName } from '@/lib/ink/paper/stocks'
import { P5LessonVisualUtil } from './P5LessonVisual'
import './lessonWidgets.css'

export type WidgetKind = 'table' | 'bar' | 'line' | 'pie' | 'stats' | 'timeline'
export type WidgetData = {
  kind: WidgetKind
  title: string
  labels: string[]
  series: Array<{ name: string; values: number[] }>
  rows: string[][]
  unit: string
}

declare module 'tldraw' {
  interface TLGlobalShapePropsMap {
    /** A data widget the tutor fills in one action; `shown` (0..1) reveals it progressively while the tutor speaks. */
    'lesson-widget': WidgetData & { w: number; h: number; shown: number }
  }
}
export type LessonWidgetShape = TLShape<'lesson-widget'>

const PENS: PenName[] = ['blue', 'redfelt', 'greenfelt', 'orange']
const TINTS: PaintKey[] = ['sky', 'tomato', 'grass', 'tangerine', 'grape', 'lemon', 'teal', 'bubblegum']
const STOCK: Record<WidgetKind, StockName> = { table: 'ledger', bar: 'graph', line: 'graph', pie: 'paper', stats: 'index-card', timeline: 'paper' }
const HEADER = 54

/** Keep authored dimensions as a floor, then grow a widget to fit its data. */
export function getWidgetSize(data: WidgetData, width: number, height: number) {
  let contentWidth = width
  let contentHeight = height
  if (data.kind === 'table') {
    const columns = data.labels.map((label, col) => {
      const longest = Math.max(label.length, ...data.rows.map(row => (row[col] ?? '').length))
      return Math.min(280, Math.max(120, longest * 7 + 24))
    })
    contentWidth = Math.max(width, 28 + columns.reduce((sum, value) => sum + value, 0))
    const rowsHeight = data.rows.reduce((sum, row) => {
      const lines = Math.max(1, ...row.map((cell, col) => Math.ceil(cell.length / Math.max(12, (columns[col] - 16) / 7))))
      return sum + lines * 18 + 12
    }, 38)
    contentHeight = Math.max(height, HEADER + 16 + rowsHeight)
  } else if (data.kind === 'timeline') {
    const longest = Math.max(0, ...data.rows.map(([, what]) => what.length))
    contentWidth = Math.max(width, Math.min(720, 180 + longest * 5))
    const charsPerLine = Math.max(16, (contentWidth - 150) / 7)
    contentHeight = Math.max(height, HEADER + 20 + data.rows.reduce((sum, [, what]) => sum + Math.max(1, Math.ceil(what.length / charsPerLine)) * 19 + 10, 0))
  } else if (data.kind === 'pie') {
    const longest = Math.max(0, ...data.labels.map(label => label.length))
    contentWidth = Math.max(width, Math.min(640, 190 + longest * 7))
    contentHeight = Math.max(height, HEADER + 16 + data.labels.length * 24)
  } else if (data.kind === 'stats') {
    const columns = Math.min(3, data.labels.length)
    contentWidth = Math.max(width, columns * 124 + 28)
    contentHeight = Math.max(height, HEADER + 22 + Math.ceil(data.labels.length / 3) * 76)
  } else {
    const longest = Math.max(0, ...data.labels.map(label => label.length))
    contentWidth = Math.max(width, 62 + data.labels.length * Math.max(52, Math.min(130, longest * 7)))
    if (data.series.length > 1) contentHeight = Math.max(height, HEADER + 16 + data.series.length * 20 + 90)
  }
  return { w: Math.min(900, contentWidth), h: Math.min(640, contentHeight) }
}

/** One hand-inked stroke from the Loose Leaf pen engine. Seeded, so it looks the same on every render. */
function InkStroke({ points, pen = 'ink', seed, width }: { points: Pt[]; pen?: PenName; seed: string; width?: number }) {
  const layers = useMemo(() => stroke(points, pen, makeRng(seed), { width }).layers, [points, pen, seed, width])
  return <g>{layers.map((layer, i) => <path key={i} d={layer.d} fill={paint(layer.fill)} opacity={layer.op} fillRule={layer.rule} />)}</g>
}

const fmt = (value: number, unit = '') => `${Number.isInteger(value) ? value.toLocaleString() : value.toLocaleString(undefined, { maximumFractionDigits: 2 })}${unit}`
const reveal = (shown: number, count: number) => Math.ceil(Math.max(0, Math.min(1, shown)) * count)

function Legend({ series }: { series: WidgetData['series'] }) {
  if (series.length < 2) return null
  return <div className="widget-legend">{series.map((s, i) => <span key={i}><i style={{ background: paint(TINTS[i]) }} />{s.name}</span>)}</div>
}

/** Bar and line charts share axes: categories along x, value scale from 0 (or the data minimum, if negative) to the maximum. */
function Chart({ data, w, h, shown, seed }: { data: WidgetData; w: number; h: number; shown: number; seed: string }) {
  const pad = { l: 48, r: 14, t: 10, b: 34 }
  const values = data.series.flatMap(s => s.values)
  const min = Math.min(0, ...values)
  const max = Math.max(...values, min + 1)
  const plotW = w - pad.l - pad.r
  const plotH = h - pad.t - pad.b
  const y = (v: number) => pad.t + plotH * (1 - (v - min) / (max - min))
  const n = data.labels.length
  const slot = plotW / n
  const ticks = [min, (min + max) / 2, max]
  const visible = reveal(shown, n)
  return (
    <svg className="widget-chart" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      {ticks.map((t, i) => <text key={i} x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="widget-tick">{fmt(+t.toFixed(2), data.unit)}</text>)}
      <InkStroke seed={`${seed}-y`} points={[[pad.l, pad.t - 4], [pad.l, y(min)]]} />
      <InkStroke seed={`${seed}-x`} points={[[pad.l, y(Math.max(0, min))], [w - pad.r + 4, y(Math.max(0, min))]]} />
      {data.labels.map((label, i) => <text key={i} x={pad.l + slot * (i + 0.5)} y={h - 12} textAnchor="middle" className="widget-tick"><title>{label}</title>{label.length > 7 ? `${label.slice(0, 6)}…` : label}</text>)}
      {data.kind === 'bar' ? data.series.map((s, si) => {
        const gap = 4
        const barW = (slot * 0.7 - gap * (data.series.length - 1)) / data.series.length
        return s.values.slice(0, visible).map((v, i) => {
          const x0 = pad.l + slot * i + slot * 0.15 + (barW + gap) * si
          const top = y(Math.max(v, 0)), bottom = y(Math.min(v, 0))
          return (
            <g key={`${si}-${i}`}>
              <title>{`${s.name} · ${data.labels[i]}: ${fmt(v, data.unit)}`}</title>
              <rect x={x0} y={top} width={barW} height={Math.max(1, bottom - top)} fill={paint(TINTS[si])} opacity={0.35} />
              {([[[x0, bottom], [x0, top]], [[x0, top], [x0 + barW, top]], [[x0 + barW, top], [x0 + barW, bottom]]] as Pt[][]).map((side, k) =>
                <InkStroke key={k} seed={`${seed}-b${si}-${i}-${k}`} pen={PENS[si % PENS.length]} points={side} width={0.8} />)}
              {data.series.length === 1 && data.labels.length <= 6 && <text x={x0 + barW / 2} y={top - 5} textAnchor="middle" className="widget-value">{fmt(v, data.unit)}</text>}
            </g>
          )
        })
      }) : data.series.map((s, si) => {
        const pts: Pt[] = s.values.slice(0, visible).map((v, i) => [pad.l + slot * (i + 0.5), y(v)])
        return (
          <g key={si}>
            {pts.length > 1 && <InkStroke seed={`${seed}-l${si}`} pen={PENS[si % PENS.length]} points={pts} />}
            {pts.map(([px, py], i) => <circle key={i} cx={px} cy={py} r={4} fill={paint(TINTS[si])} stroke={paint('ink')} strokeWidth={1}><title>{`${s.name} · ${data.labels[i]}: ${fmt(s.values[i], data.unit)}`}</title></circle>)}
          </g>
        )
      })}
    </svg>
  )
}

function Pie({ data, w, h, shown, seed }: { data: WidgetData; w: number; h: number; shown: number; seed: string }) {
  const values = data.series[0]?.values || []
  const total = values.reduce((sum, v) => sum + v, 0) || 1
  const pieWidth = Math.min(h, w * 0.42)
  const r = Math.max(0, Math.min(h / 2 - 8, pieWidth / 2 - 6))
  const cx = pieWidth / 2, cy = h / 2
  const visible = reveal(shown, values.length)
  let angle = -Math.PI / 2
  const wedges = values.map((v, i) => {
    const from = angle
    angle += (v / total) * Math.PI * 2
    return { i, v, from, to: angle }
  })
  const at = (a: number, rr = r): Pt => [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]
  const circle: Pt[] = Array.from({ length: 49 }, (_, k) => at(-Math.PI / 2 + (k / 48) * Math.PI * 2))
  return (
    <div className="widget-pie">
      <svg className="widget-pie-chart" width={pieWidth} height={h} viewBox={`0 0 ${pieWidth} ${h}`} aria-hidden="true">
        {wedges.slice(0, visible).map(({ i, from, to }) => {
          const [x1, y1] = at(from), [x2, y2] = at(to)
          return <path key={i} d={`M${cx},${cy} L${x1},${y1} A${r},${r} 0 ${to - from > Math.PI ? 1 : 0} 1 ${x2},${y2} Z`} fill={paint(TINTS[i % TINTS.length])} opacity={0.5} />
        })}
        {wedges.slice(0, visible).map(({ i, from }) => <InkStroke key={i} seed={`${seed}-r${i}`} points={[[cx, cy], at(from)]} width={0.7} />)}
        <InkStroke seed={`${seed}-c`} points={circle} />
      </svg>
      <div className="widget-pie-keys" role="region" aria-label={`Pie chart legend: ${data.title}`} tabIndex={0}><ul className="widget-keys">
        {wedges.map(({ i, v }) => <li key={i} style={{ opacity: i < visible ? 1 : 0 }}><i style={{ background: paint(TINTS[i % TINTS.length]) }} />{data.labels[i]} <b>{Math.round((v / total) * 100)}%</b></li>)}
      </ul></div>
    </div>
  )
}

function WidgetBody({ data, w, h, shown, seed }: { data: WidgetData; w: number; h: number; shown: number; seed: string }) {
  const bodyH = h - HEADER - 16
  if (data.kind === 'bar' || data.kind === 'line') {
    const chartW = Math.max(w - 28, 62 + data.labels.length * (data.series.length > 1 ? 70 : 52))
    const chartH = Math.max(48, bodyH - (data.series.length > 1 ? 24 : 0))
    return <><div className="widget-chart-scroll" role="region" aria-label={`${data.kind === 'bar' ? 'Bar' : 'Line'} chart: ${data.title}`} tabIndex={0}><Chart data={data} w={chartW} h={chartH} shown={shown} seed={seed} /></div><Legend series={data.series} /></>
  }
  if (data.kind === 'pie') return <Pie data={data} w={w - 28} h={bodyH} shown={shown} seed={seed} />
  if (data.kind === 'table') return (
    <div className="widget-table-scroll" role="region" aria-label={`Table: ${data.title}`} tabIndex={0}><table className="widget-table" style={{ minWidth: Math.max(w - 28, data.labels.length * 110) }}>
      <thead><tr>{data.labels.map((label, i) => <th key={i}>{label}</th>)}</tr></thead>
      <tbody>{data.rows.slice(0, reveal(shown, data.rows.length)).map((row, r) => <tr key={r}>{row.map((cell, c) => <td key={c}>{cell}</td>)}</tr>)}</tbody>
    </table></div>
  )
  if (data.kind === 'stats') return (
    <div className="widget-stats" role="region" aria-label={`Statistics: ${data.title}`} tabIndex={0}>
      {data.labels.map((label, i) => <div key={i} style={{ opacity: i < reveal(shown, data.labels.length) ? 1 : 0 }}><b>{fmt(data.series[0]?.values[i] ?? 0, data.unit)}</b><span>{label}</span></div>)}
    </div>
  )
  return (
    <ol className="widget-timeline" aria-label={`Timeline: ${data.title}`} tabIndex={0}>
      {data.rows.slice(0, reveal(shown, data.rows.length)).map(([when, what], i) => <li key={i}><b>{when}</b><span>{what}</span></li>)}
    </ol>
  )
}

/** A filled widget on its Loose Leaf paper. Used by the canvas shape and anywhere else a widget is shown (e.g. the landing page). */
export function WidgetCard({ data, w, h, shown = 1, seed }: { data: WidgetData; w: number; h: number; shown?: number; seed: string }) {
  const size = getWidgetSize(data, w, h)
  return (
    <Paper stock={STOCK[data.kind]} rules="none" seed={seed} size={[size.w, size.h]} className="lesson-widget-sheet" style={{
      width: size.w, height: size.h,
      '--ll-stock': '#fffefa', '--ll-tex-paper': 'none', '--ll-tex-paper-size': '100% 100%', '--ll-tex-paper-pos': '0 0', '--ll-paper-light': 'none',
    } as React.CSSProperties}>
      <div className="lesson-widget-title">{data.title}</div>
      <div className="lesson-widget-body"><WidgetBody data={data} w={size.w} h={size.h} shown={shown} seed={seed} /></div>
    </Paper>
  )
}

export class LessonWidgetUtil extends ShapeUtil<LessonWidgetShape> {
  static override type = 'lesson-widget' as const
  static override props = {
    w: T.number, h: T.number, shown: T.number,
    kind: T.literalEnum('table', 'bar', 'line', 'pie', 'stats', 'timeline'), title: T.string, unit: T.string,
    labels: T.arrayOf(T.string), rows: T.arrayOf(T.arrayOf(T.string)),
    series: T.arrayOf(T.object({ name: T.string, values: T.arrayOf(T.number) })),
  }
  override canEdit = () => false
  override hideRotateHandle = () => true
  getDefaultProps(): LessonWidgetShape['props'] {
    return { w: 420, h: 280, shown: 1, kind: 'table', title: '', unit: '', labels: [], rows: [], series: [] }
  }
  getGeometry(shape: LessonWidgetShape) {
    const size = getWidgetSize(shape.props, shape.props.w, shape.props.h)
    return new Rectangle2d({ width: size.w, height: size.h, isFilled: true })
  }
  component(shape: LessonWidgetShape) {
    const { w, h, shown, ...data } = shape.props
    const size = getWidgetSize(data, w, h)
    return <HTMLContainer className="lesson-widget" style={{ width: size.w, height: size.h }}><WidgetCard data={data} w={size.w} h={size.h} shown={shown} seed={shape.id} /></HTMLContainer>
  }
  /** What the tutor reads back when the learner selects or circles the widget. */
  override getText(shape: LessonWidgetShape) {
    const { kind, title, labels, series, rows, unit } = shape.props
    return [`${title} (${kind})`, labels.join(', '), ...series.map(s => `${s.name}: ${s.values.map(v => fmt(v, unit)).join(', ')}`), ...rows.map(row => row.join(' | '))].filter(Boolean).join('\n')
  }
  getIndicatorPath(shape: LessonWidgetShape) {
    const path = new Path2D()
    path.rect(0, 0, shape.props.w, shape.props.h)
    return path
  }
}

export const lessonShapeUtils = [PenTextUtil, LessonWidgetUtil, P5LessonVisualUtil]
