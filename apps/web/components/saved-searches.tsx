'use client'
import { normalizeSearchCriteria, type SavedSearch, type SavedSearchCriteria } from '@opentimeline/events'
import { ArrowUpRight, BookmarkPlus, Pencil, Trash2 } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { routes } from '@/lib/routes'
import { ActionMenu } from './ui/action-menu'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'
import { Input } from './ui/input'

const libraryHref = `${routes.view('saved')}#saved-searches`
function SavedSearchDialog({
  search,
  existing,
  onClose,
  onSaved,
}: {
  search: { id: string; name: string; query: SavedSearchCriteria }
  existing: boolean
  onClose: () => void
  onSaved: (saved: SavedSearch) => void
}) {
  const [name, setName] = useState(search.name),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const id = useId()
  async function save() {
    if (busy || !name.trim()) return
    setBusy(true)
    setError('')
    try {
      onSaved(
        await clientApi<SavedSearch>(`saved-searches/${search.id}`, 'PUT', { name: name.trim(), query: search.query }),
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save. Try again with this same search.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open title={existing ? 'Rename search' : 'Save search'} onClose={onClose}>
      <p className="field-help">
        A personal shortcut to these filters. Results stay live; saving does not subscribe you or invoke an agent.
      </p>
      <label htmlFor={id}>Search name</label>
      <Input
        id={id}
        value={name}
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            void save()
          }
        }}
      />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="solid" loading={busy} disabled={!name.trim()} onClick={() => void save()}>
          Save search
        </Button>
      </div>
    </Dialog>
  )
}
export function SaveSearchButton({ query, defaultName }: { query: SavedSearchCriteria; defaultName: string }) {
  const [editing, setEditing] = useState<{
    search: { id: string; name: string; query: SavedSearchCriteria }
    existing: boolean
  } | null>(null)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState(false)
  async function open() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const normalized = normalizeSearchCriteria(query)!
      const { items } = await clientApi<{ items: SavedSearch[] }>('saved-searches')
      const current = items.find((s) => JSON.stringify(normalizeSearchCriteria(s.query)) === JSON.stringify(normalized))
      setEditing({
        search: current ?? { id: crypto.randomUUID(), name: [...defaultName].slice(0, 60).join(''), query: normalized },
        existing: Boolean(current),
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open your saved searches. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button
        variant="outline"
        className="save-search-button"
        aria-label="Save this search"
        title="Save this search"
        aria-busy={busy}
        aria-disabled={busy}
        onClick={() => void open()}
      >
        <BookmarkPlus size={16} aria-hidden="true" />
        <span>{busy ? 'Opening…' : 'Save search'}</span>
      </Button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {saved && (
        <span className="saved-search-feedback" role="status">
          Saved. <a href={libraryHref}>View searches</a>
        </span>
      )}
      {editing && (
        <SavedSearchDialog
          search={editing.search}
          existing={editing.existing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            setSaved(true)
          }}
        />
      )}
    </>
  )
}
export function SavedSearchLibrary({ canManage }: { canManage: boolean }) {
  const [open, setOpen] = useState(false),
    [items, setItems] = useState<SavedSearch[]>([]),
    [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [editing, setEditing] = useState<SavedSearch | null>(null)
  useEffect(() => {
    if (location.hash === '#saved-searches') setOpen(true)
  }, [])
  useEffect(() => {
    if (!open || loaded) return
    let active = true
    setBusy(true)
    void clientApi<{ items: SavedSearch[] }>('saved-searches')
      .then((r) => {
        if (active) {
          setItems(r.items)
          setBusy(false)
          setLoaded(true)
          setError('')
        }
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not read saved searches.')
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => {
      active = false
    }
  }, [open, loaded])
  async function remove(search: SavedSearch) {
    setBusy(true)
    setError('')
    try {
      await clientApi(`saved-searches/${search.id}`, 'DELETE')
      setItems((current) => current.filter((s) => s.id !== search.id))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not remove this shortcut. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <details
      id="saved-searches"
      className="saved-search-library"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>Saved searches{loaded ? ` · ${items.length}` : ''}</summary>
      <p className="field-help">Your named searches. Reopening checks current results, permissions and mutes.</p>
      {busy && <p role="status">Loading…</p>}
      {error && (
        <p role="alert" className="form-error">
          {error}{' '}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setOpen(false)
              setError('')
            }}
          >
            Close and retry
          </Button>
        </p>
      )}
      {loaded && !items.length && <p className="field-help">Save a useful search from its results to find it here.</p>}
      <ul>
        {items.map((search) => (
          <li key={search.id}>
            <div>
              <a href={routes.search(search.query as Record<string, string>)}>
                {search.name}
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
              <p className="field-help">
                {[
                  search.query.q,
                  search.query.conversationId
                    ? 'One conversation'
                    : search.query.relatedTo
                      ? 'Related conversations'
                      : 'Workspace',
                  search.query.kind,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
            {canManage && (
              <ActionMenu label={`Options for saved search ${search.name}`}>
                <button type="button" disabled={busy} onClick={() => setEditing(search)}>
                  <Pencil size={16} aria-hidden="true" /> Rename
                </button>
                <button type="button" disabled={busy} onClick={() => void remove(search)}>
                  <Trash2 size={16} aria-hidden="true" /> Remove shortcut
                </button>
              </ActionMenu>
            )}
          </li>
        ))}
      </ul>
      {editing && (
        <SavedSearchDialog
          search={editing}
          existing
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setItems((current) => current.map((s) => (s.id === saved.id ? saved : s)))
            setEditing(null)
          }}
        />
      )}
    </details>
  )
}
