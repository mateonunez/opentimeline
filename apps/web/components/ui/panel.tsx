import { Check } from 'lucide-react'
import { type FormEvent, type ReactNode, useId } from 'react'
import { cn } from '@/lib/utils'
import { Button } from './button'
import { Card } from './card'

/**
 * One topic on a page of settings-like content: a titled card of rows. With `onSubmit` the panel is a form whose
 * footer holds its only Save, enabled once something changed.
 */
export function Panel({
  title,
  description,
  children,
  footer,
  onSubmit,
  id,
  className,
  actions,
}: {
  title: string
  description?: ReactNode
  /** Buttons beside the title, for actions on the whole panel such as adding an item. */
  actions?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void
  id?: string
  className?: string
}) {
  const titleId = useId()
  const body = (
    <>
      {children && <div className="ui-panel-body">{children}</div>}
      {footer && <div className="ui-panel-footer">{footer}</div>}
    </>
  )
  return (
    <Card className={cn('ui-panel', className)} aria-labelledby={titleId} id={id}>
      <header className="ui-panel-header">
        {actions ? (
          <div className="ui-panel-title">
            <h2 id={titleId}>{title}</h2>
            {actions}
          </div>
        ) : (
          <h2 id={titleId}>{title}</h2>
        )}
        {description && <p>{description}</p>}
      </header>
      {onSubmit ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            onSubmit(event)
          }}
        >
          {body}
        </form>
      ) : (
        body
      )}
    </Card>
  )
}

/**
 * A label and one line of help on the left, the control on the right; `stacked` puts a wide control below. With
 * `htmlFor` the help is `${htmlFor}-help`, so the control can name it in `aria-describedby`.
 */
export function PanelRow({
  label,
  help,
  htmlFor,
  stacked,
  children,
}: {
  label: ReactNode
  help?: ReactNode
  htmlFor?: string
  stacked?: boolean
  children: ReactNode
}) {
  return (
    <div className={stacked ? 'ui-panel-row ui-panel-row-stacked' : 'ui-panel-row'}>
      <div className="ui-panel-row-text">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span className="ui-panel-row-label">{label}</span>}
        {help && <p id={htmlFor && `${htmlFor}-help`}>{help}</p>}
      </div>
      <div className="ui-panel-row-control">{children}</div>
    </div>
  )
}

/**
 * One item in a panel's list (a person, an agent, a member): its avatar, its name with a few short lines under it,
 * and its controls at the end. On a narrow panel the controls go under the text.
 */
export function PanelItem({
  media,
  title,
  children,
  actions,
  className,
  as: Tag = 'div',
}: {
  media?: ReactNode
  title: ReactNode
  /** `li` inside a list the panel names. */
  as?: 'div' | 'li'
  /** Short lines under the title, each its own element. */
  children?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <Tag className={cn('ui-panel-item', !media && 'ui-panel-item-plain', className)}>
      {media}
      <div className="ui-panel-item-text">
        <strong>{title}</strong>
        {children}
      </div>
      {actions && <div className="ui-panel-item-actions">{actions}</div>}
    </Tag>
  )
}

/**
 * What a page or panel shows when it has nothing to list: an icon, an optional title, one line that says what will
 * appear and how, and an optional way onward.
 */
export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon?: ReactNode
  title?: string
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="ui-empty">
      {icon}
      {title && <h2>{title}</h2>}
      <p>{children}</p>
      {action}
    </div>
  )
}

/** The footer of a form panel: its error or a quiet "Saved", then the one Save. */
export function SaveFooter({
  dirty,
  busy,
  saved,
  error,
  disabled,
  note,
}: {
  dirty: boolean
  busy: boolean
  saved: boolean
  error: string
  disabled?: boolean
  note?: ReactNode
}) {
  return (
    <>
      {error ? (
        <p className="ui-panel-status form-error" role="alert">
          {error}
        </p>
      ) : (
        <p className="ui-panel-status" role="status">
          {saved && !dirty ? (
            <>
              <Check size={14} aria-hidden="true" /> Saved
            </>
          ) : (
            note
          )}
        </p>
      )}
      <Button type="submit" variant="solid" size="sm" loading={busy} disabled={disabled || !dirty}>
        Save
      </Button>
    </>
  )
}
