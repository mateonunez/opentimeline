import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const sharp = createRequire(new URL('../packages/events/package.json', import.meta.url))('sharp')
const source = await readFile(new URL('../apps/web/public/assets/timeline-mark.svg', import.meta.url))
const sizes = [16, 32, 48, 64]
const images = await Promise.all(
  sizes.map(async (size) => {
    const image = await sharp(source).resize(size, size).png().toBuffer()
    const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    assert.equal(info.width, size)
    assert.equal(info.height, size)
    let ink = false
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 64 && data[i + 1] < 64 && data[i + 2] < 64 && data[i + 3] === 255) ink = true
    }
    assert.ok(ink, `The ${size}px export lost its visible ink drawing.`)
    return image
  }),
)

// ICO directory entries point to PNG images, supported by current browser favicon decoders.
const directory = Buffer.alloc(6 + 16 * sizes.length)
directory.writeUInt16LE(1, 2)
directory.writeUInt16LE(sizes.length, 4)
let offset = directory.length
images.forEach((image, i) => {
  const entry = 6 + i * 16
  directory[entry] = sizes[i]
  directory[entry + 1] = sizes[i]
  directory.writeUInt16LE(1, entry + 4)
  directory.writeUInt16LE(32, entry + 6)
  directory.writeUInt32LE(image.length, entry + 8)
  directory.writeUInt32LE(offset, entry + 12)
  offset += image.length
})
await writeFile(new URL('../apps/web/app/favicon.ico', import.meta.url), Buffer.concat([directory, ...images]))
await sharp(source)
  .resize(156, 156)
  .extend({ top: 12, bottom: 12, left: 12, right: 12, background: '#fff8eb' })
  .flatten({ background: '#fff8eb' })
  .png()
  .toFile(fileURLToPath(new URL('../apps/web/app/apple-icon.png', import.meta.url)))
// The installed app (app/manifest.ts): the tile as drawn, and a maskable version whose drawing stays inside the safe zone.
for (const size of [192, 512])
  await sharp(source)
    .resize(size, size)
    .png()
    .toFile(fileURLToPath(new URL(`../apps/web/public/icons/icon-${size}.png`, import.meta.url)))
await sharp(source)
  .resize(410, 410)
  .extend({ top: 51, bottom: 51, left: 51, right: 51, background: '#F59E0B' })
  .flatten({ background: '#F59E0B' })
  .png()
  .toFile(fileURLToPath(new URL('../apps/web/public/icons/icon-maskable-512.png', import.meta.url)))
// The Chrome extension (apps/extension, ADR 0061) ships its own copies: an extension may only load its own files.
for (const size of [16, 32, 48, 128])
  await sharp(source)
    .resize(size, size)
    .png()
    .toFile(fileURLToPath(new URL(`../apps/extension/icons/icon-${size}.png`, import.meta.url)))
console.log('Exported Timeline favicon, Apple icon, app icons (192/512px, maskable 512px) and extension icons.')
