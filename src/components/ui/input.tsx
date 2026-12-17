import * as React from 'react'

export function InputControl({ className = '', type, ref, ...props }: React.ComponentProps<'input'>) {
  return <input ref={ref} type={type} data-slot="input" className={['alm-input', className].filter(Boolean).join(' ')} {...props} />
}

export function Input({
  className = '',
  inputClassName = '',
  type,
  seed: _seed,
  style,
  ref,
  ...props
}: React.ComponentProps<'input'> & {
  inputClassName?: string
  seed?: string | number
}) {
  if (type === 'hidden') return <InputControl type="hidden" ref={ref} {...props} />
  return (
    <span data-slot="input-frame" style={style} className={['alm-input-frame', className].filter(Boolean).join(' ')}>
      <InputControl type={type} ref={ref} className={inputClassName} {...props} />
    </span>
  )
}
