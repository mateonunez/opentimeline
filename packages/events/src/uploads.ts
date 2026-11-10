import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, open, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { type Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import sharp, { type OutputInfo } from 'sharp'
import { visibleAsset } from './artifacts.ts'
import { type BlobStore, blobKey, readAsset, videoKey } from './blob-store.ts'
import { attempt, TimelineError } from './result.ts'
import { type ArtifactMediaType, type Asset, type Principal, videoLimits } from './schema.ts'
import { type Core, requireWriter } from './service-core.ts'
import { inspectMp4 } from './video.ts'

export function createUploads(
  { pool, transaction }: Core,
  { mediaDir, blobs }: { mediaDir: string; blobs: BlobStore },
) {
  let imageDecoders = 0,
    videoUploads = 0
  return {
    upload: (p: Principal, bytes: Buffer) =>
      attempt(async (): Promise<Asset> => {
        requireWriter(p)
        if (!bytes.length || bytes.length > 8 * 1024 * 1024)
          throw new TimelineError('IMAGE_TOO_LARGE', 'Upload an image of at most 8 MB.', 413)
        if (imageDecoders >= 2)
          throw new TimelineError('UPLOAD_BUSY', 'Image processing is busy. Try the upload again shortly.', 429)
        imageDecoders++
        let result: { data: Buffer; info: OutputInfo }
        try {
          const image = sharp(bytes, { limitInputPixels: 20000000, animated: false, failOn: 'warning' })
          const meta = await image.metadata()
          if (!['jpeg', 'png', 'webp'].includes(meta.format ?? '') || (meta.pages ?? 1) > 1)
            throw new Error('Unsupported image')
          result = await image
            .rotate()
            .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 85 })
            .toBuffer({ resolveWithObject: true })
        } catch {
          throw new TimelineError('INVALID_IMAGE', 'Use a valid, static JPEG, PNG or WebP image, up to 20 megapixels.')
        } finally {
          imageDecoders--
        }
        if (result.data.length > 5 * 1024 * 1024)
          throw new TimelineError('IMAGE_TOO_LARGE', 'The processed image exceeds 5 MB.', 413)
        const id = randomUUID(),
          key = blobKey(p.organization.id, id)
        // The bytes go to the store first (ADR 0066); a refused row removes them again.
        await blobs.put(key, result.data, 'image/webp')
        await transaction(async (db) => {
          await db.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [p.organization.id])
          const used = await db.query(
            "SELECT COALESCE(sum(COALESCE(byte_size,octet_length(bytes))),0)::bigint AS bytes FROM assets WHERE organization_id=$1 AND media_type='image/webp'",
            [p.organization.id],
          )
          if (Number(used.rows[0].bytes) + result.data.length > 500 * 1024 * 1024)
            throw new TimelineError('MEDIA_QUOTA', 'This organization has reached its 500 MB image allowance.', 413)
          await db.query(
            'INSERT INTO assets(id,organization_id,actor_id,byte_size,sha256,width,height) VALUES($1,$2,$3,$4,$5,$6,$7)',
            [
              id,
              p.organization.id,
              p.actor.id,
              result.data.length,
              createHash('sha256').update(result.data).digest('hex'),
              result.info.width,
              result.info.height,
            ],
          )
        }).catch(async (error) => {
          await blobs.remove([key])
          throw error
        })
        return {
          id,
          mediaType: 'image/webp',
          width: result.info.width,
          height: result.info.height,
          bytes: result.data.length,
        }
      }),
    uploadVideo: (p: Principal, source: Readable) =>
      attempt(async (): Promise<Asset> => {
        requireWriter(p)
        if (videoUploads >= videoLimits.concurrentUploads) {
          source.resume()
          throw new TimelineError('UPLOAD_BUSY', 'Video processing is busy. Try the upload again shortly.', 429)
        }
        videoUploads++
        const id = randomUUID(),
          // Staging is local scratch space on every instance; the finished file then moves into the asset store.
          staging = join(mediaDir, '.staging', `${id}.part`),
          key = videoKey(p.organization.id, id),
          hash = createHash('sha256')
        let bytes = 0,
          moved = false
        try {
          await mkdir(join(mediaDir, '.staging'), { recursive: true })
          const meter = new Transform({
            transform(chunk: Buffer, _encoding, done) {
              bytes += chunk.length
              if (bytes > videoLimits.bytes)
                return done(new TimelineError('VIDEO_TOO_LARGE', 'Upload a video of at most 50 MB.', 413))
              hash.update(chunk)
              done(null, chunk)
            },
          })
          await pipeline(source, meter, createWriteStream(staging, { flags: 'wx', mode: 0o600 }))
          if (!bytes) throw new TimelineError('INVALID_VIDEO', 'Attach one MP4 video.')
          const file = await open(staging, 'r')
          const inspected = await inspectMp4(async (position, length) => {
            const chunk = Buffer.alloc(length)
            const { bytesRead } = await file.read(chunk, 0, length, position)
            return chunk.subarray(0, bytesRead)
          }, bytes).finally(() => file.close())
          if ('issue' in inspected) throw new TimelineError('INVALID_VIDEO', inspected.issue)
          const { info } = inspected,
            sha256 = hash.digest('hex')
          await transaction(async (db) => {
            await db.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [p.organization.id])
            const used = await db.query(
              "SELECT COALESCE(sum(byte_size),0)::bigint AS bytes FROM assets WHERE organization_id=$1 AND media_type='video/mp4'",
              [p.organization.id],
            )
            if (Number(used.rows[0].bytes) + bytes > videoLimits.organizationBytes)
              throw new TimelineError('MEDIA_QUOTA', 'This organization has reached its 2 GB video allowance.', 413)
            await db.query(
              "INSERT INTO assets(id,organization_id,actor_id,media_type,byte_size,sha256,width,height,duration_ms,has_audio) VALUES($1,$2,$3,'video/mp4',$4,$5,$6,$7,$8,$9)",
              [
                id,
                p.organization.id,
                p.actor.id,
                bytes,
                sha256,
                info.width,
                info.height,
                info.durationMs,
                info.hasAudio,
              ],
            )
            // Inside the transaction: a failed move rolls the row back; a failed commit leaves only a stray object.
            await blobs.putFile(key, staging, 'video/mp4')
            moved = true
          })
          return { id, mediaType: 'video/mp4', bytes, ...info }
        } catch (error) {
          await (moved ? blobs.remove([key]) : rm(staging, { force: true })).catch(() => {})
          throw error
        } finally {
          videoUploads--
        }
      }),
    asset: (p: Principal, id: string) =>
      attempt(
        async (): Promise<
          | { mediaType: 'image/webp'; bytes: Buffer }
          | { mediaType: 'video/mp4'; size: number; stream: (start: number, end: number) => Promise<Readable> }
          | { mediaType: ArtifactMediaType; bytes: Buffer; filename: string }
        > => {
          const found = await pool.query(
            `SELECT a.organization_id,a.id,a.media_type,a.bytes,a.byte_size,a.filename FROM assets a WHERE a.organization_id=$1 AND a.id=$3 AND ${visibleAsset}`,
            [p.organization.id, p.actor.id, id],
          )
          if (!found.rowCount) throw new TimelineError('NOT_FOUND', 'Media not found.', 404)
          const row = found.rows[0]
          if (row.media_type === 'image/webp') return { mediaType: 'image/webp', bytes: await readAsset(blobs, row) }
          if (row.media_type !== 'video/mp4')
            return { mediaType: row.media_type, bytes: await readAsset(blobs, row), filename: row.filename }
          const key = videoKey(p.organization.id, id),
            size = await blobs.size(key).catch(() => null)
          if (size !== Number(row.byte_size))
            throw new TimelineError('MEDIA_UNAVAILABLE', 'This video is temporarily unavailable on the server.', 503)
          return { mediaType: 'video/mp4', size, stream: (start, end) => blobs.stream(key, start, end) }
        },
      ),
  }
}
