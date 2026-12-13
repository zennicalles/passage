# The API

The summary is in the [README](../README.md#try-it). Base URL: https://api-swvnonoweq-ew.a.run.app.

## Requests and answers

Every route but `/health` needs `Authorization: Bearer <key>`. Errors are
`{ "error": { "code", "message", "retryAfterSeconds"? } }`; switch on `code`.

```bash
# Create: 202 with a queued task.
curl -sS -X POST "$API/tasks" -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"question":"What did the phase 3 trials of semaglutide show for cardiovascular outcomes?","options":{"dateRange":{"from":"2018-01-01"}}}'
# Recommended: an Idempotency-Key header is optional, and the same key returns the same task (200).
curl -sS -X POST "$API/tasks" -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $(uuidgen)" -d '{"question":"Do PCSK9 inhibitors reduce cardiovascular events?"}'
# Poll: status, progress (stage, steps done of total), cost so far, then the report and sources, or the failure.
curl -sS "$API/tasks/<task id>" -H "Authorization: Bearer $KEY"
curl -sS "$API/tasks?ids=<id1>,<id2>" -H "Authorization: Bearer $KEY"   # several at once
curl -sS "$API/health"                                                  # ?deep=1 also reads the task store
```

| Answer | When |
|---|---|
| 202 / 200 `{task}` | created / the same Idempotency-Key sent again |
| 400 `validation_failed`, `simulation_disabled` | bad body or a malformed Idempotency-Key; a simulated failure asked for while the server does not allow it |
| 401 `unauthorized` | missing or wrong key |
| 409 `idempotency_conflict` | same Idempotency-Key, different question or options |
| 429 `daily_cap_reached` / `too_many_running` | the day's budget is spent / 2 tasks already running for this client (a courtesy limit; the day budget is the guard) |
| 503 `enqueue_failed` | the task could not be queued. With an Idempotency-Key, send the same request again and that task is queued. Without one, the task (its id is in the error) has already been failed unstarted, nothing was spent, and a resend makes a new task |
| 304 | `If-None-Match` equals the task's version: nothing changed |

The header is recommended because it makes any resend safe: after a lost response or a failed enqueue, the same key
returns the same task instead of making a second one.

`GET /tasks/:id` says when to poll next (`pollAfterMs`: 2 s, 4 s after 20 s, 8 s after 3 min, 0 once final).
`options.simulateFailure` (`provider_error`, `timeout`, `no_sources`, `worker_crash`) works only when the server
sets `ALLOW_SIMULATED_FAILURES=true`; such tasks are marked simulated.

## Valyu Search parameters

`search` with `includedSources` as dataset IDs (the presets failed in the SDK),
`scopePolicy: "strict"` for the families that span several datasets, `maxNumResults`, `responseLength` on every
call (without it, one trial record came back longer than a whole report's input), `maxPrice`, `startDate`/`endDate`
from the user's date range, `includeAbstracts` for PubMed, and `sourceBiases` for the web family. Each source keeps
the structured fields Valyu returns for its type, shown on its card: for a trial, phase, status, enrolment, dates,
whether results are posted, conditions, interventions and sponsor; for a paper, authors, citation, DOI, PMID and
citation count; for a patent, number, assignee, dates and claims; for a web page, its domain (its date is marked
unreliable: often the crawl date). I did not use DeepResearch or Answer. Contents was tried for full text
([experiments](experiments.md)).

How the adapter calls the SDK is in the [README](../README.md#how-valyu-is-called).
