import * as React from 'react'
import { Tabs as TabsPrimitive } from 'radix-ui'

export function Tabs({ className = '', orientation = 'horizontal', ...props }: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      orientation={orientation}
      className={['alm-tabs', className].filter(Boolean).join(' ')}
      {...props}
    />
  )
}

export function TabsList({ className = '', variant = 'default', ...props }: React.ComponentProps<typeof TabsPrimitive.List> & { variant?: 'default' | 'line' }) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      className={['alm-tabs-list', className].filter(Boolean).join(' ')}
      {...props}
    />
  )
}

export function TabsTrigger({
  className = '',
  seed: _seed,
  disabled,
  children,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger> & { seed?: string | number }) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      disabled={disabled}
      className={['alm-tabs-trigger', className].filter(Boolean).join(' ')}
      {...props}
    >
      {children}
    </TabsPrimitive.Trigger>
  )
}

export function TabsContent({ className = '', ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content data-slot="tabs-content" className={['alm-tabs-content', className].filter(Boolean).join(' ')} {...props} />
}
