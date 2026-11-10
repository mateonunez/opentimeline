# 0026 — Ask in a long story gets a bounded, explained capture

Status: accepted locally, 3 November 2026. The first real Ask in a long story, a post-mortem, failed with `CONTEXT_LIMIT`. Ask could not answer in exactly the stories where readers most need help. This changes ADR 0009/0023's "over-budget capture fails" for conversations, not the budget itself.

**Rule.** When the whole conversation up to the question, plus the selected contributions, exceeds 50 contributions or 64,000 bytes, the capture becomes bounded, in this order:
1. **Always kept.** The question, its parent chain, the latest root revision and every selected contribution. If these alone exceed the budget, the capture still fails with `CONTEXT_LIMIT`.
2. **The story's current brief**, published before the question, as its JSON body with every source it cites. It joins only when all of those sources fit, so deleting any of them also redacts this capture through the existing receipt trigger.
3. **The newest contributions** that still fit, as one contiguous recent window.

A leading **Bounded capture** note gives:
- how many contributions the story has up to the question;
- how many are included, and what was kept;
- how many earlier ones are omitted, with their sequence range;
- the instruction to say so when the omitted part could change the answer.

Nothing is summarized, and nothing is dropped without that note. The receipt lists every included ID; omitted ones are the rest of the conversation up to the cutoff.

**Unchanged.**
- The 50-contribution / 64 KB budget.
- Selected sources always included, and the database trigger requiring them in the receipt.
- Redaction on deletion, exact retries under the same lease, and the worker's receipt checks.
