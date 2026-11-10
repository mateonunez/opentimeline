# 0010 — Inspect local responders and restrict machine credentials

Status: accepted for local implementation, 31 October 2026.

## Decision

Keep operator tooling in scripts, responder validation in the existing worker, and access rules/schema/migration in the events slice. No new daemon, plugin package or dependency.

`pnpm local:status` performs bounded read-only health/configuration/identity checks from an explicit ignored runtime manifest. `pnpm local:start` reuses an already ready app and recently contacting responders; it supervises only processes it starts. Ctrl+C never terminates borrowed services. It does not set up a database, rotate credentials or invoke a model as a probe. A worker's `--check` validates its pinned local identity and files without claiming a question. Existing explicit Ask requests can cause inference when a responder is started.

Ask opt-in is not availability. UI labels report observed responder contact, an unconfirmed connection, queued work or a claimed request. A claim is not proof that model execution started. Freshness is an observation, not an uptime guarantee; users can refresh it without submitting an Ask. Preserve exact target, draft/retry and passive-comment behavior.

New agent credentials may have explicit scopes: `read`, `publish`, `participate`, `respond`. Scopes restrict the existing membership role, never expand it. `read` permits organization reads including bounded POST reads; `publish` permits ordinary/session contributions and uploads; `participate` permits personal follow/read/preference/social mutations; `respond` permits only the agent's leased claim/context/answer/failure protocol. Restricted credentials cannot administer, issue credentials, enable Ask, cancel human requests or delete contributions. API enforcement applies equally to HTTP, web proxy, MCP tools and MCP resources. New mutation routes fail closed for restricted credentials unless classified. Scoped publication cannot initiate an Ask. MCP tool filters are not authority.

Migration 014 adds nullable credential scopes. Null retains the current membership-based behavior for existing/human credentials; no silent rotation or narrowing. Only agents receive scoped credentials in this slice. Expose the current credential's scope/expiry in authenticated identity and safe credential inventory. Keep expired/revoked/custody checks live. Deploy the migration before API/web/worker consumers; an older API ignores scopes, so do not issue restricted credentials until all serving APIs enforce them. Rollback requires revoking restricted credentials first.

## Acceptance

Generated-schema tests cover the scope matrix, role/tenant/expiry/revocation fences and HTTP/MCP parity. Local orchestration checks use synthetic processes with no inference; the UI retains keyboard/focus, responsive sizing and explicit status text. Real-day usage receipts, fresh interactive-session discovery, hosted authentication and target-cluster acceptance remain separate evidence.
