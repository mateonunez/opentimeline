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
}: {
  title: string
  description?: ReactNode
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
        <h2 id={titleId}>{title}</h2>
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

/** A panel's quiet message when it has nothing to list: an icon and one line that says what will appear. */
export function PanelEmpty({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="ui-panel-empty">
      {icon}
      <p>{children}</p>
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
