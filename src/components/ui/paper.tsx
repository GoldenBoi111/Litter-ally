import * as React from 'react'

export type PaperProps = Omit<React.ComponentProps<'div'>, 'ref'> & {
  ref?: React.Ref<HTMLElement>
  stock?: string
  edge?: unknown
  tilt?: boolean | number
  rules?: string
  tape?: string | false
  tapeKind?: string
  fastener?: string | false
  fastenerTone?: string
  fastenerClassName?: string
  shadow?: string
  curl?: boolean
  as?: 'div' | 'section' | 'article' | 'aside' | 'header' | 'footer' | 'main' | 'nav' | 'li' | 'ul' | 'ol' | 'form' | 'fieldset' | 'figure'
  seed?: string | number
  size?: readonly [number, number]
}

export function Paper({
  className = '',
  style,
  children,
  ref,
  stock = 'paper',
  rules,
  as: Tag = 'div',
  size,
  edge: _edge,
  tilt: _tilt,
  tape: _tape,
  tapeKind: _tapeKind,
  fastener: _fastener,
  fastenerTone: _fastenerTone,
  fastenerClassName: _fastenerClassName,
  shadow: _shadow,
  curl: _curl,
  seed: _seed,
  ...props
}: PaperProps) {
  const Component = Tag as React.ElementType
  const sizeStyle = size ? { width: size[0], minHeight: size[1] } : undefined
  return (
    <Component
      ref={ref}
      data-slot="paper"
      data-stock={stock}
      data-rules={rules}
      className={['alm-sheet', className].filter(Boolean).join(' ')}
      style={{ ...sizeStyle, ...style }}
      {...props}
    >
      {children}
    </Component>
  )
}
