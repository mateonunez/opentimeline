import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type pg from 'pg'
import { type BlobStore, blobKey, readAsset } from './blob-store.ts'
import { attempt, TimelineError } from './result.ts'
import {
  type ArtifactMediaType,
  type Asset,
  artifactLimits,
  artifactText,
  artifactType,
  deploymentTier,
  findLeaks,
  leakMessage,
  type Principal,
  refusedLeaks,
} from './schema.ts'
import { visible } from './service-core.ts'

type Transaction = <T>(fn: (db: pg.PoolClient) => Promise<T>) => Promise<T>
/**
 * Who may read an asset `a`: its uploader, or any member once a live event they can see references it ($1 organization,
 * $2 actor). An asset attached only to a private space's stories is not found for non-members (ADR 0073).
 */
export const visibleAsset = `(a.actor_id=$2 OR EXISTS(SELECT 1 FROM event_assets ea JOIN events e ON e.organization_id=ea.organization_id AND e.id=ea.event_id WHERE ea.organization_id=a.organization_id AND ea.asset_id=a.id AND e.deleted_at IS NULL AND ${visible('e', '$2')}))`
const isArtifact = `a.media_type NOT IN ('image/webp','video/mp4')`
/** How long a signed view link works. */
export const artifactViewSeconds = 600

/** The organization is inside the signature, so a link names one tenant's asset even though the route has no bearer. */
const signature = (key: string | Buffer, organizationId: string, id: string, exp: string) =>
  createHmac('sha256', key).update(`${organizationId}:${id}:${exp}`).digest()

function cleanFilename(name: string): string | null {
  const base = (name.split(/[\\/]/).pop() ?? '').replace(/\p{Cc}/gu, '').trim()
  return base && base.length <= 160 ? base : null
}

/** Artifacts (ADR 0032): uploaded documents, read as text by agents and rendered only on the sandboxed artifact origin. */
export function createArtifacts(
  pool: pg.Pool,
  transaction: Transaction,
  blobs: BlobStore,
  secret: string | undefined = process.env.TIMELINE_ARTIFACT_SECRET,
) {
  // Compose passes an unset variable as an empty string; that means no secret, not a short one.
  if (secret && secret.length < 32) throw new Error('TIMELINE_ARTIFACT_SECRET must be at least 32 characters.')
  // Without a configured secret, links work only on the API process that signed them.
  const key = secret || randomBytes(32)
  async function find(p: Principal, id: string) {
    const found = await pool.query(
      `SELECT a.media_type,a.filename,a.byte_size,a.artifact_text,a.artifact_truncated FROM assets a
       WHERE a.organization_id=$1 AND a.id=$3 AND ${isArtifact} AND ${visibleAsset}`,
      [p.organization.id, p.actor.id, id],
    )
    if (!found.rowCount) throw new TimelineError('NOT_FOUND', 'Artifact not found.', 404)
    return found.rows[0]
  }
  return {
    uploadArtifact: (p: Principal, filename: string, bytes: Buffer) =>
      attempt(async (): Promise<Asset> => {
        if (p.actor.role === 'reader') throw new TimelineError('FORBIDDEN', 'This identity has read-only access.', 403)
        if (bytes.length > artifactLimits.bytes)
          throw new TimelineError('ARTIFACT_TOO_LARGE', 'Upload an artifact of at most 10 MB.', 413)
        const name = cleanFilename(filename),
          type = name ? artifactType(name, bytes) : null
        if (!name || !type)
          throw new TimelineError(
            'INVALID_ARTIFACT',
            'Upload an HTML, PDF, Markdown, CSV, JSON or plain-text file whose content matches its extension.',
          )
        const extracted = artifactText(type, bytes)
        // Leak guard (ADR 0034) over what readers and search will see; same rules as publications.
        const leaks = refusedLeaks(
          findLeaks([
            { where: 'artifact', text: extracted.text },
            { where: 'artifact filename', text: name },
          ]),
          deploymentTier(),
          p.actor.kind === 'agent' ? 'agent' : 'human',
        )
        if (leaks.length) throw new TimelineError('LEAK_GUARD', leakMessage(leaks))
        const id = randomUUID(),
          key = blobKey(p.organization.id, id)
        // The bytes go to the store first (ADR 0066); a refused row removes them again.
        await blobs.put(key, bytes, type)
        await transaction(async (db) => {
          await db.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [p.organization.id])
          const used = await db.query(
            `SELECT COALESCE(sum(byte_size),0)::bigint AS bytes FROM assets a WHERE a.organization_id=$1 AND ${isArtifact}`,
            [p.organization.id],
          )
          if (Number(used.rows[0].bytes) + bytes.length > artifactLimits.organizationBytes)
            throw new TimelineError('MEDIA_QUOTA', 'This organization has reached its 500 MB artifact allowance.', 413)
          await db.query(
            'INSERT INTO assets(id,organization_id,actor_id,media_type,bytes,byte_size,sha256,filename,artifact_text,artifact_truncated) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
            [
              id,
              p.organization.id,
              p.actor.id,
              type,
              null,
              bytes.length,
              createHash('sha256').update(bytes).digest('hex'),
              name,
              extracted.text,
              extracted.truncated,
            ],
          )
        }).catch(async (error) => {
          await blobs.remove([key])
          throw error
        })
        return { id, mediaType: type, bytes: bytes.length, filename: name }
      }),
    /** A short-lived link to the artifact route; the caller prefixes the public artifact origin. */
    viewArtifact: (p: Principal, id: string) =>
      attempt(async () => {
        const row = await find(p, id)
        const asset = id.toLowerCase(),
          exp = String(Math.floor(Date.now() / 1000) + artifactViewSeconds)
        return {
          path: `/artifacts/${asset}?exp=${exp}&sig=${signature(key, p.organization.id, asset, exp).toString('base64url')}`,
          expiresAt: new Date(Number(exp) * 1000).toISOString(),
          mediaType: row.media_type as ArtifactMediaType,
          filename: row.filename as string,
          size: Number(row.byte_size),
        }
      }),
    readArtifact: (p: Principal, id: string) =>
      attempt(async () => {
        const row = await find(p, id)
        return {
          filename: row.filename as string,
          mediaType: row.media_type as ArtifactMediaType,
          size: Number(row.byte_size),
          text: row.artifact_text as string,
          truncated: row.artifact_truncated as boolean,
        }
      }),
    /** No principal: the signature and its expiry are the whole authorization. */
    signedArtifact: (id: string, exp: string, sig: string) =>
      attempt(async () => {
        const denied = new TimelineError('FORBIDDEN', 'This artifact link is invalid or has expired.', 403)
        if (!/^[0-9]{1,12}$/.test(exp) || Number(exp) * 1000 <= Date.now()) throw denied
        const found = await pool.query(
          `SELECT a.organization_id,a.id,a.media_type,a.bytes,a.byte_size,a.filename FROM assets a WHERE a.id=$1 AND ${isArtifact}`,
          [id],
        )
        const row = found.rows[0]
        const given = Buffer.from(sig, 'base64url')
        const expected = row ? signature(key, row.organization_id, id.toLowerCase(), exp) : null
        if (!expected || given.length !== expected.length || !timingSafeEqual(given, expected)) throw denied
        return {
          mediaType: row.media_type as ArtifactMediaType,
          bytes: await readAsset(blobs, row),
          filename: row.filename as string,
        }
      }),
  }
}
