import type { ComponentProps } from 'react'

/** An on/off choice: a native checkbox with `role="switch"`, so forms, keyboard and screen readers work as usual. */
export function Switch({ checked, ...props }: Omit<ComponentProps<'input'>, 'type' | 'role'>) {
  return <input data-slot="switch" type="checkbox" role="switch" aria-checked={checked} checked={checked} {...props} />
}
