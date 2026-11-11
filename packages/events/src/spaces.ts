import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { attempt, TimelineError } from './result.ts'
import { type EventSpace, type Principal, type Space, type SpaceUpdate, type SpaceWrite, spaceSlug } from './schema.ts'
import type { Core } from './service-core.ts'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const privateUnavailable = () =>
  new TimelineError(
    'SPACE_PRIVATE_UNAVAILABLE',
    'Private spaces are not available yet. Keep this space open; every member can read its stories.',
    409,
  )
/** The condition naming a space by `$2`: its id when the reference has an id's shape, otherwise its slug in any case. */
export const spaceMatch = (ref: string) => (uuid.test(ref) ? 'id=$2::uuid' : 'lower(slug)=lower($2)')
const notFound = () => new TimelineError('SPACE_NOT_FOUND', 'Space not found.', 404)
/**
 * The live space a slug or id names in this organization. A foreign, unknown or archived space is not found (ADR 0073).
 */
export async function resolveSpace(db: pg.Pool | pg.PoolClient, organizationId: string, ref: string) {
  const found = await db.query(
    `SELECT id,slug,name FROM spaces WHERE organization_id=$1 AND archived_at IS NULL AND ${spaceMatch(ref)}`,
    [organizationId, ref],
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
  }
}
const columns = `s.*,
 (SELECT count(*)::int FROM events e WHERE e.organization_id=s.organization_id AND e.space_id=s.id
   AND e.parent_id IS NULL AND e.supersedes_id IS NULL AND e.deleted_at IS NULL) AS stories,
 (SELECT e.created_at FROM events e WHERE e.organization_id=s.organization_id AND e.space_id=s.id
   ORDER BY e.sequence DESC LIMIT 1) AS last_activity_at`
/** Spaces are arranged by people: an agent never creates, renames or archives one. */
function requirePerson(p: Principal) {
  if (p.actor.kind !== 'human') throw new TimelineError('FORBIDDEN', 'Spaces are created and managed by people.', 403)
  if (p.actor.role === 'reader') throw new TimelineError('FORBIDDEN', 'This identity has read-only access.', 403)
}

export function createSpaces({ pool, transaction, audit }: Core) {
  async function load(db: pg.Pool | pg.PoolClient, p: Principal, id: string) {
    const found = await db.query(`SELECT ${columns} FROM spaces s WHERE s.organization_id=$1 AND s.id=$2`, [
      p.organization.id,
      id,
    ])
    if (!found.rowCount) throw notFound()
    return space(found.rows[0])
  }
  return {
    /** Live spaces, by name; `archived: 'include'` adds archived ones after them. */
    spaces: (p: Principal, query: { archived?: 'include' } = {}) =>
      attempt(async (): Promise<{ items: Space[] }> => {
        const rows = await pool.query(
          `SELECT ${columns} FROM spaces s WHERE s.organization_id=$1 AND ($2 OR s.archived_at IS NULL)
           ORDER BY s.archived_at IS NOT NULL,lower(s.name),s.id LIMIT 200`,
          [p.organization.id, query.archived === 'include'],
        )
        return { items: rows.rows.map(space) }
      }),
    createSpace: (p: Principal, input: SpaceWrite) =>
      attempt(async () => {
        requirePerson(p)
        if (input.visibility === 'private') throw privateUnavailable()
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
            `INSERT INTO spaces(organization_id,id,slug,name,description,created_by) VALUES($1,$2,$3,$4,$5,$6)
             ON CONFLICT (organization_id,lower(slug)) DO NOTHING RETURNING id`,
            [p.organization.id, randomUUID(), slug, name, input.description?.trim() ?? '', p.actor.id],
          )
          if (!created.rowCount)
            throw new TimelineError('SPACE_SLUG_TAKEN', 'Another space already uses this slug. Choose another.', 409)
          await audit(db, p, 'space.created', created.rows[0].id)
          return load(db, p, created.rows[0].id)
        })
      }),
    /** Its creator or an administrator renames it or changes its description; the slug stays. */
    updateSpace: (p: Principal, id: string, input: SpaceUpdate) =>
      attempt(async () => {
        requirePerson(p)
        if (input.visibility === 'private') throw privateUnavailable()
        if (input.name !== undefined && !input.name.trim())
          throw new TimelineError('INVALID_SPACE', 'Give the space a name.')
        return transaction(async (db) => {
          const current = await load(db, p, id)
          if (current.createdBy !== p.actor.id && !['owner', 'admin'].includes(p.actor.role))
            throw new TimelineError('FORBIDDEN', 'Only the space’s creator or an administrator can edit it.', 403)
          await db.query(
            'UPDATE spaces SET name=COALESCE($3,name),description=COALESCE($4,description),updated_at=now() WHERE organization_id=$1 AND id=$2',
            [p.organization.id, current.id, input.name?.trim() ?? null, input.description?.trim() ?? null],
          )
          await audit(db, p, 'space.updated', current.id)
          return load(db, p, current.id)
        })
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
