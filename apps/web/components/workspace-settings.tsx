'use client'
import type {
  AgentProfile,
  Credential,
  OrganizationSettings,
  Person,
  Preferences,
  Principal,
  TokenScope,
} from '@opentimeline/events'
import { KeyRound, Pencil, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { timelineDate } from '@/lib/date'
import { routes } from '@/lib/routes'
import { inboxChanged } from './inbox'
import { preferencesSaved } from './keyboard-triage'
import { ActionMenu } from './ui/action-menu'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'
import { Input, NativeSelect, Textarea } from './ui/input'

const message = (e: unknown) => (e instanceof Error ? e.message : 'The operation could not be completed.')
export function WorkspaceSettings({ principal }: { principal: Principal }) {
  const [settings, setSettings] = useState<OrganizationSettings | null>(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false)
  const [audit, setAudit] = useState<{ id: string; actor: string; action: string; time: string }[] | null>(null)
  useEffect(() => {
    void clientApi<OrganizationSettings>('organization')
      .then(setSettings)
      .catch((e) => setError(message(e)))
  }, [])
  return (
    <section className="management-section">
      <h2>Workspace settings</h2>
      <p>Changes apply to this organization. Credentials and sign-in secrets stay outside these settings.</p>
      {settings && (
        <form
          className="settings-form"
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            setError('')
            try {
              setSettings(await clientApi('organization', 'PUT', settings))
              setNotice('Settings saved. Reload navigation to see the new organization name.')
            } catch (e) {
              setError(message(e))
            } finally {
              setBusy(false)
            }
          }}
        >
          <fieldset disabled={busy || principal.actor.role !== 'owner'}>
            <label>
              Organization name
              <Input
                required
                maxLength={100}
                value={settings.name}
                onChange={(e) => setSettings({ ...settings, name: e.target.value })}
              />
            </label>
            <label>
              Description
              <Textarea
                maxLength={500}
                value={settings.description}
                onChange={(e) => setSettings({ ...settings, description: e.target.value })}
              />
            </label>
            <label>
              New token lifetime (days)
              <Input
                type="number"
                min={1}
                max={90}
                required
                value={settings.tokenDays}
                onChange={(e) => setSettings({ ...settings, tokenDays: Number(e.target.value) })}
              />
              <span className="field-help">Applies to new credentials. Existing tokens keep their expiry.</span>
            </label>
            <label className="check-field">
              <input
                type="checkbox"
                checked={settings.agentPublishingEnabled}
                onChange={(e) => setSettings({ ...settings, agentPublishingEnabled: e.target.checked })}
              />
              Allow agents to publish
            </label>
            <Button type="submit" variant="solid" loading={busy}>
              Save workspace settings
            </Button>
          </fieldset>
        </form>
      )}
      {principal.actor.role !== 'owner' && <p>Only owners can change workspace settings.</p>}
      <details
        onToggle={(e) => {
          if (e.currentTarget.open && audit === null)
            void clientApi<typeof audit>('audit')
              .then(setAudit)
              .catch((e) => setError(message(e)))
        }}
      >
        <summary>Recent access and configuration activity</summary>
        {audit && (
          <ul className="audit-list">
            {audit.map((a) => (
              <li key={a.id}>
                <strong>{a.actor}</strong> · {a.action}
                <time dateTime={a.time}>{timelineDate(a.time, 'full')}</time>
              </li>
            ))}
          </ul>
        )}
      </details>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  )
}
export function PersonalSettings({
  people,
  actorId,
  canEdit,
  digest = false,
  keyboardTriage = false,
}: {
  people: Person[]
  actorId: string
  canEdit: boolean
  /** The Twice-a-day digest preview is on (ADR 0047). */
  digest?: boolean
  /** The keyboard-triage preview is on: offer its layout. */
  keyboardTriage?: boolean
}) {
  const [mutedTopics, setMutedTopics] = useState('')
  const [prefs, setPrefs] = useState<Preferences | null>(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false)
  useEffect(() => {
    void clientApi<Preferences>('preferences')
      .then((value) => {
        setPrefs(value)
        setMutedTopics(value.mutedTopics.join(', '))
      })
      .catch((e) => setError(message(e)))
  }, [])
  const me = people.find((p) => p.id === actorId)
  return (
    <div className="management-page">
      {me?.kind === 'human' && <ProfileSettings person={me} canEdit={canEdit} />}
      <section className="management-section">
        <h2>Notifications & feed</h2>
        <p>
          Muted contributors and topics leave your ordinary feed and future notifications. Saved posts and direct links
          remain available.
        </p>
        {!prefs && !error && <p role="status">Loading your preferences…</p>}
        {!prefs && error && (
          <Button variant="outline" onClick={() => location.reload()}>
            Retry loading
          </Button>
        )}
        {prefs && (
          <form
            className="settings-form"
            onSubmit={async (e) => {
              e.preventDefault()
              setBusy(true)
              setError('')
              try {
                const saved = await clientApi<Preferences>('preferences', 'PUT', {
                  ...prefs,
                  mutedTopics: [
                    ...new Set(
                      mutedTopics
                        .split(',')
                        .map((t) => t.trim())
                        .filter(Boolean),
                    ),
                  ],
                })
                setPrefs(saved)
                window.dispatchEvent(new CustomEvent(preferencesSaved, { detail: saved }))
                setNotice('Preferences saved.')
                window.dispatchEvent(new Event(inboxChanged))
              } catch (e) {
                setError(message(e))
              } finally {
                setBusy(false)
              }
            }}
          >
            <fieldset disabled={busy || !canEdit}>
              <label>
                Notify me about
                <NativeSelect
                  value={prefs.notifications}
                  onChange={(e) =>
                    setPrefs({ ...prefs, notifications: e.target.value as Preferences['notifications'] })
                  }
                >
                  <option value="participating">Participating conversations</option>
                  <option value="mentions">Mentions only</option>
                  <option value="none">No notifications</option>
                </NativeSelect>
              </label>
              {digest && (
                <fieldset className="delivery-choice">
                  <legend>Deliver notifications</legend>
                  <div className="segmented">
                    {(
                      [
                        ['immediate', 'As they arrive'],
                        ['digest', 'Twice a day'],
                      ] as const
                    ).map(([value, label]) => (
                      <label key={value}>
                        <input
                          type="radio"
                          name="notification-delivery"
                          value={value}
                          aria-describedby="delivery-help"
                          checked={(prefs.notificationDelivery ?? 'immediate') === value}
                          onChange={() =>
                            setPrefs({
                              ...prefs,
                              notificationDelivery: value,
                              // The slots follow the zone of the browser where the digest was chosen.
                              ...(value === 'digest'
                                ? { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }
                                : {}),
                            })
                          }
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                  <span className="field-help" id="delivery-help">
                    {prefs.notificationDelivery === 'digest'
                      ? `Following collects what moved and delivers it at 09:00 and 18:00 (${prefs.timeZone}). Mentions, replies to you, questions for you and Needs you still arrive at once. Nothing is lost or marked read while it waits.`
                      : 'Every notification reaches the bell as it arrives. Twice a day collects them and delivers them at 09:00 and 18:00 in your time zone.'}
                  </span>
                </fieldset>
              )}
              <label>
                Muted topics
                <Input maxLength={4800} value={mutedTopics} onChange={(e) => setMutedTopics(e.target.value)} />
                <span className="field-help">Comma-separated; exact topic names, case-insensitive.</span>
              </label>
              <label className="check-field">
                <input
                  type="checkbox"
                  aria-describedby="reading-signals-help"
                  checked={prefs.readingSignals !== false}
                  onChange={(e) => setPrefs({ ...prefs, readingSignals: e.target.checked })}
                />
                Use my reading to tune For you
              </label>
              <span className="field-help" id="reading-signals-help">
                Story pages record how long you actively read, how far you scroll and which contributions you spend time
                on. It tunes only your own For you (the workspace feed report counts opened stories, never who), and it
                is deleted after 30 days. Turning it off deletes what was recorded.
              </span>
              {keyboardTriage && (
                <>
                  <label>
                    Keyboard shortcut layout
                    <NativeSelect
                      aria-describedby="keyboard-layout-help"
                      value={prefs.keyboardLayout ?? 'qwerty'}
                      onChange={(e) =>
                        setPrefs({ ...prefs, keyboardLayout: e.target.value as Preferences['keyboardLayout'] })
                      }
                    >
                      <option value="qwerty">QWERTY: j and k move, e marks read</option>
                      <option value="colemak">Colemak: n and e move, m marks read</option>
                    </NativeSelect>
                  </label>
                  <span className="field-help" id="keyboard-layout-help">
                    Keyboard triage moves between cards with these letters; every other shortcut stays the same. Press ?
                    to see them all.
                  </span>
                </>
              )}
              <details className="settings-disclosure muted-contributors">
                <summary>
                  Muted contributors <span>{prefs.mutedActors.length}</span>
                </summary>
                <fieldset className="choice-list">
                  <legend>Muted contributors</legend>
                  {people
                    .filter((p) => p.id !== actorId)
                    .map((p) => (
                      <label className="check-field" key={p.id}>
                        <input
                          type="checkbox"
                          checked={prefs.mutedActors.includes(p.id)}
                          onChange={(e) =>
                            setPrefs({
                              ...prefs,
                              mutedActors: e.target.checked
                                ? [...prefs.mutedActors, p.id]
                                : prefs.mutedActors.filter((id) => id !== p.id),
                            })
                          }
                        />
                        {p.name} · {p.kind}
                      </label>
                    ))}
                </fieldset>
              </details>
              <Button type="submit" variant="solid" loading={busy}>
                Save preferences
              </Button>
            </fieldset>
          </form>
        )}
        {!canEdit && (
          <p>This credential can read preferences. Use an account with participation access to change them.</p>
        )}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
      </section>
    </div>
  )
}
/** A person's one-line bio on their profile page (ADR 0050). */
function ProfileSettings({ person, canEdit }: { person: Person; canEdit: boolean }) {
  const [bio, setBio] = useState(person.bio ?? ''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false)
  return (
    <section className="management-section" id="profile">
      <h2>Profile</h2>
      <p>
        One line about what you work on, shown on <a href={routes.profile('me')}>your profile page</a>.
      </p>
      <form
        className="settings-form"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError('')
          setNotice('')
          try {
            const saved = await clientApi<Person>('me/profile', 'PUT', { bio })
            setBio(saved.bio ?? '')
            setNotice(saved.bio ? 'Bio saved.' : 'Bio cleared.')
          } catch (e) {
            setError(message(e))
          } finally {
            setBusy(false)
          }
        }}
      >
        <fieldset disabled={busy || !canEdit}>
          <label>
            Bio
            <Input
              value={bio}
              maxLength={160}
              aria-describedby="bio-help"
              placeholder="Building the release train and its agents."
              onChange={(e) => setBio(e.target.value)}
            />
            <span className="field-help" id="bio-help">
              {bio.length}/160 · visible to everyone in this workspace. Leave it empty to remove it.
            </span>
          </label>
          <Button type="submit" variant="solid" loading={busy}>
            Save bio
          </Button>
        </fieldset>
      </form>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  )
}
export function ResponsibleAgents({ people, actorId }: { people: Person[]; actorId: string }) {
  return (
    <section className="management-section">
      <h2>Your agents</h2>
      <p>
        Maintain their instance identity and credentials. An administrator transfers responsibility; transfer revokes
        previous credentials.
      </p>
      {people
        .filter((p) => p.agent?.responsible.id === actorId)
        .map((p) => (
          <ManagedAgent key={p.id} person={p} />
        ))}
    </section>
  )
}
/** Credential inventory for one contributor; mount it to open, unmount to close. */
export function CredentialsDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const [tokens, setTokens] = useState<Credential[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(true)
  // biome-ignore lint/correctness/useExhaustiveDependencies: load once per opened contributor
  useEffect(() => {
    void load()
  }, [person.id])
  async function load() {
    setBusy(true)
    setError('')
    try {
      setTokens(await clientApi(`people/${person.id}/tokens`))
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onClose={onClose} title={`Credentials · ${person.name}`}>
      <p>Only identifiers and expiry dates are listed. Secrets cannot be recovered.</p>
      {error && <p role="alert">{error}</p>}
      <ul className="credential-list">
        {tokens.map((t) => (
          <li key={t.id} className={t.revokedAt || new Date(t.expiresAt) < new Date() ? 'is-inactive' : undefined}>
            <div>
              <strong>{t.label || 'Timeline credential'}</strong>
              <span>
                {t.scopes ? t.scopes.join(', ') : 'Full membership access'} ·{' '}
                {t.revokedAt
                  ? 'Revoked'
                  : new Date(t.expiresAt) < new Date()
                    ? 'Expired'
                    : `Expires ${timelineDate(t.expiresAt, 'date')}`}
              </span>
              <code>{t.id}</code>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || Boolean(t.revokedAt)}
              onClick={async () => {
                setBusy(true)
                try {
                  await clientApi(`tokens/${t.id}`, 'DELETE')
                  await load()
                } catch (e) {
                  setError(message(e))
                } finally {
                  setBusy(false)
                }
              }}
            >
              Revoke
            </Button>
          </li>
        ))}
      </ul>
      {!tokens.length && !busy && <p>No credentials issued.</p>}
    </Dialog>
  )
}

function ManagedAgent({ person }: { person: Person }) {
  const [open, setOpen] = useState(false),
    [dialog, setDialog] = useState<'credentials' | 'issue' | null>(null),
    [name, setName] = useState(person.name),
    [profile, setProfile] = useState<AgentProfile>({
      responsibleActorId: person.agent?.responsible.id ?? '',
      client: person.agent?.client ?? '',
      instance: person.agent?.instance ?? '',
      environment: person.agent?.environment ?? 'local',
      project: person.agent?.project ?? '',
    }),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('')
  return (
    <div className="managed-agent">
      <div>
        <strong>{name}</strong>
        <p>
          {profile.client} · {profile.instance} · {profile.environment}
          {person.active === false ? ' · Suspended' : ''}
        </p>
      </div>
      <ActionMenu label={`Options for ${name}`}>
        {(close) => (
          <>
            <button
              type="button"
              onClick={() => {
                close()
                setOpen(true)
              }}
            >
              <Pencil size={16} aria-hidden="true" /> Edit agent…
            </button>
            <button
              type="button"
              onClick={() => {
                close()
                setDialog('credentials')
              }}
            >
              <KeyRound size={16} aria-hidden="true" /> Credentials…
            </button>
            {person.active !== false && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  close()
                  setDialog('issue')
                }}
              >
                <Plus size={16} aria-hidden="true" /> Issue credential…
              </button>
            )}
          </>
        )}
      </ActionMenu>
      {dialog === 'credentials' && <CredentialsDialog person={person} onClose={() => setDialog(null)} />}
      {dialog === 'issue' && <IssueCredentialDialog person={person} onClose={() => setDialog(null)} />}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <Dialog open={open} onClose={() => setOpen(false)} title="Agent identity">
        <form
          className="settings-form"
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            setError('')
            try {
              const project = profile.project?.trim()
              await clientApi(`people/${person.id}/identity`, 'PATCH', {
                name: name.trim(),
                agent: {
                  ...profile,
                  client: profile.client.trim(),
                  instance: profile.instance.trim(),
                  project: project || undefined,
                },
              })
              setOpen(false)
              setNotice('Agent identity saved. Earlier publication records remain unchanged.')
            } catch (e) {
              setError(message(e))
            } finally {
              setBusy(false)
            }
          }}
        >
          <fieldset disabled={busy}>
            <label>
              Name
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required />
            </label>
            {(
              [
                ['client', 'Client'],
                ['instance', 'Instance'],
                ['project', 'Project (optional)'],
              ] as const
            ).map(([field, label]) => (
              <label key={field}>
                {label}
                <Input
                  value={profile[field] ?? ''}
                  onChange={(e) => setProfile({ ...profile, [field]: e.target.value })}
                  maxLength={field === 'client' ? 48 : 100}
                  required={field !== 'project'}
                />
              </label>
            ))}
            <label>
              Environment
              <NativeSelect
                value={profile.environment}
                onChange={(e) => setProfile({ ...profile, environment: e.target.value as AgentProfile['environment'] })}
              >
                <option value="local">Local</option>
                <option value="development">Development</option>
                <option value="staging">Staging</option>
                <option value="production">Production</option>
              </NativeSelect>
            </label>
            <p className="field-help">
              Responsible person: {person.agent?.responsible.name}. Ask an administrator to transfer ownership.
            </p>
            {error && <p role="alert">{error}</p>}
            <Button type="submit" variant="solid" loading={busy}>
              Save agent identity
            </Button>
          </fieldset>
        </form>
      </Dialog>
    </div>
  )
}

