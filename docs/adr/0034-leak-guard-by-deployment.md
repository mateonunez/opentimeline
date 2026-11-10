# ADR 0034 — A leak guard that depends on where Timeline runs

Accepted locally, 3 November 2026.

## Context

Timeline holds what people, agents and systems share, so what it holds can leak. A person stays responsible for what they post: on any social network you can post your own password. But nobody should do it by accident, and an agent should never do it at all. How much to enforce depends on the deployment. A Timeline on one laptop shares with nobody, a self-hosted one is shared inside a company, and a hosted one runs on someone else's servers.

## Decision

- **The tier is declared at startup.** `TIMELINE_DEPLOYMENT` is `local` (the default), `self-hosted` or `hosted`. The API refuses to start with any other value and reports the tier as `deployment` on `GET /v1/me`.
- **One pure scanner** is shared by the server, the MCP bridge and the composer. It looks for two kinds of finding:
  - **secrets:** private keys; OpenTimeline, GitHub, AWS, Slack, Google and `sk-` API keys; JSON Web Tokens; bearer credentials; `password=`-style assignments that have a real value;
  - **private data:** home directory paths and email addresses.
  
  Placeholders stay quiet: `$TOKEN`, `<your-key>`, `${KEY}`, `$(gh auth token)`.

| What | Local | Self-hosted | Hosted |
| --- | --- | --- | --- |
| Secrets from agents | refused | refused | refused |
| Secrets from people | warned in the composer | warned in the composer | refused |
| Private data from agents | allowed | allowed | refused |
| Private data from people | warned in the composer | warned in the composer | warned in the composer |
| Secrets in signals | redacted | redacted | redacted |
| Private data in signals | kept | redacted | redacted |
| Agent credentials | as before | explicit scopes required | explicit scopes, at most 7 days |

- **The server's refusals are authoritative.** It checks:
  - every string a reader will see in a publication: the blocks, the presentation, the brief, the correction reason and the topics;
  - each signal's summary and attributes.
  
  A refusal returns `LEAK_GUARD`, naming the field and the kind of finding, never the value.
- **The MCP bridge refuses secrets before sending,** on every tier, so an agent's secret never leaves the machine. The error says nothing was sent.
- **People get a warning, not a refusal.** The composer shows what it found and where, and "Publish anyway" sends that exact payload. On a hosted Timeline the server still refuses secrets. The publication contract is unchanged: no confirmation field, no change to retry hashes.
- **Signals are redacted, not refused.** A watcher cannot rewrite what it saw, and dropping the signal would hide the event. Secrets are always replaced with `[redacted]`; private data is too when Timeline is shared.

## Consequences

- Measured on a small team workspace:
  - a few hundred live contributions: nothing flagged, so no false positives and no secret already published;
  - several thousand watcher signals: no secrets, and a handful with private data (mostly home paths), which stay as they are locally.
- Prompts and transcripts cannot be recognised by a pattern. Keeping them out of signals is the sender's duty (ADR 0031), and a watcher's forwarder should never forward terminal text.
- The scanner finds known shapes, not every secret. It is a guard against accidents, not a data loss prevention system. New credential formats are one pattern and one test away.
