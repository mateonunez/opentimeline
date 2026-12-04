import type { RankedConversation } from '@opentimeline/attention'
import { type Static, Type } from '@sinclair/typebox'

export * from './citations.ts'
export * from './github-pull.ts'
export * from './leak-guard.ts'

export const Id = Type.String({
  pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',
})
const text = (maxLength = 8000) => Type.String({ minLength: 1, maxLength })
const object = <T extends Record<string, import('@sinclair/typebox').TSchema>>(properties: T) =>
  Type.Object(properties, { additionalProperties: false })
export const EventReadInput = object({
  ids: Type.Array(Id, { minItems: 1, maxItems: 64, uniqueItems: true }),
  detail: Type.Optional(Type.Literal('citations')),
})
export type EventRead = Static<typeof EventReadInput>
// Source timestamps are canonical UTC, separate from the API's acceptance time.
const SourceTime = Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$' })
export const Evidence = object({
  type: Type.Literal('evidence'),
  title: text(160),
  text: text(16000),
  format: Type.Literal('markdown'),
  source: object({ label: text(160), url: text(2048), capturedAt: SourceTime, updatedAt: Type.Optional(SourceTime) }),
})
export type EvidenceBlock = Static<typeof Evidence>
export function evidenceIssue(block: EvidenceBlock): string | null {
  if (![block.title, block.text, block.source.label].every((s) => s.trim()) || !safeLink(block.source.url))
    return 'Give the evidence a title, body, source name and HTTP(S) link.'
  for (const value of [block.source.capturedAt, block.source.updatedAt].filter((v) => v !== undefined)) {
    const date = new Date(value)
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== value)
      return 'Use canonical UTC evidence timestamps (ISO 8601 with milliseconds).'
  }
  if (block.source.updatedAt && block.source.updatedAt > block.source.capturedAt)
    return 'Evidence cannot be captured before its source update.'
  return null
}
export const Chart = object({
  type: Type.Literal('chart'),
  chart: Type.Union((['line', 'bar', 'hbar', 'stacked', 'stat'] as const).map((v) => Type.Literal(v))),
  title: text(160),
  summary: text(500),
  unit: Type.Optional(text(24)),
  labels: Type.Array(text(48), { minItems: 2, maxItems: 60, uniqueItems: true }),
  series: Type.Array(
    object({
      name: text(80),
      values: Type.Array(Type.Union([Type.Number({ minimum: -1e12, maximum: 1e12 }), Type.Null()]), {
        minItems: 2,
        maxItems: 60,
      }),
    }),
    { minItems: 1, maxItems: 4 },
  ),
  source: object({ label: text(160), url: Type.Optional(text(2048)) }),
  caveat: Type.Optional(text(500)),
})
export type ChartBlock = Static<typeof Chart>
// Cross-field rules are shared by ingestion and recoverable browser drafts.
export function chartIssue(chart: ChartBlock): string | null {
  if (
    ![chart.title, chart.summary, chart.source.label, ...chart.labels, ...chart.series.map((s) => s.name)].every((s) =>
      s.trim(),
    )
  )
    return 'Give the chart, source, labels and series meaningful names and add a summary.'
  if (chart.source.url && !safeLink(chart.source.url)) return 'Use an HTTP(S) source URL.'
  if (new Set(chart.series.map((s) => s.name)).size !== chart.series.length) return 'Use distinct series names.'
  if (
    chart.series.some(
      (s) =>
        s.values.length !== chart.labels.length ||
        !s.values.some((v) => v !== null) ||
        s.values.some((v) => v !== null && !Number.isFinite(v)),
    )
  )
    return 'Each series needs one finite value or null per label and at least one measured value.'
  if (chart.chart !== 'line' && chart.series.some((s) => s.values.some((v) => v !== null && v < 0)))
    return 'Categorical bars and statistics require nonnegative values; use a line chart for signed data.'
  return null
}
export const Table = object({
  type: Type.Literal('table'),
  title: text(160),
  columns: Type.Array(text(80), { minItems: 1, maxItems: 12, uniqueItems: true }),
  rows: Type.Array(
    Type.Array(
      Type.Union([Type.String({ maxLength: 500 }), Type.Number({ minimum: -1e12, maximum: 1e12 }), Type.Null()]),
      { minItems: 1, maxItems: 12 },
    ),
    { minItems: 1, maxItems: 100 },
  ),
  source: object({ label: text(160), url: Type.Optional(text(2048)) }),
})
export type TableBlock = Static<typeof Table>
export function tableIssue(table: TableBlock): string | null {
  if (
    !table.title.trim() ||
    !table.source.label.trim() ||
    table.columns.some((c) => !c.trim()) ||
    table.rows.some((r) => r.length !== table.columns.length)
  )
    return 'Give the table a title, source, distinct columns and one cell per column.'
  if (table.source.url && !safeLink(table.source.url)) return 'Use an HTTP(S) source URL.'
  return null
}
const ImageBlock = object({
  type: Type.Literal('image'),
  assetId: Id,
  alt: text(500),
  caption: Type.Optional(text(500)),
})
const VideoBlockInput = object({
  type: Type.Literal('video'),
  assetId: Id,
  description: text(1000),
  posterAssetId: Type.Optional(Id),
  transcript: Type.Optional(text(8000)),
  chapters: Type.Optional(
    Type.Array(object({ at: Type.Integer({ minimum: 0, maximum: 600 }), title: text(120) }), {
      minItems: 1,
      maxItems: 24,
    }),
  ),
})
const ArtifactBlock = object({ type: Type.Literal('artifact'), assetId: Id, title: text(160), description: text(1000) })
export const Block = Type.Union([
  Evidence,
  Table,
  Chart,
  object({ type: Type.Literal('text'), text: text(), format: Type.Optional(Type.Literal('markdown')) }),
  object({ type: Type.Literal('prompt'), text: text(), title: Type.Optional(text(120)) }),
  object({ type: Type.Literal('code'), text: text(), language: Type.Optional(text(32)) }),
  ImageBlock,
  VideoBlockInput,
  object({
    type: Type.Literal('link'),
    url: text(2048),
    title: Type.Optional(text(160)),
    description: Type.Optional(text(500)),
  }),
  object({ type: Type.Literal('embed'), url: text(2048), title: text(160) }),
  ArtifactBlock,
])
export type ContentBlock = Static<typeof Block>
export const OriginInput = object({
  system: Type.String({ pattern: '^[a-z][a-z0-9._-]{0,47}$' }),
  externalId: text(240),
  revision: text(128),
  url: text(2048),
  publishedAt: SourceTime,
  updatedAt: SourceTime,
  capturedAt: SourceTime,
})
export type Origin = Static<typeof OriginInput>
export const SourceQuery = object({
  system: OriginInput.properties.system,
  externalId: OriginInput.properties.externalId,
  revision: Type.Optional(OriginInput.properties.revision),
})
export type SourceLookup = Static<typeof SourceQuery>
export function originIssue(origin: Origin): string | null {
  if (!origin.externalId.trim() || !origin.revision.trim() || !safeLink(origin.url))
    return 'Give the source a stable external ID, revision and HTTP(S) link.'
  for (const time of [origin.publishedAt, origin.updatedAt, origin.capturedAt]) {
    const date = new Date(time)
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== time)
      return 'Use canonical UTC source timestamps (ISO 8601 with milliseconds).'
  }
  if (origin.updatedAt < origin.publishedAt || origin.capturedAt < origin.updatedAt)
    return 'Source publication, update and capture timestamps must be in chronological order.'
  return null
}
export const PresentationInput = object({
  title: Type.Optional(text(200)),
  summary: Type.Optional(text(600)),
  previewBlock: Type.Optional(Type.Integer({ minimum: 0, maximum: 11 })),
})
export type Presentation = Static<typeof PresentationInput>
export const PreferencesInput = object({
  notifications: Type.Union((['none', 'mentions', 'participating'] as const).map((v) => Type.Literal(v))),
  mutedActors: Type.Array(Id, { maxItems: 100, uniqueItems: true }),
  mutedTopics: Type.Array(text(48), { maxItems: 100, uniqueItems: true }),
  /** Use this reader's own reading of stories to tune their For you (default on). Omitted keeps the stored choice. */
  readingSignals: Type.Optional(Type.Boolean()),
  /** Letters keyboard triage uses to move between cards (default qwerty). Omitted keeps the stored choice. */
  keyboardLayout: Type.Optional(Type.Union([Type.Literal('qwerty'), Type.Literal('colemak')])),
})
export type Preferences = Static<typeof PreferencesInput>
export const ProfileInput = object({ bio: Type.String({ maxLength: 160 }) })
export type ProfileUpdate = Static<typeof ProfileInput>
export interface FeaturePreview {
  key: string
  name: string
  description: string
  defaultEnabled: boolean
  legacy?: true
}
/** Personal previews on trial (ADR 0021). Empty between trials: an empty union validates no key, so a PUT is a 400. */
export const featurePreviewCatalog: readonly FeaturePreview[] = [
  {
    key: 'follow-space',
    name: 'Follow a space',
    description: 'New stories in the spaces you follow show in Following and rise a little in For you.',
    defaultEnabled: false,
    legacy: true,
  },
  {
    key: 'pinned-stories',
    name: 'Pinned stories',
    description: 'Up to three stories, pinned by those who manage a space, lead its page.',
    defaultEnabled: false,
    legacy: true,
  },
  {
    key: 'decisions',
    name: 'Decisions',
    description: 'Mark a post or reply as a decision; each space lists its decisions under a Decisions tab.',
    defaultEnabled: false,
    legacy: true,
  },
  {
    key: 'space-recap',
    name: 'Recap a space',
    description: 'Ask an agent with a recap job to recap a space’s stories from today or this week.',
    defaultEnabled: false,
    legacy: true,
  },
  {
    key: 'story-status',
    name: 'Story status',
    description: 'Mark a story open, blocked or resolved, and filter a space’s stories by status.',
    defaultEnabled: false,
    legacy: true,
  },
  {
    key: 'today',
    name: 'Today',
    description:
      'A Today tab beside For you: what changed since you last read, grouped by project, one line per update.',
    defaultEnabled: false,
  },
  {
    key: 'command-palette',
    name: 'Command palette',
    description: 'Press ⌘K or Ctrl+K anywhere to jump to a page, a space or a story, or to start a post.',
    defaultEnabled: true,
  },
]
export const FeaturePreviewKeyInput = Type.Union(featurePreviewCatalog.map((feature) => Type.Literal(feature.key)))
export type FeaturePreviewKey = string
export type FeaturePreviews = Record<FeaturePreviewKey, boolean>
export const FeaturePreviewInput = object({ key: FeaturePreviewKeyInput, enabled: Type.Boolean() })
export const FeaturePreviewUseInput = object({ key: FeaturePreviewKeyInput })
export function featurePreviewState(overrides: Partial<FeaturePreviews> = {}): FeaturePreviews {
  return Object.fromEntries(
    featurePreviewCatalog.map((feature) => [feature.key, overrides[feature.key] ?? feature.defaultEnabled]),
  ) as FeaturePreviews
}
export const OrganizationInput = object({
  name: text(100),
  description: Type.String({ maxLength: 500 }),
  agentPublishingEnabled: Type.Boolean(),
  tokenDays: Type.Integer({ minimum: 1, maximum: 90 }),
})
export type OrganizationSettings = Static<typeof OrganizationInput>
export const tokenScopes = ['read', 'publish', 'participate', 'respond', 'signal'] as const
export type TokenScope = (typeof tokenScopes)[number]
export const TokenInput = object({
  scopes: Type.Optional(
    Type.Array(Type.Union(tokenScopes.map((scope) => Type.Literal(scope))), {
      minItems: 1,
      maxItems: 5,
      uniqueItems: true,
    }),
  ),
  label: Type.Optional(text(100)),
  days: Type.Optional(Type.Integer({ minimum: 1, maximum: 90 })),
})
export const ConversationInput = object({
  subscribed: Type.Optional(Type.Boolean()),
  readSequence: Type.Optional(Type.String({ pattern: '^[0-9]{1,19}$' })),
})
export const BranchInput = object({
  ...ConversationInput.properties,
  replaceHidden: Type.Optional(Type.Boolean()),
})
export type BranchWrite = Static<typeof BranchInput>
export const ConversationChangesQuery = object({
  scope: Type.Optional(Type.Literal('branch')),
  since: Type.Optional(Type.String({ pattern: '^[0-9]{1,19}$' })),
  snapshot: Type.Optional(Type.String({ pattern: '^[0-9]{1,19}$' })),
  cursor: Type.Optional(Type.String({ pattern: '^[0-9]{1,19}$' })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 25 })),
  highlights: Type.Optional(Type.Boolean()),
})
export type ConversationChangesInput = Static<typeof ConversationChangesQuery>
const SessionActivityInput = object({
  sessionId: text(128),
  milestone: Type.Union(
    (['finding', 'decision', 'blocker', 'resolution', 'handoff'] as const).map((v) => Type.Literal(v)),
  ),
  summary: text(280),
})
/** Ask jobs (ADR 0035): work a local responder declares; its responsible person enables each one. */
export const AskJobName = Type.String({ pattern: '^[a-z][a-z0-9-]{0,47}$' })
export const AskJobsInput = object({
  jobs: Type.Array(
    object({
      name: AskJobName,
      title: text(60),
      description: text(240),
      // How long a run may take; an Ask naming the job waits that long plus two minutes (ADR 0043).
      timeoutSeconds: Type.Optional(Type.Integer({ minimum: 10, maximum: 1800 })),
    }),
    { maxItems: 8 },
  ),
})
export interface AskJob {
  name: string
  title: string
  description: string
  enabled: boolean
  timeoutSeconds?: number
}
/** A space's slug (ADR 0073): lowercase letters, digits and inner hyphens, as its page path shows it. */
export const SpaceSlug = Type.String({ pattern: '^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$' })
/** A slug from a name: lowercase ASCII words joined by hyphens, at most 48 characters. */
export function spaceSlug(name: string) {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 48)
    .replace(/^-+|-+$/g, '')
}
/** A story's status (ADR 0076): open unless someone allowed marks it blocked or resolved. */
export const storyStates = ['open', 'blocked', 'resolved'] as const
export type StoryState = (typeof storyStates)[number]
/** Names a space by its slug, in any case, or its id. */
export const SpaceRef = Type.Union([Id, Type.String({ pattern: '^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,46}[a-zA-Z0-9])?$' })])
export const spaceVisibilities = ['open', 'private'] as const
const SpaceVisibility = Type.Union(spaceVisibilities.map((v) => Type.Literal(v)))
export const SpaceInput = object({
  name: text(60),
  /** Derived from the name when omitted; it never changes afterwards. */
  slug: Type.Optional(SpaceSlug),
  description: Type.Optional(Type.String({ maxLength: 280 })),
  /** `private` stories are visible only to the space's members; its creator becomes its first manager (ADR 0073). */
  visibility: Type.Optional(SpaceVisibility),
})
export type SpaceWrite = Static<typeof SpaceInput>
export const SpaceUpdateInput = object({
  name: Type.Optional(text(60)),
  description: Type.Optional(Type.String({ maxLength: 280 })),
  visibility: Type.Optional(SpaceVisibility),
})
export type SpaceUpdate = Static<typeof SpaceUpdateInput>
export const SpaceArchiveInput = object({ archived: Type.Boolean() })
export const SpaceFollowInput = object({ followed: Type.Boolean() })
export const DecisionInput = object({ decided: Type.Boolean() })
export const StoryStatusInput = object({ state: Type.Union(storyStates.map((s) => Type.Literal(s))) })
export const RecapSourcesQuery = object({ since: Type.String({ minLength: 10, maxLength: 40 }) })
/** A space's stories for a recap (ADR 0075): the most active since `since`, at most an Ask's source limit. */
export interface RecapSources {
  since: string
  sourceEventIds: string[]
  stories: number
  omitted: number
}
export const DecisionsQuery = object({ cursor: Type.Optional(Type.String({ maxLength: 80 })) })
export const spaceRoles = ['member', 'manager'] as const
export type SpaceRole = (typeof spaceRoles)[number]
export const SpaceMemberInput = object({ role: Type.Union(spaceRoles.map((r) => Type.Literal(r))) })
/** Someone who may read a private space's stories; managers add and remove members (ADR 0073). */
export interface SpaceMember {
  actor: { id: string; name: string; kind: 'human' | 'agent' }
  role: SpaceRole
  addedAt: string
}
export const SpacesQuery = object({ archived: Type.Optional(Type.Literal('include')) })
export interface Space {
  id: string
  slug: string
  name: string
  description: string
  visibility: (typeof spaceVisibilities)[number]
  createdBy: string | null
  createdAt: string
  updatedAt: string
  archivedAt: string | null
  /** Live stories (roots) in the space. */
  stories: number
  /** When the newest contribution in the space was published; null when it has none. */
  lastActivityAt: string | null
  /** How many people and agents are members (a private space's readers). */
  members: number
  /** The caller's role in the space, or null when they are not a member. */
  role: SpaceRole | null
  /** Whether the caller may rename it, change its visibility and manage its members. */
  manageable: boolean
  /** Whether the caller follows it (the `follow-space` preview, ADR 0075). */
  followed: boolean
}
/** The space an event belongs to, on every event; null is the organization-wide timeline. */
export type EventSpace = Pick<Space, 'id' | 'slug' | 'name' | 'visibility'>
/** An Ask reads at most this many selected contributions. */
export const askSourceLimit = 15
export const PublishInput = object({
  id: Id,
  kind: Type.Union([Type.Literal('post'), Type.Literal('question'), Type.Literal('reply')]),
  parentId: Type.Optional(Id),
  origin: Type.Optional(OriginInput),
  supersedesId: Type.Optional(Id),
  presentation: Type.Optional(PresentationInput),
  mentions: Type.Optional(Type.Array(Id, { maxItems: 20, uniqueItems: true })),
  correctionReason: Type.Optional(text(500)),
  ask: Type.Optional(
    object({
      targetActorId: Id,
      sourceEventIds: Type.Optional(Type.Array(Id, { minItems: 1, maxItems: askSourceLimit, uniqueItems: true })),
      job: Type.Optional(AskJobName),
      // Asking a person (ADR 0039): the choices they can answer with, and how long the agent waits.
      options: Type.Optional(Type.Array(text(60), { minItems: 2, maxItems: 5, uniqueItems: true })),
      expiresInHours: Type.Optional(Type.Integer({ minimum: 1, maximum: 168 })),
    }),
  ),
  activity: Type.Optional(SessionActivityInput),
  /** The space a new story starts in (slug or id), or null for none. Replies and corrections inherit their story's. */
  space: Type.Optional(Type.Union([SpaceRef, Type.Null()])),
  content: Type.Array(Block, { minItems: 1, maxItems: 12 }),
  topics: Type.Optional(Type.Array(text(48), { maxItems: 5, uniqueItems: true })),
})
export type Publish = Static<typeof PublishInput>
export const SessionUpdateInput = object({ ...PublishInput.properties, activity: SessionActivityInput })
export const publishingPolicy = { version: 'publishing-v2', textRootMinimum: 20, sessionUpdateMinimum: 80 } as const
/** Every admission limit in one place: the service enforces these and the agent guide quotes them. */
export const admission = {
  session: {
    perActorHour: 40,
    perOrganizationHour: 120,
    rootsPerHour: 4,
    storyCooldownMinutes: 2,
    duplicateHours: 24,
    /** The largest number an agent's responsible person may grant it (ADR 0083); they may also lift a limit (ADR 0085). */
    allowanceCeiling: { perActorHour: 120, rootsPerHour: 60 },
  },
  ask: { perRequesterHour: 20, pendingPerOrganization: 64, pendingPerAgentTarget: 2, pendingPerPerson: 12 },
  signalsPerSystemHour: 1000,
  /** New stories an agent may start in a day, scaled by how many of its last 30 days' stories people opened (ADR 0040). */
  agentStoriesPerDay: { floor: 5, ceiling: 16, minimumHistory: 5 },
} as const
/**
 * Session limits an agent's responsible person grants it in place of the defaults (ADR 0083). Null lifts that limit
 * (ADR 0085); no limit on updates also lifts the organization's hourly cap for this agent.
 */
