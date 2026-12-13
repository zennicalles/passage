# Reliability, cost, the web app, how I know it works, and the example sets, in full

The README gives these in short form; this file keeps the full text.

## Reliability

One queue message runs one whole task in one worker request. Everything the worker learns is written to Firestore
before the next step starts.

- **Lease and generation.** The worker claims the task in a transaction (generation + 1, a 2-minute lease renewed
  every 30 s). A second delivery while the lease is live gets 503 with Retry-After; every later write checks the
  generation, so a worker that lost its lease stops.
- **Step ledger, keyed by position** (`search-1-03`), never by query text. A paid step is recorded pending with its
  worst-case cost reserved, then called, then recorded done with its real cost and the provider's receipt. A
  finished step is never run again; a call in flight at a hard kill runs again, and both attempts count against the
  cap.
- **Final commit** is one transaction: result, status, lease release and the day's budget together.
- **Stuck tasks.** A task can be left with no worker: the queue gave up when its ten attempts were used up, or the
  task was saved but never queued (`enqueue_failed`) and the request was never sent again. Every task has a 30-minute
  wall clock. Past it, a stuck task is failed as `timeout` and its share of the day's budget goes back as soon as
  anything touches it: a read of the task, any list that shows it, a worker's claim, or a new task that needs the room
  (a create repairs stale tasks before it refuses). Each repair logs a warning to alert on. A task nobody reads stays
  unfinished in storage; that costs nothing and blocks nothing. Production would add a scheduled sweep (Cloud
  Scheduler calling the same repair every few minutes) to close that too.

