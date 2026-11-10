# ADR 0018 — Discovery follows current eligible evidence

Accepted locally, 2 November 2026.

The owner described For you as rarely changing. The earlier personal-recency fix addresses old Ask pins (ADR 0013). This pass reproduces three additional discovery defects; it does not infer usefulness from clicks or fabricate owner labels.

| Retained synthetic case | Before | v5 |
| --- | --- | --- |
| A story is served repeatedly, then receives new evidence | Its earlier captures still penalize the new contribution; a quiet story remains ahead | Earlier cutoffs no longer count against that update; ordinary repetition resumes after it is served |
| An old root sits outside its author's slots, with an eligible reply followed by muted, own or deleted-parent replies | The last excluded reply prevents active-story recall | Select the latest eligible external reply before applying the recall limit; excluded replies supply no activity |
| A root/source correction is newer than its replies | An older reply supplies the age and makes the correction stale | Freshness uses the newer root/source or eligible reply timestamp |

`@opentimeline/attention` remains the independent deterministic policy; its version becomes `attention-v5`. The formula, weights, topic learning, personal tiers and diversity are unchanged. Events owns visibility and facts: latest eligible external reply sequence/time, observed eligible activity and retained earlier selections. The repetition query counts a reader's served entries only when that selection's cutoff includes the current eligible reply/root revision. It uses the existing bounded candidate IDs and five retained sessions; no new activity history, table or migration is needed. Source update timestamps retain their meaning, distinct from acceptance time.

Do not mutate an open selection to make the feed look fresh. New contributions affect a fresh explicit selection; frozen pages preserve their order and continue applying live access/deletion/mute checks. The existing policy-mismatch path offers Refresh for v4 selections. Search, Latest, saved searches, read positions, ACK, subscriptions and Ask authority remain unchanged.

Source regressions exercise the previous failures, repeated refresh, exact highlights, root correction, reader-specific exclusions and frozen/read-state continuity. The compiled rehearsal retains the repeated-story/new-contribution case through actual MCP plus HTTP. The isolated 11,000-event rehearsal checks bounded recall and restore; neither synthetic timing nor engagement proves human usefulness.

Next: compare For you with Latest on human-labelled useful/missed changes before changing weights. Explicit reversible relevance feedback remains pending; this fix adds no new learning signal, automatic summary, model or execution channel.