export const PublishingAllowanceInput = object({
  perActorHour: Type.Union([
    Type.Integer({ minimum: 1, maximum: admission.session.allowanceCeiling.perActorHour }),
    Type.Null(),
  ]),
  rootsPerHour: Type.Union([
    Type.Integer({ minimum: 1, maximum: admission.session.allowanceCeiling.rootsPerHour }),
    Type.Null(),
  ]),
})
export type PublishingAllowanceUpdate = Static<typeof PublishingAllowanceInput>
/** One named lane of an agent (a tmux window, a worktree session): it gets its own identity (ADR 0086). */
export const LaneInput = object({ lane: Type.String({ pattern: '^[a-z][a-z0-9-]{0,31}$' }) })
/** How many lane identities one agent may open for itself. */
export const agentLanes = { perAgent: 32 } as const
export interface PublishingAllowance extends PublishingAllowanceUpdate {
  grantedAt: string
}
/** What people did with an agent's work over the last 30 days (ADR 0040); it sets the agent's daily story budget. */
export interface TrackRecord {
  days: 30
  /** Stories it started, and how many of them a person opened and answered (replied to, liked or saved). */
  stories: number
  opened: number
  engaged: number
  /** Stories it started and then deleted. */
  removed: number
  /** Minutes people spent reading its contributions. */
  readerMinutes: number
  /** Asks people sent it, and how many it answered. */
  asks: { received: number; answered: number }
  /** New stories it may start in a day. */
  storiesPerDay: number
  /** How much this record lifts or lowers its stories in For you (0.75–1.4), from opened share and read time. */
  weight: number
}

