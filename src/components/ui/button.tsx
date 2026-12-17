import * as React from 'react'
import { Slot } from 'radix-ui'

type ButtonVariant = 'default' | 'destructive' | 'outline' | 'secondary' | 'ghost' | 'link'
type ButtonSize = 'default' | 'xs' | 'sm' | 'lg' | 'icon' | 'icon-xs' | 'icon-sm' | 'icon-lg'

export function buttonVariants({ variant = 'default', size = 'default', className = '' }: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  return ['alm-btn', `alm-btn--${variant}`, `alm-btn--size-${size}`, className].filter(Boolean).join(' ')
}

export function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  disabled,
  seed: _seed,
  children,
  ref,
  onClick,
  type = 'button',
  ...props
}: React.ComponentProps<'button'> & {
  variant?: ButtonVariant
  size?: ButtonSize
  asChild?: boolean
  seed?: string | number
}) {
  const classes = buttonVariants({ variant, size, className })
  if (asChild) {
    const inert = disabled
      ? { 'aria-disabled': true as const, 'data-disabled': '', tabIndex: -1, onClick: (e: React.MouseEvent<HTMLElement>) => e.preventDefault() }
      : { onClick: onClick as React.MouseEventHandler<HTMLElement> | undefined }
    return (
      <Slot.Root data-slot="button" data-variant={variant} data-size={size} className={classes} ref={ref as React.Ref<HTMLElement>} {...inert} {...(props as Record<string, unknown>)}>
        <Slot.Slottable>{children}</Slot.Slottable>
      </Slot.Root>
    )
  }
  return (
    <button
      type={type}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={classes}
      disabled={disabled}
      onClick={onClick}
      ref={ref}
      {...props}
    >
      {children}
    </button>
  )
}
