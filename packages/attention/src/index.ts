/** Portable, deterministic policy. Callers supply authorized facts, never raw publisher scores. */
export const attentionPolicy = {
  version: 'attention-v16',
  candidateLimit: 100,
  totalLimit: 500,
  authorLimit: 200,
  perAuthorLimit: 3,
  windowDays: 14,
  sessionMinutes: 20,
  /** Selections kept per reader, so `feed:report` sees a week of outcomes for an active reader. */
  sessionsPerReader: 20,
  /** The most recent selections that count earlier impressions and skips; retention alone never changes the order. */
  rankingSessions: 5,
  /** A story without new activity loses half of its freshness every twelve hours. */
  freshnessHalfLifeHours: 12,
  /** Weights over observed, bounded activity counts, not predicted actions. A person who joins outweighs an agent who
   * joins, and a deliberate like or save outweighs another reply: agents reply cheaply, people read and react. */
  weights: { people: 3, participants: 1, replies: 0.5, reactions: 1 },
  /** Earlier selections of the current eligible update halve discovery; new contributions start fresh. */
  impressionDecay: 0.5,
  /** Topic votes from the reader's own saves, replies, likes and engaged reads (at least readSeconds on the story). */
  interests: {
    days: 30,
    signalLimit: 200,
    topicLimit: 12,
    halfLifeDays: 14,
    maxBoost: 0.5,
    readSeconds: 20,
    votes: { save: 2, reply: 2, like: 1, read: 1 },
  },
  /** Authors whose contributions this reader spends time on: minutes read, 14-day half-life, a bounded boost. */
  authors: { days: 30, limit: 12, halfLifeDays: 14, maxBoost: 0.3 },
  /** A new story from someone you follow (or an agent you operate) joins the personal lane for this long; after that
   * it competes with discovery at this weight instead of sitting above it. */
  followed: { freshHours: 24, boost: 2 },
  /** A person's own contribution from this window leads their For you, as on X, so they see it landed. */
  authored: { minutes: 60 },
  /** An Ask answer or subscribed update leads the personal lane for this long; after that it competes as a scored story. */
  personal: { hours: 48 },
  /** A story served this many times since the reader last opened, replied, liked or saved steps aside and keeps decaying. */
  fatigue: { after: 3, decay: 0.5 },
  /** A story carrying a video (such as a recap) or an image or chart that someone else posted: people look at the
   * asset first, so it gets a bounded lift among followed and discovery stories. Never a pin or a personal-lane rule. */
  media: { video: 1.5, visual: 1.2 },
  /** A story in a space the reader follows (the `follow-space` preview, ADR 0075): a modest lift among followed and
   * discovery stories, below a followed author (×2) and a video (×1.5). Never a personal-lane rule. */
  followedSpace: 1.3,
  /** Deliberate personal steering, separate from likes/saves; never a pin, mute or cross-reader signal. */
  relevance: { more: 1.5, less: 0.5 },
  /** Author/publisher diversity multiplier floor + (1 - floor) · decay^k for the k-th selected story of one key. */
  diversity: { decay: 0.6, floor: 0.2 },
  /** An agent's track record (ADR 0040): how often people open its stories (up to +opened) and how long they read it,
   * in minutes per story (up to +read, half of it at `readMinutes`). From floor 0.75 to 1.4; people stay at 1. */
  record: { floor: 0.75, opened: 0.3, read: 0.35, readMinutes: 2 },
  /** A story the reader already read part of, where someone else added since: the strongest intent signal we have. */
  continued: 1.5,
  /** Stories worth a look that freshness buried: never opened by the reader, quiet for at least `quietHours`, with
   * evidence that people valued them. At most `slots.length` per selection, placed at these 0-based positions. */
  gems: { quietHours: 24, maxAgeDays: 30, slots: [3, 9, 17] },
} as const

