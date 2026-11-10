'use client'
import { X } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef } from 'react'
import { cn } from '@/lib/utils'
import { Button } from './button'

export function Dialog({
  open,
  onClose,
  title,
  children,
  className,
  actions,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  className?: string
  actions?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const element = ref.current
    if (!element || !open) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const returnTrigger = previous
      ?.closest('.ui-action-menu')
      ?.querySelector<HTMLButtonElement>('button[aria-expanded]')
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    if (!element.open) {
      element.showModal()
      // Keep the opener's Enter key away from the native dialog's first close button.
      element.querySelector<HTMLElement>('.ui-dialog-header h2')?.focus({ preventScroll: true })
    }
    return () => {
      element.close()
      document.body.style.overflow = overflow
      const target = previous?.isConnected ? previous : returnTrigger
      if (target?.isConnected) target.focus({ preventScroll: true })
    }
  }, [open])
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: native dialog Escape and close button are the keyboard equivalent of backdrop dismissal
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={cn('ui-dialog', className)}
      onCancel={(e) => {
        e.preventDefault()
        // React bubbles cancel through nested dialogs; Escape dismisses only the top layer.
        e.stopPropagation()
        onClose()
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return
        const r = e.currentTarget.getBoundingClientRect()
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose()
      }}
    >
      <div className="ui-dialog-header">
        <h2 id={titleId} tabIndex={-1}>
          {title}
        </h2>
        {actions}
        <Button variant="ghost" size="icon" aria-label={`Close ${title.toLowerCase()}`} onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </Button>
      </div>
      <div className="ui-dialog-body">{children}</div>
    </dialog>
  )
}
