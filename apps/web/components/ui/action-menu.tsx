'use client'
import { MoreHorizontal } from 'lucide-react'
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Button } from './button'

/** A disclosure of ordinary actions: Tab order stays native, without partial menu semantics. */
export function ActionMenu({
  label,
  children,
  icon,
  triggerLabel,
  triggerContent,
  className,
}: {
  label: string
  children: ReactNode | ((close: () => void) => ReactNode)
  icon?: ReactNode
  triggerLabel?: string
  /** Visible trigger content that names the menu itself, such as the account row. */
  triggerContent?: ReactNode
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState({ above: false, shift: 0, height: 400, width: 400 })
  const root = useRef<HTMLFieldSetElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLFieldSetElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    if (!open) return
    function place() {
      if (!trigger.current || !panel.current) return
      const anchor = trigger.current.getBoundingClientRect()
      const width = panel.current.getBoundingClientRect().width
      // A dialog or the replies side panel scrolls, so it also clips: the menu stays inside it.
      const container =
        root.current?.closest('.ui-dialog-body') ??
        root.current?.closest('dialog[open]') ??
        root.current?.closest('.reading-lab[data-replies] > .reading-replies')
      const bounds = container?.getBoundingClientRect()
      const navigation = document.querySelector<HTMLElement>('.mobile-nav')
      const navigationTop = navigation?.checkVisibility() ? navigation.getBoundingClientRect().top : window.innerHeight
      // Sticky page headers and the story's action bar cover whatever opens beneath them.
      const covers = container
        ? []
        : [
            ...document.querySelectorAll<HTMLElement>(
              '.live-app .topbar, .conversation-topbar, .standalone-event .conversation-post-actions',
            ),
          ]
            .map((e) => e.getBoundingClientRect().bottom)
            .filter((bottom) => bottom <= anchor.top)
      const top = Math.max(8, (bounds?.top ?? 0) + 8, ...covers.map((bottom) => bottom + 8))
      const bottom = Math.min(window.innerHeight - 8, (bounds?.bottom ?? window.innerHeight) - 8, navigationTop - 8)
      const left = Math.max(8, (bounds?.left ?? 0) + 8)
      const right = Math.min(window.innerWidth - 8, (bounds?.right ?? window.innerWidth) - 8)
      const below = Math.max(0, bottom - anchor.bottom)
      const above = Math.max(0, anchor.top - top)
      const flip = below < panel.current.scrollHeight && above > below
      setPosition({
        above: flip,
        shift: Math.min(right - anchor.right, Math.max(0, left - (anchor.right - width))),
        height: Math.max(40, flip ? above : below),
        width: Math.max(40, right - left),
      })
    }
    place()
    window.addEventListener('resize', place)
    document.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', place, true)
    }
  }, [open])
  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  return (
    <fieldset
      className={className ? `ui-action-menu ${className}` : 'ui-action-menu'}
      ref={root}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault()
          e.stopPropagation()
          setOpen(false)
          trigger.current?.focus()
        }
      }}
    >
      <Button
        ref={trigger}
        variant="ghost"
        size={triggerContent ? 'lg' : triggerLabel ? 'sm' : 'icon'}
        aria-label={triggerContent ? undefined : label}
        title={triggerContent ? undefined : label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {triggerContent ?? (
          <>
            {icon ?? <MoreHorizontal size={18} aria-hidden="true" />}
            {triggerLabel && <span>{triggerLabel}</span>}
          </>
        )}
      </Button>
      {open && (
        <fieldset
          ref={panel}
          id={id}
          className="ui-action-menu-content"
          aria-label={label}
          style={{
            top: position.above ? 'auto' : undefined,
            bottom: position.above ? 'calc(100% + 4px)' : undefined,
            transform: `translateX(${position.shift}px)`,
            maxHeight: position.height,
            overflowY: 'auto',
            maxWidth: position.width,
          }}
        >
          {typeof children === 'function'
            ? children(() => {
                setOpen(false)
                trigger.current?.focus()
              })
            : children}
        </fieldset>
      )}
    </fieldset>
  )
}
