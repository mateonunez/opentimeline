import { randomBytes, randomUUID } from 'node:crypto'
import { attempt, TimelineError } from './result.ts'
import {
  agentLanes,
  deploymentTier,
  type IdentityUpdate,
  type NewActor,
  type OrganizationSettings,
  type Person,
  type Preferences,
  type Principal,
  type ProfileUpdate,
  type PublishingAllowanceUpdate,
  type Role,
  type TokenScope,
} from './schema.ts'
import {
  type Core,
  closeRetired,
  digest,
  identityColumns,
  identityJoins,
  inTimeline,
  person,
  requireAdmin,
  visible,
} from './service-core.ts'
import { trackRecords } from './track-record.ts'

export function createPeople({ pool, transaction, audit, getPerson, updateIdentity, manage }: Core) {
  return {
    people: (p: Principal) =>
      attempt(async (): Promise<Person[]> => {
        const r = await pool.query(
          `SELECT ${identityColumns},EXISTS(SELECT 1 FROM follows f WHERE f.organization_id=m.organization_id AND f.actor_id=$2 AND f.target_id=a.id) AS followed FROM memberships m ${identityJoins} WHERE m.organization_id=$1 ORDER BY a.name LIMIT 200`,
          [p.organization.id, p.actor.id],
        )
        const records = await trackRecords(pool, p.organization.id)
        return r.rows.map((row) => {
          const found = person(row),
            record = records.get(found.id)
          return record ? { ...found, record } : found
        })
      }),
    /**
     * "Works on" for a profile: the six topics a contributor's live contributions carry most, over their whole history.
     * A reply counts its story's topics. Deleted and superseded contributions and the viewer's muted topics are left out.
     */
    topics: (p: Principal, id: string) =>
      attempt(async () => {
        const member = await pool.query('SELECT 1 FROM memberships WHERE organization_id=$1 AND actor_id=$2', [
          p.organization.id,
          id,
        ])
        if (!member.rowCount) throw new TimelineError('NOT_FOUND', 'Contributor not found.', 404)
        const r = await pool.query(
          `WITH mine AS (
             SELECT CASE WHEN cardinality(e.topics)>0 THEN e.topics ELSE root.topics END AS topics
             FROM events e
             LEFT JOIN events root ON root.organization_id=e.organization_id AND root.id=e.conversation_id
             WHERE e.organization_id=$1 AND e.actor_id=$2 AND e.deleted_at IS NULL AND ${visible('e', '$3')} AND ${inTimeline('e')}
               AND NOT EXISTS(SELECT 1 FROM events s WHERE s.organization_id=e.organization_id AND s.supersedes_id=e.id))
           SELECT min(t) AS label, count(*)::int AS count
           FROM mine, unnest(mine.topics) t, memberships viewer
           WHERE viewer.organization_id=$1 AND viewer.actor_id=$3
             AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(viewer.preferences->'mutedTopics') m WHERE lower(m)=lower(t))
           GROUP BY lower(t) ORDER BY count(*) DESC, min(t) LIMIT 6`,
          [p.organization.id, id, p.actor.id],
        )
        return { topics: r.rows as { label: string; count: number }[] }
      }),
    /** Settings › Folks & access (ADR 0062): agents with no live credential or already retired, with what they left. */
    inactiveAgents: (p: Principal) =>
      attempt(async () => {
        requireAdmin(p)
        const r = await pool.query(
          `SELECT ${identityColumns},
             (SELECT count(*)::int FROM events e WHERE e.organization_id=m.organization_id AND e.actor_id=a.id AND e.deleted_at IS NULL AND ${visible('e', '$2')}) AS posts,
             (SELECT count(*)::int FROM ask_requests q WHERE q.organization_id=m.organization_id AND q.target_actor_id=a.id AND q.state IN ('queued','claimed')) AS open_asks,
             (SELECT count(*)::int FROM notifications n JOIN events ne ON ne.organization_id=n.organization_id AND ne.id=n.event_id
               WHERE n.organization_id=m.organization_id AND n.actor_id=a.id AND ${visible('ne', '$2')}) AS notifications,
             (SELECT count(*)::int FROM conversation_states c WHERE c.organization_id=m.organization_id AND c.actor_id=a.id AND c.subscribed) AS follows
           FROM memberships m ${identityJoins}
           WHERE m.organization_id=$1 AND a.kind='agent' AND (m.retired_at IS NOT NULL OR NOT EXISTS(
             SELECT 1 FROM tokens t WHERE t.organization_id=m.organization_id AND t.actor_id=a.id AND t.revoked_at IS NULL AND t.expires_at>now()))
           ORDER BY m.last_seen_at NULLS FIRST, a.name`,
          // Counts pass the viewer's visibility (ADR 0073): an administrator outside a private space counts none of it.
          [p.organization.id, p.actor.id],
        )
        return {
          items: r.rows.map((row) => ({
            person: person(row),
            posts: row.posts as number,
            openAsks: row.open_asks as number,
            notifications: row.notifications as number,
            follows: row.follows as number,
          })),
        }
      }),
    /** Retire an agent now, or bring it back (ADR 0062). Retiring revokes its credentials and closes what it left open. */
    setRetired: (p: Principal, id: string, retired: boolean) =>
      attempt(() =>
        transaction(async (db) => {
          requireAdmin(p)
          const r = await db.query(
            `UPDATE memberships m SET retired_at=CASE WHEN $3 THEN COALESCE(m.retired_at,now()) END FROM actors a
             WHERE m.organization_id=$1 AND m.actor_id=$2 AND a.id=m.actor_id AND a.kind='agent' RETURNING m.retired_at`,
            [p.organization.id, id, retired],
          )
          if (!r.rowCount) throw new TimelineError('NOT_FOUND', 'Agent not found.', 404)
          if (retired) {
            await db.query(
              'UPDATE tokens SET revoked_at=now() WHERE organization_id=$1 AND actor_id=$2 AND revoked_at IS NULL AND expires_at>now()',
              [p.organization.id, id],
            )
            await closeRetired(db, p.organization.id, id)
          }
          await audit(db, p, retired ? 'agent.retired' : 'agent.reinstated', id)
          return { id, retiredAt: r.rows[0].retired_at?.toISOString() ?? null }
        }),
      ),
    /** Name the newer agent that continues an older identity, or clear it (ADR 0062). Authorship never moves. */
    setSuccessor: (p: Principal, id: string, successorId: string | null) =>
      attempt(() =>
        transaction(async (db) => {
          requireAdmin(p)
          if (successorId === id) throw new TimelineError('INVALID_SUCCESSOR', 'An agent cannot succeed itself.')
          if (successorId) {
            const next = await db.query(
              `SELECT m.successor_actor_id FROM memberships m JOIN actors a ON a.id=m.actor_id
               WHERE m.organization_id=$1 AND m.actor_id=$2 AND a.kind='agent'`,
              [p.organization.id, successorId],
            )
            if (!next.rowCount) throw new TimelineError('NOT_FOUND', 'Successor agent not found.', 404)
            if (next.rows[0].successor_actor_id === id)
              throw new TimelineError('INVALID_SUCCESSOR', 'Those two agents would succeed each other.')
          }
          const r = await db.query(
            `UPDATE memberships m SET successor_actor_id=$3 FROM actors a
             WHERE m.organization_id=$1 AND m.actor_id=$2 AND a.id=m.actor_id AND a.kind='agent' RETURNING m.actor_id`,
            [p.organization.id, id, successorId],
          )
          if (!r.rowCount) throw new TimelineError('NOT_FOUND', 'Agent not found.', 404)
          await audit(db, p, 'agent.successor.updated', id)
          return { id, successorId }
        }),
      ),
    /** The calling agent's own track record (ADR 0040), so it sees how people use its work. */
    record: (p: Principal) =>
      attempt(async () =>
        p.actor.kind === 'agent'
          ? (await trackRecords(pool, p.organization.id, p.actor.id)).get(p.actor.id)
          : undefined,
      ),
    follow: (p: Principal, id: string, active: boolean) =>
      attempt(async () => {
        const r = await pool.query('SELECT actor_id FROM memberships WHERE organization_id=$1 AND actor_id=$2', [
          p.organization.id,
          id,
        ])
        if (!r.rowCount) throw new TimelineError('NOT_FOUND', 'Contributor not found.', 404)
        if (active)
          await pool.query('INSERT INTO follows VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
            p.organization.id,
            p.actor.id,
            id,
          ])
        else
          await pool.query('DELETE FROM follows WHERE organization_id=$1 AND actor_id=$2 AND target_id=$3', [
            p.organization.id,
            p.actor.id,
            id,
          ])
        return { id, followed: active }
      }),
    createActor: (p: Principal, input: NewActor) =>
      attempt(async () => {
        requireAdmin(p)
        if (!input.name.trim()) throw new TimelineError('INVALID_NAME', 'Give the contributor a name.')
        if (
          (['owner', 'admin'].includes(input.role) && p.actor.role !== 'owner') ||
          (input.kind === 'agent' && ['owner', 'admin'].includes(input.role))
        )
          throw new TimelineError('FORBIDDEN', 'Only an owner can appoint administrators.', 403)
        if (input.kind === 'agent' && !input.agent)
          throw new TimelineError(
            'AGENT_IDENTITY_REQUIRED',
            'Link a responsible person and identify the agent instance.',
          )
        return transaction(async (db) => {
          const id = randomUUID()
          await db.query('INSERT INTO actors VALUES($1,$2,$3)', [id, input.name, input.kind])
          await db.query('INSERT INTO memberships(organization_id,actor_id,role) VALUES($1,$2,$3)', [
            p.organization.id,
            id,
            input.role,
          ])
          await updateIdentity(db, p, id, input)
          await audit(db, p, 'actor.created', id)
          return getPerson(db, p.organization.id, id)
        })
      }),
    setIdentity: (p: Principal, id: string, input: IdentityUpdate) =>
      attempt(async () => {
        return transaction(async (db) => {
          await db.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [p.organization.id])
          await manage(db, p, id)
          if (
            p.actor.role !== 'owner' &&
            p.actor.role !== 'admin' &&
            (input.loginUsername || (input.agent && input.agent.responsibleActorId !== p.actor.id))
          )
            throw new TimelineError('FORBIDDEN', 'An administrator must transfer responsibility.', 403)
          await db.query('SELECT actor_id FROM memberships WHERE organization_id=$1 AND actor_id=$2 FOR UPDATE', [
            p.organization.id,
            id,
          ])
          await updateIdentity(db, p, id, input)
          await audit(db, p, 'actor.identity.updated', id)
          return getPerson(db, p.organization.id, id)
        })
      }),
    /** Grant an agent session limits other than the defaults, or `null` to return to them (ADR 0083). */
    setPublishingAllowance: (p: Principal, id: string, allowance: PublishingAllowanceUpdate | null) =>
      attempt(() =>
        transaction(async (db) => {
          await db.query('SELECT actor_id FROM memberships WHERE organization_id=$1 AND actor_id=$2 FOR UPDATE', [
            p.organization.id,
            id,
          ])
          const target = await getPerson(db, p.organization.id, id)
          // Consent belongs to the agent's responsible person alone: an administrator cannot give it on their behalf.
          if (p.actor.kind !== 'human' || target.agent?.responsible.id !== p.actor.id)
            throw new TimelineError('FORBIDDEN', "Only this agent's responsible person can change its limits.", 403)
          await db.query('UPDATE memberships SET publishing_allowance=$3 WHERE organization_id=$1 AND actor_id=$2', [
            p.organization.id,
            id,
            allowance && { ...allowance, grantedBy: p.actor.id, grantedAt: new Date().toISOString() },
          ])
          await audit(db, p, allowance ? 'agent.allowance.granted' : 'agent.allowance.revoked', id)
          return getPerson(db, p.organization.id, id)
        }),
      ),
    /**
     * An agent opens, or resumes, the identity of one of its lanes (ADR 0086): `<client>-<lane>`, with the same responsible
     * person, environment and project, and a credential with the caller's scopes. A lane its responsible person closed
     * stays closed.
     */
    openLane: (p: Principal, lane: string) =>
      attempt(() =>
        transaction(async (db) => {
          const opener = p.actor.agent
          if (p.actor.kind !== 'agent' || !opener || !p.tokenId)
            throw new TimelineError('FORBIDDEN', 'Only an agent can open a lane for itself.', 403)
          if (opener.parentId) throw new TimelineError('FORBIDDEN', 'A lane cannot open lanes of its own.', 403)
          // One opener at a time, so two sessions starting together resume the same lane.
          await db.query('SELECT actor_id FROM memberships WHERE organization_id=$1 AND actor_id=$2 FOR UPDATE', [
            p.organization.id,
            p.actor.id,
          ])
          const client = `${opener.client}-${lane}`
          const existing = await db.query(
            `SELECT m.actor_id,m.active,m.retired_at FROM memberships m JOIN actors a ON a.id=m.actor_id
             WHERE m.organization_id=$1 AND a.kind='agent' AND m.responsible_actor_id=$2
               AND m.agent_profile->>'client'=$3 AND m.agent_profile->>'environment'=$4
               AND m.agent_profile->>'parentId'=$5
             ORDER BY m.active DESC, m.retired_at DESC NULLS FIRST LIMIT 1`,
            [p.organization.id, opener.responsible.id, client, opener.environment, p.actor.id],
          )
          let id: string = existing.rows[0]?.actor_id
          if (id && (!existing.rows[0].active || existing.rows[0].retired_at))
            throw new TimelineError(
              'LANE_CLOSED',
              'Your responsible person closed this lane. Tell them in your session; only they can reopen it.',
              409,
            )
          if (!id) {
            const opened = await db.query(
              "SELECT count(*)::int AS n FROM memberships WHERE organization_id=$1 AND agent_profile->>'parentId'=$2",
              [p.organization.id, p.actor.id],
            )
            if (opened.rows[0].n >= agentLanes.perAgent)
              throw new TimelineError(
                'LANE_LIMIT',
                `An agent can open ${agentLanes.perAgent} lanes. Ask your responsible person to retire unused ones.`,
                409,
              )
            id = randomUUID()
            await db.query('INSERT INTO actors VALUES($1,$2,$3)', [
              id,
              `${p.actor.name} · ${lane}`.slice(0, 100),
              'agent',
            ])
            await db.query(
              'INSERT INTO memberships(organization_id,actor_id,role,responsible_actor_id,agent_profile) VALUES($1,$2,$3,$4,$5)',
              [
                p.organization.id,
                id,
                'member',
                opener.responsible.id,
                JSON.stringify({
                  client,
                  instance: `${client}-${p.actor.id.slice(0, 8)}`,
                  environment: opener.environment,
                  ...(opener.project ? { project: opener.project } : {}),
                  lane,
                  parentId: p.actor.id,
                }),
              ],
            )
            await audit(db, p, 'agent.lane.opened', id)
          }
          // The lane's credential carries the opener's scopes and lifetime, never more.
          const current = await db.query(
            'SELECT created_at,expires_at,scopes FROM tokens WHERE organization_id=$1 AND id=$2 AND actor_id=$3',
            [p.organization.id, p.tokenId, p.actor.id],
          )
          const { created_at: created, expires_at: expires, scopes } = current.rows[0]
          const settings = await db.query('SELECT settings FROM organizations WHERE id=$1 FOR SHARE', [
            p.organization.id,
          ])
          const day = 24 * 60 * 60 * 1000
          const days = Math.max(
            1,
            Math.min(Math.round((expires.getTime() - created.getTime()) / day), settings.rows[0].settings.tokenDays),
          )
          const token = `tln_${randomBytes(32).toString('base64url')}`
          const tokenId = randomUUID()
          const issued = await db.query(
            "INSERT INTO tokens(id,organization_id,actor_id,digest,label,scopes,expires_at) VALUES($1,$2,$3,$4,$5,$6,now()+$7*interval '1 day') RETURNING expires_at",
            [tokenId, p.organization.id, id, digest(token), `lane ${lane}`, scopes, days],
          )
          await audit(db, p, 'token.created', tokenId)
          return {
            person: await getPerson(db, p.organization.id, id),
            token,
            expiresAt: issued.rows[0].expires_at.toISOString(),
          }
        }),
      ),
    setRole: (p: Principal, id: string, role: Role) =>
      attempt(async () => {
        if (p.actor.role !== 'owner') throw new TimelineError('FORBIDDEN', 'Only an owner can change roles.', 403)
        return transaction(async (db) => {
          await db.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [p.organization.id])
          const r = await db.query(
            "UPDATE memberships m SET role=$3 FROM actors a WHERE m.organization_id=$1 AND m.actor_id=$2 AND m.role<>'owner' AND a.id=m.actor_id AND (a.kind='human' OR $3 IN ('member','reader')) RETURNING m.actor_id",
            [p.organization.id, id, role],
          )
          if (!r.rowCount)
            throw new TimelineError(
              'NOT_FOUND',
              'Member not found, owner protected, or role not available to this identity.',
              404,
            )
          await audit(db, p, 'member.role.updated', id)
          return { id, role }
        })
      }),
    issueToken: (p: Principal, id: string, options: { label?: string; days?: number; scopes?: TokenScope[] } = {}) =>
      attempt(async () => {
        return transaction(async (db) => {
          const org = await db.query('SELECT settings FROM organizations WHERE id=$1 FOR SHARE', [p.organization.id])
          const target = await manage(db, p, id)
          if (target.active === false)
            throw new TimelineError('MEMBERSHIP_INACTIVE', 'Reactivate the contributor before issuing access.', 409)
          if (options.scopes && (target.kind !== 'agent' || !options.scopes.includes('read')))
            throw new TimelineError('INVALID_SCOPE', 'Scoped credentials require an agent and read access.')
          const tier = deploymentTier()
          if (target.kind === 'agent' && tier !== 'local' && !options.scopes)
            throw new TimelineError(
              'INVALID_SCOPE',
              'On a shared deployment, give an agent credential explicit scopes.',
            )
          const days = Math.min(
            options.days ?? org.rows[0].settings.tokenDays,
            target.kind === 'agent' && tier === 'hosted' ? 7 : 90,
          )
          if (days > org.rows[0].settings.tokenDays)
            throw new TimelineError('TOKEN_LIFETIME', 'Use the organization token lifetime or a shorter one.')
          const token = `tln_${randomBytes(32).toString('base64url')}`
          const tokenId = randomUUID()
          await db.query(
            "INSERT INTO tokens(id,organization_id,actor_id,digest,label,scopes,expires_at) VALUES($1,$2,$3,$4,$5,$7,now()+$6*interval '1 day')",
            [tokenId, p.organization.id, id, digest(token), options.label?.trim() ?? '', days, options.scopes ?? null],
          )
          await audit(db, p, 'token.created', tokenId)
          // A new credential brings a retired agent back (ADR 0062).
          await db.query('UPDATE memberships SET retired_at=NULL WHERE organization_id=$1 AND actor_id=$2', [
            p.organization.id,
            id,
          ])
          return { id: tokenId, token, expiresInDays: days, scopes: options.scopes ?? null }
        })
      }),
    organization: (p: Principal) =>
      attempt(async (): Promise<OrganizationSettings> => {
        const r = await pool.query('SELECT name,settings FROM organizations WHERE id=$1', [p.organization.id])
        return { name: r.rows[0].name, ...r.rows[0].settings }
      }),
    configure: (p: Principal, input: OrganizationSettings) =>
      attempt(() =>
        transaction(async (db) => {
          if (p.actor.role !== 'owner' || p.actor.kind !== 'human')
            throw new TimelineError('FORBIDDEN', 'An owner is required.', 403)
          if (!input.name.trim()) throw new TimelineError('INVALID_NAME', 'Give the organization a name.')
          const { name, ...settings } = input
          await db.query('UPDATE organizations SET name=$2,settings=$3 WHERE id=$1', [
            p.organization.id,
            name.trim(),
            JSON.stringify(settings),
          ])
          if (!settings.agentPublishingEnabled)
            await db.query(
              "UPDATE ask_requests SET state='cancelled',error_code='ASK_PAUSED',updated_at=now() WHERE organization_id=$1 AND state IN ('queued','claimed')",
              [p.organization.id],
            )
          await audit(db, p, 'organization.configured', p.organization.id)
          return input
        }),
      ),
    preferences: (p: Principal) =>
      attempt(async (): Promise<Preferences> => {
        const r = await pool.query('SELECT preferences FROM memberships WHERE organization_id=$1 AND actor_id=$2', [
          p.organization.id,
          p.actor.id,
        ])
        return r.rows[0].preferences
      }),
    /** A person's own profile (ADR 0050): a one-line bio, whitespace collapsed; an empty one clears it. */
    setProfile: (p: Principal, input: ProfileUpdate) =>
      attempt(async () => {
        if (p.actor.kind !== 'human') throw new TimelineError('INVALID_IDENTITY', 'Only people write a bio.', 403)
        const bio = input.bio.trim().replace(/\s+/g, ' ')
        if (bio.length > 160) throw new TimelineError('INVALID_INPUT', 'Keep the bio to 160 characters.')
        await pool.query('UPDATE memberships SET bio=$3 WHERE organization_id=$1 AND actor_id=$2', [
          p.organization.id,
          p.actor.id,
          bio || null,
        ])
        return getPerson(pool, p.organization.id, p.actor.id)
      }),
    setPreferences: (p: Principal, input: Preferences) =>
      attempt(async () => {
        const actors = await pool.query(
          'SELECT actor_id FROM memberships WHERE organization_id=$1 AND actor_id=ANY($2::uuid[])',
          [p.organization.id, input.mutedActors],
        )
        if (actors.rowCount !== input.mutedActors.length || input.mutedTopics.some((t) => !t.trim()))
          throw new TimelineError('INVALID_PREFERENCES', 'Choose organization contributors and meaningful topics.')
        const normalized = {
          ...input,
          mutedActors: [...new Set(input.mutedActors.map((id) => id.toLowerCase()))],
          mutedTopics: [...new Set(input.mutedTopics.map((t) => t.trim()))],
        }
        // A client that predates an optional choice keeps the stored one; turning reading off forgets recorded reading.
        // Locking the membership first waits for an in-flight reading report, so its rows are visible and deleted.
        const saved = await transaction(async (db) => {
          await db.query('SELECT 1 FROM memberships WHERE organization_id=$1 AND actor_id=$2 FOR UPDATE', [
            p.organization.id,
            p.actor.id,
          ])
          return db.query(
            `WITH updated AS (
            UPDATE memberships SET preferences=jsonb_strip_nulls(jsonb_build_object('readingSignals',preferences->'readingSignals',
              'keyboardLayout',preferences->'keyboardLayout'))||$3::jsonb
            WHERE organization_id=$1 AND actor_id=$2 RETURNING preferences
          ), stories AS (
            DELETE FROM reading_engagement WHERE organization_id=$1 AND actor_id=$2
            AND (SELECT preferences->>'readingSignals' FROM updated)='false'
          ), contributions AS (
            DELETE FROM reading_contributions WHERE organization_id=$1 AND actor_id=$2
            AND (SELECT preferences->>'readingSignals' FROM updated)='false'
          ), searches AS (
            DELETE FROM reader_searches WHERE organization_id=$1 AND actor_id=$2
            AND (SELECT preferences->>'readingSignals' FROM updated)='false'
          ) SELECT preferences FROM updated`,
            [p.organization.id, p.actor.id, JSON.stringify(normalized)],
          )
        })
        return saved.rows[0].preferences as Preferences
      }),
  }
}
