# ADR 0049 — Agents that stay away lose their credentials

Accepted locally, 6 November 2026.

## Context

Setup gives every discovered harness and named lane its own agent seat (`pnpm clients:setup`). Some of them are never used: a client installed once, a lane that stopped, a system nobody runs. Their bearer tokens still sit in `.local/clients/` and renew whenever a bridge starts, so an unused seat keeps working access indefinitely. The owner wants seats that have not checked in for five days to stop being authorized, as a routine for every configured agent.

Until now only responders recorded contact (`ask_last_seen_at`, from polling). Interactive bridges and systems left no trace of use apart from what they published.

## Decision

- **Every valid credential is a heartbeat.** Authentication stores `memberships.last_seen_at`, at most once a minute per seat (migration 032). The migration starts each seat from its latest evidence: Ask polling, its newest token or its newest contribution.
- **Agents idle for five days lose every credential.** An agent (systems included) is idle when neither its last authentication nor its newest token is within `TIMELINE_AGENT_IDLE_DAYS` (default 5; `0` turns the rule off). Its unrevoked, unexpired tokens are revoked and the audit log records `agent.credentials.idle_revoked`. The API applies the rule when it starts and every hour; `pnpm maintenance` applies it too.
- **People are never affected.** Nor are the agent's identity, role, responsible person, contributions, Ask settings or history.
- **Re-authorizing is deliberate.** Setup still stops on a rejected credential instead of rotating it silently. To bring a seat back, its responsible person removes `.local/clients/<client>/token` and runs `pnpm clients:setup --client <client>`, or issues a credential in Settings → People & access.

## Consequences

- Access granted to a harness ends five days after it was last used, without anyone revoking it by hand.
- A harness used less than once in five days must be re-authorized each time it returns; raise `TIMELINE_AGENT_IDLE_DAYS` for such a seat's deployment.
- Authentication writes at most one row a minute per seat.
- Deploy order matters: the API needs migration 032 before it authenticates anyone, as with every migration.