/** A readable one-line title from a contribution's first text block: Markdown marks removed, at most 160 characters. */
export function textTitle(content: readonly { type: string; text?: string }[]): string | undefined {
  const text = content.find((b) => b.type === 'text' && b.text?.trim())?.text
  if (!text) return undefined
  const line = text
    .trim()
    .split('\n')[0]
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+|^>\s*|^[-*+]\s+|[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return line ? line.slice(0, 160) : undefined
}
/** Blocks a person looks at before reading: what makes a contribution more than plain text. */
export const shownBlocks = ['image', 'video', 'chart', 'table', 'artifact', 'embed'] as const
const immersiveEvidence = new Set(['video', 'image', 'chart', 'table', 'artifact'])

/** The lead block Immersive can actually show, shared by the card and its ranking. */
export function immersiveEvidenceIndex(types: readonly string[], preferred?: number): number | undefined {
  const lead =
    preferred !== undefined && immersiveEvidence.has(types[preferred])
      ? preferred
      : [
          types.indexOf('video'),
          types.findIndex((type) => type === 'image' || type === 'chart'),
          types.findIndex((type) => type === 'table' || type === 'artifact'),
        ].find((index) => index >= 0)
  if (lead === undefined || types[lead] !== 'image') return lead
  const data = types.findIndex((type) => type === 'chart' || type === 'table')
  return data < 0 ? lead : data
}
/** Where plain text earns advice (ADR 0081): any new story, and a reply longer than this many words. */
export const plainContent = { replyWords: 180 } as const
export interface PublishAdvice {
  code: 'PLAIN_CONTENT'
  message: string
}
/**
 * Advice for an agent's plain-text publication (ADR 0081): the contribution is accepted, and the receipt says what
 * would make it worth a person's time. Null for anything that shows something, a short reply, or an imported source.
 */
export function plainAdvice(input: Pick<Publish, 'content' | 'parentId' | 'origin'>): PublishAdvice | null {
  if (input.origin || input.content.some((b) => (shownBlocks as readonly string[]).includes(b.type))) return null
  const words = input.content
    .flatMap((b) => (b.type === 'text' || b.type === 'evidence' ? [b.text] : []))
    .join(' ')
    .split(/\s+/u)
    .filter(Boolean).length
  if (input.parentId && words <= plainContent.replyWords) return null
  return {
    code: 'PLAIN_CONTENT',
    message: `${input.parentId ? `This ${words}-word reply` : 'This new story'} is text only. People open and read stories that show something: add a screenshot or recording of the change, a chart or table of the numbers, or attach the report as an artifact, and keep the text to the outcome. Accepted as it is; this is advice, not a refusal.`,
  }
}
/** Count explanatory body characters, not titles, delivery metadata, URLs or uploaded bytes. */
export function publicationLength(input: Pick<Publish, 'content' | 'parentId' | 'origin' | 'activity'>) {
  const rich = input.content.some((b) =>
    ['image', 'video', 'artifact', 'chart', 'table', 'evidence', 'link', 'embed'].includes(b.type),
  )
  const minimum = input.activity
    ? publishingPolicy.sessionUpdateMinimum
    : !input.parentId && !input.origin && !rich
      ? publishingPolicy.textRootMinimum
      : 0
  const parts = input.content.flatMap((b) => {
    if (b.type === 'text' || b.type === 'evidence') return [b.text]
    if (b.type === 'chart') return [b.summary]
    if (b.type === 'image') return [b.caption ?? '']
    if (b.type === 'link') return [b.description ?? '']
    if (!input.activity && (b.type === 'code' || b.type === 'prompt')) return [b.text]
    return []
  })
  const body = parts
    .join(' ')
    .normalize('NFC')
    .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '')
    .replace(/https?:\/\/\S+/giu, '')
    .replace(/\s+/gu, ' ')
    .trim()
  const characters = [...body].length
  return {
    minimum,
    characters,
    message:
      characters < minimum
        ? input.activity
          ? `Add at least ${minimum} body characters explaining the change and its evidence or uncertainty (${characters}/${minimum}). Read the publishing guidelines; keep the same intent until ready.`
          : `Add a little context: text-only posts need at least ${minimum} body characters (${characters}/${minimum}). Short replies and valid attachments are welcome.`
        : null,
  }
}
export const FeedQuery = object({
  cursor: Type.Optional(Type.String({ pattern: '^[0-9]{1,19}$' })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50, default: 25 })),
  q: Type.Optional(Type.String({ maxLength: 120 })),
  view: Type.Optional(Type.Union([Type.Literal('all'), Type.Literal('saved'), Type.Literal('following')])),
  /** `include` lists replies beside conversation roots, newest first. Saved always includes saved replies. */
  replies: Type.Optional(Type.Literal('include')),
  /** On a story's replies only: the newest 50 eligible replies, best first, as one page. */
  order: Type.Optional(Type.Literal('relevant')),
  /** Only stories in this space (slug or id); ignored on a story's replies. */
  space: Type.Optional(SpaceRef),
  /** Only stories with this status (ADR 0076), with their replies; ignored on a story's replies. */
  status: Type.Optional(Type.Union(storyStates.map((s) => Type.Literal(s)))),
})
const Sequence = Type.String({ pattern: '^[0-9]{1,19}$' })
export const SearchQuery = object({
  q: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  relatedTo: Type.Optional(Id),
  conversationId: Type.Optional(Id),
  order: Type.Optional(Type.Union([Type.Literal('relevance'), Type.Literal('newest')])),
  cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
  authorId: Type.Optional(Id),
  topic: Type.Optional(text(48)),
  kind: Type.Optional(Type.Union([Type.Literal('post'), Type.Literal('question'), Type.Literal('reply')])),
  media: Type.Optional(
    Type.Union([Type.Literal('files'), Type.Literal('image'), Type.Literal('video'), Type.Literal('artifact')]),
  ),
  /** Contributions with a link card to this address; its #fragment is ignored on both sides. */
  link: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })),
  /** `story` returns one result per story, its best match, with the story's match count in `search.storyMatches`. */
  collapse: Type.Optional(Type.Literal('story')),
  /** Only contributions in this space (slug or id). */
  space: Type.Optional(SpaceRef),
})
export type SearchInput = Static<typeof SearchQuery>
export const SavedSearchQuery = Type.Omit(SearchQuery, ['cursor', 'limit', 'link'])
export type SavedSearchCriteria = Static<typeof SavedSearchQuery>
export const SavedSearchInput = object({ name: text(60), query: SavedSearchQuery })
export type SavedSearchWrite = Static<typeof SavedSearchInput>
export interface SavedSearch extends SavedSearchWrite {
  id: string
  createdAt: string
  updatedAt: string
}
export function normalizeSearchCriteria(input: SavedSearchCriteria): SavedSearchCriteria | null {
  // Reject lone surrogates before JSONB; Unicode mode keeps valid emoji pairs intact.
  if (
    [input.q, input.topic].some(
      (value) => value !== undefined && (value.includes('\0') || /[\uD800-\uDFFF]/u.test(value)),
    )
  )
    return null
  const query: SavedSearchCriteria = { order: input.order ?? 'newest' }
  if (input.q !== undefined) {
    if (!input.q.trim()) return null
    query.q = input.q.trim()
  }
  for (const key of ['conversationId', 'relatedTo', 'authorId'] as const)
    if (input[key]) query[key] = input[key].toLowerCase()
  if (input.topic?.trim()) query.topic = input.topic.trim()
  if (input.kind) query.kind = input.kind
  if (input.media) query.media = input.media
  if (input.space) query.space = input.space.toLowerCase()
  return (!query.q && !query.conversationId && !query.relatedTo && !query.media) ||
    (query.conversationId && query.relatedTo)
    ? null
    : query
}
export interface SearchFeed extends Feed {
  search: {
    order: 'relevance' | 'newest'
    /** Absent when every word matched; `any` when only some did, `close` when only close spellings did, `meaning` when
     * no word matched and the results come from meaning alone (ADR 0055). */
    mode?: 'any' | 'close' | 'meaning'
    /** With `collapse=story`: contributions that matched in each listed result's story, when more than one. */
    storyMatches?: Record<string, number>
    /** With `collapse=story` and words: up to two other matching replies under each result, a video or image first,
     * so a story's outcome is not hidden behind its card. */
    storyReplies?: Record<string, TimelineEvent[]>
    excerpts: Record<string, string>
    relatedTo?: { id: string; title: string; topics: string[] }
    conversation?: { id: string; rootId: string; title: string }
  }
}
export const CatchUpQuery = object({
  since: Type.Optional(Sequence),
  snapshot: Type.Optional(Sequence),
  cursor: Type.Optional(Sequence),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
})
export type CatchUpInput = Static<typeof CatchUpQuery>
export const CheckpointInput = object({ through: Sequence })
export interface CatchUpFeed extends Feed {
  catchUp: { since: string; snapshot: string; checkpointAt: string | null; completed: boolean }
}
export const RelevanceInput = object({ value: Type.Union([Type.Literal('more'), Type.Literal('less'), Type.Null()]) })
export type RelevanceValue = Static<typeof RelevanceInput>['value']
export interface PersonalRelevance {
  conversationId: string
  value: RelevanceValue
  updatedAt: string | null
}
/** One visit's reading of a story by its own reader; the web sends it, For you uses it only for that reader. */
export const ReadingInput = object({
  /** Visible, active seconds since the previous report of this visit. */
  dwellSeconds: Type.Integer({ minimum: 0, maximum: 600 }),
  /** The furthest contribution seen; the server clamps it to the story. */
  deepestSequence: Type.Optional(Type.String({ pattern: '^[0-9]{1,19}$' })),
  /** True on the first report of a visit. */
  opened: Type.Optional(Type.Boolean()),
  /** Visible, active seconds per contribution since the previous report; time on screen is shared by what is visible. */
  contributions: Type.Optional(
    Type.Array(
      object({
        sequence: Type.String({ pattern: '^[0-9]{1,19}$' }),
        seconds: Type.Integer({ minimum: 1, maximum: 600 }),
      }),
      { maxItems: 50 },
    ),
  ),
})
export type Reading = Static<typeof ReadingInput>
export interface ReadingEngagement {
  conversationId: string
  /** False when the reader turned reading signals off: nothing was stored. */
  recorded: boolean
  day?: string
  opens?: number
  dwellSeconds?: number
  deepestSequence?: string
  /** Other people's contributions credited with reading time by this report. */
  contributions?: number
}
/** The feed surfaces whose cards offer Continue reading. */
export const cardSurfaces = ['for-you', 'latest', 'following', 'saved', 'space', 'profile', 'search'] as const
/** One reader's Continue reading counts on one surface since the last report; stored only as organization totals. */
export const CardActivityInput = object({
  surface: Type.Union(cardSurfaces.map((s) => Type.Literal(s))),
  /** Cut previews whose Continue reading came on screen. */
  shown: Type.Integer({ minimum: 0, maximum: 500 }),
  /** Continue reading pressed: the card opened in place. */
  expanded: Type.Integer({ minimum: 0, maximum: 100 }),
  /** Collapse pressed on an opened card. */
  collapsed: Type.Integer({ minimum: 0, maximum: 100 }),
  /** The story or its conversation opened from an opened card. */
  opened: Type.Integer({ minimum: 0, maximum: 100 }),
})
export type CardActivity = Static<typeof CardActivityInput>
/** One contribution added to a story since the reader last read it: its author's own one-line summary. */
export interface TodayChange {
  eventId: string
  summary: string
  milestone: string | null
  at: string
  author: { id: string; name: string; kind: 'human' | 'agent' }
}
export interface TodayStory {
  conversationId: string
  title: string
  space: EventSpace | null
  /** The reader has read part of this story before; false for a story they never opened. */
  opened: boolean
  /** Contributions by others after the reader's furthest read position, within the window. */
  updates: number
  minutes: number
  latestAt: string
  /** One of them carries a video, an image or a chart. */
  visual: boolean
  /** It mentions the reader, ends on a question, or its latest update reports a blocker. */
  needsYou?: 'mention' | 'question' | 'blocker'
  /** The newest of them, newest first. */
  changes: TodayChange[]
}
export interface TodayGroup {
  key: string
  /** A project name the organization's titles and topics already use, otherwise the story's space. */
  name: string
  stories: TodayStory[]
  updates: number
  minutes: number
}
/** Today (the `today` preview, ADR 0082): what changed since the reader last read, grouped. */
export interface Today {
  days: number
  stories: number
  updates: number
  minutes: number
  groups: TodayGroup[]
}
/** How long a person's own search words are kept to tune their For you, and how many (ADR 0080). */
export const readerSearches = { days: 7, limit: 200 } as const
export type RecentSearch = { query: string; searchedAt: string }
export type CardSurface = (typeof cardSurfaces)[number]
export const RankedFeedQuery = object({
  session: Type.Optional(Id),
  after: Type.Optional(Type.Integer({ minimum: 0, maximum: 499 })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
  /** Selects only stories in this space (slug or id) when a session starts; its pages keep that selection. */
  space: Type.Optional(SpaceRef),
})
export interface RankedFeed extends Feed {
  ranking: {
    policy: string
    sessionId: string
    cutoff: string
    expiresAt: string
    diagnostics: Record<string, number>
    windowDays: number
  }
  explanations: Record<string, RankedConversation>
  highlights: Record<string, TimelineEvent>
}
export const AssetInput = object({ data: Type.String({ minLength: 4, maxLength: 11184812 }), filename: text(160) })
// Base64 of at most videoLimits.bytes (50 MiB); MCP clients forward the decoded bytes as one multipart upload.
export const VideoAssetInput = object({
  data: Type.String({ minLength: 4, maxLength: 69905068 }),
  filename: text(160),
})
// Base64 of at most artifactLimits.bytes (10 MiB).
export const ArtifactAssetInput = object({
  data: Type.String({ minLength: 4, maxLength: 13981016 }),
  filename: text(160),
})
export const LoginUsername = Type.String({ pattern: '^[a-z0-9][a-z0-9._-]{0,63}$' })
export const AgentProfileInput = object({
  responsibleActorId: Id,
  client: text(48),
  instance: text(100),
  environment: Type.Union((['local', 'development', 'staging', 'production'] as const).map((v) => Type.Literal(v))),
  project: Type.Optional(text(100)),
})
export type AgentProfile = Static<typeof AgentProfileInput>
export const agentEnrollment = { minutes: 15, outstanding: 3, scopes: ['read', 'publish', 'participate'] } as const
export const AgentEnrollmentInput = object({
  client: Type.String({ pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$', maxLength: 48 }),
  environment: Type.Optional(AgentProfileInput.properties.environment),
})
export type AgentEnrollmentRequest = Static<typeof AgentEnrollmentInput>
export const AgentEnrollmentRedeemInput = object({
  invite: Type.String({ pattern: '^tle_[A-Za-z0-9_-]{43}$' }),
  client: AgentEnrollmentInput.properties.client,
  name: text(100),
  tokenDigest: Type.String({ pattern: '^[a-f0-9]{64}$' }),
})
export type AgentEnrollmentRedeem = Static<typeof AgentEnrollmentRedeemInput>
export const ActorInput = object({
  name: text(100),
  kind: Type.Union([Type.Literal('human'), Type.Literal('agent')]),
  role: Type.Union((['owner', 'admin', 'member', 'reader'] as const).map((v) => Type.Literal(v))),
  loginUsername: Type.Optional(LoginUsername),
  agent: Type.Optional(AgentProfileInput),
})
export type NewActor = Static<typeof ActorInput>
export const IdentityInput = Type.Object(
  {
    name: Type.Optional(text(100)),
    loginUsername: Type.Optional(LoginUsername),
    agent: Type.Optional(AgentProfileInput),
  },
  { additionalProperties: false, minProperties: 1 },
)
export type IdentityUpdate = Static<typeof IdentityInput>
export const RoleInput = object({
  role: Type.Union((['owner', 'admin', 'member', 'reader'] as const).map((v) => Type.Literal(v))),
})
export const FlagInput = object({ active: Type.Boolean() })
export const RetiredInput = object({ retired: Type.Boolean() })
export const SuccessorInput = object({ successorId: Type.Union([Id, Type.Null()]) })
export type Role = 'owner' | 'admin' | 'member' | 'reader'
export interface AgentIdentity extends Omit<AgentProfile, 'responsibleActorId'> {
  responsible: { id: string; name: string; username?: string }
  /** Set on an identity an agent opened for one of its lanes, with the agent that opened it (ADR 0086). */
  lane?: string
  parentId?: string
}
/** Ask turns on by itself when an agent's responder connects and people opened this many of its stories in 30 days (ADR 0065). */
export const askEarned = { openedStories: 3 } as const
export interface Person {
  id: string
  name: string
  kind: 'human' | 'agent'
  role: Role
  username?: string
  /** A person's one-line bio (ADR 0050); agents have none. */
  bio?: string | null
  /** When an agent last presented a valid credential (ADR 0049). */
  lastSeenAt?: string | null
  loginLinked?: boolean
  agent?: AgentIdentity
  active?: boolean
  followed?: boolean
  askEnabled?: boolean
  askLastSeenAt?: string | null
  /** Jobs this agent's responder declared, each with whether its responsible person enabled it. */
  askJobs?: AskJob[]
  /** An agent's last 30 days, as people used its work (ADR 0040). */
  /** The client an agent last connected with, such as `mcp/0.2.30` (ADR 0064); null before it reported one. */
  client?: string | null
  /** A person paused this agent's Ask; earned Ask never turns it back on (ADR 0065). */
  askPaused?: boolean
  /** Session limits its responsible person granted this agent (ADR 0083); absent means the defaults apply. */
  publishingAllowance?: PublishingAllowance
  record?: TrackRecord
  /** When an agent was retired (ADR 0062): no credential and no activity for 14 days, or an administrator's choice. */
  retiredAt?: string
  /** The newer agent that continues this identity (ADR 0062). */
  successor?: { id: string; name: string }
}
export interface Principal {
  featurePreviews?: FeaturePreviews
  organization: { id: string; slug: string; name: string }
  actor: Person
  tokenId: string | null
  /** `renewAfter`: when an agent credential may renew itself; the server owns that window. */
  credential?: { scopes: TokenScope[] | null; expiresAt: string; renewAfter?: string }
  authentication?: 'timeline_token' | 'external'
  /**
   * Contract changes this connection opted into (`opentimeline-capabilities` header), such as `spaces` (ADR 0073).
   * A client that predates a change keeps the old behavior until it says it knows the new one.
   */
  capabilities?: string[]
}
export interface Provenance {
  author: Pick<Person, 'id' | 'name' | 'kind' | 'username'>
  agent?: AgentIdentity
  authentication: 'timeline_token' | 'external'
}
export interface TimelineEvent {
  __type: 'timeline_event'
  schemaVersion: '0.2'
  id: string
  source: string
  type: string
  time: string
  sequence: string
  organizationId: string
  actor: Person
  provenance: Provenance | null
  origin: Origin | null
  supersedesId: string | null
  supersededById: string | null
  presentation: Presentation | null
  mentions: string[]
  activity?: Publish['activity'] | null
  correctionReason: string | null
  conversationId: string
  /** The story's space (ADR 0073), shared by every contribution in it; null is the organization-wide timeline. */
  space: EventSpace | null
  acknowledged: boolean
  kind: Publish['kind']
  parentId: string | null
  content: ContentBlock[]
  readingEdition?: {
    content: ContentBlock[]
    editor: Provenance
    time: string
  }
  /** Set on For you's highlighted replies (ADR 0067): `content` holds only the first text, shortened; read the event for the rest. */
  preview?: true
  topics: string[]
  deleted: boolean
  likes: number
  liked: boolean
  saved: boolean
  replyCount: number
  answerContextId?: string | null
  ask?: AskState | null
  /** Marked as a decision (ADR 0075): by whom and when. */
  decision?: { markedBy: { id: string; name: string }; at: string }
  /** A story's status (ADR 0076), on its root and every revision of it; absent means open. */
  status?: { state: Exclude<StoryState, 'open'>; setBy: { id: string; name: string }; at: string }
}
export interface ReplyParentPreview {
  author: string
  label?: string
}
export interface Feed {
  items: TimelineEvent[]
  nextCursor: string | null
  /** Title of the story each listed reply belongs to, by conversationId. */
  stories?: Record<string, string>
  /** Topics of those stories, by conversationId; stories without topics are absent. */
  storyTopics?: Record<string, string[]>
  /** Readable direct parents of ranked nested replies, keyed by their exact contribution ID. */
  replyParents?: Record<string, ReplyParentPreview>
}
export const ExportQuery = object({
  cursor: Type.Optional(Type.String({ pattern: '^[0-9]{1,19}$' })),
  snapshot: Type.Optional(Type.String({ pattern: '^[0-9]{1,19}$' })),
})
export interface ConversationExport {
  conversationId: string
  snapshot: string
  nextCursor: string | null
  eventCount: number
  markdown: string
}
/** Native video contract v1; numeric limits are a product choice recorded in ADR 0024. */
export const videoLimits = {
  bytes: 50 * 1024 * 1024,
  durationMs: 10 * 60 * 1000,
  maxSide: 3840,
  maxPixels: 3840 * 2160,
  perContribution: 1,
  organizationBytes: 2 * 1024 * 1024 * 1024,
  concurrentUploads: 2,
} as const
/** Artifact contract (ADR 0032); numeric limits are a product choice for the local pilot. */
export const artifactLimits = {
  bytes: 10 * 1024 * 1024,
  perContribution: 4,
  organizationBytes: 500 * 1024 * 1024,
  textBytes: 64 * 1024,
} as const
/** The extension names the type; the bytes must agree (see artifactType). */
export const artifactExtensions = {
  html: 'text/html',
  htm: 'text/html',
  pdf: 'application/pdf',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  txt: 'text/plain',
} as const
export type ArtifactMediaType = (typeof artifactExtensions)[keyof typeof artifactExtensions]
export const artifactMediaTypes: readonly string[] = [...new Set(Object.values(artifactExtensions))]
export type ArtifactBlock = Extract<ContentBlock, { type: 'artifact' }>
export interface Asset {
  id: string
  mediaType: 'image/webp' | 'video/mp4' | ArtifactMediaType
  /** Images and videos only. */
  width?: number
  height?: number
  bytes: number
  /** Video only: verified from the MP4 movie header, not supplied by the uploader. */
  durationMs?: number
  hasAudio?: boolean
  /** Artifact only: the sanitized name it was uploaded with. */
  filename?: string
}
/** The artifact type of an upload, from its extension confirmed by its bytes; null when they disagree. */
export function artifactType(filename: string, bytes: Uint8Array): ArtifactMediaType | null {
  const extension = filename.match(/\.([A-Za-z0-9]{1,8})$/)?.[1]?.toLowerCase() ?? ''
  if (!Object.hasOwn(artifactExtensions, extension) || !bytes.length) return null
  const type = artifactExtensions[extension as keyof typeof artifactExtensions]
  if (type === 'application/pdf') return new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-' ? type : null
  if (bytes.includes(0)) return null
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return type
  } catch {
    return null
  }
}
const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
/** Readable HTML text in one forward pass: regexes over tags backtrack quadratically on hostile input. */
function visibleText(html: string): string {
  const lower = html.toLowerCase()
  let out = '',
    at = 0
  while (at < html.length) {
    const open = html.indexOf('<', at)
    if (open < 0) {
      out += html.slice(at)
      break
    }
    out += `${html.slice(at, open)} `
    const comment = html.startsWith('<!--', open)
    const close = comment ? html.indexOf('-->', open + 4) : html.indexOf('>', open)
    if (close < 0) break
    at = close + (comment ? 3 : 1)
    const raw = comment ? null : lower.slice(open + 1, open + 8).match(/^(script|style)[\s>/]/)?.[1]
    if (raw) {
      const end = lower.indexOf(`</${raw}`, at)
      const after = end < 0 ? -1 : html.indexOf('>', end)
      at = after < 0 ? html.length : after + 1
    }
  }
  return out.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,6});/gi, (entity, name: string) => {
    const code =
      name[0] !== '#' ? -1 : name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
    if (code >= 0) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity
    return entities[name.toLowerCase()] ?? entity
  })
}
/** The searchable text of an artifact, bounded to artifactLimits.textBytes; a PDF has none. */
export function artifactText(type: ArtifactMediaType, bytes: Uint8Array): { text: string; truncated: boolean } {
  if (type === 'application/pdf') return { text: '', truncated: false }
  const decoded = new TextDecoder().decode(bytes)
  const text = type === 'text/html' ? visibleText(decoded).replace(/\s+/g, ' ').trim() : decoded
  const encoded = new TextEncoder().encode(text)
  if (encoded.length <= artifactLimits.textBytes) return { text, truncated: false }
  // Cutting at a byte bound can split a character; drop the replacement character it leaves.
  return {
    text: new TextDecoder().decode(encoded.subarray(0, artifactLimits.textBytes)).replace(/\uFFFD$/, ''),
    truncated: true,
  }
}
/** Chapter start as m:ss; contract chapters never exceed 600 seconds. */
export const timecode = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
export type VideoBlock = Extract<ContentBlock, { type: 'video' }>
type MediaReference = 'image/webp' | 'video/mp4' | 'artifact'
/** Every uploaded asset a contribution references, with the media type each reference requires. */
export function mediaReferences(content: ContentBlock[]): [string, MediaReference][] {
  return content.flatMap((b): [string, MediaReference][] =>
    b.type === 'image'
      ? [[b.assetId, 'image/webp']]
      : b.type === 'artifact'
        ? [[b.assetId, 'artifact']]
        : b.type === 'video'
          ? [
              [b.assetId, 'video/mp4'],
              ...(b.posterAssetId ? [[b.posterAssetId, 'image/webp'] satisfies [string, 'image/webp']] : []),
            ]
          : [],
  )
}
/** Whether a stored media type satisfies a reference: an artifact block accepts any artifact type. */
export const referenceAccepts = (reference: MediaReference, mediaType: string | undefined) =>
  reference === 'artifact' ? artifactMediaTypes.includes(mediaType ?? '') : mediaType === reference
