'use client'
import { type Person, type Preferences, type RecentSearch, readerSearches } from '@opentimeline/events'
import { type ReactNode, useEffect, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { routes } from '@/lib/routes'
import { roleLabel } from '@/lib/utils'
import { inboxChanged } from './inbox'
import { preferencesSaved } from './keyboard-triage'
import { Button } from './ui/button'
import { Input, NativeSelect } from './ui/input'
import { Panel, PanelRow, SaveFooter } from './ui/panel'
import { Switch } from './ui/switch'

const message = (e: unknown) => (e instanceof Error ? e.message : 'The operation could not be completed.')
const readOnly = 'This credential can read these settings but not change them.'

/** A person's name, role and one-line bio (ADR 0050); `#profile` is where Edit profile lands. */
export function ProfileSettings({ person, canEdit }: { person: Person; canEdit: boolean }) {
  const [saved, setSaved] = useState(person.bio ?? ''),
    [bio, setBio] = useState(saved),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(false)
  return (
    <Panel
      id="profile"
      title="Profile"
      description={
        <>
          How you appear to this workspace. <a href={routes.profile('me')}>View your profile</a>
        </>
      }
      onSubmit={async () => {
        setBusy(true)
        setError('')
        setDone(false)
        try {
          const value = (await clientApi<Person>('me/profile', 'PUT', { bio })).bio ?? ''
          setSaved(value)
          setBio(value)
          setDone(true)
        } catch (e) {
          setError(message(e))
        } finally {
          setBusy(false)
        }
      }}
      footer={
        <SaveFooter
          dirty={bio !== saved}
          busy={busy}
          saved={done}
          error={error}
          disabled={!canEdit}
          note={canEdit ? '' : readOnly}
        />
      }
    >
      <PanelRow label="Name" help="Owners and admins manage names and roles.">
        <span className="ui-panel-value">
          {person.name}
          {person.username && <span> @{person.username}</span>}
        </span>
      </PanelRow>
      <PanelRow label="Role">
        <span className="ui-panel-value">{roleLabel(person.role)}</span>
      </PanelRow>
      <PanelRow
        label="Bio"
        htmlFor="profile-bio"
        stacked
        help={`${bio.length}/160 · One line about what you work on. Leave it empty to remove it.`}
      >
        <Input
          id="profile-bio"
          value={bio}
          maxLength={160}
          disabled={!canEdit || busy}
          aria-describedby="profile-bio-help"
          placeholder="Building the release train and its agents."
          onChange={(e) => setBio(e.target.value)}
        />
      </PanelRow>
    </Panel>
  )
}

/** Loads this reader's preferences once; every save sends the whole set and tells the app what changed. */
function usePreferences() {
  const [saved, setSaved] = useState<Preferences | null>(null),
    [draft, setDraft] = useState<Preferences | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(false)
  useEffect(() => {
    void clientApi<Preferences>('preferences')
      .then((value) => {
        setSaved(value)
        setDraft(value)
      })
      .catch((e) => setError(message(e)))
  }, [])
  async function save(next: Preferences) {
    setBusy(true)
    setError('')
    setDone(false)
    try {
      const value = await clientApi<Preferences>('preferences', 'PUT', next)
      setSaved(value)
      setDraft(value)
      setDone(true)
      window.dispatchEvent(new CustomEvent(preferencesSaved, { detail: value }))
      window.dispatchEvent(new Event(inboxChanged))
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return { saved, draft, setDraft, error, busy, done, save }
}

/** A card over the preferences: loading and retry until they arrive, then the rows and one Save. */
function PreferencesCard({
  title,
  description,
  canEdit,
  prefs,
  next,
  children,
}: {
  title: string
  description: ReactNode
  canEdit: boolean
  prefs: ReturnType<typeof usePreferences>
  /** What Save sends; it differs from the stored preferences when something changed. */
  next: Preferences | null
  children: (draft: Preferences) => ReactNode
}) {
  const { saved, draft, error, busy, done, save } = prefs
  if (!saved || !draft || !next)
    return (
      <Panel title={title} description={description}>
        {error ? (
          <div className="settings-recovery">
            <p className="form-error" role="alert">
              {error}
            </p>
            <Button size="sm" onClick={() => location.reload()}>
              Retry loading
            </Button>
          </div>
        ) : (
          <p className="ui-panel-loading" role="status">
            Loading your preferences…
          </p>
        )}
      </Panel>
    )
  return (
    <Panel
      title={title}
      description={description}
      onSubmit={() => void save(next)}
      footer={
        <SaveFooter
          dirty={JSON.stringify(next) !== JSON.stringify(saved)}
          busy={busy}
          saved={done}
          error={error}
          disabled={!canEdit}
          note={canEdit ? '' : readOnly}
        />
      }
    >
      <fieldset className="settings-fieldset" disabled={busy || !canEdit}>
        {children(draft)}
      </fieldset>
    </Panel>
  )
}

const topicList = (text: string) => [
  ...new Set(
    text
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
  ),
]

export function NotificationSettings({
  people,
  actorId,
  canEdit,
}: {
  people: Person[]
  actorId: string
  canEdit: boolean
}) {
  const prefs = usePreferences(),
    [topics, setTopics] = useState('')
  useEffect(() => setTopics(prefs.saved?.mutedTopics.join(', ') ?? ''), [prefs.saved])
  const { draft, setDraft } = prefs
  const others = people.filter((p) => p.id !== actorId)
  return (
    <PreferencesCard
      title="Notifications"
      description="What reaches your bell and your feed. Saved posts and direct links always stay available."
      canEdit={canEdit}
      prefs={prefs}
      next={draft && { ...draft, mutedTopics: topicList(topics) }}
    >
      {(p) => (
        <>
          <PanelRow label="Notify me about" htmlFor="notify-about" help="Which conversations reach your bell.">
            <NativeSelect
              id="notify-about"
              aria-describedby="notify-about-help"
              value={p.notifications}
              onChange={(e) => setDraft({ ...p, notifications: e.target.value as Preferences['notifications'] })}
            >
              <option value="participating">Participating conversations</option>
              <option value="mentions">Mentions only</option>
              <option value="none">No notifications</option>
            </NativeSelect>
          </PanelRow>
          <PanelRow
            label="Muted topics"
            htmlFor="muted-topics"
            stacked
            help="Comma-separated topic names, any case. They leave your feed and notifications."
          >
            <Input
              id="muted-topics"
              aria-describedby="muted-topics-help"
              maxLength={4800}
              placeholder="e.g. standup, release"
              value={topics}
              onChange={(e) => setTopics(e.target.value)}
            />
          </PanelRow>
          <PanelRow
            label="Muted contributors"
            stacked
            help={
              p.mutedActors.length
                ? `${p.mutedActors.length} muted. They leave your feed and notifications.`
                : 'Nobody is muted.'
            }
          >
            <details className="settings-disclosure muted-contributors">
              <summary>Choose contributors</summary>
              <ul className="settings-switch-list" aria-label="Muted contributors">
                {others.map((person) => (
                  <li key={person.id}>
                    <label htmlFor={`mute-${person.id}`}>
                      {person.name}
                      <span>{person.kind === 'agent' ? 'Agent' : 'Person'}</span>
                    </label>
                    <Switch
                      id={`mute-${person.id}`}
                      checked={p.mutedActors.includes(person.id)}
                      onChange={(e) =>
                        setDraft({
                          ...p,
                          mutedActors: e.target.checked
                            ? [...p.mutedActors, person.id]
                            : p.mutedActors.filter((id) => id !== person.id),
                        })
                      }
                    />
                  </li>
                ))}
              </ul>
            </details>
          </PanelRow>
        </>
      )}
    </PreferencesCard>
  )
}

export function ReadingSettings({ canEdit }: { canEdit: boolean }) {
  const prefs = usePreferences()
  return (
    <PreferencesCard
      title="Reading"
      description="How your reading shapes what For you shows you."
      canEdit={canEdit}
      prefs={prefs}
      next={prefs.draft}
    >
      {(p) => (
        <>
          <PanelRow
            label="Use my reading to tune For you"
            htmlFor="reading-signals"
            help="Only your own For you changes. Turning it off deletes what was recorded."
          >
            <Switch
              id="reading-signals"
              aria-describedby="reading-signals-help"
              checked={p.readingSignals !== false}
              onChange={(e) => prefs.setDraft({ ...p, readingSignals: e.target.checked })}
            />
          </PanelRow>
          <RecentSearches canEdit={canEdit} on={prefs.saved?.readingSignals !== false} />
          <details className="settings-disclosure settings-learn-more">
            <summary>Learn more</summary>
            <p>
              Story pages record how long you actively read, how far you scroll and which contributions you spend time
              on. It tunes only your own For you (the workspace feed report counts opened stories, never who), and it is
              deleted after 30 days. The words you search for are kept for {readerSearches.days} days, never from a
              private space or inside a single story.
            </p>
          </details>
        </>
      )}
    </PreferencesCard>
  )
}

/** The reader's own recent search words (ADR 0080): what is kept, and one button to forget it. */
function RecentSearches({ canEdit, on }: { canEdit: boolean; on: boolean }) {
  const [items, setItems] = useState<RecentSearch[] | null>(null),
    [error, setError] = useState('')
  useEffect(() => {
    if (on)
      void clientApi<{ items: RecentSearch[] }>('reading/searches')
        .then((value) => setItems(value.items))
        .catch((e) => setError(message(e)))
    else setItems([])
  }, [on])
  const shown = items?.slice(0, 8).map((item) => item.query) ?? []
  return (
    <PanelRow
      label="Recent searches"
      help={
        error ||
        (!on
          ? 'Nothing is kept while reading is off.'
          : !items
            ? 'Loading…'
            : items.length
              ? `${shown.join(' · ')}${items.length > shown.length ? ` · and ${items.length - shown.length} more` : ''}`
              : `Nothing kept. Words you search for stay here for ${readerSearches.days} days.`)
      }
    >
      <Button
        size="sm"
        disabled={!canEdit || !items?.length}
        title={canEdit ? undefined : readOnly}
        onClick={() =>
          void clientApi('reading/searches', 'DELETE')
            .then(() => setItems([]))
            .catch((e) => setError(message(e)))
        }
      >
        Clear
      </Button>
    </PanelRow>
  )
}

export function KeyboardSettings({ canEdit }: { canEdit: boolean }) {
  const prefs = usePreferences()
  return (
    <PreferencesCard
      title="Keyboard"
      description="Move through feeds and Following without the mouse. Press ? anywhere for every shortcut."
      canEdit={canEdit}
      prefs={prefs}
      next={prefs.draft}
    >
      {(p) => (
        <PanelRow
          label="Shortcut layout"
          htmlFor="keyboard-layout"
          help="Only the letters that move between cards change."
        >
          <NativeSelect
            id="keyboard-layout"
            aria-describedby="keyboard-layout-help"
            value={p.keyboardLayout ?? 'qwerty'}
            onChange={(e) => prefs.setDraft({ ...p, keyboardLayout: e.target.value as Preferences['keyboardLayout'] })}
          >
            <option value="qwerty">QWERTY: j and k move, e marks read</option>
            <option value="colemak">Colemak: n and e move, m marks read</option>
          </NativeSelect>
        </PanelRow>
      )}
    </PreferencesCard>
  )
}
