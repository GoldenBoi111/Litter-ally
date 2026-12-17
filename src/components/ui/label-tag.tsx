import * as React from 'react'
import { Slot } from 'radix-ui'

type LabelTagProps = React.ComponentProps<'div'> & {
  asChild?: boolean
  stock?: string
  shape?: string
  string?: number
  twine?: string
  eyelet?: string
  tilt?: boolean | number
  seed?: string | number
  size?: readonly [number, number]
}

export function LabelTag({ className = '', style, children, ref, asChild, stock = 'sheet', ...props }: LabelTagProps) {
  const Comp = asChild ? Slot.Root : 'div'
  return (
    <Comp
      ref={ref}
      data-slot="label-tag"
      data-stock={stock}
      className={['alm-tag', className].filter(Boolean).join(' ')}
      style={style}
      {...(props as Record<string, unknown>)}
    >
      {children}
    </Comp>
  )
}

export function LabelTagTitle({ className = '', ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="label-tag-title" className={['alm-tag-title', className].filter(Boolean).join(' ')} {...props} />
}