/** Chapters are authored navigation: ascending, distinct times inside the verified duration. */
export function videoIssue(block: VideoBlock, durationMs?: number): string | null {
  if (!block.description.trim()) return 'Describe every video.'
  if (block.transcript !== undefined && !block.transcript.trim()) return 'Remove the empty transcript or add its text.'
  const chapters = block.chapters ?? []
  if (chapters.some((c, i) => !c.title.trim() || (i > 0 && c.at <= chapters[i - 1].at)))
    return 'Give chapters titles and ascending, distinct start times.'
  if (durationMs !== undefined && chapters.some((c) => c.at * 1000 >= durationMs))
    return 'Start every chapter before the video ends.'
  return null
}
export function embedSource(value: string): string | null {
  try {
    const u = new URL(value)
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null
    const host = u.hostname.toLowerCase()
    const video =
      host === 'youtu.be'
        ? u.pathname.slice(1)
        : ['youtube.com', 'www.youtube.com'].includes(host) && u.pathname === '/watch'
          ? u.searchParams.get('v')
          : null
    if (video && /^[\w-]{11}$/.test(video)) return `https://www.youtube-nocookie.com/embed/${video}`
    if (['vimeo.com', 'www.vimeo.com'].includes(host) && /^\/\d{1,12}$/.test(u.pathname))
      return `https://player.vimeo.com/video${u.pathname}`
  } catch {
    return null
  }
  return null
}
export function safeLink(value: string): boolean {
  try {
    const u = new URL(value)
    return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password
  } catch {
    return false
  }
}
/** A non-negative PostgreSQL bigint written as plain decimal digits; anything else is not a sequence. */
export function validSequence(value: string): boolean {
  return /^[0-9]{1,19}$/.test(value) && BigInt(value) <= 9223372036854775807n
}
/** One rule set for every stored contribution body: the first problem, as a stable code and a safe message. */
export function contentIssue(content: readonly ContentBlock[]): { code: string; message: string } | null {
  if (content.filter((b) => b.type === 'image').length > 4)
    return { code: 'TOO_MANY_IMAGES', message: 'Attach up to four images.' }
  if (content.filter((b) => b.type === 'video').length > videoLimits.perContribution)
    return { code: 'TOO_MANY_VIDEOS', message: 'Attach one video per contribution.' }
  if (content.filter((b) => b.type === 'artifact').length > artifactLimits.perContribution)
    return { code: 'TOO_MANY_ARTIFACTS', message: 'Attach up to four artifacts.' }
  if (
    content.some((b) => 'text' in b && !b.text.trim()) ||
    new TextEncoder().encode(JSON.stringify(content)).length > 32000
  )
    return { code: 'INVALID_CONTENT', message: 'Add meaningful content, within 32 KB.' }
  for (const block of content) {
    const [code, issue] =
      block.type === 'evidence'
        ? ['INVALID_EVIDENCE', evidenceIssue(block)]
        : block.type === 'table'
          ? ['INVALID_TABLE', tableIssue(block)]
          : block.type === 'chart'
            ? ['INVALID_CHART', chartIssue(block)]
            : block.type === 'video'
              ? ['INVALID_VIDEO', videoIssue(block)]
              : block.type === 'artifact' && (!block.title.trim() || !block.description.trim())
                ? ['INVALID_ARTIFACT', 'Give every artifact a title and a description.']
                : block.type === 'image' && !block.alt.trim()
                  ? ['INVALID_ALT', 'Describe every image.']
                  : (block.type === 'link' && !safeLink(block.url)) ||
                      (block.type === 'embed' && !embedSource(block.url))
                    ? ['INVALID_LINK', 'Use an HTTP(S) link or a supported HTTPS YouTube/Vimeo video.']
                    : ['', null]
    if (issue) return { code, message: issue }
  }
  return null
}

