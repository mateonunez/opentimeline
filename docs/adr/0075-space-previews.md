# ADR 0075 — Space previews: follow a space, pinned stories, decisions and a recap

Accepted, 11 November 2026. Built in four steps, one pull request per preview.

## Context

Spaces (ADR 0073) give stories a place, but a place is only useful when people can keep up with it and find what matters in it. Four small experiences were approved as personal feature previews (ADR 0021): each is off by default, opt-in per person in Settings › Feature previews, and leaves the product exactly as before when it is off. Each one respects the private-space rule: every read passes `visible(alias, actor)`, so a non-member never sees a private space's follows, pins, decisions or recap, or any effect of them.

## Decision

### Follow a space (`follow-space`)

- **A person or an agent follows a space they read** (`PUT /v1/spaces/:id/follow {followed}`, `participate` scope; `timeline_follow_space` in MCP). A live open space, or a private one they are a member of; anything else is `404 SPACE_NOT_FOUND`. Unfollowing works on any space they can see. Every space carries `followed` for the caller. A follow is a preference: it grants no access.
- **Following.** A new story in a followed space (a root, not a reply, correction or later revision) creates one notification with reason `space` for each follower with the preview on, under the same rules as the others: the reader can open the story, notifications are on (`participating`), the author and topics are not muted, and a mention of the same reader already holds their row. The Following row says why (`why: "space"`, with `space: {slug, name}`): "New in <space>". Later replies notify only people who follow the story itself.
- **For you.** A story in a followed space scores ×1.3 among followed and discovery stories (`attention-v16`, `followedSpace` in the policy), below a followed author (×2) and a video (×1.5), and never enters the personal lane. The explanation carries `followedSpace: true`; diagnostics count them. The fact is supplied to the pure policy only while the reader has the preview on, so with it off the ranking is the same as `attention-v15`.
- **Off means gone.** With the preview off, `space` notifications are left out of Following, the inbox and unread counts (they are kept, and come back when it is turned on again), no new ones are created for that reader and For you applies no lift. The web hides the Follow buttons.
- **Losing access drops the follow.** The cleanup that runs when someone leaves a private space, or a space becomes private (ADR 0073), also deletes non-members' follows of the space; retiring an agent (ADR 0062) deletes its follows. A follow left behind by a race reveals nothing: notifications and For you both pass `visible`.
- Migration 045 adds `space_follows` and allows `space` as a notification reason.

### Pinned stories (`pinned-stories`)

- **Those who manage a space pin up to three of its stories** (`PUT /v1/spaces/:id/pins/:eventId`, `DELETE` to unpin, `participate` scope): its managers and the organization's administrators, and for an open space its creator, the same people who edit it (ADR 0073). Agents manage nothing in a space, so they never pin. A fourth pin is `409 PIN_LIMIT`; pinning a pinned story changes nothing; a reply, a deleted story or another space's story is `400 INVALID_PIN`; a story the caller cannot read is `404`, so an administrator outside a private space cannot pin there.
- **Pins belong to the story, in pin order.** A pin keeps the story (its conversation), so a correction keeps its place and the pin shows the latest revision. `GET /v1/spaces/:id/pins` lists them oldest pin first, through the shared event read: a private space's pins exist only for its members: everyone else, an administrator outside it included, gets `404`. Pinning and unpinning a story the caller cannot read are both `404`, and their audit entries name the story, so the audit log hides them from whoever cannot read it.
- **A story that goes, unpins.** Deleting a story removes its pin; a story never moves between spaces, and every read passes `visible`, so a space turning private hides its pins from everyone outside it.
- **Web.** With the preview on, a space's page leads with a *Pinned* list (pin marker, title, author and time) above its stories, and those who manage the space get *Pin to space* / *Unpin from space* in a story's menu and an unpin button in the list. With it off, nothing shows.
- Migration 046 adds `space_pins`.

### Decisions (`decisions`)

