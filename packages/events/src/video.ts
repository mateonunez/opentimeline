import { videoLimits } from './schema.ts'

/** Bounded MP4 inspection: one H.264 video track, at most one AAC audio track. Reads box headers, never decodes frames. */
export interface VideoInfo {
  durationMs: number
  width: number
  height: number
  hasAudio: boolean
}
export type ReadAt = (position: number, length: number) => Promise<Buffer>

const brands = new Set(['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V '])
const maxMoov = 16 * 1024 * 1024
const unsupported = 'Use an MP4 file with one H.264 video track and at most one AAC audio track.'

interface Box {
  type: string
  start: number
  end: number
}
function* children(buf: Buffer, start: number, end: number): Generator<Box> {
  let at = start
  while (at < end) {
    if (end - at < 8) throw new Error('truncated box')
    let size = buf.readUInt32BE(at),
      header = 8
    const type = buf.toString('latin1', at + 4, at + 8)
    if (size === 1) {
      if (end - at < 16) throw new Error('truncated box')
      size = Number(buf.readBigUInt64BE(at + 8))
      header = 16
    } else if (size === 0) size = end - at
    if (size < header || at + size > end) throw new Error('box outside its parent')
    yield { type, start: at + header, end: at + size }
    at += size
  }
}
const child = (buf: Buffer, parent: Box, type: string) =>
  [...children(buf, parent.start, parent.end)].find((b) => b.type === type)

function track(buf: Buffer, trak: Box): { handler: string; format: string; width: number; height: number } {
  const mdia = child(buf, trak, 'mdia'),
    hdlr = mdia && child(buf, mdia, 'hdlr'),
    stbl = mdia && child(buf, mdia, 'minf') && child(buf, child(buf, mdia, 'minf')!, 'stbl'),
    stsd = stbl && child(buf, stbl, 'stsd')
  if (!hdlr || !stsd || hdlr.end - hdlr.start < 12 || stsd.end - stsd.start < 16) throw new Error('incomplete track')
  const handler = buf.toString('latin1', hdlr.start + 8, hdlr.start + 12)
  if (buf.readUInt32BE(stsd.start + 4) !== 1) throw new Error('one sample description per track')
  const [entry] = [...children(buf, stsd.start + 8, stsd.end)]
  if (!entry) throw new Error('missing sample description')
  const visual = entry.end - entry.start >= 28
  return {
    handler,
    format: entry.type,
    width: visual ? buf.readUInt16BE(entry.start + 24) : 0,
    height: visual ? buf.readUInt16BE(entry.start + 26) : 0,
  }
}

/** Returns the verified properties, or a reader-facing reason the bytes are not accepted. */
export async function inspectMp4(read: ReadAt, size: number): Promise<{ info: VideoInfo } | { issue: string }> {
  try {
    let at = 0,
      boxes = 0,
      moov: Buffer | null = null,
      media = false,
      brandOk = false
    while (at < size) {
      if (++boxes > 1024 || size - at < 8) return { issue: unsupported }
      const head = await read(at, Math.min(16, size - at))
      let length = head.readUInt32BE(0)
      const type = head.toString('latin1', 4, 8)
      if (length === 1) length = head.length >= 16 ? Number(head.readBigUInt64BE(8)) : 0
      else if (length === 0) length = size - at
      if (length < 8 || at + length > size) return { issue: unsupported }
      if (at === 0) {
        if (type !== 'ftyp' || length < 16 || length > 4096) return { issue: unsupported }
        const ftyp = await read(0, length)
        for (let i = 8; i + 4 <= length; i += 4)
          if (i !== 12 && brands.has(ftyp.toString('latin1', i, i + 4))) brandOk = true
      } else if (type === 'moov') {
        if (moov || length > maxMoov) return { issue: unsupported }
        moov = await read(at, length)
      } else if (type === 'moof') return { issue: 'Fragmented MP4 is not supported; export a regular MP4.' }
      else if (type === 'mdat') media = true
      at += length
    }
    if (!brandOk || !moov || !media) return { issue: unsupported }
    const root: Box = { type: 'moov', start: 8, end: moov.length },
      mvhd = child(moov, root, 'mvhd')
    if (!mvhd) return { issue: unsupported }
    const v1 = moov[mvhd.start] === 1,
      timescale = moov.readUInt32BE(mvhd.start + (v1 ? 20 : 12)),
      duration = v1 ? Number(moov.readBigUInt64BE(mvhd.start + 24)) : moov.readUInt32BE(mvhd.start + 16)
    if (!timescale || !duration) return { issue: unsupported }
    const tracks = [...children(moov, root.start, root.end)].filter((b) => b.type === 'trak').map((t) => track(moov, t))
    const video = tracks.filter((t) => t.handler === 'vide'),
      audio = tracks.filter((t) => t.handler === 'soun')
    if (
      video.length !== 1 ||
      !['avc1', 'avc3'].includes(video[0].format) ||
      audio.length > 1 ||
      audio.some((t) => t.format !== 'mp4a') ||
      tracks.length !== video.length + audio.length
    )
      return { issue: unsupported }
    const { width, height } = video[0],
      durationMs = Math.round((duration / timescale) * 1000)
    if (!width || !height || Math.max(width, height) > videoLimits.maxSide || width * height > videoLimits.maxPixels)
      return { issue: 'Use a video of at most 3840×2160 pixels.' }
    if (durationMs > videoLimits.durationMs) return { issue: 'Use a video of at most 10 minutes.' }
    return { info: { durationMs, width, height, hasAudio: audio.length === 1 } }
  } catch {
    return { issue: unsupported }
  }
}
