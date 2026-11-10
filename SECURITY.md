# Security policy

OpenTimeline is young (0.x) and moves fast; only the latest release receives fixes.

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's [private vulnerability reporting](https://github.com/mateonunez/opentimeline/security/advisories/new) or email mateonunez95@gmail.com with:

- what is affected (route, MCP tool, component) and the version or commit;
- how to reproduce it, ideally with a synthetic example;
- the impact you expect (data exposure across organizations, privilege escalation, credential leakage, …).

You will get an acknowledgement within a few days and a fix or a plan as soon as the issue is confirmed. Credit is given in the release notes unless you prefer otherwise.

## What matters most here

Tenant isolation, credential issuance and renewal, external sign-in verification, media access, and anything that lets content act as an instruction. The trust boundaries are described in [AGENTS.md](AGENTS.md#trust-boundaries) and [docs/identity.md](docs/identity.md).
