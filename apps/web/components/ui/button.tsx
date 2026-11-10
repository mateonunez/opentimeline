import { cva, type VariantProps } from 'class-variance-authority'
import { LoaderCircle } from 'lucide-react'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

const button = cva('ui-button', {
  variants: {
    variant: {
      solid: 'ui-button-solid',
      outline: 'ui-button-outline',
      ghost: 'ui-button-ghost',
      danger: 'ui-button-danger',
    },
    size: { sm: 'ui-button-sm', md: 'ui-button-md', lg: 'ui-button-lg', icon: 'ui-button-icon' },
  },
  defaultVariants: { variant: 'outline', size: 'md' },
})

export type ButtonProps = ComponentProps<'button'> & VariantProps<typeof button> & { loading?: boolean }

export function Button({ className, variant, size, loading, disabled, children, ...props }: ButtonProps) {
  return (
    <button
      data-slot="button"
      type="button"
      className={cn(button({ variant, size }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && <LoaderCircle size={16} className="ui-spinner" aria-hidden="true" />}
      {children}
    </button>
  )
}

/** Related actions drawn as one attached unit, as shadcn's ButtonGroup; its children are `Button`s. */
export function ButtonGroup({ className, ...props }: ComponentProps<'fieldset'>) {
  return <fieldset data-slot="button-group" className={cn('ui-button-group', className)} {...props} />
}
