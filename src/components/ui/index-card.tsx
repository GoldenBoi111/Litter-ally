import * as React from 'react'
import { Paper, type PaperProps } from '@/components/ui/paper'

export type IndexCardProps = Omit<PaperProps, 'stock' | 'rules'> & {
  hole?: boolean
  flag?: string | false
  stack?: 0 | 1 | 2 | 3
}

export function IndexCard({ className = '', children, as = 'div', hole: _hole, flag: _flag, stack: _stack, ...props }: IndexCardProps) {
  return (
    <Paper data-slot="index-card" as={as} stock="index-card" rules="index" className={['alm-index-card', className].filter(Boolean).join(' ')} {...props}>
      {children}
    </Paper>
  )
}

export function IndexCardHeader({ className = '', ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="index-card-header" className={['alm-card-header', className].filter(Boolean).join(' ')} {...props} />
}

export function IndexCardTitle({ className = '', ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="index-card-title" className={['alm-card-title', className].filter(Boolean).join(' ')} {...props} />
}

export function IndexCardContent({ className = '', ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="index-card-content" className={className} {...props} />
}

export function IndexCardFooter({ className = '', ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="index-card-footer" className={['alm-card-footer', className].filter(Boolean).join(' ')} {...props} />
}
