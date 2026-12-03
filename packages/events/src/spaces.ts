import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { attempt, TimelineError } from './result.ts'
import {
  askSourceLimit,
  type EventSpace,
  type Principal,
  type RecapSources,
  type Space,
  type SpaceMember,
  type SpaceRole,
  type SpaceUpdate,
  type SpaceWrite,
  spaceSlug,
} from './schema.ts'
import { type Core, visible } from './service-core.ts'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** SQL over a space `s`: `actor` (a placeholder) may read its stories, because it is open or they are a member. */
const readable = (actor: string) =>
  `(s.visibility='open' OR EXISTS(SELECT 1 FROM space_members sm WHERE sm.organization_id=s.organization_id AND sm.space_id=s.id AND sm.actor_id=${actor}))`
/** The condition naming a space by `$2`: its id when the reference has an id's shape, otherwise its slug in any case. */
export const spaceMatch = (ref: string) => (uuid.test(ref) ? 'id=$2::uuid' : 'lower(slug)=lower($2)')
const notFound = () => new TimelineError('SPACE_NOT_FOUND', 'Space not found.', 404)
/**
 * The live space a slug or id names in this organization, for an actor who may read it. A foreign, unknown, archived or
 * someone else's private space is not found (ADR 0073).
 */
export async function resolveSpace(
  db: pg.Pool | pg.PoolClient,
  organizationId: string,
  ref: string,
  actorId: string,
  { archived = false } = {},
) {
  const found = await db.query(
    `SELECT id,slug,name,visibility FROM spaces s WHERE organization_id=$1 AND ${archived ? '' : 'archived_at IS NULL AND '}${spaceMatch(ref)}
     AND ${readable('$3')}`,
    [organizationId, ref, actorId],
  )
  if (!found.rowCount) throw notFound()
  return found.rows[0] as EventSpace
}
function space(row: pg.QueryResultRow): Space {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    visibility: row.visibility,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    archivedAt: row.archived_at?.toISOString() ?? null,
    stories: row.stories,
    lastActivityAt: row.last_activity_at?.toISOString() ?? null,
    members: row.members,
    role: row.role ?? null,
    manageable: row.manageable,
    followed: row.followed,
  }
}
/**
 * A space as `$2` sees it. Story counts and activity pass the same visibility rule as every read, so an administrator
 * who is not a member of a private space sees its name and member count, and zero stories.
 */
const columns = `s.*,
 (SELECT count(*)::int FROM events e WHERE e.organization_id=s.organization_id AND e.space_id=s.id
   AND e.parent_id IS NULL AND e.supersedes_id IS NULL AND e.deleted_at IS NULL AND ${visible('e', '$2')}) AS stories,
 (SELECT e.created_at FROM events e WHERE e.organization_id=s.organization_id AND e.space_id=s.id AND ${visible('e', '$2')}
   ORDER BY e.sequence DESC LIMIT 1) AS last_activity_at,
 (SELECT count(*)::int FROM space_members c WHERE c.organization_id=s.organization_id AND c.space_id=s.id) AS members,
 (SELECT r.role FROM space_members r WHERE r.organization_id=s.organization_id AND r.space_id=s.id AND r.actor_id=$2) AS role,
 (viewer.role IN ('owner','admin') OR EXISTS(SELECT 1 FROM space_members g WHERE g.organization_id=s.organization_id
   AND g.space_id=s.id AND g.actor_id=$2 AND g.role='manager')
   OR (s.visibility='open' AND s.created_by=$2)) AND a.kind='human' AND viewer.role<>'reader' AS manageable,
 EXISTS(SELECT 1 FROM space_follows f WHERE f.organization_id=s.organization_id AND f.space_id=s.id AND f.actor_id=$2) AS followed`
const from = `spaces s JOIN memberships viewer ON viewer.organization_id=s.organization_id AND viewer.actor_id=$2
 JOIN actors a ON a.id=viewer.actor_id`