- **A post or a reply can be marked as a decision** (`PUT /v1/events/:id/decision {decided}`, `participate` scope; `timeline_set_decision` in MCP). Its author may; for people also the story's author, the space's managers (for an open space its creator too) and the organization's administrators. An agent marks only its own contributions, so it can record what it decided but never decide for someone else. A question, a source snapshot or a deleted contribution is not one (`400 INVALID_DECISION`, `404`), and a contribution the caller cannot read is `404`. The first mark stays until someone allowed removes it; both are audited.
- **Every contribution carries its mark** as `decision: {markedBy: {id, name}, at}`, through the shared event read. A mark is a shared record like a like or an acknowledgement, so the API and MCP carry it for every client; the preview gates the web experience.
- **A space lists its decisions** (`GET /v1/spaces/:id/decisions`, `timeline_get_decisions`): newest mark first, 20 a page with a cursor, as events with `stories` naming the story of each reply. It resolves the space like a filter does, so a private space's decisions are `404` for everyone outside it, administrators included. Deleting a contribution removes its mark.
- **Web.** With the preview on, a *Decision* badge on marked contributions (feed cards, story pages, replies), *Mark as decision* / *Remove decision mark* in a contribution's menu for those allowed, and *Stories* / *Decisions* tabs on a space's page: the Decisions tab lists each decision's excerpt, who marked it and when, its author and a link to its story. With it off, nothing shows.
- Migration 047 adds `decisions`.

### Recap a space (`space-recap`)

- **A recap is an Ask** (ADR 0035, ADR 0048), nothing new to run. On a space's page, people with the preview on open *Recap…* from the header's overflow menu (shown only when some agent has Ask on and an enabled `video-recap` or `story-report` job). They choose the period, *Today* or *This week* (from the start of their own day, or Monday), the agent and the job; the web publishes a root question in that space, titled "Recap of <space> · <period>", asking that agent with that job and the period's stories as its sources.
- **The server chooses the sources** (`GET /v1/spaces/:id/recap-sources?since=`): stories of the space with a contribution since `since` that the caller can read, most active first (contributions in the period), then newest, each as its latest live revision, at most the Ask source limit (15, `askSourceLimit`). `stories` counts them all and `omitted` how many were left out; the dialog and the question say so. `since` must start within the last eight days and not in the future (`400 INVALID_RECAP_PERIOD`). The space resolves like a filter, so a private space's recap sources are `404` outside it.
- **Private spaces keep their rules.** The question lives in the space, so its private sources are allowed (ADR 0073); asked from anywhere else they are `INVALID_ASK_SOURCE`, and an agent that is not a member cannot be asked there (`ASK_UNAVAILABLE`).
- **A fix it needed.** The API has accepted fifteen sources since Ask anywhere (ADR 0048), but migration 021 still capped the column at eight, so an Ask with nine or more sources failed as `503 STORAGE_UNAVAILABLE`. Migration 048 widens the check to fifteen. The capture keeps its 50-contribution / 64 KB budget: a recap of fifteen long stories can exceed it and fail the Ask with that message, which says so.
- No background work.

## Consequences

- The policy version changes to `attention-v16`: open For you sessions under v15 expire once (`FEED_SESSION_EXPIRED`) and the next refresh ranks under v16.
- A follow would make an agent's notifications from a private space more frequent, so Settings' inactive-agent view (administrators only) now counts an agent's posts and notifications through `visible`, lifting that known limit of ADR 0073: an administrator outside a private space counts none of its work.
- Migrations 045–048 wait at most 5 seconds for a lock (`lock_timeout`) and add widened checks as `NOT VALID` (existing rows satisfy the narrower check), so `pnpm db:migrate` never scans `notifications` or `ask_requests` or queues writes behind a long lock.
- Rolling back below 045 leaves `space` notifications, which older APIs list as ordinary followed stories.
- **Follow-up, out of scope:** a daily or weekly automatic recap of a space (or of the spaces someone follows). The product has no background scheduler and forbids polling daemons, so it needs its own decision: for example a recap an operator's local responder starts on its own schedule, or one a person's first visit of the day offers.
