import { randomUUID } from 'node:crypto'

// Synthetic MP4 box trees: enough structure for the inspector, no encoded frames and no committed media.
const u32 = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}
const box = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts)
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body])
}
const visual = (format: string, width: number, height: number) => {
  const entry = Buffer.alloc(78)
  entry.writeUInt16BE(width, 24)
  entry.writeUInt16BE(height, 26)
  return box(format, entry)
}
const track = (handler: string, entry: Buffer) =>
  box(
    'trak',
    box(
      'mdia',
      box('hdlr', Buffer.alloc(8), Buffer.from(handler, 'latin1'), Buffer.alloc(13)),
      box('minf', box('stbl', box('stsd', Buffer.alloc(4), u32(1), entry))),
    ),
  )

export function mp4(
  options: {
    codec?: string
    seconds?: number
    width?: number
    height?: number
    audio?: boolean
    fragmented?: boolean
    extraTrack?: string
    mediaBytes?: number
  } = {},
) {
  const { codec = 'avc1', seconds = 2, width = 320, height = 180, audio = false, fragmented = false } = options
  const mvhd = box('mvhd', Buffer.alloc(4), u32(0), u32(0), u32(1000), u32(seconds * 1000), Buffer.alloc(80))
  const moov = box(
    'moov',
    mvhd,
    track('vide', visual(codec, width, height)),
    ...(audio ? [track('soun', box('mp4a', Buffer.alloc(28)))] : []),
    ...(options.extraTrack ? [track(options.extraTrack, box('tx3g', Buffer.alloc(8)))] : []),
  )
  return Buffer.concat([
    box('ftyp', Buffer.from('isom', 'latin1'), u32(512), Buffer.from('isomavc1', 'latin1')),
    moov,
    ...(fragmented ? [box('moof', Buffer.alloc(8))] : []),
    box('mdat', Buffer.alloc(options.mediaBytes ?? 4096, 7)),
  ])
}

export function multipart(bytes: Buffer, filename = 'clip.mp4', type = 'video/mp4', field = 'video') {
  const boundary = `----timeline${randomUUID()}`
  return {
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`,
      ),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  }
}
