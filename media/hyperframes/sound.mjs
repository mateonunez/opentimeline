import { writeFileSync } from 'node:fs'

const sampleRate = 48000
const samples = sampleRate * 20
const audio = Buffer.alloc(44 + samples * 2)
audio.write('RIFF')
audio.writeUInt32LE(audio.length - 8, 4)
audio.write('WAVEfmt ', 8)
audio.writeUInt32LE(16, 16)
audio.writeUInt16LE(1, 20)
audio.writeUInt16LE(1, 22)
audio.writeUInt32LE(sampleRate, 24)
audio.writeUInt32LE(sampleRate * 2, 28)
audio.writeUInt16LE(2, 32)
audio.writeUInt16LE(16, 34)
audio.write('data', 36)
audio.writeUInt32LE(samples * 2, 40)

const chords = [
  { at: 0, notes: [130.81, 196, 261.63] },
  { at: 3.2, notes: [146.83, 220, 293.66] },
  { at: 7.8, notes: [110, 164.81, 261.63] },
  { at: 12.4, notes: [98, 146.83, 246.94] },
  { at: 17.2, notes: [130.81, 196, 261.63] },
]

for (let index = 0; index < samples; index++) {
  const time = index / sampleRate
  let sample = 0
  for (const { at, notes } of chords) {
    const elapsed = time - at
    if (elapsed < 0 || elapsed > 6) continue
    const envelope = (1 - Math.exp(-elapsed * 9)) * Math.exp(-elapsed * 0.85)
    for (const note of notes) {
      const angle = 2 * Math.PI * note * elapsed
      sample += (Math.sin(angle) + 0.09 * Math.sin(angle * 2)) * envelope * 0.027
    }
  }
  audio.writeInt16LE(Math.round(sample * Math.min(1, 20 - time) * 32767), 44 + index * 2)
}

if (!process.argv[2]) throw new Error('Supply the WAV output path.')
writeFileSync(process.argv[2], audio)
