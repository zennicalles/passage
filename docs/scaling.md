# Task 3: scaling to 10x and 100x, in full

The README gives the table, what breaks first and the sketch; this file keeps the full text.

## Task 3: scaling to 10x and 100x

Assumptions: 1x = 100 tasks a day, a fifth of them in the busiest hour. Per task, measured on the deployed run: 76 s
(median), 12 searches and about 4 model calls (mean), $0.066 mean for a completed task <!-- claim: deployed-run,
deployed-run-per-task -->. The rest is arithmetic <!-- claim: scaling-arithmetic -->.

| Busiest hour | 1x | 10x | 100x | Limit today |
|---|---|---|---|---|
| Tasks running at once | 0.4 | 4.2 | 42 | 4 (the queue's limit), on purpose |
| Vercel function calls a month | 0.08M | 0.8M | 8M | 1M on Hobby: near 12x, counting the page and API requests a task makes¹ |
| Tasks admitted at once by the day budget | 0.4 | 4.3 | 43 | 12, because admission reserves the full $0.40 |
| Model tokens a minute | ~1% | ~10% | ~100% | Anthropic's limits on the service's key: 2M input, 400k output tokens a minute (read 12 Dec); 4 tasks at once used about 10% |
| Valyu searches a day | 1,200 | 12,000 | 120,000 | the key's plan |
| Writes a second to the one daily-budget document | 0.01 | 0.1 | 1.1 | contention near 1 a second |

¹ If the access-code check, which runs before every request, is also billed as a function call, the limit comes
near 6x. Vercel's documentation does not say, and I did not measure it.

**What breaks first, in order:**
1. **The $5 day cap**, already at 1x: a guard for a public demo. In a product it is a budget per customer.
2. **The queue's 4 at once, near 10x.** Tasks wait; they do not fail.
3. **The browsers, near 12x¹.** Polling through Vercel passes Hobby's call allowance. A 304 on a running task still costs one Firestore
   read to compare versions. Fix: a few-second in-memory version cache per api instance, then server-sent events
   fed by a Firestore listener, and webhooks for API clients (Valyu's own
   [DeepResearch guide](https://docs.valyu.ai/guides/deepresearch): "Use webhooks in production to avoid polling
   overhead.").
4. **Admission, near 28x.** Reserve the 99th-percentile real cost from the ledger in place of the full cap; keep the
   per-call reservations, which already stop any task passing its cap.
5. **Valyu's daily volume and rate, and the model's output-token limit (near 38 tasks at once, about 90x), both near
   100x**, and the daily-budget document (shard it into N counters). Every task draws on one provider's limits, and
   research is input-heavy while writing is output-heavy. Fix: one shared limiter that admits a call only if its
   phase's token budget is free (output tokens run out first), then prompt caching and a higher tier.

**Retries never multiply spend.** At most 2 free and 2 paid retries per call, 30 paid calls per task, and a
redelivery replays finished steps from the ledger. At scale, lower the queue's concurrency when the 429 rate rises,
and pause the queue in a full outage.

```
10x:   browsers → Vercel Pro (304 + version cache) → api ×3 → Cloud Tasks (≈8 at once) → worker ×8 → Firestore
                                                         └→ shared limiter → Valyu, Anthropic
100x:  browsers ⇠ server-sent events; API clients ⇠ webhooks
       api → queue per customer tier → worker ×100 → limiter sized per phase → Valyu, Anthropic (higher tiers)
       Firestore: sharded counters → nightly export to BigQuery for COGS
```

**Measure before scaling:** age of the oldest queued task; 429 rate per supplier; p95 time per step; cost per
completed task; reserved against charged per step; lease conflicts (503s); polls per task; Firestore transaction
retries. On the deployed run, 0 of 1,533 Firestore transactions were retried <!-- claim: deployed-run-store-tx -->
and 0 of 317 paid calls needed a retry <!-- claim: deployed-run-per-task -->, at 4 tasks at a time.
