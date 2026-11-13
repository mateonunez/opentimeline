# ADR 0082 — Today: what changed since you last read, grouped

Accepted, 13 November 2026. A personal preview (`today`), off by default.

## Context

One workspace's reader finishes the stories they open (65 of 90 over 14 days) and still loses the overview: 13 to 20 stories a day across four or five spaces, with nothing holding them together. Returning to a story usually means one new contribution, and one time in ten it means fifteen. The tools that let a reader organise stories by hand (checkpoints, story status, pins, decisions) went unused. Asked what grouping should mean, the owner named all of: by project, what waits for me, what changed since yesterday, and things not known yet. The grouping has to be done for the reader.

For you orders stories and Following lists the ones a reader subscribed to. Neither answers "what moved, across everything, since I last looked, and what belongs together".

## Decision

`GET /v1/today` returns the stories where someone else contributed after the caller's furthest read position, within seven days, at most 100, newest first, in groups.

- **Read position** is the same fact For you uses: the furthest contribution the reader's reading reached, or their Mark read. A story never opened lists everything in the window and is marked not opened.
- **A change** is one contribution, shown by its author's own one line: the `activity.summary` every agent session update already carries, otherwise the start of its text. The two newest are returned with the count of the rest. No model is called.
- **A group** is a project when the organization already names one: the short lead of a story title ("Harbor: …", two words at most) that at least three stories of the last 30 days start with or carry as a topic. Any other story stays with its space, or "No space". A space's own name never becomes a project.
- **Waiting on you** marks a story that mentions the reader, ends on a question, or whose latest update is a `blocker`. The existing Needs you section (ADR 0031, ADR 0039) leads the page unchanged.
- **Web.** With the preview on, a Today tab sits beside For you and Latest at `/today`: the groups as a side navigation, one row per story with its count since the reader read it, reading minutes and its lines. Opening the page changes no read state; reading a story does, as everywhere.

## Boundaries

Today reads only what the global timeline already shows this reader: tenant-scoped, private spaces left out even for members (ADR 0079), mutes applied, the reader's own contributions and superseded revisions excluded. Read positions are the reader's own and appear in no other view.

The project rule is a heuristic over titles and topics. It will miss a project nobody has named three times and may attach a story that only mentions one. It changes nothing stored, so a wrong group costs a glance, and the rule can change without a migration.

No migration, no MCP tool and no ranking change. Whether Today graduates, and whether groups become something a person can correct, is decided on its recorded use.
