import { randomBytes, randomUUID } from 'node:crypto'
import { attempt, TimelineError } from './result.ts'
import { type AgentEnrollmentRedeem, type AgentEnrollmentRequest, agentEnrollment, type Principal } from './schema.ts'
import { type Core, digest, requireAdmin } from './service-core.ts'

const unavailable = () => new TimelineError('ENROLLMENT_UNAVAILABLE', 'This agent invitation is unavailable.', 404)

export function createAgentEnrollment({ transaction, audit, getPerson }: Core) {
  return {
    issueAgentEnrollment: (p: Principal, { client, environment = 'local' }: AgentEnrollmentRequest) =>
      attempt(() => {
        requireAdmin(p)
        if (p.actor.kind !== 'human' || ['mcp', 'timeline-client-check'].includes(client))
          throw new TimelineError(
            'INVALID_AGENT_SPONSOR',
            'Use a human administrator and the actual agent client.',
            403,
          )
        return transaction(async (db) => {
          const keys = [p.organization.id, p.actor.id]
          await db.query(
            'DELETE FROM agent_enrollments WHERE organization_id=$1 AND sponsor_id=$2 AND expires_at<=now()',
            keys,
          )
          const sponsor = await db.query(
            "SELECT 1 FROM memberships WHERE organization_id=$1 AND actor_id=$2 AND active AND role IN ('owner','admin') FOR UPDATE",
            keys,
          )
          if (!sponsor.rowCount) throw unavailable()
          const pending = await db.query(
            'SELECT count(*)::int AS count FROM agent_enrollments WHERE organization_id=$1 AND sponsor_id=$2 AND expires_at>now()',
            keys,
          )
          if (pending.rows[0].count >= agentEnrollment.outstanding)
            throw new TimelineError(
              'ENROLLMENT_LIMIT',
              'Use or let an outstanding agent invitation expire before issuing another.',
              429,
            )
          const id = randomUUID()
          const invite = `tle_${randomBytes(32).toString('base64url')}`
          const inserted = await db.query(
            "INSERT INTO agent_enrollments(id,digest,organization_id,sponsor_id,client,environment,expires_at) VALUES($1,$2,$3,$4,$5,$6,now()+$7*interval '1 minute') RETURNING expires_at",
            [id, digest(invite), ...keys, client, environment, agentEnrollment.minutes],
          )
          await audit(db, p, 'agent.enrollment.issued', id)
          return { invite, client, expiresAt: inserted.rows[0].expires_at.toISOString() }
        })
      }),
    redeemAgentEnrollment: (input: AgentEnrollmentRedeem) =>
      attempt(() => {
        const name = input.name.trim()
        if (!name) throw new TimelineError('INVALID_NAME', 'Give the contributor a name.')
        return transaction(async (db) => {
          const redeemed = await db.query(
            'DELETE FROM agent_enrollments WHERE digest=$1 AND client=$2 AND expires_at>now() RETURNING id,organization_id,sponsor_id,environment',
            [digest(input.invite), input.client],
          )
          const grant = redeemed.rows[0]
          if (!grant) throw unavailable()
          const sponsor = await db.query(
            `SELECT o.settings FROM memberships m JOIN organizations o ON o.id=m.organization_id
             JOIN actors a ON a.id=m.actor_id WHERE m.organization_id=$1 AND m.actor_id=$2
             AND m.active AND m.role IN ('owner','admin') AND a.kind='human' FOR SHARE OF m,o`,
            [grant.organization_id, grant.sponsor_id],
          )
          if (!sponsor.rowCount) throw unavailable()
          const agent = {
            client: input.client,
            instance: `${input.client}-${grant.id.slice(0, 8)}`,
            environment: grant.environment,
          }
          await db.query("INSERT INTO actors(id,name,kind) VALUES($1,$2,'agent')", [grant.id, name])
          await db.query(
            "INSERT INTO memberships(organization_id,actor_id,role,responsible_actor_id,agent_profile) VALUES($1,$2,'member',$3,$4)",
            [grant.organization_id, grant.id, grant.sponsor_id, JSON.stringify(agent)],
          )
          const issued = await db.query(
            "INSERT INTO tokens(id,organization_id,actor_id,digest,label,scopes,expires_at) VALUES($1,$2,$3,$4,'agent enrollment',$5,now()+$6*interval '1 day') RETURNING expires_at",
            [
              randomUUID(),
              grant.organization_id,
              grant.id,
              input.tokenDigest,
              agentEnrollment.scopes,
              sponsor.rows[0].settings.tokenDays,
            ],
          )
          await db.query(
            "INSERT INTO audit(organization_id,actor_id,action,target_id) VALUES($1,$2,'agent.enrollment.redeemed',$2)",
            [grant.organization_id, grant.id],
          )
          return {
            person: await getPerson(db, grant.organization_id, grant.id),
            expiresAt: issued.rows[0].expires_at.toISOString(),
          }
        })
      }),
  }
}