| The brief asks | How | Shown by |
|---|---|---|
| Task status survives process restarts | lease, generation, ledger | `apps/api/src/worker/run-task.test.ts`; `worker_crash` on the live service ([result](../README.md#what-i-measured)) |
| Retried messages do not duplicate results | named queue message, lease, generation-checked final commit | `run-task.test.ts` (concurrent deliveries); duplicate enqueue refused live (`infra/live-checks.sh`) |
| Timeouts and bounded retries | Valyu 30 s; model 60–350 s by output size; free retries (on 429, 529 or a refused connection): up to 3 attempts, so 2 retries; retries of possibly charged calls up to 2 more, each under a fresh reservation | `valyu-client.test.ts`, `anthropic-client.test.ts`, `run-step.test.ts` |
| Failed tasks end visibly failed | a closed list of stop reasons, each with one user message; the internal cause is stored, never shown | `run-task.test.ts`, `api-app.test.ts` |
| Maximum runtime or step limit | both: 8 min worker time, 30 paid calls, 30 min wall clock | `run-task.test.ts`, `store.test.ts` |
| Health endpoint | `GET /health`, never calls a paid service | `api-app.test.ts` |

"Nothing found" is a result, not a failure: when every search ran and nothing names the subject, the task completes
with a short report saying what was searched. If a search failed and nothing at all was held, the task fails,
because the missing search might have held the evidence. If some sources were held, the task completes and the
as-of line says how many searches failed. Every fault row (`evals/src/faults/`) first proves its fault fired.

## Cost and budget (COGS)

**The day admits tasks; the task admits calls.** `POST /tasks` reserves the task's whole $0.40 cap against the day's
$5 in one transaction, or answers 429. Before every paid call the worker reserves that call's worst case against the
task's cap, in the same transaction as its ledger step. A call whose outcome is unknown (a timeout, a crash) counts
at its worst case as `possiblyChargedUsd`, so the cap holds under failure (`apps/api/src/worker/budget-faults.test.ts`:
20 seeded runs of random faults, never over the cap). At 80% of research's share, optional steps stop and the task
writes with what it has (`complete_partial`).

**What the cap rests on.** Our own price table: the model's prices and token bound (`MODEL_PRICING` in
`packages/providers/src/anthropic-client.ts`; the service refuses to start on a `MODEL_ID` it has no prices for)
and Valyu's per-result prices. Each call reserves its worst case under that table before it starts. If a call is
ever charged more than it reserved, the whole charge is still counted, the step and the task's cost show the amount
above (`cost.overChargeUsd`), a warning is logged, and the task makes no optional call after it. Required steps (the writer) and calls already in flight still run
and could also cost more than they reserved, so the cap can be passed only by what calls cost above their
reservations, and the task's cost shows that total. In the deployed run, none of the 317 paid calls cost more than it reserved
<!-- claim: deployed-run-receipts -->.

**Each task stores its own cost** (`cost` in the task view): spent, possibly charged, and line by line: Valyu results
per dataset at Valyu's own `total_deduction_dollars`; model input, output and thinking tokens at the model's price;
compute seconds × Cloud Run's per-second rate (an estimate). Every paid step keeps the provider's ID for the call
(Valyu `tx_id`; Anthropic message and request IDs).

**Measured on the deployed service** (one run of 20 tuning questions, 4 at a time):
- $1.26 in all, at most $0.10 a task <!-- claim: deployed-run -->; Valyu $0.98 over 224 transaction IDs, Anthropic
  $0.24. Valyu is most of the spend.
- Mean $0.066 a completed task ($0.024 to $0.099); worker compute $0.0018 mean; 12 searches and about 4 model calls a
  task; 0 of 317 paid calls needed a retry <!-- claim: deployed-run-per-task -->.
- 317 paid calls, each with the provider's own record of it <!-- claim: deployed-run-receipts -->. Valyu dollars
  match Valyu's per-call charge (`total_deduction_dollars`); model tokens match Anthropic's reported usage, priced
  at list by my code, so the model's dollars are my arithmetic, not Anthropic's. Limit: these are what each provider
  returned per call, not an invoice;
  compute is my estimate from active seconds at the Cloud Run price, not a bill.

| Service | Expected at take-home volume |
|---|---|
| Cloud Run worker | about $0.0018 a task, mean <!-- claim: deployed-run-per-task --> |
| Cloud Run api | pennies at today's use. No warm instance is kept, so the first request after an idle spell waits for a cold start (about 3.7 s); one warm instance would cost $0.32 a day at list price |
| Cloud Tasks, Firestore, Secret Manager | inside the free tiers |
| Artifact Registry, Cloud Build | pennies |
| Vercel Hobby | free (1M function calls a month) |
| Valyu Search | about $0.05 a task; trials and patents cost most per result (0.8 and 1.28 credits against 0.05 for PubMed) |
| Anthropic (Haiku 5.5) | $0.24 over the 20-task run <!-- claim: deployed-run-receipts -->; the report shape adds about $0.009 a report <!-- claim: writer-full-set --> |

**Expected bottlenecks:** Valyu per-result prices on trial and patent searches; the admission rule, which reserves
the full $0.40 per task although real tasks cost a sixth of that ([scaling](../README.md#task-3-scaling-to-10x-and-100x)).

## The web app

**Who it is for.** A clinical or translational scientist who needs to know what the evidence on a question says,
and how far to trust it, in a few minutes. They will open the paper or the registry record before they repeat a
claim, so the page makes that one click, not a hunt.

**Three features, and why:**
1. **The passage beside the claim.** Every claim carries a small numbered mark. Clicking it opens the passage the
   claim rests on beside the report, with the source's card, and underlines the sentence it backs. On a wide screen
   the first passage is open when the report loads. Keys: j and k move, Enter opens, Esc closes; on a phone it is a
   sheet. Why: readers rarely follow a link out, so the check has to be in reach, as Valyu's own
   [DeepResearch guide](https://docs.valyu.ai/guides/deepresearch) advises: "Use `locations` to show the line a claim
   rests on next to the claim."
2. **Source cards in each source's own terms.** A trial shows phase, enrolment (planned or actual), status and
   whether results are posted; a completed trial with no results posted says so, with the months since it ended. A
   paper shows authors, journal and DOI; a preprint says it is not peer reviewed; a patent shows its number and
   assignee. The Sources section under the report lists every cited source this way, each trial once with the
   papers that report it beneath. Nothing is graded by a model: the cells come from the records.
3. **The research trail.** "How this was researched": the sub-questions, every search with its family and result
   count, empty and failed searches shown apart, the studies set out to find by name and what became of each, and
   the cost line by line. While a task runs, the page shows its five steps (plan, search, select, write, check), how
   long a report usually takes, and the trail as it grows. Why: the reader can tell "nothing exists" from "the search did
   not look".

**Checked by code**, a folded section under every report, is the page's own audit: citations that resolve to a stored
passage, numbers not found in the passage cited (each with why), and sentences that name a trial without citing its
record. It opens by itself when anything is flagged. These checks show that a citation points to a stored passage
and that its numbers appear there; they are not a judgement that the passage supports the sentence.

The question form can also narrow by publication year; I do not count that as a feature.

**Status updates: polling.** The browser polls the site's own Next.js route, which forwards to the API. The backend sets
the pace (2 s, then 4 s, then 8 s, then stop). Each poll sends the task's last ETag, and a task that has not
changed answers 304 with no body. Why not a stream: Vercel functions stop at 300 s and a task can run longer, and a
dropped poll is simply the next poll.

**Open to read, a code to ask.** Anyone can open the home page, the examples, any task page and /evals. Starting a
task, a simulated fault included, needs the access code, entered once in the question form; a right code sets an
http-only cookie. Why: each new question spends real money against the day's budget. The check runs before every
request (`apps/web/proxy.ts`) and again in the route that starts a task.

**Secrets stay on the server.** One file, `apps/web/lib/backend.ts`, reads the backend URL and key; it is marked
`server-only`, so browser code that imports it fails the build. `check-bundle` runs twice. `verify:clean` builds the
site with made-up secrets and searches every file the build can serve for them. After each production deploy,
`infra/site-deploy.sh` searches the live pages and every script they load for the real backend key, access code and
access cookie (read from Secret Manager, never printed), and fails if one is there.

## How I know it works

The headline figures are in [What I measured](../README.md#what-i-measured), each with its limit. One more: of the 18 expected
studies among the held-out reports' sources, the reports cite 17 <!-- claim: heldout-studies-cited -->, which says a
report used the study, not that it described it correctly; the readers cover that sentence by sentence.

The question set is 41 questions I wrote, mostly biomedical: 28 for development and 13 held out until the
pipeline was pinned <!-- claim: question-set -->. The readers are a model, shown each cited passage and the source's
title, venue and year. Every number in this README is rebuilt by one command from files committed
with it ([raw data](evaluation.md#raw-data) says which files are kept and which stay local). The full
account, with each limit beside its number, is in [docs/evaluation.md](evaluation.md); the same figures are on
the site's [/evals page](https://passage-tau-nine.vercel.app/evals).

**A reference point: Valyu DeepResearch** (`fast`), run on the same 13 held-out questions; it wrote no part of my
reports. Its reports are stronger in shape: the title states the finding, most carry a table, results come with
denominators, and every source has an excerpt <!-- claim: deepresearch-shape -->. Expected studies cited in the
report, of 18: theirs 12 <!-- claim: deepresearch-heldout -->, mine the 17 above; one
run each, my scorer ([per measure](evaluation.md#a-reference-point-valyu-deepresearch)).

## Example output

From the final dexamethasone task, `fdcm4vefexalgpchfaxv`, in `evals/examples/fdcm4vefexalgpchfaxv/` (the set before's is
kept beside it, in `evals/examples/76krjh3eujdwznyoc63d/`):
- `queries.json`: every Valyu search in the order run, with its sub-question or named study, family, datasets,
  settings, result count, cost and time, and the results it returned (title, URL, and which source each became);
- `sources.json`: the selected sources with their metadata (kind, dataset, DOI, PMID, PMCID or NCT number, date,
  citation count, the structured card), which of them the report cites and with which passages, and each named
  study's own and related sources;
- `report.md`: the report as served.

It is built from the stored task and its ledger by `evals/src/run/example-output.ts`; long strings are cut. The
ledger stores each search's response, not its request, so the settings shown are what the pipeline's code at that
commit sends (the script refuses to run if that code has changed), not a record of the request itself.

The home page links four example tasks, each one unselected run on the final version (13 Dec): dexamethasone
(`fdcm4vefexalgpchfaxv`), LK-99 (`yhszzxkvvvdikp4525tz`), an invented drug, nothing found
(`hscpa7ug2eovfow2s3ov`), and a simulated provider failure (`fdnipsci5dxluxzawumb`). They were made after the
gaps section's registry wording changed; the final dexamethasone headline states RECOVERY's overall rate ratio for
all patients.

The two sets before stay openable. The set before: dexamethasone (`76krjh3eujdwznyoc63d`), LK-99
(`llpmcphnuchuenxo6kec`), nothing found (`qy7wmch6i53unwkhry7i`) and the failure (`i4q4vulggehg3hxzlchi`). The one
before that: dexamethasone (`fprjqda6xiuwwwhcocob`), LK-99 (`azdkv4ihkuqelwzmi6n6`), nothing found
(`xzrsarkd7kzu6hv7lg4s`) and the failure (`gmpheg4p53qqy7pn5da6`), with `evals/examples/fprjqda6xiuwwwhcocob/`.
What differed between those two is run-to-run
variation in the plan: the earlier dexamethasone run's plan named CAPE COD (a pneumonia trial), and its answer set a
2022 meta-analysis that pools cohort studies beside RECOVERY ([Known limitations](../README.md#known-limitations)); the later
run's plan named RECOVERY, CoDEX and the prospective meta-analysis of randomised trials, all found and cited, and it
puts its one cohort study under its own "Observational data" heading. The earlier LK-99 report had the original
claim as its only key study; the later one adds five later studies to its table. The later reports have faults of their
own, published as they came: the dexamethasone headline attaches RECOVERY's rate ratio for all patients to the
ventilated and oxygen groups, whose own ratios are in the same cited passage (the answer below it states the overall
figure correctly); its table gives a study a label the model got wrong; and the LK-99 gaps list names a paper the
report cites through other copies. All three are under Known limitations. Three more in the same set: the
dexamethasone gaps list puts COVIDSTEROID2 under "completed trials with no results posted" (the heading then) because its
registry record has no posted results, which is not the same as unpublished, and the search did not find a paper for
it; the CoDEX row's intervention cell gives no dose where the other rows do; and the LK-99 task searched the
clinical-trials registry twice for a physics question (both empty), because papers, trials and web are searched on
every question. An older set (`iyaqettk6kvvayqptolu`, `kailtu6loeaqlckvsxtm`) shows the LK-99 title
recall failing. Neither set is typical.
