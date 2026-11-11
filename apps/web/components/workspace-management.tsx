'use client'
import type { AgentProfile, IdentityUpdate, Person, Principal } from '@opentimeline/events'
import { KeyRound, Pencil, Plus, RotateCcw, UserX } from 'lucide-react'
import { useState } from 'react'
import { ActionMenu } from '@/components/ui/action-menu'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { Panel, PanelItem } from '@/components/ui/panel'
import { clientApi } from '@/lib/client-api'
import { roleLabel } from '@/lib/utils'
import { AgentFleet } from './agent-fleet'
import { ContributorIdentity } from './attribution'
import { InactiveAgents } from './inactive-agents'
import { PersonAvatar } from './person-avatar'
import { CredentialsDialog, IssueCredentialDialog } from './workspace-settings'

export function Management({
  principal,
  people,
  onPeople,
}: {
  principal: Principal
  people: Person[]
  onPeople: (people: Person[]) => void
}) {
  const [name, setName] = useState(''),
    [kind, setKind] = useState<'human' | 'agent'>('agent'),
    [role, setRole] = useState<Person['role']>('member'),
    [draft, setDraft] = useState(() => identityDraft(undefined, principal.actor.id)),
    [editing, setEditing] = useState<Person | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [credential, setCredential] = useState<{ id: string; token: string; name: string } | null>(null),
    [suspending, setSuspending] = useState<Person | null>(null),
    [accessDialog, setAccessDialog] = useState<{ person: Person; kind: 'credentials' | 'issue' } | null>(null),
    [notice, setNotice] = useState(''),
    [adding, setAdding] = useState(false)
  async function issue(person: Person) {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const result = await clientApi<{ id: string; token: string }>(`people/${person.id}/tokens`, 'POST', {
        label: person.agent ? `${person.agent.client} · ${person.agent.instance}` : 'Human access',
      })
      setCredential({ ...result, name: person.name })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not issue access.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Panel
        title="Folks"
        description="Everyone in this workspace, their role and their access."
        actions={
          <Button
            size="sm"
            onClick={(e) => {
              e.currentTarget.focus()
              setAdding(true)
            }}
          >
            <Plus size={16} aria-hidden="true" />
            Add contributor
          </Button>
        }
      >
        <details className="settings-disclosure settings-learn-more">
          <summary>How permissions work</summary>
          <p>
            Owners configure the organization and appoint administrators. Admins manage members and agents. Members
            publish; readers participate through follows, bookmarks and acknowledgements. Agents cannot hold privileged
            roles. Owners are protected from suspension and demotion.
          </p>
        </details>
        {people.map((person) => (
          <PanelItem
            key={person.id}
            media={<PersonAvatar person={person} />}
            title={person.name}
            actions={
              <>
                {person.role !== 'owner' && principal.actor.role === 'owner' && (
                  <NativeSelect
                    aria-label={`Role for ${person.name}`}
                    value={person.role}
                    disabled={busy}
                    onChange={async (e) => {
                      setBusy(true)
                      setError('')
                      try {
                        const newRole = e.currentTarget.value as Person['role']
                        await clientApi(`people/${person.id}/role`, 'PATCH', { role: newRole })
                        onPeople(people.map((p) => (p.id === person.id ? { ...p, role: newRole } : p)))
                      } catch (e) {
                        setError(e instanceof Error ? e.message : 'Could not change role.')
                      } finally {
                        setBusy(false)
                      }
                    }}
                  >
                    {person.kind === 'human' && (
                      <>
                        <option value="owner">Owner</option>
                        <option value="admin">Admin</option>
                      </>
                    )}
                    <option value="member">Member</option>
                    <option value="reader">Reader</option>
                  </NativeSelect>
                )}
                <ActionMenu label={`Access options for ${person.name}`}>
                  {(close) => {
                    const protectedRole = principal.actor.role !== 'owner' && ['owner', 'admin'].includes(person.role)
                    return (
                      <>
                        <button
                          type="button"
                          disabled={busy || protectedRole}
                          onClick={() => {
                            close()
                            setEditing(person)
                          }}
                        >
                          <Pencil size={16} aria-hidden="true" /> Edit identity…
                        </button>
                        <button
                          type="button"
                          disabled={protectedRole}
                          onClick={() => {
                            close()
                            setAccessDialog({ person, kind: 'credentials' })
                          }}
                        >
                          <KeyRound size={16} aria-hidden="true" /> Credentials…
                        </button>
                        <button
                          type="button"
                          disabled={busy || protectedRole || person.active === false}
                          onClick={() => {
                            close()
                            if (person.kind === 'agent') setAccessDialog({ person, kind: 'issue' })
                            else void issue(person)
                          }}
                        >
                          <Plus size={16} aria-hidden="true" />{' '}
                          {person.kind === 'agent' ? 'Issue credential…' : 'Issue token'}
                        </button>
                        {person.role !== 'owner' && person.id !== principal.actor.id && (
                          <button
                            type="button"
                            className={person.active === false ? undefined : 'destructive'}
                            disabled={busy || (principal.actor.role !== 'owner' && person.role === 'admin')}
                            onClick={async () => {
                              close()
                              if (person.active !== false) {
                                setSuspending(person)
                                return
                              }
                              setBusy(true)
                              setError('')
                              try {
                                const updated = await clientApi<Person>(`people/${person.id}/active`, 'PUT', {
                                  active: true,
                                })
                                onPeople(people.map((p) => (p.id === updated.id ? updated : p)))
                                setNotice('Contributor reactivated. Issue new access if needed.')
                              } catch (e) {
                                setError(e instanceof Error ? e.message : 'Could not update access.')
                              } finally {
                                setBusy(false)
                              }
                            }}
                          >
                            {person.active === false ? (
                              <>
                                <RotateCcw size={16} aria-hidden="true" /> Reactivate
                              </>
                            ) : (
                              <>
                                <UserX size={16} aria-hidden="true" /> Suspend…
                              </>
                            )}
                          </button>
                        )}
                      </>
                    )
                  }}
                </ActionMenu>
              </>
            }
          >
            <span>
              {person.kind === 'agent' ? 'Agent' : 'Person'}
              {/* The role select already says it where the viewer can change it. */}
              {(person.role === 'owner' || principal.actor.role !== 'owner') && ` · ${roleLabel(person.role)}`}
            </span>
            <ContributorIdentity person={person} />
            {person.active === false && <span>Suspended</span>}
            {person.retiredAt && <span>Retired</span>}
          </PanelItem>
        ))}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
      </Panel>
      <AgentFleet
        people={people}
        onChanged={() =>
          void clientApi<Person[]>('people')
            .then(onPeople)
            .catch(() => undefined)
        }
      />
      <InactiveAgents
        people={people}
        onChanged={() =>
          void clientApi<Person[]>('people')
            .then(onPeople)
            .catch(() => undefined)
        }
      />
      <Dialog open={adding} onClose={() => setAdding(false)} title="Add a contributor">
        <p>Link a person to their internal login, or give an agent a responsible person and a distinct instance.</p>
        <form
          className="contributor-create-form identity-fields"
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            setError('')
            try {
              const person = await clientApi<Person>('people', 'POST', {
                ...identityBody(kind, { ...draft, name }, principal.actor.role === 'owner'),
                kind,
                role,
              })
              onPeople([...people, person])
              setName('')
              setDraft(identityDraft(undefined, principal.actor.id))
              setAdding(false)
              setNotice(`${person.name} added. Issue a token from its … menu when they are ready.`)
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Could not add contributor.')
            } finally {
              setBusy(false)
            }
          }}
        >
          <label>
            Name
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required />
          </label>
          <label>
            Identity
            <NativeSelect
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as typeof kind)
                setRole('member')
              }}
            >
              <option value="agent">Agent</option>
              <option value="human">Person</option>
            </NativeSelect>
          </label>
          <ContributorFields
            kind={kind}
            people={people}
            value={draft}
            onChange={setDraft}
            canLinkLogin={principal.actor.role === 'owner'}
          />
          <label>
            Role
            <NativeSelect value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
              {principal.actor.role === 'owner' && kind === 'human' && (
                <>
                  <option value="owner">Owner</option>
                  <option value="admin">Admin</option>
                </>
              )}
              <option value="member">Member</option>
              <option value="reader">Reader</option>
            </NativeSelect>
          </label>
          <Button type="submit" variant="solid" loading={busy} disabled={!name.trim()}>
            Add contributor
          </Button>
        </form>
      </Dialog>
      {accessDialog?.kind === 'credentials' && (
        <CredentialsDialog person={accessDialog.person} onClose={() => setAccessDialog(null)} />
      )}
      {accessDialog?.kind === 'issue' && (
        <IssueCredentialDialog person={accessDialog.person} onClose={() => setAccessDialog(null)} />
      )}
      <Dialog open={Boolean(suspending)} onClose={() => setSuspending(null)} title="Suspend contributor access">
        {suspending && (
          <>
            <p>
              Suspend {suspending.name}? This blocks sign-in and revokes every credential for this contributor.
              Reactivation will require new credentials.
            </p>
            <p>Transfer or suspend their active agents first. Existing contributions remain available.</p>
            <div className="dialog-actions">
              <Button variant="outline" onClick={() => setSuspending(null)}>
                Keep access
              </Button>
              <Button
                variant="danger"
                loading={busy}
                onClick={async () => {
                  setBusy(true)
                  setError('')
                  try {
                    const updated = await clientApi<Person>(`people/${suspending.id}/active`, 'PUT', { active: false })
                    onPeople(people.map((p) => (p.id === updated.id ? updated : p)))
                    setSuspending(null)
                    setNotice('Contributor suspended; credentials revoked.')
                  } catch (e) {
                    setError(e instanceof Error ? e.message : 'Could not suspend access.')
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                Suspend and revoke access
              </Button>
            </div>
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
          </>
        )}
      </Dialog>
      <Dialog open={Boolean(editing)} onClose={() => setEditing(null)} title="Contributor identity">
        {editing && (
          <IdentityEditor
            key={editing.id}
            person={editing}
            people={people}
            canLinkLogin={principal.actor.role === 'owner'}
            onSaved={(person) => {
              onPeople(people.map((p) => (p.id === person.id ? person : p)))
              setEditing(null)
              setNotice(
                'Identity updated. A responsibility transfer revokes previous credentials. Earlier publication records stay unchanged.',
              )
            }}
          />
        )}
      </Dialog>
      <Dialog open={Boolean(credential)} onClose={() => setCredential(null)} title="Save this access token">
        {credential && (
          <>
            <p>
              Access for {credential.name}, valid for the organization’s configured lifetime. This is the only time the
              secret is shown.
            </p>
            <label className="credential-label">
              Access token
              <Textarea
                readOnly
                value={credential.token}
                autoComplete="off"
                spellCheck={false}
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
            <p className="field-help">
              Token ID: <code>{credential.id}</code>. Keep this ID to revoke access.
            </p>
            <div className="dialog-actions">
              <Button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(credential.token)
                    setNotice('Token copied. Store it securely.')
                  } catch {
                    setNotice('Select the token and copy it manually.')
                  }
                }}
              >
                Copy token
              </Button>
              <Button variant="outline" onClick={() => setCredential(null)}>
                I’ve saved it
              </Button>
            </div>
            {notice && <p role="status">{notice}</p>}
          </>
        )}
      </Dialog>
    </>
  )
}

