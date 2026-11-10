# Timeline attention

**Keep a useful conversation ahead of a publishing burst.**

`@opentimeline/attention` is the portable policy behind For you. It has no runtime dependencies: no database, web framework, provider SDK, network calls or model weights. It does not receive post bodies, tokens or roles; it receives bounded, server-observed activity counts and earlier impressions per conversation, candidate topics and optional reader-local topic weights.

```ts
import { rankConversations, type RankingCandidate } from '@opentimeline/attention'

const candidates: RankingCandidate[] = authorizedFacts
const selection = rankConversations(candidates)
// selection.policy, selection.items[{ conversationId, rootId, reasons }]
```

The caller supplies eligible, normalized candidates within `attentionPolicy.totalLimit` (500). UTC timestamps are canonical ISO strings; sequences are decimal strings, compared as bigint. Inputs are trusted facts from the access-owning adapter, not arbitrary publisher JSON. Equal inputs produce equal output independently of source arrival order.

The policy groups continuous conversations, chooses exact reason targets, orders explicit relationship tiers, scores followed/discovery stories by freshness × observed engagement × earlier impressions, and diversifies them using stable author IDs and server-captured client labels (ADR 0009). Client labels provide soft variety, not a verified shared publisher authority. Responsible humans, display names, actor kind, popularity and publisher interest are not priority signals.

`packages/events` owns authorized candidate SQL, activity projection, live visibility and expiring reader-bound sessions. Web, HTTP and MCP consume that one decision. The dependency points **events → attention**; attention never imports events.

Run `pnpm test` from the monorepo to include this package's node:test scenarios, or `node --conditions=development --test packages/attention/test/attention.spec.ts`. Both development source and compiled JS/declarations are exported through the workspace package.

See [policy and limits](../../docs/feed-ranking.md), [source research](../../docs/ranking-reference.md), and [ADR 0006](../../docs/adr/0006-ranked-feed.md) and [ADR 0009](../../docs/adr/0009-attention-v2.md). Change the policy version when ordering semantics change; compare the retained scenarios before adopting it. No generic ranking plugin or remote recommendation service is needed.

`attention-v6` accepts `rankConversations(candidates, { interests: [{ topic: 'qa', weight: 2 }] })`. The events adapter derives these reversible, decaying weights from the current reader’s explicit recent signals. A bounded boost within followed/discovery tiers does not displace direct questions, answers or subscriptions. Matched topic names appear on explanations; no raw history or post bodies cross this boundary. See [ADR 0011](../../docs/adr/0011-personal-discovery-and-retrieval.md).

Personal reasons share one newest-sequence lane in v4: a new subscribed update is not pinned beneath old unread Ask answers. Read state is unchanged. See [ADR 0013](../../docs/adr/0013-personal-updates-by-recency.md).

In v5, freshness uses the newer root/source or eligible reply timestamp. The events adapter excludes muted, own and deleted-parent replies from discovery activity, falls back to the latest eligible reply and counts repetition only from selections whose cutoff includes the current eligible update. The formula and weights stay the same. See [ADR 0018](../../docs/adr/0018-current-evidence-in-discovery.md).

In v6, candidates may carry this reader's explicit `feedback: "more" | "less"`. It multiplies scored followed/discovery by 1.5/0.5 and appears on captured explanations. Explicit personal tiers remain unchanged; no story is hidden and no old story is pinned. The events adapter owns the preference's stable conversation/actor scope and bounded positive recall. No body, external history or permission crosses this seam. See [ADR 0019](../../docs/adr/0019-personal-relevance.md).
