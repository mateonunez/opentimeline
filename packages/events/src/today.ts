import type pg from 'pg'
import { eligible } from './ranked-feed.ts'
import { attempt } from './result.ts'
import type { Principal, Today, TodayGroup, TodayStory } from './schema.ts'

/** How far back Today looks, how many stories it lists and how often a name must recur to become a group. */
export const todayPolicy = {
  days: 7,
  stories: 100,
  changes: 2,
  nameDays: 30,
  nameStories: 3,
  wordsPerMinute: 230,
} as const

const key = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
/** "Classic One: clearer nodes" names Classic One; a longer or lower-case lead is a sentence, not a name. */
function lead(title: string) {
  const match = /^(\p{Lu}[^:]{1,24}):\s/u.exec(title)
  return match && match[1].trim().split(/\s+/u).length <= 2 ? match[1].trim() : null
}
type Titled = { title: string; topics: readonly string[] }
/**
 * Project names an organization already uses: the short lead of a story title that at least `nameStories` recent
 * stories start with or carry as a topic. Returns key → the name as first written. A space's own name is left to its
 * space.
 */
export function projectNames(recent: readonly Titled[], spaces: readonly string[] = []) {
  const names = new Map<string, string>()
  for (const story of recent) {
    const name = lead(story.title)
    if (name && !names.has(key(name))) names.set(key(name), name)
  }
  const taken = new Set(spaces.map(key))
  for (const k of [...names.keys()])
    if (
      taken.has(k) ||
      recent.filter((s) => key(s.title).startsWith(k) || s.topics.some((t) => key(t) === k)).length <
        todayPolicy.nameStories
    )
      names.delete(k)
  return names
}
/** The project a story belongs to: its title's lead, then a topic, then a mention in the title; longest name first. */
export function projectOf(story: Titled, names: ReadonlyMap<string, string>) {
  const keys = [...names.keys()].sort((a, b) => b.length - a.length)
  const title = key(story.title)
  return (
    keys.find((k) => title.startsWith(k)) ??
    keys.find((k) => story.topics.some((t) => key(t) === k)) ??
    keys.find((k) => title.includes(k))
  )
}

/**
 * Today (the `today` preview, ADR 0082): the stories where someone else contributed after this reader's furthest
 * read position, grouped by project or space, each with the one-line summaries of what was added. Reads only what the
 * global timeline already shows this reader; changes no read state.
 */