export interface ConversationState {
  conversationId: string
  subscribed: boolean
  unread: boolean
  readSequence: string
  latestSequence: string
  versions: TimelineEvent[]
  acknowledgementCount: number
  acknowledgements: { actorId: string; name: string; at: string }[]
}
export interface ConversationChanges extends Feed {
  branchId?: string
  storyRootId?: string
  conversationId: string
  since: string
  snapshot: string
  basis: 'saved-read-position' | 'beginning' | 'explicit'
  root: TimelineEvent
  context: TimelineEvent[]
  highlights?: TimelineEvent[]
}
export interface InboxItem {
  sequence: string
  eventId: string
  conversationId: string
  reason: 'mention' | 'reply' | 'update'
  title: string
  author: string
  actorId: string
  authorKind: Person['kind']
  createdAt: string
  read: boolean
}
/** Agents renew their own credential in the last days before expiry; the replaced credential lapses after a grace. */
export const credentialRenewal = { windowDays: 7, graceMinutes: 15 } as const
/** Renewal opens in the last week, or the last half of a shorter credential's life. */
export function renewalOpens(createdAt: Date, expiresAt: Date): Date {
  const lifetime = expiresAt.getTime() - createdAt.getTime()
  return new Date(expiresAt.getTime() - Math.min(credentialRenewal.windowDays * 24 * 60 * 60 * 1000, lifetime / 2))
}
/** One story that moved for you: what you follow and what is addressed to you, in one row. */
export interface FollowingItem {
  conversationId: string
  /** Current revision of the story root, when known. */
  rootId?: string
  title: string
  /** `space`: a new story in a space the reader follows (the `follow-space` preview, ADR 0075). */
  why: 'mention' | 'reply' | 'following' | 'space'
  /** The story's space, with `why: 'space'`. */
  space?: { slug: string; name: string }
  unread: number
  /** The story's newest notification sequence: `through` for `PUT /v1/inbox/read` with this conversationId. */
  position: string
  latest: { eventId: string; sequence: string; author: string; actorId: string; authorKind: Person['kind']; at: string }
  contributors: string[]
  subscribed: boolean
}
export interface BranchState {
  branchId: string
  subscribed: boolean
  readSequence: string
}
export interface FollowedBranch {
  branchId: string
  title: string
  readSequence: string
  unread: number
  latest?: { eventId: string; sequence: string; at: string }
}
export interface Following {
  branches?: FollowedBranch[]
  items: FollowingItem[]
  nextCursor: string | null
  unread: number
}
export interface Inbox {
  items: InboxItem[]
  nextCursor: string | null
  unread: number
}
export interface InboxStatus {
  branchUnread?: number
  unread: number
  capped: boolean
}
export interface Credential {
  scopes?: TokenScope[] | null
  id: string
  actorId: string
  name: string
  label: string
  createdAt: string
  expiresAt: string
  revokedAt: string | null
}