export const immersivePolicy = {
  version: 'attention-immersive-v1',
  evidence: { video: 1.25, image: 1.2, data: 1.2, document: 1, text: 1 },
  repeatAuthor: 0.8,
  repeatFormat: 0.85,
} as const

export type ImmersiveFormat = keyof typeof immersivePolicy.evidence

export type ReasonCode = 'direct_question' | 'ask_answer' | 'authored' | 'subscribed' | 'followed' | 'discovery'
export interface RankingReason {
  code: ReasonCode
  eventId: string
  sequence: string
}
/** Observed, server-counted activity inside the recall window. Missing facts count as zero. */
export interface RankingActivity {
  replies: number
  participants: number
  /** Distinct people (not agents) among the participants. */
  people?: number
  reactions: number
  /** Retained earlier selections whose cutoff includes this conversation's current eligible update. */
  impressions: number
  /** Latest eligible external reply time; a newer root/source time still applies. */
  latestAt?: string
  /** Retained selections since this reader last opened, replied to, liked or saved in the story. */
  unopened?: number
  /** The furthest contribution of this story that the reader's own reading reached (reading signals). */
  seenSequence?: string
  /** The reader's last visit to this story: their latest reading report or their own contribution in it. */
  visitedAt?: string
  /** Someone else's eligible contribution carries a video, or else an image or chart (root at any age, replies in the window). */
  media?: 'video' | 'visual'
}
export interface RankingCandidate {
  conversationId: string
  rootId: string
  rootSequence: string
  authorId: string
  /** Server-captured client label for soft diversity; not proof of a common publisher authority. */
  publisher: string
  /** Source update time for imports; acceptance time for native contributions. */
  publishedAt: string
  reason: RankingReason
  activity?: RankingActivity
  /** Lead format of the Immersive card, derived from its displayed content. */
  immersiveFormat?: ImmersiveFormat
  topics?: readonly string[]
  feedback?: 'more' | 'less'
  /** The author's track record when the author is an agent (ADR 0040): stories started, stories a person opened and
   * minutes people spent reading its contributions. */
  record?: AuthorRecord
  /** The story lives in a space the reader follows; supplied only while the reader has the `follow-space` preview on. */
  followedSpace?: true
}
export interface TopicInterest {
  topic: string
  weight: number
}
/** Decayed minutes this reader spent on an author's contributions; only the reader's own reading. */
export interface AuthorInterest {
  authorId: string
  minutes: number
}
export interface RankedConversation {
  conversationId: string
  rootId: string
  reasons: RankingReason[]
  /** Freshness × engagement × impression score for the scored tiers (followed, discovery); the personal lane carries none. */
  score?: number
  /** Matches from this reader's own likes/bookmarks; never another reader's history. */
  interests?: string[]
  /** This reader's explicit conversation preference at selection time, only in scored tiers. */
  feedback?: 'more' | 'less'
  /** Times served without being opened, when that moved the story down. */
  unopened?: number
  /** The reader spends time reading this story's author. */
  readAuthor?: true
  /** The story carries a video or another visual, which lifted it. */
  media?: 'video' | 'visual'
  /** The reader already saw the personal update that brought it, so it competes with other stories instead of leading. */
  seen?: true
  /** The reader's reading or Mark read reached the story's latest contribution, so it waits after everything unread. */
  caughtUp?: true
  /** The reader read part of this story and someone else has added to it since. */
  continued?: true
  /** A quieter story the reader never opened, placed for its evidence of value rather than its freshness. */
  gem?: true
  /** The story lives in a space the reader follows, which lifted it. */
  followedSpace?: true
}
export interface RankingResult {
  policy: typeof attentionPolicy.version | typeof immersivePolicy.version
  items: RankedConversation[]
  diagnostics: { candidates: number; conversations: number; grouped: number; gems: number }
}
// Personal activity shares a chronological lane; an old Ask is not a permanent pin. Followed and discovery stories
// share one scored tier: a followed story is weighted, never pinned above fresher evidence.
const priority: Record<ReasonCode, number> = {
  direct_question: 0,
  ask_answer: 0,
  authored: 0,
  subscribed: 0,
  followed: 3,
  discovery: 3,
}
// Read up to its latest contribution, with nothing new since: after every unread story, never dropped.
const caughtUpTier = 4
// Questions and Ask answers are addressed to the reader and never step aside for skipping.
const fatigued = (activity?: RankingActivity) => (activity?.unopened ?? 0) >= attentionPolicy.fatigue.after
// What the reader's own reading already reached has done its job in the personal lane: an Ask answer, a subscribed
// update or a fresh follow then competes as a scored story. A question for the reader still waits for an explicit read.
const seenCodes: ReadonlySet<ReasonCode> = new Set(['ask_answer', 'subscribed', 'followed'])
const readPast = (reason: RankingReason, activity?: RankingActivity) =>
  seenCodes.has(reason.code) &&
  activity?.seenSequence !== undefined &&
  BigInt(activity.seenSequence) >= BigInt(reason.sequence)
