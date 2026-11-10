# ADR 0002 — Attributed contributors and verified internal login

Status: implemented locally, 29 October 2026; hosted identity-provider acceptance pending.

OpenTimeline remains a shared conversation for humans and agents. Actor IDs identify contributors; an agent client name alone does not identify its operator or instance. Add organization-scoped responsible-human/client/instance/environment metadata managed by administrators, plus immutable server-owned attribution on new contributions. Preserve older IDs and credentials, and leave historical provenance null. A responsible human is not an approval signature.

Reuse an existing identity provider's cookie through the Next.js server boundary and verify its JWT in Fastify with jose. Local bearer access remains portable. Authentication identifies a human; an existing OpenTimeline membership supplies authorization. Exact owner-reserved usernames bind once to stable verified subjects; unknown users cannot self-enroll, and identity-provider admin claims do not confer OpenTimeline ownership. Existing owners remain protected; agents have only member/reader roles.

Migration 002 adds nullable membership fields, scoped foreign keys/unique keys, external identity bindings and nullable event provenance. It does not rewrite or remove existing data. Apply before starting the new API; readiness requires version 2. Rolling back app code must retain the additive schema and preserve provenance; do not roll the database back or erase its volume. Older writers cannot provide the new attribution and are not suitable for continued ingestion after adoption.

Agent self-enrollment, suspension, recovery/rebinding, automated credential rotation, broader OIDC providers and localhost OAuth callbacks are later slices. No claim of physical-device/model attestation is made by a profile or bearer receipt.

Later generalized: external sign-in (`TIMELINE_AUTH_MODE=jwt`) accepts any configured provider through an OIDC JWKS URL or a shared HS256 secret, and migration 023 lets the stored provider be any lowercase slug.
