/**
 * Leak guard (ADR 0034): finds secrets and private data in what someone is about to share. Pure, so the server, the
 * MCP bridge and the composer run the same check. Patterns aim at real credentials; placeholders such as `$TOKEN`,
 * `<your-key>` or `{secret}` stay quiet.
 */
export type LeakKind = 'secret' | 'private'
export interface Leak {
  kind: LeakKind
  label: string
  where: string
}
export const deploymentTiers = ['local', 'self-hosted', 'hosted'] as const
export type DeploymentTier = (typeof deploymentTiers)[number]
/** Where this Timeline runs (`TIMELINE_DEPLOYMENT`, default local); the API refuses to start on any other value. */
export function deploymentTier(value = globalThis.process?.env?.TIMELINE_DEPLOYMENT): DeploymentTier {
  const tier = value || 'local'
  if (!deploymentTiers.includes(tier as DeploymentTier))
    throw new Error('TIMELINE_DEPLOYMENT must be local, self-hosted or hosted.')
  return tier as DeploymentTier
}

const patterns: [LeakKind, string, RegExp][] = [
  ['secret', 'a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
  ['secret', 'an OpenTimeline token', /\btln_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g],
  ['secret', 'an OpenTimeline enrollment invitation', /\btle_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g],
  ['secret', 'a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/g],
  ['secret', 'an AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['secret', 'a Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/g],
  ['secret', 'an API key', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/g],
  ['secret', 'a Google API key', /\bAIza[0-9A-Za-z_-]{35}/g],
  ['secret', 'a JSON Web Token', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g],
  ['secret', 'a bearer credential', /\bBearer\s+(?![$<{])[A-Za-z0-9._~+/-]{20,}=*/g],
  [
    'secret',
    'a password or secret',
    /\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)["']?\s*[:=]\s*["']?(?![$<{%*])(?=[^\s"'`]*\d)(?=[^\s"'`]*[A-Za-z])[^\s"'`]{8,}/gi,
  ],
  ['private', 'a home directory path', /(?:\/Users\/|\/home\/)[A-Za-z0-9._-]+\/|\b[A-Za-z]:\\Users\\[^\\\s]+\\/g],
  [
    'private',
    'an email address',
    /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g,
  ],
]

/** Every string inside a value, with a readable location: `block 2`, `presentation.title`, `attributes.snippet`. */
export function textsOf(value: unknown, where: string): { where: string; text: string }[] {
  if (typeof value === 'string') return [{ where, text: value }]
  if (Array.isArray(value)) return value.flatMap((item, i) => textsOf(item, `${where} ${i + 1}`))
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([key, item]) => textsOf(item, where ? `${where}.${key}` : key))
  return []
}
/** One finding per kind of leak and location, secrets first. */
export function findLeaks(texts: { where: string; text: string }[]): Leak[] {
  const found = new Map<string, Leak>()
  for (const { where, text } of texts)
    for (const [kind, label, pattern] of patterns)
      if (text.match(pattern)) found.set(`${kind}:${label}:${where}`, { kind, label, where })
  return [...found.values()].sort((a, b) => Number(a.kind === 'private') - Number(b.kind === 'private'))
}
/** The fields of a publication that people will read. */
export function publicationTexts(input: {
  content: unknown[]
  presentation?: unknown
  correctionReason?: string
  topics?: string[]
}): { where: string; text: string }[] {
  return [
    // A block's own text is just `block 2`; nested fields keep their path, e.g. `block 3.rows 2 1`.
    ...input.content.flatMap((block, i) =>
      textsOf(block, `block ${i + 1}`).map((t) => ({ ...t, where: t.where.replace(/\.text$/, '') })),
    ),
    ...textsOf(input.presentation ?? null, 'presentation'),
    ...textsOf(input.correctionReason ?? null, 'correction reason'),
    ...textsOf(input.topics ?? null, 'topic'),
  ]
}
/** Replace each match of the given kinds with `[redacted]`. */
export function redactLeaks(text: string, kinds: readonly LeakKind[]): string {
  return patterns.reduce(
    (out, [kind, , pattern]) => (kinds.includes(kind) ? out.replace(pattern, '[redacted]') : out),
    text,
  )
}
/** What the guard refuses for this author on this deployment; people are warned in the composer instead. */
export function refusedLeaks(leaks: Leak[], tier: DeploymentTier, author: 'human' | 'agent'): Leak[] {
  return leaks.filter((leak) =>
    leak.kind === 'secret' ? author === 'agent' || tier === 'hosted' : tier === 'hosted' && author === 'agent',
  )
}
export function leakMessage(leaks: Leak[]): string {
  const [first] = leaks
  return `${first.where[0].toUpperCase()}${first.where.slice(1)} looks like it contains ${first.label}${
    leaks.length > 1 ? ` (and ${leaks.length - 1} more)` : ''
  }. Remove it and publish again: ${first.kind === 'secret' ? 'secrets never belong in Timeline' : 'this deployment does not accept private data from agents'}.`
}