const unseenTier = (code: ReasonCode, activity: RankingActivity | undefined, fresh: boolean) =>
  code === 'followed'
    ? fresh && !fatigued(activity)
      ? 0
      : priority.followed
    : (code === 'subscribed' || code === 'authored') && fatigued(activity)
      ? priority.discovery
      : priority[code]
const tierOf = (reason: RankingReason, activity: RankingActivity | undefined, fresh: boolean) =>
  readPast(reason, activity) ? priority.discovery : unseenTier(reason.code, activity, fresh)
const compareId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const newest = (a: string, b: string) => (BigInt(a) > BigInt(b) ? -1 : BigInt(a) < BigInt(b) ? 1 : 0)
function compareReason(a: RankingReason, b: RankingReason) {
  return priority[a.code] - priority[b.code] || newest(a.sequence, b.sequence) || compareId(a.eventId, b.eventId)
}
const none: RankingActivity = { replies: 0, participants: 0, reactions: 0, impressions: 0 }
const latestAt = (candidate: RankingCandidate) =>
  Math.max(Date.parse(candidate.publishedAt), Date.parse(candidate.activity?.latestAt ?? candidate.publishedAt))
/** Observed engagement, from 1 for a story nobody touched; it grows with the log of people, agents, replies and reactions. */
export function engagementOf(activity: RankingActivity = none) {
  const { weights } = attentionPolicy
  return (
    1 +
    Math.log1p(
      weights.people * (activity.people ?? 0) +
        weights.participants * activity.participants +
        weights.replies * activity.replies +
        weights.reactions * activity.reactions,
    )
  )
}
export interface AuthorRecord {
  stories: number
  opened: number
  minutes?: number
}
/** Track-record multiplier: smoothed opened share plus a saturating read time per story. An agent with no history sits
 * at 0.9: below one that people read, above one they skip. */
export function recordFactor(record?: AuthorRecord) {
  if (!record) return 1
  const { floor, opened, read, readMinutes } = attentionPolicy.record
  const perStory = (record.minutes ?? 0) / (record.stories + 1)
  return floor + (opened * (record.opened + 1)) / (record.stories + 2) + (read * perStory) / (perStory + readMinutes)
}
export function scoreCandidate(candidate: RankingCandidate, now: number) {
  const { freshnessHalfLifeHours, impressionDecay } = attentionPolicy
  const activity = candidate.activity ?? none
  const hours = Math.max(0, now - latestAt(candidate)) / 3_600_000
  const freshness = 2 ** (-hours / freshnessHalfLifeHours)
  const { after, decay } = attentionPolicy.fatigue
  const ignored = Math.max(0, (activity.unopened ?? 0) - after + 1)
  return freshness * engagementOf(activity) * impressionDecay ** activity.impressions * decay ** ignored
}
const diversity = (seen: number) => {
  const { decay, floor } = attentionPolicy.diversity
  return floor + (1 - floor) * decay ** seen
}

