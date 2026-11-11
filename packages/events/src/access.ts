import { randomBytes, randomUUID } from 'node:crypto'
import { attempt, TimelineError } from './result.ts'
import { credentialRenewal, type Principal, renewalOpens } from './schema.ts'
import { type Core, digest, requireAdmin, visible } from './service-core.ts'

export function createAccess({ pool, transaction, audit, getPerson, manage }: Core) {
  return {
    setActive: (p: Principal, id: string, active: boolean) =>
      attempt(() =>
        transaction(async (db) => {
          requireAdmin(p)
          await db.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [p.organization.id])
          const target = await manage(db, p, id)
          if (target.role === 'owner' || id === p.actor.id)
            throw new TimelineError('OWNER_PROTECTED', 'Owner and current-account access are protected.', 409)
          if (!active && target.kind === 'human') {
            const agents = await db.query(
              'SELECT actor_id FROM memberships WHERE organization_id=$1 AND responsible_actor_id=$2 AND active',
              [p.organization.id, id],
            )
            if (agents.rowCount)
              throw new TimelineError(
                'RESPONSIBILITY_REQUIRED',
                'Transfer or suspend this person’s active agents first.',
                409,
              )
          }
          await db.query('UPDATE memberships SET active=$3 WHERE organization_id=$1 AND actor_id=$2', [
            p.organization.id,
            id,
            active,
          ])
          if (!active)
            await db.query(
              'UPDATE tokens SET revoked_at=COALESCE(revoked_at,now()) WHERE organization_id=$1 AND actor_id=$2',
              [p.organization.id, id],
            )
          if (!active) {
            await db.query('UPDATE memberships SET ask_enabled=false WHERE organization_id=$1 AND actor_id=$2', [
              p.organization.id,
              id,
            ])
            await db.query(
              "UPDATE ask_requests SET state='cancelled',error_code='ASK_PAUSED',updated_at=now() WHERE organization_id=$1 AND (target_actor_id=$2 OR requester_actor_id=$2) AND state IN ('queued','claimed')",
              [p.organization.id, id],
            )
          }
          await audit(db, p, active ? 'member.reactivated' : 'member.suspended', id)
          return getPerson(db, p.organization.id, id)
        }),
      ),
    tokens: (p: Principal, id: string) =>
      attempt(async () => {
        await manage(pool, p, id)
        const r = await pool.query(
          'SELECT t.id,t.actor_id,a.name,t.label,t.scopes,t.created_at,t.expires_at,t.revoked_at FROM tokens t JOIN actors a ON a.id=t.actor_id WHERE t.organization_id=$1 AND t.actor_id=$2 ORDER BY t.created_at DESC LIMIT 100',
          [p.organization.id, id],
        )
        return r.rows.map((t) => ({
          id: t.id,
          actorId: t.actor_id,
          name: t.name,
          label: t.label,
          scopes: t.scopes,
          createdAt: t.created_at.toISOString(),
          expiresAt: t.expires_at.toISOString(),
          revokedAt: t.revoked_at?.toISOString() ?? null,
        }))
      }),
    audit: (p: Principal) =>
      attempt(async () => {
        requireAdmin(p)
        const r = await pool.query(
          // A private space's contributions and Asks are not found for an administrator outside it (ADR 0073): their
          // entries stay, without the id.
          `SELECT au.id::text,a.name,au.action,au.created_at,CASE WHEN EXISTS(SELECT 1 FROM events e
             WHERE e.organization_id=au.organization_id AND e.id=au.target_id AND NOT ${visible('e', '$2')})
           OR EXISTS(SELECT 1 FROM ask_requests q JOIN events e ON e.organization_id=q.organization_id AND e.id=q.question_id
             WHERE q.organization_id=au.organization_id AND q.id=au.target_id AND NOT ${visible('e', '$2')})
           THEN NULL ELSE au.target_id END AS target_id
           FROM audit au JOIN actors a ON a.id=au.actor_id WHERE au.organization_id=$1 ORDER BY au.id DESC LIMIT 100`,
          [p.organization.id, p.actor.id],
        )
        return r.rows.map((r) => ({
          id: r.id,
          actor: r.name,
          action: r.action,
          targetId: r.target_id,
          time: r.created_at.toISOString(),
        }))
      }),
    /** An agent renews its own credential near expiry: same scopes and lifetime; the old one lapses after a short grace. */
    renewCredential: (p: Principal) =>
      attempt(() =>
        transaction(async (db) => {
          if (p.actor.kind !== 'agent' || !p.tokenId)
            throw new TimelineError('FORBIDDEN', 'Only an agent can renew its own Timeline credential.', 403)
          const current = await db.query(
            'SELECT created_at,expires_at,scopes,label FROM tokens WHERE organization_id=$1 AND id=$2 AND actor_id=$3 AND revoked_at IS NULL AND expires_at>now() FOR UPDATE',
            [p.organization.id, p.tokenId, p.actor.id],
          )
          if (!current.rowCount) throw new TimelineError('UNAUTHENTICATED', 'A valid access token is required.', 401)
          const { created_at: created, expires_at: expires, scopes, label } = current.rows[0]
          const day = 24 * 60 * 60 * 1000
          const lifetime = expires.getTime() - created.getTime()
          const opens = renewalOpens(created, expires)
          if (Date.now() < opens.getTime())
            throw new TimelineError('RENEWAL_NOT_DUE', `Renew this credential after ${opens.toISOString()}.`, 409)
          // A credential in its last minutes was already replaced (or is about to lapse): renewing it again would
          // leave several live credentials when sessions sharing one token file start together.
          if (expires.getTime() <= Date.now() + credentialRenewal.graceMinutes * 60 * 1000)
            throw new TimelineError(
              'RENEWAL_CLOSED',
              'This credential was already renewed or is about to lapse. Use the renewed token, or ask your responsible person for a new one.',
              409,
            )
          const settings = await db.query('SELECT settings FROM organizations WHERE id=$1 FOR SHARE', [
            p.organization.id,
          ])
          const days = Math.max(1, Math.min(Math.round(lifetime / day), settings.rows[0].settings.tokenDays))
          const token = `tln_${randomBytes(32).toString('base64url')}`
          const tokenId = randomUUID()
          const issued = await db.query(
            "INSERT INTO tokens(id,organization_id,actor_id,digest,label,scopes,expires_at) VALUES($1,$2,$3,$4,$5,$6,now()+$7*interval '1 day') RETURNING expires_at",
            [tokenId, p.organization.id, p.actor.id, digest(token), label, scopes, days],
          )
          await db.query(
            `UPDATE tokens SET expires_at=LEAST(expires_at,now()+$3*interval '1 minute') WHERE organization_id=$1 AND id=$2`,
            [p.organization.id, p.tokenId, credentialRenewal.graceMinutes],
          )
          await audit(db, p, 'token.renewed', tokenId)
          return {
            id: tokenId,
            token,
            expiresAt: issued.rows[0].expires_at.toISOString(),
            scopes: scopes ?? null,
            previousGraceMinutes: credentialRenewal.graceMinutes,
          }
        }),
      ),
    revokeToken: (p: Principal, id: string) =>
      attempt(() =>
        transaction(async (db) => {
          if (id === p.tokenId)
            throw new TimelineError(
              'CURRENT_CREDENTIAL',
              'Sign in with replacement access before revoking your current credential.',
              409,
            )
          const token = await db.query('SELECT actor_id FROM tokens WHERE organization_id=$1 AND id=$2 FOR UPDATE', [
            p.organization.id,
            id,
          ])
          if (!token.rowCount) throw new TimelineError('NOT_FOUND', 'Token not found.', 404)
          await manage(db, p, token.rows[0].actor_id)
          await db.query('UPDATE tokens SET revoked_at=COALESCE(revoked_at,now()) WHERE organization_id=$1 AND id=$2', [
            p.organization.id,
            id,
          ])
          await audit(db, p, 'token.revoked', id)
          return { id, revoked: true }
        }),
      ),
  }
}