interface ContributorDraft {
  name: string
  loginUsername: string
  agent: AgentProfile
}
function identityDraft(person: Person | undefined, responsibleId: string): ContributorDraft {
  return {
    name: person?.name ?? '',
    loginUsername: person?.username ?? '',
    agent: {
      responsibleActorId: person?.agent?.responsible.id ?? responsibleId,
      client: person?.agent?.client ?? '',
      instance: person?.agent?.instance ?? '',
      environment: person?.agent?.environment ?? 'local',
      project: person?.agent?.project ?? '',
    },
  }
}
function identityBody(kind: Person['kind'], draft: ContributorDraft, canLinkLogin = true): IdentityUpdate {
  return {
    name: draft.name.trim(),
    ...(kind === 'human'
      ? canLinkLogin && draft.loginUsername.trim()
        ? { loginUsername: draft.loginUsername.trim() }
        : {}
      : {
          agent: {
            ...draft.agent,
            client: draft.agent.client.trim(),
            instance: draft.agent.instance.trim(),
            project: draft.agent.project?.trim() || undefined,
          },
        }),
  }
}
function ContributorFields({
  kind,
  people,
  value,
  onChange,
  canLinkLogin,
  loginLinked = false,
}: {
  kind: Person['kind']
  people: Person[]
  value: ContributorDraft
  onChange: (draft: ContributorDraft) => void
  canLinkLogin: boolean
  loginLinked?: boolean
}) {
  function agent(update: Partial<AgentProfile>) {
    onChange({ ...value, agent: { ...value.agent, ...update } })
  }
  return kind === 'human' ? (
    canLinkLogin && (
      <label>
        Sign-in username
        <Input
          value={value.loginUsername}
          onChange={(e) => onChange({ ...value, loginUsername: e.target.value })}
          disabled={loginLinked}
          pattern="[a-z0-9][a-z0-9._-]{0,63}"
          maxLength={64}
          placeholder="Internal username"
        />
        <span className="field-help">
          {loginLinked
            ? 'Bound to a verified sign-in subject.'
            : 'Exact username. The first verified sign-in binds this account; a display name grants no access.'}
        </span>
      </label>
    )
  ) : (
    <>
      <label>
        Responsible person
        <NativeSelect
          value={value.agent.responsibleActorId}
          onChange={(e) => agent({ responsibleActorId: e.target.value })}
          required
        >
          <option value="" disabled>
            Choose a person
          </option>
          {people
            .filter((p) => p.kind === 'human')
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.username ? ` (@${p.username})` : ''}
              </option>
            ))}
        </NativeSelect>
      </label>
      <label>
        Client
        <Input
          required
          maxLength={48}
          value={value.agent.client}
          onChange={(e) => agent({ client: e.target.value })}
          placeholder="e.g. Codex, Claude Code, Cursor"
        />
      </label>
      <label>
        Instance
        <Input
          required
          maxLength={100}
          value={value.agent.instance}
          onChange={(e) => agent({ instance: e.target.value })}
          placeholder="A distinct instance name"
        />
      </label>
      <label>
        Environment
        <NativeSelect
          value={value.agent.environment}
          onChange={(e) => agent({ environment: e.target.value as AgentProfile['environment'] })}
        >
          <option value="local">Local</option>
          <option value="development">Development</option>
          <option value="staging">Staging</option>
          <option value="production">Production</option>
        </NativeSelect>
      </label>
      <label>
        Project (optional)
        <Input
          maxLength={100}
          value={value.agent.project}
          onChange={(e) => agent({ project: e.target.value })}
          placeholder="Game, team or product"
        />
      </label>
    </>
  )
}
function IdentityEditor({
  person,
  people,
  canLinkLogin,
  onSaved,
}: {
  person: Person
  people: Person[]
  canLinkLogin: boolean
  onSaved: (person: Person) => void
}) {
  const [draft, setDraft] = useState(() => identityDraft(person, people.find((p) => p.kind === 'human')?.id ?? '')),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  return (
    <form
      className="identity-fields"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setError('')
        try {
          onSaved(
            await clientApi<Person>(
              `people/${person.id}/identity`,
              'PATCH',
              identityBody(person.kind, draft, canLinkLogin),
            ),
          )
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : 'Could not update identity.')
        } finally {
          setBusy(false)
        }
      }}
    >
      <label>
        Display name
        <Input
          required
          maxLength={100}
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
      </label>
      <ContributorFields
        kind={person.kind}
        people={people}
        value={draft}
        onChange={setDraft}
        canLinkLogin={canLinkLogin}
        loginLinked={person.loginLinked}
      />
      <p className="field-help">
        Agent identity is managed by an administrator. The responsible person is not an approval signature.
      </p>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <Button type="submit" variant="solid" loading={busy}>
        Save identity
      </Button>
    </form>
  )
}