export function rankConversations(
  candidates: readonly RankingCandidate[],
  options: {
    now?: string
    interests?: readonly TopicInterest[]
    authors?: readonly AuthorInterest[]
    immersive?: { readerId: string }
  } = {},
): RankingResult {
  const now = options.now ? Date.parse(options.now) : Date.now()
  const groups = new Map<string, { candidate: RankingCandidate; reasons: RankingReason[] }>()
  for (const candidate of candidates) {
    const group = groups.get(candidate.conversationId)
    if (!group) groups.set(candidate.conversationId, { candidate, reasons: [candidate.reason] })
    else {
      if (newest(candidate.rootSequence, group.candidate.rootSequence) < 0) group.candidate = candidate
      if (!group.reasons.some((r) => r.code === candidate.reason.code && r.eventId === candidate.reason.eventId))
        group.reasons.push(candidate.reason)
    }
  }
  const interests = new Map((options.interests ?? []).map((i) => [i.topic.toLowerCase(), i.weight]))
  const authors = new Map((options.authors ?? []).map((a) => [a.authorId, a.minutes]))
  const ordered = [...groups.values()].map((group) => {
    const matches = [...new Set((group.candidate.topics ?? []).map((t) => t.toLowerCase()))].filter(
      (t) => (interests.get(t) ?? 0) > 0,
    )
    const affinity = matches.reduce((sum, t) => sum + interests.get(t)!, 0)
    const read = authors.get(group.candidate.authorId) ?? 0
    const fresh = now - Date.parse(group.candidate.publishedAt) < attentionPolicy.followed.freshHours * 3_600_000
    const tierFor = (r: RankingReason) => tierOf(r, group.candidate.activity, fresh)
    // The reason shown first is the one that placed the story; ties keep the usual priority, then newest.
    const reasons = group.reasons.sort((a, b) => tierFor(a) - tierFor(b) || compareReason(a, b))
    const latest = reasons.reduce((max, r) => (BigInt(r.sequence) > BigInt(max) ? r.sequence : max), '0')
    const seenSequence = group.candidate.activity?.seenSequence
    // A question for the reader still waits for an explicit read, wherever the reading reached.
    const caughtUp =
      reasons[0].code !== 'direct_question' && seenSequence !== undefined && BigInt(seenSequence) >= BigInt(latest)
    const followed = reasons.some((r) => r.code === 'followed') ? attentionPolicy.followed.boost : 1
    const activity = group.candidate.activity
    // Visited before, with someone else's contribution since that visit: the reader cared, and there is something new.
    const continued =
      !caughtUp &&
      activity?.visitedAt !== undefined &&
      activity.latestAt !== undefined &&
      Date.parse(activity.latestAt) > Date.parse(activity.visitedAt)
    const format =
      options.immersive?.readerId === group.candidate.authorId ? 'text' : (group.candidate.immersiveFormat ?? 'text')
    const media = options.immersive
      ? format === 'video'
        ? 'video'
        : format === 'image' || format === 'data'
          ? 'visual'
          : undefined
      : activity?.media
    const mediaWeight = options.immersive ? immersivePolicy.evidence[format] : media ? attentionPolicy.media[media] : 1
    const record = recordFactor(group.candidate.record)
    const quietFor = now - latestAt(group.candidate)
    // Evidence of value without freshness: people joined or reacted, or someone illustrated it.
    const valued = (activity?.people ?? 0) > 0 || (activity?.reactions ?? 0) > 0 || media !== undefined
    return {
      ...group,
      // Any reason addressed to the reader keeps the whole conversation in the personal lane.
      tier: caughtUp ? caughtUpTier : tierFor(reasons[0]),
      caughtUp,
      // Reading, not skipping or age, is what moved it out of the personal lane.
      seen:
        unseenTier(reasons[0].code, group.candidate.activity, fresh) === 0 &&
        readPast(reasons[0], group.candidate.activity),
      reasons,
      latest,
      read: read > 0,
      interests: matches.sort(compareId),
      continued,
      media,
      gemCandidate:
        valued &&
        seenSequence === undefined &&
        (activity?.impressions ?? 0) === 0 &&
        group.candidate.feedback !== 'less' &&
        quietFor >= attentionPolicy.gems.quietHours * 3_600_000 &&
        quietFor <= attentionPolicy.gems.maxAgeDays * 86_400_000,
      quality: engagementOf(activity) * mediaWeight * record,
      score:
        scoreCandidate(group.candidate, now) *
        (1 + (attentionPolicy.interests.maxBoost * affinity) / (1 + affinity)) *
        (1 + (attentionPolicy.authors.maxBoost * read) / (1 + read)) *
        followed *
        (group.candidate.followedSpace ? attentionPolicy.followedSpace : 1) *
        mediaWeight *
        record *
        (continued ? attentionPolicy.continued : 1) *
        (group.candidate.feedback ? attentionPolicy.relevance[group.candidate.feedback] : 1),
    }
  })
  // Gems: the best-evidenced quiet stories, which may rise to a fixed position but never move down.
  const gems = ordered
    .filter((g) => g.tier === priority.discovery && g.gemCandidate)
    .sort((a, b) => b.quality - a.quality || compareId(a.candidate.conversationId, b.candidate.conversationId))
    .slice(0, attentionPolicy.gems.slots.length)
    .map((g) => g.candidate.conversationId)
  ordered.sort((a, b) => {
    const tier = a.tier - b.tier
    if (tier) return tier
    // The personal lane is newest first, whatever brought each story into it.
    if (a.tier === 0)
      return newest(a.latest, b.latest) || compareId(a.candidate.conversationId, b.candidate.conversationId)
    return b.score - a.score || compareId(a.candidate.conversationId, b.candidate.conversationId)
  })
  const items: RankedConversation[] = []
  const seen = new Map<string, number>()
  let previous: RankingCandidate | undefined
  while (ordered.length) {
    const tier = ordered[0].tier
    let index = 0
    if (tier >= 2) {
      let best = -1
      for (let i = 0; i < ordered.length && ordered[i].tier === tier; i++) {
        const c = ordered[i].candidate
        const repeat =
          options.immersive && previous
            ? previous.authorId === c.authorId
              ? immersivePolicy.repeatAuthor
              : (previous.immersiveFormat ?? 'text') === (c.immersiveFormat ?? 'text')
                ? immersivePolicy.repeatFormat
                : 1
            : 1
        const adjusted =
          ordered[i].score *
          diversity(seen.get(`a:${c.authorId}`) ?? 0) *
          diversity(seen.get(`p:${c.publisher}`) ?? 0) *
          repeat
        if (adjusted > best) {
          index = i
          best = adjusted
        }
      }
    }
    const [group] = ordered.splice(index, 1)
    const c = group.candidate
    // One representative per reason keeps explanations bounded without dropping conversations.
    const codes = new Set<ReasonCode>()
    const reasons = group.reasons.filter((r) => {
      if (codes.has(r.code)) return false
      codes.add(r.code)
      return true
    })
    items.push({
      conversationId: c.conversationId,
      rootId: c.rootId,
      reasons,
      ...(tier >= 2 ? { score: Math.round(group.score * 10000) / 10000 } : {}),
      ...(tier >= 2 && group.interests.length ? { interests: group.interests } : {}),
      ...(tier >= 2 && c.feedback ? { feedback: c.feedback } : {}),
      ...(tier >= 2 && fatigued(c.activity) ? { unopened: c.activity!.unopened } : {}),
      ...(tier >= 2 && group.read ? { readAuthor: true as const } : {}),
      ...(tier >= 2 && group.media ? { media: group.media } : {}),
      ...(tier >= 2 && group.seen ? { seen: true as const } : {}),
      ...(group.caughtUp ? { caughtUp: true as const } : {}),
      ...(tier >= 2 && group.continued ? { continued: true as const } : {}),
      ...(tier >= 2 && c.followedSpace ? { followedSpace: true as const } : {}),
    })
    seen.set(`a:${c.authorId}`, (seen.get(`a:${c.authorId}`) ?? 0) + 1)
    seen.set(`p:${c.publisher}`, (seen.get(`p:${c.publisher}`) ?? 0) + 1)
    previous = c
  }
  // Never above the personal lane: a gem takes its slot among the scored stories that follow it.
  const personal = items.filter((i) => i.score === undefined).length
  let promoted = 0
  for (const id of gems) {
    const slot = attentionPolicy.gems.slots[promoted]
    if (slot === undefined) break
    const from = items.findIndex((i) => i.conversationId === id)
    const to = Math.max(personal, slot)
    if (from <= to) continue
    const [gem] = items.splice(from, 1)
    items.splice(to, 0, { ...gem, gem: true })
    promoted++
  }
  return {
    policy: options.immersive ? immersivePolicy.version : attentionPolicy.version,
    items: items.slice(0, attentionPolicy.totalLimit),
    diagnostics: {
      candidates: candidates.length,
      conversations: items.length,
      grouped: candidates.length - items.length,
      gems: promoted,
    },
  }
}

