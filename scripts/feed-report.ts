import { database } from '@opentimeline/events/database'
import { cardTelemetry, feedTelemetry, trackRecords } from '@opentimeline/events/service'

// Internal For you telemetry: aggregate retrieval and outcome counts per organization, nothing personal.
const days = Number(process.argv[2] ?? 7)
const pool = database()
try {
  const report = await feedTelemetry(pool, days)
  if (!report.ok) throw report.error
  if (!report.value.length) console.log(`No For you selections in the last ${days} days.`)
  for (const org of report.value) {
    console.log(`\n${org.organization} · last ${org.days} days · ${org.sessions} selections · ${org.readers} readers`)
    console.table(org.retrieval)
    console.table(
      Object.fromEntries(
        Object.entries(org.outcomes).map(([reason, o]) => [
          reason,
          { ...o, rate: o.served ? `${Math.round((100 * o.engaged) / o.served)}%` : '–' },
        ]),
      ),
    )
    // Each agent's last 30 days as people used its work (ADR 0040), by name only.
    const found = await pool.query('SELECT id FROM organizations WHERE slug=$1', [org.organization])
    const records = await trackRecords(pool, found.rows[0].id)
    const names = await pool.query('SELECT id,name FROM actors WHERE id=ANY($1::uuid[])', [[...records.keys()]])
    const name = new Map(names.rows.map((row) => [row.id as string, row.name as string]))
    console.table(
      Object.fromEntries(
        [...records].map(([id, r]) => [
          name.get(id) ?? id,
          {
            stories: r.stories,
            opened: r.opened,
            engaged: r.engaged,
            minutes: r.readerMinutes,
            asks: `${r.asks.answered}/${r.asks.received}`,
            perDay: r.storiesPerDay,
            weight: r.weight,
          },
        ]),
      ),
    ) // Feature previews in use over the same week: the evidence for graduating or removing one.
    const previews = await pool.query(
      `SELECT key,count(DISTINCT actor_id)::int AS readers,sum(uses)::int AS uses FROM feature_preview_usage
       WHERE organization_id=$1 AND day>=current_date-6 GROUP BY key ORDER BY key`,
      [found.rows[0].id],
    )
    if (previews.rowCount) console.table(Object.fromEntries(previews.rows.map(({ key, ...row }) => [key, row])))
    // Search outcomes (ADR 0054): how often a search needed any word or close spellings, or found nothing. No words.
    const searches = await pool.query(
      `SELECT sum(searches)::int AS searches,sum(any_word)::int AS "any word",sum(close_spelling)::int AS "close spelling",
       sum(empty)::int AS empty FROM search_stats WHERE organization_id=$1 AND day>current_date-$2::int`,
      [found.rows[0].id, days],
    )
    if (searches.rows[0].searches) console.table(searches.rows)
    // Continue reading on cut feed cards, per surface: organization totals only, no reader is stored.
    const cards = await cardTelemetry(pool, found.rows[0].id, days)
    if (Object.keys(cards).length)
      console.table(
        Object.fromEntries(
          Object.entries(cards).map(([surface, c]) => [
            surface,
            { ...c, 'expand rate': c.shown ? `${Math.round((100 * c.expanded) / c.shown)}%` : '–' },
          ]),
        ),
      )
  }
} finally {
  await pool.end()
}
