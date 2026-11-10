'use client'
import {
  type FeaturePreviews as Choices,
  credentialAllows,
  type FeaturePreviewKey,
  featurePreviewCatalog,
  type Principal,
} from '@opentimeline/events'
import { useEffect, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { Button } from './ui/button'

export function FeaturePreviews({ principal }: { principal: Principal }) {
  const [choices, setChoices] = useState<Choices | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [pending, setPending] = useState<{ key: FeaturePreviewKey; enabled: boolean } | null>(null)
  const canEdit = credentialAllows(principal, 'participate')
  async function load() {
    setBusy(true)
    setError('')
    try {
      setChoices(await clientApi<Choices>('feature-previews'))
      setPending(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load preview choices.')
    } finally {
      setBusy(false)
    }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: one fresh read per opened settings view
  useEffect(() => {
    void load()
  }, [])
  async function save(change: { key: FeaturePreviewKey; enabled: boolean }) {
    setBusy(true)
    setError('')
    setNotice('')
    setPending(change)
    try {
      setChoices(await clientApi<Choices>('feature-previews', 'PUT', change))
      setPending(null)
      setNotice('Saved. Reopen a conversation or refresh to apply.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not confirm the change.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="management-page">
      <section className="management-section">
        <h2>Feature previews</h2>
        <p>
          Try new ways to read and continue stories. These choices are saved for your account in this workspace; they do
          not change anyone else’s experience or permissions.
        </p>
        {!choices && !error && <p role="status">Loading preview choices…</p>}
        {choices && !featurePreviewCatalog.length && <p>No previews right now.</p>}
        {choices && featurePreviewCatalog.length > 0 && (
          <div className="preview-options">
            {featurePreviewCatalog.map((feature) => (
              <label className="preview-option" key={feature.key}>
                <span>
                  <strong>{feature.name}</strong>
                  <span id={`preview-${feature.key}`}>{feature.description}</span>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  aria-checked={choices[feature.key]}
                  aria-label={feature.name}
                  aria-describedby={`preview-${feature.key}`}
                  checked={choices[feature.key]}
                  disabled={!canEdit || busy || Boolean(pending)}
                  onChange={(e) => void save({ key: feature.key, enabled: e.target.checked })}
                />
              </label>
            ))}
          </div>
        )}
        {!canEdit && <p>This credential can inspect previews. Participation access is required to change them.</p>}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {error && (
          <div className="preview-recovery">
            {pending && (
              <Button disabled={busy} onClick={() => void save(pending)}>
                Retry same change
              </Button>
            )}
            <Button disabled={busy} variant="outline" onClick={() => void load()}>
              Reload choices
            </Button>
          </div>
        )}
        {notice && <p role="status">{notice}</p>}
      </section>
    </div>
  )
}
