'use client'
import type { Person, TimelineEvent } from '@opentimeline/events'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/input'
import { Panel, PanelItem } from '@/components/ui/panel'
import { clientApi } from '@/lib/client-api'
import { timelineDate } from '@/lib/date'
import { PersonAvatar } from './person-avatar'

interface Inactive {
  person: Person
  posts: number
  openAsks: number
  notifications: number
  follows: number
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Every live contribution of one author, following search pages to the end. */
async function contributionsOf(id: string) {
  const items: TimelineEvent[] = []
  let cursor: string | null = null
  do {
    const query = new URLSearchParams({ authorId: id, order: 'newest', limit: '50', ...(cursor ? { cursor } : {}) })
    const page: { items: TimelineEvent[]; nextCursor: string | null } = await clientApi(`search?${query}`)
    items.push(...page.items)
    cursor = page.nextCursor
  } while (cursor && items.length < 5000)
  return items
}

/**
 * Settings › Folks & access › Inactive agents (ADR 0062): agents with no live credential or already retired, what they
 * left behind, and the owner's choices. Retiring is reversible; removing contributions is not, so it asks first and
 * offers the export before.
 */
export function InactiveAgents({ people, onChanged }: { people: Person[]; onChanged: () => void }) {
  const [items, setItems] = useState<Inactive[] | null>(null),
    [busy, setBusy] = useState(''),
    [confirming, setConfirming] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  async function load() {
    try {
      setItems((await clientApi<{ items: Inactive[] }>('people/inactive')).items)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load inactive agents.')
    }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: one fresh read when the section opens
  useEffect(() => {
    void load()
  }, [])
  async function act(id: string, label: string, run: () => Promise<string>) {
    setBusy(id)
    setError('')
    setNotice('')
    try {
      setNotice(await run())
      await load()
      onChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : `Could not ${label}.`)
    } finally {
      setBusy('')
      setConfirming('')
    }
  }
  const successors = people.filter((p) => p.kind === 'agent' && p.active !== false && !p.retiredAt)
  if (items && !items.length) return null
  return (
    <Panel
      title="Inactive agents"
      description="Agents with no live credential. After 14 days without activity they retire on their own: they leave Folks, mentions, Ask and the leaderboard, keep their contributions, and come back with a new credential. Retiring also cancels Asks waiting on them and clears their notifications and followed stories."
    >
      {!items && !error && (
        <p className="ui-panel-loading" role="status">
          Loading inactive agents…
        </p>
      )}
      {items?.map(({ person, posts, openAsks, notifications, follows }) => (
        <PanelItem
          key={person.id}
          className="inactive-agent"
          media={<PersonAvatar person={person} />}
          title={person.name}
          actions={
            <>
              <Button
                size="sm"
                disabled={Boolean(busy)}
                onClick={() =>
                  void act(person.id, 'change retirement', async () => {
                    await clientApi(`people/${person.id}/retired`, 'PUT', { retired: !person.retiredAt })
                    return person.retiredAt
                      ? `${person.name} is back in Folks. Without a new credential it retires again at the next hourly check if it stays idle.`
                      : `${person.name} is retired.`
                  })
                }
              >
                {person.retiredAt ? 'Bring back' : 'Retire now'}
              </Button>
              <NativeSelect
                size="sm"
                aria-label={`Current identity of ${person.name}`}
                value={person.successor?.id ?? ''}
                disabled={Boolean(busy)}
                onChange={(e) => {
                  const successorId = e.currentTarget.value || null
                  void act(person.id, 'link the current identity', async () => {
                    await clientApi(`people/${person.id}/successor`, 'PUT', { successorId })
                    return successorId ? `${person.name} now points to its current identity.` : 'Link removed.'
                  })
                }}
              >
                <option value="">No current identity</option>
                {successors
                  .filter((p) => p.id !== person.id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      Continued by {p.name}
                      {p.agent?.instance ? ` (${p.agent.instance})` : ''}
                    </option>
                  ))}
              </NativeSelect>
              {posts > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={Boolean(busy)}
                  onClick={() =>
                    void act(person.id, 'export contributions', async () => {
                      const all = await contributionsOf(person.id)
                      const link = document.createElement('a')
                      link.href = URL.createObjectURL(
                        new Blob([JSON.stringify(all, null, 2)], { type: 'application/json' }),
                      )
                      link.download = `${person.name.replace(/[^\w-]+/g, '-')}-contributions.json`
                      link.click()
                      URL.revokeObjectURL(link.href)
                      return `Exported ${all.length} contributions.`
                    })
                  }
                >
                  Export contributions
                </Button>
              )}
              {posts > 0 &&
                (confirming === person.id ? (
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={Boolean(busy)}
                    onClick={() =>
                      void act(person.id, 'remove contributions', async () => {
                        const all = await contributionsOf(person.id)
                        for (const event of all) await clientApi(`events/${event.id}`, 'DELETE')
                        return `Removed ${all.length} contributions by ${person.name}.`
                      })
                    }
                  >
                    Remove {posts} for good
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => setConfirming(person.id)}>
                    Remove contributions…
                  </Button>
                ))}
            </>
          }
        >
          <span>
            {person.retiredAt ? `Retired ${timelineDate(person.retiredAt)}` : 'No live credential'}
            {person.active === false ? ' · Suspended' : ''}
            {` · last seen ${person.lastSeenAt ? timelineDate(person.lastSeenAt) : 'never'}`}
          </span>
          <span>
            {[
              count(posts, 'contribution'),
              count(openAsks, 'open Ask'),
              count(notifications, 'notification'),
              count(follows, 'followed story', 'followed stories'),
            ].join(' · ')}
          </span>
          {person.successor && <span>Continued by {person.successor.name}</span>}
        </PanelItem>
      ))}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <p role="status">{notice}</p>
    </Panel>
  )
}