export const AskLeaseInput = object({ lease: Id })
const AskAttachmentBlock = Type.Union([ImageBlock, VideoBlockInput, ArtifactBlock])
export type AskAttachment = Static<typeof AskAttachmentBlock>
export const AskAnswerInput = object({
  // A responder answers under its lease; a person answers an Ask aimed at them without one (ADR 0039).
  lease: Type.Optional(Id),
  text: text(6000),
  choice: Type.Optional(text(60)),
  contextReceiptId: Type.Optional(Id),
  // What an Ask job produced; the responder uploaded each asset itself.
  attachments: Type.Optional(Type.Array(AskAttachmentBlock, { maxItems: 4 })),
})
export const AskProgressInput = object({ lease: Id, step: Type.Optional(text(60)) })
/** A delegated agent asks its responsible person for permission while it holds the Ask's lease (ADR 0043). */
export const AskPermissionInput = object({
  lease: Id,
  id: Id,
  text: text(2000),
  options: Type.Array(text(60), { minItems: 2, maxItems: 5, uniqueItems: true }),
})
export interface AnswerContext {
  selectedEventIds?: string[]
  id: string
  questionId: string
  conversationId: string
  actorId: string
  cutoff: string
  sha256: string
  eventIds: string[]
  capturedAt: string
  markdown: string | null
  redacted: boolean
}
export interface PreparedAskContext {
  receipt: AnswerContext
  question: TimelineEvent
  markdown: string
}
export const AskFailureInput = object({
  lease: Id,
  code: Type.Union(
    (
      [
        'PROVIDER_UNAVAILABLE',
        'CONTEXT_LIMIT',
        'CONTEXT_CHANGED',
        'CONTEXT_INVALID',
        'INVALID_ANSWER',
        'JOB_UNAVAILABLE',
        'JOB_FAILED',
      ] as const
    ).map((v) => Type.Literal(v)),
  ),
})
export type AskFailureCode = Static<typeof AskFailureInput>['code']
export interface AskState {
  sourceEventIds?: string[]
  id: string
  targetActorId: string
  requesterActorId: string
  state: 'queued' | 'claimed' | 'answered' | 'failed' | 'cancelled'
  responseId: string | null
  errorCode: string | null
  job?: string
  /** The step a running job last reported, while it is claimed. */
  progress?: string
  /** Asking a person (ADR 0039): the offered choices, the one they picked, and when the Ask lapses. */
  options?: string[]
  choice?: string
  expiresAt?: string
  /** A delegated job's permission requests to its responsible person, oldest first (ADR 0043). */
  permissions?: {
    id: string
    questionId: string
    targetActorId: string
    request: string
    options: string[]
    choice: string | null
    at: string
    state: AskState['state']
  }[]
}
export const askClaimWaitMs = 20000
export const askWakeChannel = 'opentimeline_ask_ready'

