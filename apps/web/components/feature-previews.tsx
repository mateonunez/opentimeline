'use client'
import {
  type FeaturePreviews as Choices,
  credentialAllows,
  type FeaturePreviewKey,
  featurePreviewCatalog,
  type Principal,
} from '@opentimeline/events'
import { FlaskConical } from 'lucide-react'
import { useEffect, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { Button } from './ui/button'
import { Panel, PanelEmpty, PanelRow } from './ui/panel'
import { Switch } from './ui/switch'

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
      setNotice('Saved. Refresh or reopen a story to see it.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not confirm the change.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Panel
      title="Feature previews"
      description="Try what is still being shaped. Only your account changes; nobody else’s view or permissions."
      footer={
        (error || notice || !canEdit) && (
          <>
            {error ? (
              <p className="ui-panel-status form-error" role="alert">
                {error}
              </p>
            ) : (
              <p className="ui-panel-status" role="status">
                {notice || 'This credential can see previews but not change them.'}
              </p>
            )}
            {error && pending && (
              <Button size="sm" disabled={busy} onClick={() => void save(pending)}>
                Retry same change
              </Button>
            )}
            {error && (
              <Button size="sm" disabled={busy} variant="outline" onClick={() => void load()}>
                Reload choices
              </Button>
            )}
          </>
        )
      }
    >
      {!choices && !error && (
        <p className="ui-panel-loading" role="status">
          Loading preview choices…
        </p>
      )}
      {choices && !featurePreviewCatalog.length && (
        <PanelEmpty icon={<FlaskConical size={20} aria-hidden="true" />}>
          No previews right now. New experiments show up here.
        </PanelEmpty>
      )}
      {choices &&
        featurePreviewCatalog.map((feature) => (
          <PanelRow
            key={feature.key}
            label={feature.name}
            htmlFor={`preview-${feature.key}`}
            help={feature.description}
          >
            <Switch
              id={`preview-${feature.key}`}
              aria-describedby={`preview-${feature.key}-help`}
              checked={choices[feature.key]}
              disabled={!canEdit || busy || Boolean(pending)}
              onChange={(e) => void save({ key: feature.key, enabled: e.target.checked })}
            />
          </PanelRow>
        ))}
    </Panel>
  )
}
