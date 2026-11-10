import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

const badge = cva(
  'inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[0.6875rem] leading-4 font-medium whitespace-nowrap',
  {
    variants: {
      tone: {
        neutral: 'border-border text-muted-foreground',
        good: 'border-success/40 text-success',
        warn: 'border-warning/50 text-warning',
        danger: 'border-danger/50 text-danger',
        accent: 'border-primary/40 text-primary',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
)

export type BadgeProps = ComponentProps<'span'> & VariantProps<typeof badge>

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badge({ tone }), className)} {...props} />
}
