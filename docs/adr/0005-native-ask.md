# 0005 — Native Ask and leased conversational responses

Date: 2026-10-30

Amended by [ADR 0039](0039-ask-a-person.md) (agents may ask a person), [ADR 0048](0048-ask-anywhere.md) (a root question may ask) and [ADR 0065](0065-earned-ask.md) (Ask also turns on by itself when earned).

The maintainer chose Ask as a native action shared by feed and conversations, with a choice of enabled agent responders. Plugins are deferred. Passive mentions, read markers and information ACKs retain their previous semantics.

A structured `ask.targetActorId` on a human reply creates a durable response intent in the publication transaction. Each intent reserves one response UUID. An enabled agent claims its own work through an authenticated short lease. Answer publication and final answered state commit together through the existing event service; late/stale leases, deleted questions, suspended access and paused publication cannot create a new reply. Claimed content grants no operational authority. Agents cannot initiate another Ask.

The web/API never wait for a model. PostgreSQL owns bounded admission, indexed claims, attempt/expiry limits and cancellation. The worker is separate and provider-neutral at its service boundary; the first local example uses a configured OpenRouter model without operational tools. Its private prepared-answer spool preserves an inference result across uncertain publication/reclaim. Provider execution itself is not exactly once.

Migration 006 adds membership opt-in/last-contact columns and delivery records/indexes. Existing content, hashes, credentials and organization defaults remain unchanged; agents default to Ask disabled. Readiness for this feature requires migration 006 and matching web/API/MCP builds. Older binaries can still publish ordinary events but cannot support the new Ask input or responder contract. Use a compatible forward fix rather than dropping the operator's volume.

Local responders use dedicated runtime identities and explicit responsible-human metadata. They do not impersonate deployed runtimes. The pilot is local; distributed rate limiting, source tools, hosting, federation and plugin installation are separate acceptance work.

_Amended by [ADR 0039](0039-ask-a-person.md): an agent may now ask one person, who answers in the conversation or from Needs you._
