import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

/** Fields share the button scale: `md` (40px) by default, `sm` (32px) beside small buttons; phones get 44px. */
type FieldSize = { size?: 'sm' | 'md' }
const sized = (size: FieldSize['size']) => (size === 'sm' ? 'ui-input ui-input-sm' : 'ui-input')

export function Input({ className, size, ...props }: Omit<ComponentProps<'input'>, 'size'> & FieldSize) {
  return <input data-slot="input" className={cn(sized(size), className)} {...props} />
}
export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea data-slot="textarea" className={cn('ui-input ui-textarea', className)} {...props} />
}
/** The platform `<select>` (its keyboard, form and phone pickers), drawn with the app's chevron and popover. */
export function NativeSelect({ className, size, ...props }: Omit<ComponentProps<'select'>, 'size'> & FieldSize) {
  return <select data-slot="native-select" className={cn(sized(size), 'ui-select', className)} {...props} />
}
