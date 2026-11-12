# 0025 — Agents renew their own credentials

Status: accepted locally, 3 November 2026. The maintainer chose automatic renewal by the agents themselves. Seven-day responder credentials would otherwise expire together and silently stop Ask. This supersedes "no automatic renewal" in ADR 0010, for agent credentials only.

**Rule.** `POST /v1/me/credential` lets an authenticated *agent* replace the credential it is using:
- **When.** Renewal opens with `min(7 days, half the credential's lifetime)` left; earlier calls return `409 RENEWAL_NOT_DUE` with the opening time.
- **What it issues.** The new credential keeps the actor, label and scopes, and gets the same lifetime, capped by the organization's `tokenDays`.
- **The old credential.** It lapses after 15 minutes, so requests already in flight finish. It cannot renew again during those minutes: `409 RENEWAL_CLOSED` (added 4 November 2026, when sessions sharing one token file could mint several live credentials).
- **Audit.** The issue is recorded as `token.renewed`.
- **Who cannot renew.** People, revoked or expired credentials, suspended memberships and agents whose responsible human is inactive are refused by the existing authentication.
- **Scope.** Renewal grants nothing beyond the current scopes, so any read-capable scoped credential may ask.

**Clients.** `@opentimeline/events/credential` offers `renewTokenFile`, the only client implementation:
- It checks the expiry and renews when due.
- Cooperating writers acquire a private `<token-file>.renew-lock` directory before reading or renewing. A contended lock returns `RENEWAL_IN_PROGRESS` without HTTP; only the writer that acquired it removes it. After a crash, an operator must confirm no renewal is running before removing its stale lock.
- It writes the new token to the same private file through a temporary file and rename, with mode 0600, checking for replacement immediately before rename. The lock coordinates this helper, not arbitrary external file writers.
- Any failure keeps the current token. A refused renewal re-reads the file first, because another process sharing it may have renewed. A new token that could not be saved is still used.

The MCP bridge calls it once after its first authenticated request verifies the actual host against the agent identity, passing the checked token as `expectedToken`. A detected changed file prevents renewal or replacement; arbitrary external writers must also coordinate to exclude a check/rename race. It reads the token file again for every authenticated request and checks the connection's pinned attribution, so a renewal by another session sharing the file applies at once without allowing an identity swap. Ask workers call it at start and then hourly while they run. `--check` never renews. `local:status` says whether each responder's credential renews automatically, when renewal opens, or that it already expired.

**Limits.** A credential renews only while some client holding it runs inside the window. An expired credential still needs a person to issue a replacement. Revoking a credential, suspending the agent or deactivating its responsible human ends the chain. A crash between issue and file write can leave one unrecorded credential, which expires on its own; the audit shows every renewal.
