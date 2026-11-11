import { Check } from 'lucide-react'
import { type FormEvent, type ReactNode, useId } from 'react'
import { Button } from './ui/button'
import { Card } from './ui/card'

/**
 * One settings topic: a titled card of rows. With `onSubmit` the card is a form whose footer holds its only Save,
 * enabled once something changed.
 */
export function SettingsCard({
  title,
  description,
  children,
  footer,
  onSubmit,
  id,
}: {
  title: string
  description?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void
  id?: string
}) {
  const titleId = useId()
  const body = (
    <>
      {children && <div className="settings-card-body">{children}</div>}
      {footer && <div className="settings-card-footer">{footer}</div>}
    </>
  )
  return (
    <Card className="settings-card" aria-labelledby={titleId} id={id}>
      <header className="settings-card-header">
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

/** A label and one line of help on the left, the control on the right; `stacked` puts a wide control below. */
export function SettingsRow({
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
    <div className={stacked ? 'settings-row settings-row-stacked' : 'settings-row'}>
      <div className="settings-row-text">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span className="settings-row-label">{label}</span>}
        {help && <p id={htmlFor && `${htmlFor}-help`}>{help}</p>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  )
}

/** The card footer of a form: its error or a quiet "Saved", then the one Save. */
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
        <p className="settings-card-status form-error" role="alert">
          {error}
        </p>
      ) : (
        <p className="settings-card-status" role="status">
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
