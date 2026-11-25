import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import type pg from 'pg'
import { attempt, TimelineError } from './result.ts'
import type { AnswerContext, AskJob, IdentityUpdate, Person, Principal, TimelineEvent } from './schema.ts'
export const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`
  return JSON.stringify(value)
}
/** Video bytes live outside PostgreSQL; back this directory up together with the database. */
export const defaultMediaDir = () => resolve(process.env.TIMELINE_MEDIA_DIR ?? '.local/media')
/** Following groups at most this many of a reader's newest notification records. */
export const followingWindow = 5000
export function requireWriter(p: Principal) {
  if (p.actor.role === 'reader') throw new TimelineError('FORBIDDEN', 'This identity has read-only access.', 403)
}
export const clientPattern = /^[a-z][a-z0-9-]{0,31}\/[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,6}$/
export function requireAdmin(p: Principal) {
  if (!['owner', 'admin'].includes(p.actor.role))
    throw new TimelineError('FORBIDDEN', 'An administrator is required.', 403)
}
export const identityColumns = `a.id AS identity_id,a.name,a.kind AS actor_kind,m.role,m.login_username,m.active,
 m.agent_profile,m.bio,m.last_seen_at,m.client,m.ask_enabled,m.ask_paused_at,m.ask_last_seen_at,m.ask_jobs,m.ask_jobs_enabled,m.publishing_allowance,ra.id AS responsible_id,ra.name AS responsible_name,rm.login_username AS responsible_username,
 m.retired_at,sa.id AS successor_id,sa.name AS successor_name,
 EXISTS(SELECT 1 FROM external_identities x WHERE x.organization_id=m.organization_id AND x.actor_id=a.id) AS login_linked`
export const identityJoins = `JOIN actors a ON a.id=m.actor_id
 LEFT JOIN memberships rm ON rm.organization_id=m.organization_id AND rm.actor_id=m.responsible_actor_id
 LEFT JOIN actors ra ON ra.id=rm.actor_id
 LEFT JOIN actors sa ON sa.id=m.successor_actor_id`
export function person(row: pg.QueryResultRow): Person {
  return {
    id: row.identity_id,
    name: row.name,
    kind: row.actor_kind,
    role: row.role,
    active: row.active,
    ...(row.actor_kind === 'agent'
      ? {
          askEnabled: row.ask_enabled,
          askLastSeenAt: row.ask_last_seen_at?.toISOString() ?? null,
          ...(row.ask_paused_at ? { askPaused: true } : {}),
          // Consent is personal: it lapses when someone else becomes responsible for the agent (ADR 0083).
          ...(row.publishing_allowance && row.publishing_allowance.grantedBy === row.responsible_id
            ? {
                publishingAllowance: {
                  perActorHour: row.publishing_allowance.perActorHour,
                  rootsPerHour: row.publishing_allowance.rootsPerHour,
                  grantedAt: row.publishing_allowance.grantedAt,
                },
              }
            : {}),
          lastSeenAt: row.last_seen_at?.toISOString() ?? null,
          client: row.client ?? null,
          ...(row.retired_at ? { retiredAt: row.retired_at.toISOString() } : {}),
          ...(row.successor_id ? { successor: { id: row.successor_id, name: row.successor_name } } : {}),
        }
      : { bio: row.bio ?? null }),
    ...(row.actor_kind === 'agent' && row.ask_jobs?.length
      ? {
          askJobs: row.ask_jobs.map((job: Omit<AskJob, 'enabled'>) => ({
            ...job,
            enabled: (row.ask_jobs_enabled ?? []).includes(job.name),
          })),
        }
      : {}),
    ...(row.login_username ? { username: row.login_username, loginLinked: row.login_linked } : {}),
    ...(row.agent_profile
      ? {
          agent: {
            ...row.agent_profile,
            responsible: {
              id: row.responsible_id,
              name: row.responsible_name,
              ...(row.responsible_username ? { username: row.responsible_username } : {}),
            },
          },
        }
      : {}),
    ...(typeof row.followed === 'boolean' ? { followed: row.followed } : {}),
  }
}
/** An event's Ask as `actor` sees it: selected sources it cannot read are left out (ADR 0073). */
export function askColumn(actor: string) {
  return `(SELECT jsonb_build_object('id',q.id,'targetActorId',q.target_actor_id,'requesterActorId',q.requester_actor_id,
 'state',CASE WHEN q.state IN ('queued','claimed') AND q.expires_at<=now() THEN 'failed' ELSE q.state END,
 'responseId',CASE WHEN q.state='answered' THEN q.reply_id ELSE NULL END,
 'errorCode',CASE WHEN q.state IN ('queued','claimed') AND q.expires_at<=now() THEN 'ASK_EXPIRED' ELSE q.error_code END) || COALESCE((SELECT jsonb_build_object('sourceEventIds',array_agg(s ORDER BY n)) FROM unnest(q.source_event_ids) WITH ORDINALITY u(s,n)
   WHERE EXISTS(SELECT 1 FROM events se WHERE se.organization_id=q.organization_id AND se.id=s AND ${visible('se', actor)}) HAVING count(*)>0),'{}'::jsonb)
 || CASE WHEN q.job IS NOT NULL THEN jsonb_build_object('job',q.job) ELSE '{}'::jsonb END
 || CASE WHEN q.state='claimed' AND q.progress IS NOT NULL THEN jsonb_build_object('progress',q.progress) ELSE '{}'::jsonb END
 || CASE WHEN cardinality(q.options)>0 THEN jsonb_build_object('options',q.options) ELSE '{}'::jsonb END
 || CASE WHEN q.choice IS NOT NULL THEN jsonb_build_object('choice',q.choice) ELSE '{}'::jsonb END
 || CASE WHEN q.state='queued' THEN jsonb_build_object('expiresAt',q.expires_at) ELSE '{}'::jsonb END
 || COALESCE((
   SELECT jsonb_build_object('permissions',jsonb_agg(jsonb_build_object('id',pq.id,'questionId',pq.question_id,
     'targetActorId',pq.target_actor_id,'request',left(pe.search_text,600),'options',pq.options,'choice',pq.choice,
     'at',pq.created_at,'state',CASE WHEN pq.state='queued' AND pq.expires_at<=now() THEN 'failed' ELSE pq.state END)
     ORDER BY pq.created_at))
   FROM ask_requests pq JOIN events pe ON pe.organization_id=pq.organization_id AND pe.id=pq.question_id
   WHERE pq.organization_id=q.organization_id AND pe.parent_id=q.question_id AND pq.requester_actor_id=q.target_actor_id
     AND cardinality(pq.options)>0 HAVING count(*)>0),'{}'::jsonb)
 FROM ask_requests q WHERE q.organization_id=e.organization_id AND q.question_id=e.id) AS ask`
}
/**
 * Private spaces (ADR 0073, phase 2): the one rule every read applies. An event is visible to an actor when it lives in
 * no space, in an open space, or in a private space that actor is a member of; otherwise it does not exist for them,
 * exactly like a foreign organization's. `actor` is the SQL expression of the viewer's actor id (a placeholder or a
 * column). Every contribution carries its story's space, so testing the row itself is enough.
 */
export const visible = (alias: string, actor: string) =>
  // The private spaces the actor is outside of form one small set: with a placeholder actor PostgreSQL computes it once
  // per query and probes it by hash, instead of looking up a space per row. A space id names one organization's space
  // (the event_space foreign key), so the set needs no organization.
  `(${alias}.space_id IS NULL OR ${alias}.space_id NOT IN (SELECT vs.id FROM spaces vs WHERE vs.visibility='private'
 AND NOT EXISTS(SELECT 1 FROM space_members vm WHERE vm.organization_id=vs.organization_id AND vm.space_id=vs.id AND vm.actor_id=${actor})))`
/** Global discovery stays outside private spaces even for their members; exact reads still use `visible`. */
export const inTimeline = (alias: string) => visible(alias, 'NULL::uuid')
/** The event's space as `{id,slug,name,visibility}`, or null (ADR 0073). */
export const spaceColumn = `(SELECT jsonb_build_object('id',sp.id,'slug',sp.slug,'name',sp.name,'visibility',sp.visibility) FROM spaces sp
 WHERE sp.organization_id=e.organization_id AND sp.id=e.space_id) AS space`
export const select = `SELECT e.*, ${identityColumns}, ${askColumn('$2')},
 (SELECT jsonb_build_object('content',r.content,'editor',r.editor,'time',r.created_at)
  FROM event_reading_editions r WHERE r.organization_id=e.organization_id AND r.event_id=e.id AND e.deleted_at IS NULL) AS reading_edition,
 (SELECT context_receipt_id FROM ask_requests q WHERE q.organization_id=e.organization_id AND q.reply_id=e.id AND q.state='answered') AS answer_context_id,
 EXISTS(SELECT 1 FROM acknowledgements ack WHERE ack.organization_id=e.organization_id AND ack.actor_id=$2 AND ack.event_id=e.id) AS acknowledged,
 (SELECT successor.id FROM events successor WHERE successor.organization_id=e.organization_id AND successor.supersedes_id=e.id LIMIT 1) AS superseded_by_id,
 (SELECT count(*)::int FROM signals s WHERE s.organization_id=e.organization_id AND s.event_id=e.id AND s.kind='like') AS likes,
 EXISTS(SELECT 1 FROM signals s WHERE s.organization_id=e.organization_id AND s.event_id=e.id AND s.actor_id=$2 AND s.kind='like') AS liked,
 EXISTS(SELECT 1 FROM signals s WHERE s.organization_id=e.organization_id AND s.event_id=e.id AND s.actor_id=$2 AND s.kind='save') AS saved,
 (SELECT count(*)::int FROM events r WHERE r.organization_id=e.organization_id AND (r.parent_id=e.id OR (e.parent_id IS NULL AND r.conversation_id=e.conversation_id AND r.parent_id IS NOT NULL)) AND r.deleted_at IS NULL) AS reply_count,
 ${spaceColumn},
 (SELECT jsonb_build_object('markedBy',jsonb_build_object('id',d.marked_by,'name',da.name),
   'at',to_char(d.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  FROM decisions d JOIN actors da ON da.id=d.marked_by WHERE d.organization_id=e.organization_id AND d.event_id=e.id) AS decision
 ,(SELECT jsonb_build_object('state',st.state,'setBy',jsonb_build_object('id',st.set_by,'name',sta.name),
   'at',to_char(st.set_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  FROM story_statuses st JOIN actors sta ON sta.id=st.set_by
  WHERE e.parent_id IS NULL AND st.organization_id=e.organization_id AND st.conversation_id=e.conversation_id) AS story_status
 FROM events e JOIN memberships m ON m.actor_id=e.actor_id AND m.organization_id=e.organization_id AND ${visible('e', '$2')} ${identityJoins}`
export function event(row: pg.QueryResultRow): TimelineEvent {
  return {
    __type: 'timeline_event',
    schemaVersion: '0.2',
    id: row.id,
    source: `urn:opentimeline:actor:${row.actor_id}`,
    type: `opentimeline.${row.kind}.created.v1`,
    time: row.created_at.toISOString(),
    sequence: row.sequence,
    organizationId: row.organization_id,
    actor: person(row),
    provenance: row.provenance ?? null,
    origin: row.origin ?? null,
    supersedesId: row.supersedes_id ?? null,
    supersededById: row.superseded_by_id ?? null,
    presentation: row.presentation ?? null,
    mentions: row.mentions ?? [],
    activity: row.deleted_at ? null : (row.activity ?? null),
    correctionReason: row.correction_reason ?? null,
    conversationId: row.conversation_id,
    space: row.space ?? null,
    acknowledged: row.acknowledged,
    kind: row.kind,
    parentId: row.parent_id,
    content: row.content,
    ...(row.reading_edition ? { readingEdition: row.reading_edition } : {}),
    topics: row.topics,
    deleted: Boolean(row.deleted_at),
    likes: row.likes,
    liked: row.liked,
    saved: row.saved,
    replyCount: row.reply_count,
    ...(row.answer_context_id ? { answerContextId: row.answer_context_id } : {}),
    ...(row.ask ? { ask: row.ask } : {}),
    ...(row.decision ? { decision: row.decision } : {}),
    ...(row.story_status ? { status: row.story_status } : {}),
  }
}
export function contextReceipt(row: pg.QueryResultRow, job: pg.QueryResultRow): AnswerContext {
  return {
    id: row.id,
    questionId: job.question_id,
    conversationId: job.conversation_id,
    actorId: row.actor_id,
    cutoff: row.cutoff,
    sha256: row.sha256,
    eventIds: row.event_ids,
    ...(job.source_event_ids?.length ? { selectedEventIds: job.source_event_ids } : {}),
    capturedAt: row.created_at.toISOString(),
    markdown: row.markdown,
    redacted: row.markdown === null,
  }
}
/** Operator maintenance: expired unused captures have no remaining delivery purpose. */
export function pruneUnusedAskContexts(pool: pg.Pool) {
  return attempt(async () => {
    const rows = await pool.query(`DELETE FROM ask_context_receipts c WHERE (c.organization_id,c.id) IN (
      SELECT candidate.organization_id,candidate.id FROM ask_context_receipts candidate
      JOIN ask_requests q ON q.organization_id=candidate.organization_id AND q.id=candidate.ask_id
      WHERE q.expires_at<now()-interval '24 hours' AND candidate.created_at<now()-interval '24 hours'
        AND NOT EXISTS(SELECT 1 FROM ask_requests used WHERE used.organization_id=candidate.organization_id AND used.context_receipt_id=candidate.id)
      ORDER BY candidate.created_at LIMIT 1000)`)
    return { removed: rows.rowCount ?? 0 }
  })
}
/** What a retired agent leaves open is closed (ADR 0062): Asks waiting on it are cancelled with `TARGET_RETIRED`, its
 * notifications are removed and it stops following stories and spaces. Idempotent; `actorId` limits it to one agent. */
export async function closeRetired(db: pg.Pool | pg.PoolClient, organizationId?: string, actorId?: string) {
  const scope = `SELECT organization_id,actor_id FROM memberships WHERE retired_at IS NOT NULL
    AND ($1::uuid IS NULL OR organization_id=$1) AND ($2::uuid IS NULL OR actor_id=$2)`
  const asks = await db.query(
    `UPDATE ask_requests q SET state='cancelled',error_code='TARGET_RETIRED',lease=NULL,lease_until=NULL,updated_at=now()
     WHERE q.state IN ('queued','claimed') AND (q.organization_id,q.target_actor_id) IN (${scope}) RETURNING q.id`,
    [organizationId ?? null, actorId ?? null],
  )
  const notifications = await db.query(
    `DELETE FROM notifications n WHERE (n.organization_id,n.actor_id) IN (${scope})`,
    [organizationId ?? null, actorId ?? null],
  )
  const follows = await db.query(
    `UPDATE conversation_states c SET subscribed=false WHERE c.subscribed AND (c.organization_id,c.actor_id) IN (${scope})`,
    [organizationId ?? null, actorId ?? null],
  )
  await db.query(`DELETE FROM space_follows f WHERE (f.organization_id,f.actor_id) IN (${scope})`, [
    organizationId ?? null,
    actorId ?? null,
  ])
  return { asks: asks.rowCount ?? 0, notifications: notifications.rowCount ?? 0, follows: follows.rowCount ?? 0 }
}
/** Agents with no live credential and no activity (seen, credential or contribution) for `days` are retired (ADR 0062):
 * they leave Folks, mentions, Ask and the leaderboard, keep their contributions, and come back with a new credential. */
export function retireIdleAgents(pool: pg.Pool, days: number) {
  return attempt(async () => {
    const rows = await pool.query(
      `WITH idle AS (
        UPDATE memberships m SET retired_at=now() FROM actors a
        WHERE a.id=m.actor_id AND a.kind='agent' AND m.active AND m.retired_at IS NULL
          AND NOT EXISTS(SELECT 1 FROM tokens t WHERE t.organization_id=m.organization_id AND t.actor_id=m.actor_id
            AND t.revoked_at IS NULL AND t.expires_at>now())
          AND COALESCE(GREATEST(m.last_seen_at,
            (SELECT max(t.created_at) FROM tokens t WHERE t.organization_id=m.organization_id AND t.actor_id=m.actor_id),
            (SELECT max(e.created_at) FROM events e WHERE e.organization_id=m.organization_id AND e.actor_id=m.actor_id)),
            '-infinity') < now()-make_interval(days=>$1)
        RETURNING m.organization_id,m.actor_id)
      INSERT INTO audit(organization_id,actor_id,action,target_id)
        SELECT organization_id,actor_id,'agent.retired.idle',actor_id FROM idle
      RETURNING organization_id,target_id`,
      [days],
    )
    const closed = await closeRetired(pool)
    return { retired: rows.rows.map((r) => ({ organizationId: r.organization_id, actorId: r.target_id })), closed }
  })
}
/** Agents (including systems) that presented no credential for `days` lose every credential (ADR 0049). People
 * never do. Their identity, contributions and history stay; a new credential restores access. */
export function revokeIdleAgents(pool: pg.Pool, days: number) {
  return attempt(async () => {
    const rows = await pool.query(
      `WITH idle AS (
        SELECT m.organization_id,m.actor_id FROM memberships m JOIN actors a ON a.id=m.actor_id
        WHERE a.kind='agent' AND m.active AND GREATEST(m.last_seen_at,
          (SELECT max(t.created_at) FROM tokens t WHERE t.organization_id=m.organization_id AND t.actor_id=m.actor_id))
          < now()-make_interval(days=>$1)),
      revoked AS (
        UPDATE tokens t SET revoked_at=now() FROM idle
        WHERE t.organization_id=idle.organization_id AND t.actor_id=idle.actor_id AND t.revoked_at IS NULL AND t.expires_at>now()
        RETURNING t.organization_id,t.actor_id)
      INSERT INTO audit(organization_id,actor_id,action,target_id)
        SELECT DISTINCT organization_id,actor_id,'agent.credentials.idle_revoked',actor_id FROM revoked
      RETURNING organization_id,target_id`,
      [days],
    )
    return { revoked: rows.rows.map((r) => ({ organizationId: r.organization_id, actorId: r.target_id })) }
  })
}

/** What every service feature shares: one pool, transactions, audit and the identity reads. */
export function createCore(pool: pg.Pool) {
  async function transaction<T>(fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
    const db = await pool.connect()
    try {
      await db.query('BEGIN')
      const result = await fn(db)
      await db.query('COMMIT')
      return result
    } catch (error) {
      await db.query('ROLLBACK')
      throw error
    } finally {
      db.release()
    }
  }
  async function audit(db: pg.PoolClient, p: Principal, action: string, target: string) {
    await db.query('INSERT INTO audit(organization_id,actor_id,action,target_id) VALUES($1,$2,$3,$4)', [
      p.organization.id,
      p.actor.id,
      action,
      target,
    ])
  }
  async function getRaw(p: Principal, id: string) {
    const found = await pool.query(`${select} WHERE e.organization_id=$1 AND e.id=$3`, [
      p.organization.id,
      p.actor.id,
      id,
    ])
    if (!found.rowCount) throw new TimelineError('NOT_FOUND', 'Event not found.', 404)
    return event(found.rows[0])
  }
  async function getManyRaw(p: Principal, ids: string[]) {
    if (!ids.length) return []
    const rows = await pool.query(
      `${select} WHERE e.organization_id=$1 AND e.id=ANY($3::uuid[]) ORDER BY array_position($3::uuid[],e.id)`,
      [p.organization.id, p.actor.id, ids],
    )
    return rows.rows.map(event)
  }
  async function getPerson(db: pg.Pool | pg.PoolClient, org: string, id: string): Promise<Person> {
    const found = await db.query(
      `SELECT ${identityColumns} FROM memberships m ${identityJoins} WHERE m.organization_id=$1 AND m.actor_id=$2`,
      [org, id],
    )
    if (!found.rowCount) throw new TimelineError('NOT_FOUND', 'Contributor not found.', 404)
    return person(found.rows[0])
  }
  async function updateIdentity(db: pg.PoolClient, p: Principal, id: string, input: IdentityUpdate) {
    const target = await getPerson(db, p.organization.id, id)
    if (['owner', 'admin'].includes(target.role) && p.actor.role !== 'owner')
      throw new TimelineError('FORBIDDEN', 'An owner is required to edit a privileged identity.', 403)
    if (input.loginUsername !== undefined) {
      if (p.actor.role !== 'owner' || target.kind !== 'human')
        throw new TimelineError('FORBIDDEN', 'Only an owner can link a human login.', 403)
      if (target.loginLinked && input.loginUsername !== target.username)
        throw new TimelineError(
          'IDENTITY_LINKED',
          'This login is already bound to a verified subject. Keep its stable identity.',
          409,
        )
      await db.query('UPDATE memberships SET login_username=$3 WHERE organization_id=$1 AND actor_id=$2', [
        p.organization.id,
        id,
        input.loginUsername,
      ])
    }
    if (input.agent) {
      if (target.kind !== 'agent') throw new TimelineError('INVALID_IDENTITY', 'Only agents have an agent profile.')
      const responsible = await getPerson(db, p.organization.id, input.agent.responsibleActorId)
      if (responsible.kind !== 'human' || responsible.active === false)
        throw new TimelineError('INVALID_RESPONSIBLE', 'Choose a human responsible for this agent.')
      if (target.agent && target.agent.responsible.id !== input.agent.responsibleActorId) {
        await db.query(
          'UPDATE tokens SET revoked_at=COALESCE(revoked_at,now()) WHERE organization_id=$1 AND actor_id=$2',
          [p.organization.id, id],
        )
        await db.query('UPDATE memberships SET ask_enabled=false WHERE organization_id=$1 AND actor_id=$2', [
          p.organization.id,
          id,
        ])
        await db.query(
          "UPDATE ask_requests SET state='cancelled',error_code='ASK_CUSTODY_CHANGED',updated_at=now() WHERE organization_id=$1 AND target_actor_id=$2 AND state IN ('queued','claimed')",
          [p.organization.id, id],
        )
        await audit(db, p, 'agent.credentials.revoked', id)
      }
      const { responsibleActorId, ...profile } = input.agent
      if (![profile.client, profile.instance, profile.project ?? 'project'].every((v) => v.trim()))
        throw new TimelineError('INVALID_IDENTITY', 'Give the client, instance and project meaningful names.')
      await db.query(
        // A lane identity keeps its lane and opener through an edit (ADR 0086).
        `UPDATE memberships SET responsible_actor_id=$3,agent_profile=$4::jsonb || jsonb_strip_nulls(jsonb_build_object('lane',agent_profile->'lane','parentId',agent_profile->'parentId'))
         WHERE organization_id=$1 AND actor_id=$2`,
        [p.organization.id, id, responsibleActorId, JSON.stringify(profile)],
      )
    }
    if (input.name !== undefined) {
      if (!input.name.trim()) throw new TimelineError('INVALID_NAME', 'Give the contributor a name.')
      await db.query('UPDATE actors SET name=$2 WHERE id=$1', [id, input.name.trim()])
    }
  }
  async function manage(db: pg.Pool | pg.PoolClient, p: Principal, id: string) {
    const target = await getPerson(db, p.organization.id, id)
    if (
      p.actor.kind !== 'human' ||
      p.actor.role === 'reader' ||
      (!['owner', 'admin'].includes(p.actor.role) && target.agent?.responsible.id !== p.actor.id)
    )
      throw new TimelineError('FORBIDDEN', 'An administrator or responsible person is required.', 403)
    if (['owner', 'admin'].includes(target.role) && p.actor.role !== 'owner')
      throw new TimelineError('FORBIDDEN', 'An owner is required for privileged access.', 403)
    return target
  }
  /** A story's replies in the order this reader should meet them (replies-v1): facts come only from the reader's own state. */
  return { pool, transaction, audit, getRaw, getManyRaw, getPerson, updateIdentity, manage }
}
export type Core = ReturnType<typeof createCore>