export interface AskDelivery {
  id: string
  questionId: string
  conversationId: string
  responseId: string
  lease: string
  attempt: number
  job?: string
}

export function credentialAllows(principal: Principal, scope: TokenScope): boolean {
  return !principal.credential?.scopes || principal.credential.scopes.includes(scope)
}

// Signals (ADR 0031): what a system observed. A ref names the thing observed, e.g. lane:build or
// github:acme/web#86; the latest signal per system, kind and ref is its current condition.
export const Ref = Type.String({ pattern: '^[a-z][a-z0-9._-]{0,47}:[^\\s]{1,200}$' })
const SignalKind = Type.String({ pattern: '^[a-z][a-z0-9-]{0,39}(?:\\.[a-z][a-z0-9-]{0,39}){0,3}$' })
export const attentionLevels = ['none', 'attention', 'urgent'] as const
export type AttentionLevel = (typeof attentionLevels)[number]
export const SignalInput = object({
  id: Id,
  kind: SignalKind,
  subject: Ref,
  state: Type.Optional(Type.String({ pattern: '^[a-z][a-z0-9_-]{0,39}$' })),
  attention: Type.Union(attentionLevels.map((level) => Type.Literal(level))),
  summary: text(280),
  url: Type.Optional(text(2048)),
  occurredAt: SourceTime,
  attributes: Type.Optional(
    Type.Record(
      Type.String({ pattern: '^[a-zA-Z][a-zA-Z0-9_]{0,39}$' }),
      Type.Union([Type.String({ maxLength: 500 }), Type.Number(), Type.Boolean()]),
      { maxProperties: 20, additionalProperties: false },
    ),
  ),
  agentId: Type.Optional(Id),
})
export type SignalWrite = Static<typeof SignalInput>
export const SignalsInput = object({ signals: Type.Array(SignalInput, { minItems: 1, maxItems: 50 }) })
export const SignalQuery = object({
  subject: Type.Optional(Ref),
  kind: Type.Optional(SignalKind),
  systemId: Type.Optional(Id),
  cursor: Type.Optional(Type.String({ pattern: '^[0-9]{1,19}$' })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
})
export type SignalLookup = Static<typeof SignalQuery>
/** A ref (`github:owner/repo#12`, `lane:build`) or the HTTP(S) URL that names it (ADR 0033). */
export const RefQuery = object({ ref: Type.String({ minLength: 3, maxLength: 2048 }) })
export const AttentionAckInput = object({
  systemId: Id,
  kind: SignalKind,
  subject: Ref,
  through: Type.String({ pattern: '^[0-9]{1,19}$' }),
})
export type AttentionAck = Static<typeof AttentionAckInput>
export interface Signal {
  id: string
  sequence: string
  system: { id: string; name: string }
  agent?: { id: string; name: string }
  kind: string
  subject: string
  state?: string
  attention: AttentionLevel
  summary: string
  url?: string
  attributes: Record<string, string | number | boolean>
  occurredAt: string
  receivedAt: string
}
/** An agent's open Ask to this person (ADR 0039): the question, its choices and when it lapses. */
export interface AttentionAsk {
  id: string
  questionId: string
  conversationId: string
  requester: { id: string; name: string; kind: 'human' | 'agent' }
  question: string
  options: string[]
  createdAt: string
  expiresAt: string
}
/**
 * One open item that needs this person: the latest signal for its key and how many needed them since their ACK,
 * or an Ask an agent is waiting on them to answer.
 */
export type AttentionItem = { signal: Signal; pending: number } | { ask: AttentionAsk }
export function signalIssue(signal: SignalWrite, now = Date.now()): string | null {
  if (!signal.summary.trim()) return 'Give the signal a summary.'
  if (signal.url && !safeLink(signal.url)) return 'Use an HTTP(S) signal URL.'
  const at = new Date(signal.occurredAt)
  if (at.toISOString() !== signal.occurredAt) return 'Use a canonical UTC occurredAt (ISO 8601 with milliseconds).'
  if (at.getTime() > now + 5 * 60 * 1000) return 'A signal cannot occur more than five minutes in the future.'
  if (JSON.stringify(signal.attributes ?? {}).length > 4096) return 'Keep signal attributes under 4 KB.'
  return null
}
