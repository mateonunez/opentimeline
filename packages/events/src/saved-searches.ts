import type pg from 'pg'
import { attempt, TimelineError } from './result.ts'
import { normalizeSearchCriteria, type Principal, type SavedSearch, type SavedSearchWrite } from './schema.ts'

export function createSavedSearches(
  pool: pg.Pool,
  transaction: <T>(fn: (db: pg.PoolClient) => Promise<T>) => Promise<T>,
) {
  function edit<T>(p: Principal, change: (items: SavedSearch[]) => { items: SavedSearch[]; value: T }) {
    return attempt(() =>
      transaction(async (db) => {
        const rows = await db.query(
          'SELECT saved_searches FROM memberships WHERE organization_id=$1 AND actor_id=$2 AND active FOR UPDATE',
          [p.organization.id, p.actor.id],
        )
        if (!rows.rowCount) throw new TimelineError('NOT_FOUND', 'Account unavailable.', 404)
        const result = change(rows.rows[0].saved_searches)
        await db.query('UPDATE memberships SET saved_searches=$3 WHERE organization_id=$1 AND actor_id=$2', [
          p.organization.id,
          p.actor.id,
          JSON.stringify(result.items),
        ])
        return result.value
      }),
    )
  }
  return {
    savedSearches: (p: Principal) =>
      attempt(async (): Promise<{ items: SavedSearch[] }> => {
        const rows = await pool.query(
          'SELECT saved_searches FROM memberships WHERE organization_id=$1 AND actor_id=$2 AND active',
          [p.organization.id, p.actor.id],
        )
        if (!rows.rowCount) throw new TimelineError('NOT_FOUND', 'Account unavailable.', 404)
        return { items: rows.rows[0].saved_searches }
      }),
    saveSearch: (p: Principal, id: string, input: SavedSearchWrite) =>
      edit(p, (items) => {
        const query = normalizeSearchCriteria(input.query),
          name = input.name.trim()
        if (!query || !name || name.includes('\0') || /[\uD800-\uDFFF]/u.test(name))
          throw new TimelineError('INVALID_INPUT', 'Name the search and provide valid search criteria.')
        id = id.toLowerCase()
        const current = items.find((s) => s.id === id)
        const signature = JSON.stringify(query)
        const sameQuery = (s: SavedSearch) => JSON.stringify(normalizeSearchCriteria(s.query)) === signature
        if (items.some((s) => s.id !== id && sameQuery(s)))
          throw new TimelineError('SAVED_SEARCH_EXISTS', 'This search is already saved. Open Saved to manage it.', 409)
        if (!current && items.length >= 20)
          throw new TimelineError(
            'SAVED_SEARCH_LIMIT',
            'Keep up to 20 saved searches. Remove one before adding another.',
            409,
          )
        if (current?.name === name && sameQuery(current)) return { items, value: current }
        const now = new Date().toISOString(),
          saved = { id, name, query, createdAt: current?.createdAt ?? now, updatedAt: now }
        return { items: current ? items.map((s) => (s.id === id ? saved : s)) : [...items, saved], value: saved }
      }),
    deleteSavedSearch: (p: Principal, id: string) =>
      edit(p, (items) => ({
        items: items.filter((s) => s.id !== id.toLowerCase()),
        value: { removed: items.some((s) => s.id === id.toLowerCase()) },
      })),
  }
}
