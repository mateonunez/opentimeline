// Stable visual identity, never a verification or authentication signal.
const palettes = [
  ['#f5dfcf', '#713c23'],
  ['#d9e7f7', '#284c78'],
  ['#e6dff5', '#59407b'],
  ['#dcebe2', '#315d46'],
  ['#f4dce3', '#78364e'],
  ['#f3e8c9', '#71531c'],
  ['#d6eaea', '#245b61'],
  ['#e6e3dc', '#514c40'],
] as const

export function avatarIdentity(id: string, name: string) {
  let seed = 2166136261
  for (const character of id) seed = Math.imul(seed ^ character.codePointAt(0)!, 16777619) >>> 0
  const words = name.trim().split(/\s+/u).filter(Boolean)
  const initials = words
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toUpperCase()
  const [background, foreground] = palettes[seed % palettes.length]
  return { seed, initials: Array.from(initials).slice(0, 2).join(''), background, foreground }
}
