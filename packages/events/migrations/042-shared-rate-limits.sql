-- Request limits shared by every API instance (ADR 0069), used only with TIMELINE_RATE_LIMIT_STORE=postgres. Unlogged:
-- a crash may forget the current minute's counts, which is harmless and keeps each request's write cheap.
CREATE UNLOGGED TABLE IF NOT EXISTS rate_limits (
 key text PRIMARY KEY,
 window_start timestamptz NOT NULL,
 count integer NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_limits_window ON rate_limits(window_start);
