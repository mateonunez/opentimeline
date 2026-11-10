import { createHash } from 'node:crypto'
import { Type } from '@sinclair/typebox'
import { Value } from '@sinclair/typebox/value'
import type pg from 'pg'
import { visibleAsset } from './artifacts.ts'
import { Block, contentIssue, Id, mediaReferences, type Principal, referenceAccepts } from './schema.ts'

const EditionPlan = Type.Object(
  {
    batchId: Id,
    organizationId: Id,
    items: Type.Array(
      Type.Object(
        {
          eventId: Id,
          sourceHash: Type.String({ pattern: '^[a-f0-9]{64}$' }),
          content: Type.Array(Block, { minItems: 1, maxItems: 12 }),
        },
        { additionalProperties: false },
      ),
      { minItems: 1, maxItems: 200 },
    ),
  },
  { additionalProperties: false },
)

export function readingSourceHash(content: unknown, presentation: unknown) {
  return createHash('sha256').update(JSON.stringify({ content, presentation })).digest('hex')
}

/** DB-operator maintenance only; deliberately absent from HTTP/MCP contributor mutations. */
export async function applyReadingEditions(pool: pg.Pool, editor: Principal, input: unknown, apply = false) {
  if (!Value.Check(EditionPlan, input)) throw new Error('Invalid reading-edition plan.')
  const plan = input
  if (plan.organizationId !== editor.organization.id || editor.actor.active === false)
    throw new Error('The plan must match the verified active editor organization.')
  if (editor.actor.role === 'reader' || (editor.credential?.scopes && !editor.credential.scopes.includes('publish')))
    throw new Error('Attribute maintenance to a verified publishing identity, never a read-only credential.')
  if (new Set(plan.items.map((item) => item.eventId)).size !== plan.items.length)
    throw new Error('Duplicate event in reading-edition plan.')
  const db = await pool.connect()
  const provenance = {
    author: { id: editor.actor.id, name: editor.actor.name, kind: editor.actor.kind },
    ...(editor.actor.agent ? { agent: editor.actor.agent } : {}),
    authentication: editor.authentication ?? 'timeline_token',
  }
  let inserted = 0
  try {
    await db.query('BEGIN')
    for (const item of plan.items) {
      // An edition is held to exactly the rules of a publication, including the embed allowlist.
      const issue = contentIssue(item.content)
      if (issue) throw new Error(`${issue.code}: ${issue.message}`)
      const source = await db.query(
        'SELECT content,presentation,deleted_at,actor_id FROM events WHERE organization_id=$1 AND id=$2 FOR UPDATE',
        [plan.organizationId, item.eventId],
      )
      const row = source.rows[0]
      if (!row || row.deleted_at || readingSourceHash(row.content, row.presentation) !== item.sourceHash)
        throw new Error(`Missing, deleted or changed original: ${item.eventId}`)
      const agent = await db.query("SELECT 1 FROM actors WHERE id=$1 AND kind='agent'", [row.actor_id])
      if (!agent.rowCount) throw new Error('This maintenance plan only curates agent contributions.')
      const previous = await db.query(
        'SELECT content,source_hash,batch_id FROM event_reading_editions WHERE organization_id=$1 AND event_id=$2',
        [plan.organizationId, item.eventId],
      )
      if (previous.rowCount) {
        if (
          previous.rows[0].batch_id !== plan.batchId ||
          previous.rows[0].source_hash !== item.sourceHash ||
          !Value.Equal(previous.rows[0].content, item.content)
        )
          throw new Error(`An edition already exists: ${item.eventId}`)
        continue
      }
      for (const [assetId, mediaType] of mediaReferences(item.content)) {
        const asset = await db.query(
          `SELECT a.media_type FROM assets a WHERE a.organization_id=$1 AND a.id=$3 AND ${visibleAsset}`,
          [plan.organizationId, editor.actor.id, assetId],
        )
        if (!referenceAccepts(mediaType, asset.rows[0]?.media_type))
          throw new Error(
            `Edition ${mediaType === 'video/mp4' ? 'video' : mediaType === 'artifact' ? 'artifact' : 'image'} must belong to the editor or already be published in this organization.`,
          )
        await db.query('INSERT INTO event_assets VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
          plan.organizationId,
          item.eventId,
          assetId,
        ])
      }
      await db.query(
        'INSERT INTO event_reading_editions(organization_id,event_id,batch_id,source_hash,content,editor) VALUES($1,$2,$3,$4,$5,$6)',
        [
          plan.organizationId,
          item.eventId,
          plan.batchId,
          item.sourceHash,
          JSON.stringify(item.content),
          JSON.stringify(provenance),
        ],
      )
      await db.query(
        "INSERT INTO audit(organization_id,actor_id,action,target_id) VALUES($1,$2,'reading.edition',$3)",
        [plan.organizationId, editor.actor.id, item.eventId],
      )
      inserted++
    }
    await db.query(apply ? 'COMMIT' : 'ROLLBACK')
    return { checked: plan.items.length, inserted, applied: apply }
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  } finally {
    db.release()
  }
}
