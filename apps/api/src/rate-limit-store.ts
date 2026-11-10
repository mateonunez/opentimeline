import type pg from 'pg'

type Reply = (error: Error | null, result?: { current: number; ttl: number }) => void
type ChildOptions = { routeInfo?: { method?: string | string[]; url?: string } }

/**
 * Request limits counted in PostgreSQL instead of each process (ADR 0069), so N API instances share one budget per
 * person. One upsert per limited request; `TIMELINE_RATE_LIMIT_STORE=postgres` opts in, memory stays the default.
 * A fixed window like the in-memory store: the count resets when the window that started with the first request ends.
 */
export function postgresRateLimitStore(pool: pg.Pool) {
  return class PostgresRateLimitStore {
    readonly namespace: string
    constructor(_options?: unknown, namespace = 'api') {
      this.namespace = namespace
    }
    incr(key: string, reply: Reply, timeWindow: number) {
      pool
        .query(
          `INSERT INTO rate_limits(key,window_start,count) VALUES($1,now(),1)
           ON CONFLICT (key) DO UPDATE SET
             count=CASE WHEN rate_limits.window_start+make_interval(secs=>$2/1000.0)<=now() THEN 1 ELSE rate_limits.count+1 END,
             window_start=CASE WHEN rate_limits.window_start+make_interval(secs=>$2/1000.0)<=now() THEN now() ELSE rate_limits.window_start END
           RETURNING count,greatest(0,ceil(extract(epoch FROM window_start+make_interval(secs=>$2/1000.0)-now())*1000))::int AS ttl`,
          [`${this.namespace}:${key}`, timeWindow],
        )
        .then(({ rows }) => reply(null, { current: rows[0].count, ttl: rows[0].ttl }), reply)
    }
    read(key: string, reply: Reply, timeWindow: number) {
      pool
        .query(
          `SELECT count,greatest(0,ceil(extract(epoch FROM window_start+make_interval(secs=>$2/1000.0)-now())*1000))::int AS ttl
           FROM rate_limits WHERE key=$1 AND window_start+make_interval(secs=>$2/1000.0)>now()`,
          [`${this.namespace}:${key}`, timeWindow],
        )
        .then(
          ({ rows }) => reply(null, rows[0] ? { current: rows[0].count, ttl: rows[0].ttl } : { current: 0, ttl: 0 }),
          reply,
        )
    }
    // Each limited route counts separately; the order of registration is the same on every instance.
    child(params: object) {
      // The plugin passes its merged route parameters; `routeInfo` names the route (empty for the onRequest hook).
      const options = params as ChildOptions,
        route = options.routeInfo?.url
      return new PostgresRateLimitStore(
        undefined,
        route ? `${[options.routeInfo?.method].flat().join(',')} ${route}` : this.namespace,
      )
    }
  }
}