/** Who may see a private space exists: its members and the organization's administrators (ADR 0073). */
const listed = `(${readable('$2')} OR viewer.role IN ('owner','admin'))`
/** Spaces are arranged by people: an agent never creates, renames, archives or manages one. */
function requirePerson(p: Principal) {
  if (p.actor.kind !== 'human') throw new TimelineError('FORBIDDEN', 'Spaces are created and managed by people.', 403)
  if (p.actor.role === 'reader') throw new TimelineError('FORBIDDEN', 'This identity has read-only access.', 403)
}
const cannotManage = () =>
  new TimelineError('FORBIDDEN', 'Only the space’s managers or an administrator can change this.', 403)
/**
 * What a private space's non-members leave behind goes (ADR 0073): their notifications from its stories, their follows
 * of them and of the space itself (ADR 0075), and the Asks waiting on them there. What they already read stays read;
 * nothing else is kept for them.
 */
async function forgetNonMembers(db: pg.PoolClient, organizationId: string, spaceId: string) {
  const outside = `(SELECT 1 FROM space_members sm WHERE sm.organization_id=$1 AND sm.space_id=$2 AND sm.actor_id=%s)`
  const inSpace = `(SELECT conversation_id FROM events WHERE organization_id=$1 AND space_id=$2 AND parent_id IS NULL)`
  await db.query(
    `DELETE FROM notifications n USING events e WHERE n.organization_id=$1 AND e.organization_id=n.organization_id
     AND e.id=n.event_id AND e.space_id=$2 AND NOT EXISTS${outside.replace('%s', 'n.actor_id')}`,
    [organizationId, spaceId],
  )
  await db.query(
    `UPDATE conversation_states c SET subscribed=false WHERE c.organization_id=$1 AND c.subscribed
     AND c.conversation_id IN ${inSpace} AND NOT EXISTS${outside.replace('%s', 'c.actor_id')}`,
    [organizationId, spaceId],
  )
  await db.query(
    `DELETE FROM branch_follows b USING events e WHERE b.organization_id=$1 AND e.organization_id=b.organization_id
     AND e.id=b.branch_id AND e.space_id=$2 AND NOT EXISTS${outside.replace('%s', 'b.actor_id')}`,
    [organizationId, spaceId],
  )
  await db.query(
    `DELETE FROM space_follows f WHERE f.organization_id=$1 AND f.space_id=$2 AND NOT EXISTS${outside.replace('%s', 'f.actor_id')}`,
    [organizationId, spaceId],
  )
  await db.query(
    `UPDATE ask_requests q SET state='cancelled',error_code='ASK_CANCELLED',lease=NULL,lease_until=NULL,updated_at=now()
     WHERE q.organization_id=$1 AND q.state IN ('queued','claimed') AND q.conversation_id IN ${inSpace}
     AND NOT EXISTS${outside.replace('%s', 'q.target_actor_id')}`,
    [organizationId, spaceId],
  )
}

/** A private space always keeps a manager, so its membership never depends on an administrator stepping in. */
async function keepManager(db: pg.PoolClient, organizationId: string, spaceId: string) {
  const managers = await db.query(
    "SELECT 1 FROM space_members WHERE organization_id=$1 AND space_id=$2 AND role='manager' LIMIT 1",
    [organizationId, spaceId],
  )
  if (!managers.rowCount)
    throw new TimelineError('SPACE_LAST_MANAGER', 'Make someone else a manager before removing the last one.', 409)
}

/** A space keeps at most this many pinned stories (the `pinned-stories` preview, ADR 0075). */
export const pinLimit = 3