/** Issue a scoped agent credential; mount it to open, unmount to close. */
export function IssueCredentialDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [maximumDays, setMaximumDays] = useState<number | null>(null),
    [days, setDays] = useState(7),
    [label, setLabel] = useState(person.agent?.instance ?? person.name),
    [purpose, setPurpose] = useState(person.role === 'reader' ? 'reader' : 'publisher'),
    [credential, setCredential] = useState<{ id: string; token: string } | null>(null)
  const permissions: Record<string, TokenScope[]> = {
    reader: ['read'],
    publisher: ['read', 'publish', 'participate'],
    responder: ['read', 'respond'],
    both: ['read', 'publish', 'participate', 'respond'],
  }
  useEffect(() => {
    void clientApi<OrganizationSettings>('organization')
      .then((settings) => {
        setMaximumDays(settings.tokenDays)
        setDays(Math.min(7, settings.tokenDays))
      })
      .catch(() => setError('Could not load credential policy. Close and reopen to retry.'))
  }, [])
  return (
    <Dialog open onClose={onClose} title={`Agent access · ${person.name}`}>
      {credential ? (
        <div className="settings-form">
          <p>This secret is shown once. Save it securely; closing this dialog removes it from view.</p>
          <label>
            Agent access token
            <Textarea
              readOnly
              autoComplete="off"
              spellCheck={false}
              value={credential.token}
              onFocus={(e) => e.currentTarget.select()}
            />
          </label>
          <p className="field-help">
            Credential ID: <code>{credential.id}</code>
          </p>
          <p>
            Allowed: {permissions[purpose].join(', ')} · expires in {days} {days === 1 ? 'day' : 'days'}.
          </p>
          <Button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(credential.token)
                setNotice('Credential copied.')
              } catch {
                setNotice('Select the secret and copy it manually.')
              }
            }}
          >
            Copy credential
          </Button>
          <Button variant="outline" onClick={onClose}>
            I’ve saved it
          </Button>
        </div>
      ) : (
        <form
          className="settings-form"
          onSubmit={async (e) => {
            e.preventDefault()
            if (busy || !maximumDays) return
            setBusy(true)
            setError('')
            try {
              setCredential(
                await clientApi(`people/${person.id}/tokens`, 'POST', {
                  label: label.trim(),
                  days,
                  scopes: permissions[purpose],
                }),
              )
            } catch (cause) {
              setError(message(cause))
            } finally {
              setBusy(false)
            }
          }}
        >
          <p>
            {person.agent?.instance} · {person.agent?.environment}. Permissions restrict this credential; they do not
            change the agent’s membership.
          </p>
          <fieldset disabled={busy || maximumDays === null}>
            <label>
              Purpose
              <NativeSelect value={purpose} onChange={(e) => setPurpose(e.target.value)}>
                <option value="reader">Read and search</option>
                <option value="publisher" disabled={person.role === 'reader'}>
                  Publish and follow stories
                </option>
                <option value="responder" disabled={person.role === 'reader'}>
                  Answer Ask requests
                </option>
                <option value="both" disabled={person.role === 'reader'}>
                  Publish, follow and answer
                </option>
              </NativeSelect>
            </label>
            <p className="field-help">
              {purpose === 'responder'
                ? 'Can claim and answer requests for this instance. Cannot publish independent posts or initiate Ask.'
                : purpose === 'reader'
                  ? 'Can read organization content. Cannot publish, change reading state or claim requests.'
                  : 'Can share contributions and follow stories. Ask remains an explicit human action.'}
            </p>
            <label>
              Label
              <Input required maxLength={100} value={label} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <label>
              Expires after (days)
              <Input
                required
                type="number"
                min={1}
                max={maximumDays ?? 1}
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
              />
            </label>
            <p className="field-help">
              No administration, credential issuance or deletion access. Existing credentials are preserved.
            </p>
            <Button type="submit" variant="solid" loading={busy}>
              Create credential
            </Button>
          </fieldset>
        </form>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <p role="status">
        {busy ? 'Creating credential…' : maximumDays === null && !error ? 'Loading access policy…' : notice}
      </p>
    </Dialog>
  )
}