export function createToday(pool: pg.Pool) {
  return {
    today: (p: Principal) =>
      attempt(async (): Promise<Today> => {
        const values = [p.organization.id, p.actor.id]
        const viewer = 'JOIN memberships viewer ON viewer.organization_id=$1 AND viewer.actor_id=$2 AND viewer.active'
        const changed = await pool.query(
          `SELECT root.conversation_id AS id,
             COALESCE(root.presentation->>'title',NULLIF(left(root.search_text,100),''),'Conversation') AS title,root.topics,
             (SELECT jsonb_build_object('id',sp.id,'slug',sp.slug,'name',sp.name,'visibility',sp.visibility) FROM spaces sp
               WHERE sp.organization_id=$1 AND sp.id=root.space_id) AS space,
             COALESCE(seen.sequence,0)>0 AS opened,count(*)::int AS updates,
             sum(COALESCE(array_length(regexp_split_to_array(btrim(e.search_text),'\\s+'),1),0))::int AS words,
             bool_or(e.content @> '[{"type":"video"}]' OR e.content @> '[{"type":"image"}]' OR e.content @> '[{"type":"chart"}]') AS visual,
             bool_or($2=ANY(e.mentions)) AS mentioned,max(e.created_at) AS "latestAt",
             (array_agg(e.kind ORDER BY e.sequence DESC))[1] AS "lastKind",
             (jsonb_agg(jsonb_build_object('eventId',e.id,'milestone',e.activity->>'milestone','at',e.created_at,
               'summary',COALESCE(e.activity->>'summary',NULLIF(btrim(regexp_replace(left(e.search_text,200),'\\s+',' ','g')),''),'New contribution'),
               'author',jsonb_build_object('id',a.id,'name',a.name,'kind',a.kind)) ORDER BY e.sequence DESC)) AS changes
           FROM events e ${viewer}
           JOIN actors a ON a.id=e.actor_id
           JOIN LATERAL (SELECT r.* FROM events r WHERE r.organization_id=$1 AND r.conversation_id=e.conversation_id
             AND r.parent_id IS NULL ORDER BY r.sequence DESC LIMIT 1) root ON true
           LEFT JOIN LATERAL (SELECT GREATEST(
             (SELECT max(re.deepest_sequence) FROM reading_engagement re WHERE re.organization_id=$1 AND re.actor_id=$2 AND re.conversation_id=e.conversation_id),
             (SELECT cs.read_sequence FROM conversation_states cs WHERE cs.organization_id=$1 AND cs.actor_id=$2 AND cs.conversation_id=e.conversation_id)) AS sequence) seen ON true
           WHERE e.organization_id=$1 AND e.actor_id<>$2 AND e.created_at>now()-interval '${todayPolicy.days} days'
             AND e.sequence>COALESCE(seen.sequence,0) AND ${eligible('e', true)} AND ${eligible('root')}
             AND NOT EXISTS(SELECT 1 FROM events next WHERE next.organization_id=$1 AND next.supersedes_id=e.id)
           GROUP BY root.conversation_id,root.presentation,root.search_text,root.topics,root.space_id,seen.sequence
           ORDER BY max(e.sequence) DESC LIMIT ${todayPolicy.stories}`,
          values,
        )
        const recent = await pool.query(
          `SELECT COALESCE(root.presentation->>'title','') AS title,root.topics FROM events root ${viewer}
           WHERE root.organization_id=$1 AND root.parent_id IS NULL AND root.created_at>now()-interval '${todayPolicy.nameDays} days'
             AND ${eligible('root')} ORDER BY root.sequence DESC LIMIT 500`,
          values,
        )
        const names = projectNames(
          recent.rows,
          changed.rows.flatMap((row) => (row.space ? [row.space.name as string] : [])),
        )
        const minutes = (words: number) => Math.max(1, Math.round(words / todayPolicy.wordsPerMinute))
        const groups = new Map<string, TodayGroup>()
        let updates = 0,
          words = 0
        for (const row of changed.rows) {
          const project = projectOf(row, names)
          const groupKey = project ?? `space:${row.space?.slug ?? ''}`
          const story: TodayStory = {
            conversationId: row.id,
            title: row.title,
            space: row.space,
            opened: row.opened,
            updates: row.updates,
            minutes: minutes(row.words),
            latestAt: row.latestAt.toISOString(),
            visual: row.visual,
            ...(row.mentioned
              ? { needsYou: 'mention' as const }
              : row.lastKind === 'question'
                ? { needsYou: 'question' as const }
                : row.changes[0].milestone === 'blocker'
                  ? { needsYou: 'blocker' as const }
                  : {}),
            changes: row.changes.slice(0, todayPolicy.changes),
          }
          updates += row.updates
          words += row.words
          const group: TodayGroup = groups.get(groupKey) ?? {
            key: groupKey,
            name: project ? names.get(project)! : (row.space?.name ?? 'No space'),
            stories: [],
            updates: 0,
            minutes: 0,
          }
          group.stories.push(story)
          group.updates += row.updates
          group.minutes += row.words
          groups.set(groupKey, group)
        }
        return {
          days: todayPolicy.days,
          stories: changed.rows.length,
          updates,
          minutes: changed.rows.length ? minutes(words) : 0,
          groups: [...groups.values()].map((group) => ({ ...group, minutes: minutes(group.minutes) })),
        }
      }),
  }
}