/** One reply of a story, with the facts that decide whether this reader should see it first. */
export interface ReplyCandidate {
  id: string
  sequence: string
  time: string
  authorKind: 'human' | 'agent'
  /** The reader wrote it. */
  own: boolean
  /** It mentions the reader or answers the reader's own contribution. */
  addressed: boolean
  reactions: number
  media?: 'video' | 'visual'
  /** A nested reply with evidence or a substantive milestone. */
  nestedEvidence?: boolean
  /** It carries its own title: a reply written to stand on its own. */
  titled: boolean
}
export const replyPolicy = {
  version: 'replies-v2',
  /** Replies age slower than stories: a good answer stays good for days. */
  halfLifeHours: 48,
  person: 1.5,
  titled: 1.2,
  nestedEvidence: 1.35,
} as const
/**
 * The order a reader should meet a story's replies in, best first: what is addressed to them and unread, then what
 * they have not read by value, then what they have read. Their own replies come last. Pure and deterministic.
 */
export function rankReplies(replies: readonly ReplyCandidate[], options: { seenSequence?: string; now?: string } = {}) {
  const now = options.now ? Date.parse(options.now) : Date.now()
  const seen = options.seenSequence ? BigInt(options.seenSequence) : -1n
  const tier = (r: ReplyCandidate) => (r.own ? 3 : BigInt(r.sequence) <= seen ? 2 : r.addressed ? 0 : 1)
  const score = (r: ReplyCandidate) =>
    2 ** (-Math.max(0, now - Date.parse(r.time)) / 3_600_000 / replyPolicy.halfLifeHours) *
    (r.authorKind === 'human' ? replyPolicy.person : 1) *
    (r.media ? attentionPolicy.media[r.media] : 1) *
    (r.nestedEvidence ? replyPolicy.nestedEvidence : 1) *
    (r.titled ? replyPolicy.titled : 1) *
    (1 + Math.log1p(r.reactions))
  return [...replies]
    .map((r) => ({ reply: r, tier: tier(r), score: score(r) }))
    .sort(
      (a, b) =>
        a.tier - b.tier ||
        (a.tier === 0 ? newest(a.reply.sequence, b.reply.sequence) : b.score - a.score) ||
        newest(a.reply.sequence, b.reply.sequence),
    )
    .map(({ reply, tier }) => ({ id: reply.id, unread: tier < 2 && !reply.own, addressed: tier === 0 }))
}