export function createSpaces({ pool, transaction, audit, getRaw, getManyRaw }: Core) {
  /** The space as this actor sees it; someone else's private space is not found unless they administer the organization. */
  async function load(db: pg.Pool | pg.PoolClient, p: Principal, id: string) {
    const found = await db.query(
      `SELECT ${columns} FROM ${from} WHERE s.organization_id=$1 AND ${uuid.test(id) ? 's.id=$3::uuid' : 'lower(s.slug)=lower($3)'} AND ${listed}`,
      [p.organization.id, p.actor.id, id],
    )
    if (!found.rowCount) throw notFound()
    return space(found.rows[0])
  }
  async function manageable(db: pg.PoolClient, p: Principal, id: string) {
    requirePerson(p)
    const current = await load(db, p, id)
    if (!current.manageable) throw cannotManage()
    // Changes to one space's members and visibility serialize, so the last manager is never removed by a race.
    await db.query('SELECT 1 FROM spaces WHERE organization_id=$1 AND id=$2 FOR UPDATE', [
      p.organization.id,
      current.id,
    ])
    const locked = await load(db, p, current.id)
    if (!locked.manageable) throw cannotManage()
    return locked
  }
  async function members(db: pg.Pool | pg.PoolClient, p: Principal, id: string) {
    const rows = await db.query(
      `SELECT sm.actor_id,sm.role,sm.created_at,a.name,a.kind FROM space_members sm JOIN actors a ON a.id=sm.actor_id
       WHERE sm.organization_id=$1 AND sm.space_id=$2 ORDER BY sm.role='manager' DESC,lower(a.name),a.id LIMIT 500`,
      [p.organization.id, id],
    )
    return rows.rows.map(
      (r): SpaceMember => ({
        actor: { id: r.actor_id, name: r.name, kind: r.kind },
        role: r.role,
        addedAt: r.created_at.toISOString(),
      }),
    )
  }
  /** The live latest revision of each pinned story, in pin order, as `p` may read it: `visible` drops the rest. */
  async function pins(p: Principal, spaceId: string) {
    const rows = await pool.query(
      `SELECT r.id FROM space_pins sp JOIN LATERAL (SELECT e.id,e.deleted_at FROM events e WHERE e.organization_id=sp.organization_id
       AND e.conversation_id=sp.conversation_id AND e.parent_id IS NULL ORDER BY e.sequence DESC LIMIT 1) r ON r.deleted_at IS NULL
       WHERE sp.organization_id=$1 AND sp.space_id=$2 ORDER BY sp.pinned_at,sp.conversation_id`,
      [p.organization.id, spaceId],
    )
    return {
      items: await getManyRaw(
        p,
        rows.rows.map((r) => r.id),
      ),
    }
  }
  return {
    /** Live spaces, by name; `archived: 'include'` adds archived ones after them. */
    spaces: (p: Principal, query: { archived?: 'include' } = {}) =>
      attempt(async (): Promise<{ items: Space[] }> => {
        const rows = await pool.query(
          `SELECT ${columns} FROM ${from} WHERE s.organization_id=$1 AND ($3 OR s.archived_at IS NULL) AND ${listed}
           ORDER BY s.archived_at IS NOT NULL,lower(s.name),s.id LIMIT 200`,
          [p.organization.id, p.actor.id, query.archived === 'include'],
        )
        return { items: rows.rows.map(space) }
      }),
    createSpace: (p: Principal, input: SpaceWrite) =>
      attempt(async () => {
        requirePerson(p)
        const name = input.name.trim(),
          slug = input.slug ?? spaceSlug(name)
        if (!name) throw new TimelineError('INVALID_SPACE', 'Give the space a name.')
        // A slug shaped like an id would be ambiguous wherever a space is named by slug or id.
        if (!/^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/.test(slug) || uuid.test(slug))
          throw new TimelineError(
            'INVALID_SPACE',
            'Give the space a short slug of lowercase letters, digits and hyphens.',
          )
        return transaction(async (db) => {
          const created = await db.query(
            `INSERT INTO spaces(organization_id,id,slug,name,description,created_by,visibility) VALUES($1,$2,$3,$4,$5,$6,$7)
             ON CONFLICT (organization_id,lower(slug)) DO NOTHING RETURNING id`,
            [
              p.organization.id,
              randomUUID(),
              slug,
              name,
              input.description?.trim() ?? '',
              p.actor.id,
              input.visibility ?? 'open',
            ],
          )
          if (!created.rowCount)
            throw new TimelineError('SPACE_SLUG_TAKEN', 'Another space already uses this slug. Choose another.', 409)
          // A private space starts with its creator as its first manager.
          if (input.visibility === 'private')
            await db.query(
              "INSERT INTO space_members(organization_id,space_id,actor_id,role,added_by) VALUES($1,$2,$3,'manager',$3)",
              [p.organization.id, created.rows[0].id, p.actor.id],
            )
          await audit(db, p, 'space.created', created.rows[0].id)
          return load(db, p, created.rows[0].id)
        })
      }),
    /** One space as the caller sees it, by slug or id: someone else's private space is not found (ADR 0073). */
    space: (p: Principal, id: string) => attempt(() => load(pool, p, id)),
    /**
     * Its managers or an administrator (for an open space also its creator) rename it, change its description or its
     * visibility; the slug stays. Making it private keeps the caller as a manager, and its stories leave every
     * non-member's notifications, follows and Asks; what they already read stays read.
     */
    updateSpace: (p: Principal, id: string, input: SpaceUpdate) =>
      attempt(async () => {
        requirePerson(p)
        if (input.name !== undefined && !input.name.trim())
          throw new TimelineError('INVALID_SPACE', 'Give the space a name.')
        return transaction(async (db) => {
          const current = await manageable(db, p, id)
          await db.query(
            'UPDATE spaces SET name=COALESCE($3,name),description=COALESCE($4,description),visibility=COALESCE($5,visibility),updated_at=now() WHERE organization_id=$1 AND id=$2',
            [
              p.organization.id,
              current.id,
              input.name?.trim() ?? null,
              input.description?.trim() ?? null,
              input.visibility ?? null,
            ],
          )
          if (input.visibility && input.visibility !== current.visibility) {
            if (input.visibility === 'private') {
              await db.query(
                `INSERT INTO space_members(organization_id,space_id,actor_id,role,added_by) VALUES($1,$2,$3,'manager',$3)
                 ON CONFLICT (organization_id,space_id,actor_id) DO UPDATE SET role='manager'`,
                [p.organization.id, current.id, p.actor.id],
              )
              await forgetNonMembers(db, p.organization.id, current.id)
            }
            await audit(db, p, `space.visibility.${input.visibility}`, current.id)
          }
          await audit(db, p, 'space.updated', current.id)
          return load(db, p, current.id)
        })
      }),
    /** A space's members: its members and the organization's administrators list them; others find no such space. */
    spaceMembers: (p: Principal, id: string) =>
      attempt(async (): Promise<{ items: SpaceMember[] }> => {
        const current = await load(pool, p, id)
        if (current.visibility === 'private' && !current.role && !current.manageable) throw notFound()
        return { items: await members(pool, p, current.id) }
      }),
    /**
     * A manager or an administrator adds a person or an agent of the organization, or changes their role (ADR 0073).
     * Managers are people; an agent is a member only, and never adds itself (agents manage nothing).
     */
    setSpaceMember: (p: Principal, id: string, actorId: string, role: SpaceRole) =>
      attempt(() =>
        transaction(async (db) => {
          const current = await manageable(db, p, id)
          const target = await db.query(
            `SELECT a.kind FROM memberships m JOIN actors a ON a.id=m.actor_id
             WHERE m.organization_id=$1 AND m.actor_id=$2 AND m.active AND m.retired_at IS NULL`,
            [p.organization.id, actorId],
          )
          if (!target.rowCount) throw new TimelineError('NOT_FOUND', 'Contributor not found.', 404)
          if (role === 'manager' && target.rows[0].kind !== 'human')
            throw new TimelineError('INVALID_SPACE_MEMBER', 'Managers are people; add an agent as a member.')
          await db.query(
            `INSERT INTO space_members(organization_id,space_id,actor_id,role,added_by) VALUES($1,$2,$3,$4,$5)
             ON CONFLICT (organization_id,space_id,actor_id) DO UPDATE SET role=EXCLUDED.role`,
            [p.organization.id, current.id, actorId, role, p.actor.id],
          )
          if (current.visibility === 'private') await keepManager(db, p.organization.id, current.id)
          await audit(db, p, 'space.member.set', current.id)
          return { items: await members(db, p, current.id) }
        }),
      ),
    /** A manager or an administrator removes a member; they lose the space's private stories at once. */
    removeSpaceMember: (p: Principal, id: string, actorId: string) =>
      attempt(() =>
        transaction(async (db) => {
          const current = await manageable(db, p, id)
          const removed = await db.query(
            'DELETE FROM space_members WHERE organization_id=$1 AND space_id=$2 AND actor_id=$3 RETURNING role',
            [p.organization.id, current.id, actorId],
          )
          if (removed.rowCount && current.visibility === 'private') {
            await keepManager(db, p.organization.id, current.id)
            await forgetNonMembers(db, p.organization.id, current.id)
          }
          if (removed.rowCount) await audit(db, p, 'space.member.removed', current.id)
          return { items: await members(db, p, current.id) }
        }),
      ),
    /**
     * Follow or unfollow a space (the `follow-space` preview, ADR 0075). Following needs a live space the caller reads;
     * unfollowing works on any space they can see, archived included. Following is a preference, never access.
     */
    followSpace: (p: Principal, id: string, followed: boolean) =>
      attempt(async () => {
        const current = await load(pool, p, id)
        if (followed) {
          if (current.archivedAt || (current.visibility === 'private' && !current.role)) throw notFound()
          // The insert re-checks readability; a follow a concurrent removal leaves behind reveals nothing, because the
          // notifications it creates and the For you lift both pass `visible`.
          await pool.query(
            `INSERT INTO space_follows(organization_id,space_id,actor_id) SELECT $1,s.id,$2 FROM spaces s
             WHERE s.organization_id=$1 AND s.id=$3 AND ${readable('$2')} ON CONFLICT DO NOTHING`,
            [p.organization.id, p.actor.id, current.id],
          )
        } else
          await pool.query('DELETE FROM space_follows WHERE organization_id=$1 AND space_id=$2 AND actor_id=$3', [
            p.organization.id,
            current.id,
            p.actor.id,
          ])
        return load(pool, p, current.id)
      }),
    /**
     * The stories a recap of a space reads (the `space-recap` preview, ADR 0075): those with a contribution since
     * `since` (at most eight days back) that the caller can read, most active first, then newest, up to an Ask's source
     * limit, each as its latest revision. `omitted` says how many more there were.
     */
    recapSources: (p: Principal, id: string, since: string) =>
      attempt(async (): Promise<RecapSources> => {
        const from = new Date(since)
        if (Number.isNaN(from.getTime()) || from.getTime() > Date.now() || Date.now() - from.getTime() > 8 * 86_400_000)
          throw new TimelineError('INVALID_RECAP_PERIOD', 'Recap a period that starts within the last eight days.')
        const space = await resolveSpace(pool, p.organization.id, id, p.actor.id)
        const rows = await pool.query(
          `WITH active AS (
             SELECT e.conversation_id,count(*)::int AS contributions,max(e.sequence) AS latest FROM events e
             WHERE e.organization_id=$1 AND e.space_id=$3 AND e.created_at>=$4 AND e.deleted_at IS NULL AND ${visible('e', '$2')}
             GROUP BY e.conversation_id)
           SELECT r.id,count(*) OVER()::int AS total FROM active a
           JOIN LATERAL (SELECT x.id,x.deleted_at FROM events x WHERE x.organization_id=$1 AND x.conversation_id=a.conversation_id
             AND x.parent_id IS NULL ORDER BY x.sequence DESC LIMIT 1) r ON r.deleted_at IS NULL
           ORDER BY a.contributions DESC,a.latest DESC LIMIT ${askSourceLimit}`,
          [p.organization.id, p.actor.id, space.id, from],
        )
        const stories = rows.rows[0]?.total ?? 0
        return {
          since: from.toISOString(),
          sourceEventIds: rows.rows.map((r) => r.id),
          stories,
          omitted: stories - rows.rowCount!,
        }
      }),
    /** A space's pinned stories in pin order (the `pinned-stories` preview, ADR 0075); a non-member reads none. */
    spacePins: (p: Principal, id: string) =>
      attempt(async () => {
        const current = await load(pool, p, id)
        // An administrator outside a private space gets what a missing space gives, as for its decisions.
        if (current.visibility === 'private' && !current.role) throw notFound()
        return pins(p, current.id)
      }),
    /**
     * Those who manage a space pin one of its live stories, up to three, in pin order. A story they cannot read is not
     * found; a reply or another space's story is `INVALID_PIN`. Pinning a pinned story changes nothing.
     */
    pinStory: (p: Principal, id: string, eventId: string) =>
      attempt(async () => {
        const current = await transaction(async (db) => {
          const current = await manageable(db, p, id)
          const story = await getRaw(p, eventId)
          if (story.parentId || story.deleted || story.space?.id !== current.id)
            throw new TimelineError('INVALID_PIN', 'Pin a live story of this space, not a reply.')
          const pinned = await db.query(
            'SELECT conversation_id FROM space_pins WHERE organization_id=$1 AND space_id=$2',
            [p.organization.id, current.id],
          )
          if (pinned.rows.some((r) => r.conversation_id === story.conversationId)) return current
          if (pinned.rowCount! >= pinLimit)
            throw new TimelineError(
              'PIN_LIMIT',
              `A space keeps at most ${pinLimit} pinned stories. Unpin one first.`,
              409,
            )
          await db.query(
            'INSERT INTO space_pins(organization_id,space_id,conversation_id,pinned_by) VALUES($1,$2,$3,$4)',
            [p.organization.id, current.id, story.conversationId, p.actor.id],
          )
          // The entry names the story, so the audit log hides it from whoever cannot read the story (ADR 0073).
          await audit(db, p, 'space.pinned', story.conversationId)
          return current
        })
        return pins(p, current.id)
      }),
    /**
     * Those who manage a space unpin a story, by any of its revisions' ids. A story they cannot read is not found, as
     * when pinning, so an administrator outside a private space changes nothing there.
     */
    unpinStory: (p: Principal, id: string, eventId: string) =>
      attempt(async () => {
        const current = await transaction(async (db) => {
          const current = await manageable(db, p, id)
          const story = await getRaw(p, eventId)
          const removed = await db.query(
            'DELETE FROM space_pins WHERE organization_id=$1 AND space_id=$2 AND conversation_id=$3',
            [p.organization.id, current.id, story.conversationId],
          )
          if (removed.rowCount) await audit(db, p, 'space.unpinned', story.conversationId)
          return current
        })
        return pins(p, current.id)
      }),
    /** An administrator archives a space: no new stories start there; its stories stay readable everywhere else. */
    archiveSpace: (p: Principal, id: string, archived: boolean) =>
      attempt(async () => {
        requirePerson(p)
        if (!['owner', 'admin'].includes(p.actor.role))
          throw new TimelineError('FORBIDDEN', 'An administrator is required.', 403)
        return transaction(async (db) => {
          const current = await load(db, p, id)
          if (Boolean(current.archivedAt) !== archived) {
            await db.query(
              `UPDATE spaces SET archived_at=${archived ? 'now()' : 'NULL'},updated_at=now() WHERE organization_id=$1 AND id=$2`,
              [p.organization.id, current.id],
            )
            await audit(db, p, archived ? 'space.archived' : 'space.unarchived', current.id)
          }
          return load(db, p, current.id)
        })
      }),
  }
}
