# Passage

A deep-research service for scientific questions. You ask a question and the API returns a task ID at once. A
worker on Google Cloud then searches Valyu's papers, trial registry, preprints, patents, drug labels and web
index, and writes a short Markdown report. Every claim in the findings carries a citation that opens the
passage it cites. Sections written by code (the as-of line, "Gaps in the evidence") say so.

- **Web app:** https://passage-tau-nine.vercel.app (open to read; asking a new question needs the access code, sent separately)
- **API:** https://api-swvnonoweq-ew.a.run.app (public; every route but `/health` needs the reviewer key, sent separately)

**Start here:** open the web app, open a finished example, and click any numbered citation to see the passage
behind the sentence. Each example is a single run, published as it came; their known
faults are under [Known limitations](#known-limitations).

```bash
API=https://api-swvnonoweq-ew.a.run.app; KEY=<reviewer key>
curl -sS -X POST "$API/tasks" -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"question":"Do PCSK9 inhibitors reduce cardiovascular events?"}'
curl -sS "$API/tasks/<task id from the first reply>" -H "Authorization: Bearer $KEY"
```

**How it was made.** I built this with Claude Code, which wrote and tested the code under my direction. I set the
goals, the constraints and the standard of evidence, made the main scope and product decisions, and I answer for all
of it.

**The detail** sits in docs/, each file kept in full: [research.md](docs/research.md) (retrieval, the report, the
model, named-study search), [system.md](docs/system.md) (reliability, cost, the web app, the example sets),
[scaling.md](docs/scaling.md), [limitations.md](docs/limitations.md), [evaluation.md](docs/evaluation.md),
[experiments.md](docs/experiments.md), [api.md](docs/api.md) and [setup.md](docs/setup.md).

## Architecture

```
browser ──HTTPS──▶ Vercel (Next.js) ──Bearer web key──▶ Cloud Run "api" (checks the key)
                                                          │ writes the task (Firestore), enqueues
                                                          ▼
                                               Cloud Tasks queue "research"
                                                          │ POST /run {taskId}, OIDC token
                                                          ▼
                       Cloud Run "worker" (internal ingress; only the queue's and the sweep's accounts may call it)
                                 │ Valyu Search (valyu-js)          │ Anthropic API (Claude Haiku 5.5)
                                 ▼                                  ▼
                           Firestore: task, step ledger (each step with its whole Valyu response), cost ledger
```

| The brief asks | Answer |
|---|---|
| How HTTP requests are served | Cloud Run service `api` (1 vCPU, 512 MiB, scales to zero). `POST /tasks` does one Firestore write and one Cloud Tasks call and returns 202; it never runs research |
| How background work is queued | One Cloud Tasks queue. The message is named after the task, which stops most double sends, but the design does not rely on it; the lease and generation are the guarantee: a second delivery while the task runs is told to come back, and one after it ends pays for nothing (`run-task.test.ts`). At most 4 tasks run at once; 10 attempts, 10–300 s backoff. The worker runs one task per instance |
| Where task state is stored | Firestore (europe-west1): the task document, one record per step, the cost ledger. Nothing lives only in process memory between steps |
| Where larger artifacts are stored | Also Firestore: each step record holds its whole Valyu response, capped under the 1 MiB document limit, and the report and its sources sit in their own document under the task (`tasks/{id}/result/final`), written once by the final commit. One store, one place to read a task back from. Cloud Storage would be the next step if responses grew |
| How secrets are stored and injected | Secret Manager. The Valyu and Anthropic keys are readable only by the worker's service account, the API's bearer keys only by the api's. Cloud Run injects them as environment variables, pinned to a version at deploy. Vercel holds only the web key and the site's access code, server-side; `check-bundle` searches the built site and, after each deploy, the live pages for it ([how](#the-web-app)) |
| Which model provider | Claude Haiku 5.5 through Anthropic's API ([why](#model-choice-and-limits-per-task)) |
| How Valyu Search is called | The official `valyu-js` SDK (2.13.1) behind one adapter, `packages/providers/src/valyu-client.ts` ([details](#how-valyu-is-called)) |
| How it is deployed and updated | `infra/setup.sh` once (safe to rerun), then `infra/deploy.sh` per release: one image built in Cloud Build from the committed tree, the worker deployed first, then the api, then `infra/smoke.sh`. Rollback is one `gcloud run services update-traffic`. A deploy refuses a commit that has not passed `pnpm verify:clean` |

The web app's /evals page reads data that the evaluation scripts (`evals/`) build from the committed runs.

Six service accounts, one per role (api, worker, queue invoker, image builder, a read-only one for the
evaluation scripts, and the sweeper that Cloud Scheduler calls the worker's `/sweep` as). A budget alert was set on the project before anything was deployed.

## What I measured

Two terms used throughout. **Held-out questions:** 13 of the questions I wrote, kept out of all tuning until the
pipeline was pinned; after their first scoring they informed three later fixes, so every later figure on them is
labelled "a check after fixes", not a held-out result. **Named-study search:** the Task 3 improvement, which searches
by name for the specific studies a question turns on ([how it works](#retrieval-strategy)).

**Finding the studies a question turns on.** Expected studies found, of 18, on the held-out questions
<!-- claim: heldout-retrieval -->:

| One plain search | Pipeline without named-study search | Same number of extra ordinary searches | **Named-study search** | Agent loop, one search tool |
|---|---|---|---|---|
| 9 | 12 | 15 | **17** (over 3 repeats) | 17 |

18 studies only, so named-study search and the extra-searches control are within each other's intervals
([full limits](docs/evaluation.md#retrieval-on-the-held-out-questions)).

| Claim | Number | Limit |
|---|---|---|
| Report sentences are supported by the passages they cite | **547 of 615** (89%) on the 13 held-out questions; 67 partly, 1 not <!-- claim: heldout-writer --> | blind model readers, one report a question ([more](docs/evaluation.md#the-reports-on-the-held-out-questions)) |
| A worker killed mid-task recovers on the live service | **3 of 3** completed under a second lease, the cut call shown as possibly charged <!-- claim: deployed-crash --> | simulated by a flag ([more](docs/evaluation.md#the-deployed-run)) |
| Injected faults end in their expected outcome | **24 of 24** <!-- claim: fault-rows --> | fakes and emulator, not live ([more](docs/evaluation.md#reliability-tests)) |
| Cost per task is bounded and recorded | **19 of 20** completed on the live service; at most **$0.10** a task against a **$0.40** cap; Valyu dollars match Valyu's per-call charge; model tokens match Anthropic's reported usage, priced at list <!-- claim: deployed-run, deployed-run-receipts --> | tuned questions, one run ([more](docs/evaluation.md#the-deployed-run)) |
| The citation checker's own error rate | **196 of 197** planted faults caught, **0 of 100** false alarms <!-- claim: judge-planted-opus --> | planted single edits: a floor ([more](docs/evaluation.md#the-citation-checker)) |

Every number in this README is rebuilt by one command from files committed with it, and a test fails on a number
no claim backs. The full account, each limit beside its number, is in [docs/evaluation.md](docs/evaluation.md) and
[docs/system.md](docs/system.md#how-i-know-it-works); the weaknesses I measured and did not fix are under
[Known limitations](#known-limitations).

## Try it

**In the browser:** open a finished example on the home page, click any numbered mark to see the passage behind
the claim, then ask your own question: the form asks once for the access code. Under "For reviewers: simulate a
fault" you can make the worker crash mid-task and watch it recover, watch a task fail with a readable reason, or see
a search that finds nothing end as a completed "Nothing found" result; these start real tasks, so they need the code
too.

**With the API:** the two calls under Start here. Every route but `/health` needs `Authorization: Bearer <key>`.
An `Idempotency-Key` header is optional and recommended: the same key returns the same task, so a resend is safe. An error is `{ "error": { "code", "message", "retryAfterSeconds"? } }`; switch on `code` (for
example 429 `daily_cap_reached` when the day's budget is spent). Every status code and the polling pace: [docs/api.md](docs/api.md).

## Retrieval strategy

A scientific question usually rests on a few specific studies: a trial, its main paper, a patent family. One
search of the question finds some and misses others, so ([in full](docs/research.md#retrieval-strategy)):
1. **A plan from one model call:** sub-questions routed to families of Valyu sources, the user's names and their
   synonyms, and up to 5 studies the answer is expected to rest on. The question is passed as data.
2. **Families with their own settings:** papers (PubMed), trials and web on every question, fixed in code because
   the model skipped the registry when it chose (key studies kept of 50 on the tuning questions: 12 when the model
   chose, 16 fixed by code <!-- claim: tuning-e3-e12 -->); patents, preprints, drug labels and compounds when the
   plan asks.
3. **Named-study search** (the Task 3 improvement, [below](#task-3-research-orchestration)): each named study is
   searched by name and by its main paper's title, and it counts as found only by its own report (its registry
   record, its paper or its arXiv ID), not by a review that names it.
4. **Selection by code:** a result naming none of the user's names is dropped, so an invented drug ends "nothing
   found"; copies are merged; each source keeps at most 8 numbered passages, so the writer cites IDs code can check.

### How Valyu is called

Only `search`, through the official `valyu-js` SDK: datasets named by ID, a result count and a response length on
every call, a price ceiling, and the user's date range. I did not use DeepResearch or Answer; Contents was tried for
full text and dropped. The adapter, `valyu-client.ts`, sets a 30 s timeout the SDK lacks, puts the HTTP status in
the error (so a 402 and a 500 are told apart), and turns off the SDK's own retry, so it retries 429 itself with
Retry-After ([in full](docs/research.md#how-valyu-is-called); [every parameter](docs/api.md#valyu-search-parameters)).

## The report

Fixed sections: a headline that states the finding, the answer, **Key studies** (one row per study: design,
comparison, primary and secondary result), the evidence, safety, and "Where the studies differ". The writer draws no
inference a passage does not make. Code then checks every citation and asks the writer once more on a fault; numbers
not found in the cited passage are flagged on the page, never re-asked. Code, not the model, writes the as-of line,
"Gaps in the evidence" and the Sources list ([in full](docs/research.md#the-report)).

## Model choice and limits per task

The planner, two short retrieval checks and the writer run on **Claude Haiku 5.5** (`claude-haiku-5-5`) through
Anthropic's API; everything else runs on Google Cloud. I planned on Gemini through Vertex AI, but on this project's
free-trial billing account Vertex AI soon began refusing Gemini calls at its global and EU endpoints ("Access
requires an eligible paid billing account in a supported region"), and Claude on Vertex had no quota on a new
project. So the one model dependency sits outside Google Cloud, behind one interface, `ModelClient`; another provider is one adapter with its own prices and token bound. Why Haiku: it keeps a
task far under its cap, and neither more thinking nor a larger model wrote better beyond noise on three tuning
questions, at higher cost <!-- claim: writer-model-choice -->. The key is in Secret Manager, injected into the worker
as `ANTHROPIC_API_KEY`, never logged ([in full](docs/research.md#model-choice-and-limits-per-task)).

| Limit per task | Value |
|---|---|
| Spend cap | $0.40 (the writer's and compute's share set aside first) |
| Paid calls | 30 |
| Worker time | 8 minutes, summed across attempts |
| Wall clock | 30 minutes from creation |
| Running tasks per client / day budget | 2 / $5. The per-client limit is a courtesy keyed on a cookie; the day budget is the guard |

## Reliability

One queue message runs one whole task in one worker request, and everything the worker learns is written to
Firestore before the next step. The worker claims a task under a lease and a generation; each paid step is recorded
in a ledger keyed by its position, so a finished step never runs twice; the final commit is one transaction; a task
stuck past its 30-minute wall clock is failed and its budget returned when anything touches it,
or within minutes by a scheduled sweep
([in full](docs/system.md#reliability)).

| The brief asks | How | Shown by |
|---|---|---|
| Task status survives process restarts | lease, generation, ledger | `apps/api/src/worker/run-task.test.ts`; `worker_crash` on the live service ([result](#what-i-measured)) |
| Retried messages do not duplicate results | named queue message, lease, generation-checked final commit | `run-task.test.ts` (concurrent deliveries); duplicate enqueue refused live (`infra/live-checks.sh`) |
| Timeouts and bounded retries | Valyu 30 s; model 60–350 s by output size; free retries (on 429, 529 or a refused connection): up to 3 attempts, so 2 retries; retries of possibly charged calls up to 2 more, each under a fresh reservation | `valyu-client.test.ts`, `anthropic-client.test.ts`, `run-step.test.ts` |
| Failed tasks end visibly failed | a closed list of stop reasons, each with one user message; the internal cause is stored, never shown | `run-task.test.ts`, `api-app.test.ts` |
| Maximum runtime or step limit | both: 8 min worker time, 30 paid calls, 30 min wall clock | `run-task.test.ts`, `store.test.ts` |
| Health endpoint | `GET /health`, never calls a paid service | `api-app.test.ts` |

"Nothing found" is a completed result, not a failure, when every search ran and nothing names the subject.

## Cost and budget (COGS)

**The day admits tasks; the task admits calls.** `POST /tasks` reserves the task's whole $0.40 cap against the
day's $5 in one transaction, or answers 429. Before every paid call the worker reserves that call's worst case
against the task's cap, in the same transaction as its ledger step; a call whose outcome is unknown counts at its worst case, so the cap holds
under failure. Each task stores its own cost, line by line, with the provider's ID for every paid call
([in full](docs/system.md#cost-and-budget-cogs), including what the cap rests on).

**Measured on the deployed service** (one run of 20 tuning questions): $1.26 in all, at most $0.10 a task
<!-- claim: deployed-run -->; mean $0.066 a completed task, 12 searches and about 4 model calls
<!-- claim: deployed-run-per-task -->; none of the 317 paid calls cost more than it reserved
<!-- claim: deployed-run-receipts -->. Valyu's dollars are its own per-call charge; the model's are Anthropic's token
counts priced at list by my code.

| Service | Expected at take-home volume |
|---|---|
| Cloud Run worker | about $0.0018 a task, mean <!-- claim: deployed-run-per-task --> |
| Cloud Run api | pennies at today's use. No warm instance is kept, so the first request after an idle spell waits for a cold start (about 3.7 s); one warm instance would cost $0.32 a day at list price |
| Cloud Tasks, Firestore, Secret Manager | inside the free tiers |
| Cloud Scheduler sweep | every 5 minutes (288 a day), each call waking the worker for a short request. Cloud Scheduler's list price is $0.10 per job per 31 days, with 3 jobs free per billing account (Google's pricing page, read 13 Dec 2026). The worker's cost over a full day of sweeps is not measured yet, so its cost with no tasks is small but no longer exactly zero |
| Artifact Registry, Cloud Build | pennies |
| Vercel Hobby | free (1M function calls a month) |
| Valyu Search | about $0.05 a task; trials and patents cost most per result (0.8 and 1.28 credits against 0.05 for PubMed) |
| Anthropic (Haiku 5.5) | $0.24 over the 20-task run <!-- claim: deployed-run-receipts -->; the report shape adds about $0.009 a report <!-- claim: writer-full-set --> |

**Expected bottlenecks:** Valyu's per-result prices on trial and patent searches, and admission, which reserves the
full $0.40 per task although tasks cost a sixth of that ([scaling](#task-3-scaling-to-10x-and-100x)).

## The web app

**Who it is for.** A clinical or translational scientist who needs to know what the evidence on a question says,
and how far to trust it, in a few minutes. They will open the paper or the registry record before they repeat a
claim, so the page makes that one click, not a hunt.

**Three features, and why** ([in full](docs/system.md#the-web-app)):
1. **The passage beside the claim.** Clicking a claim's numbered mark opens the passage it rests on beside the
   report, with the source's card, and underlines the sentence it backs, so the check is in reach.
2. **Source cards in each source's own terms.** A trial shows phase, enrolment, status and whether results are
   posted; a paper its authors, journal and DOI; a preprint that it is not peer reviewed. The cells come from the
   records, not a model.
3. **The research trail:** every search with its result count, empty and failed ones apart, the studies sought by
   name and what became of each, and the cost line by line, so a reader can tell "nothing exists" from "the search
   did not look".

**Status updates: polling,** through the site's own route to the API; the backend sets the pace, and an unchanged
task answers 304 with no body. Not a stream, because Vercel functions stop at 300 s and a task can run longer.
**Open to read, a code to ask:** starting a task needs the access code. The backend URL and key live in one
`server-only` file, and `check-bundle` searches the built site and, after each deploy, the live pages for them.

## Task 3: scaling to 10x and 100x

Assumptions: 1x = 100 tasks a day, a fifth of them in the busiest hour; per task as measured on the deployed run
<!-- claim: deployed-run, deployed-run-per-task -->. The rest is arithmetic <!-- claim: scaling-arithmetic -->
([in full](docs/scaling.md)).

| Busiest hour | 1x | 10x | 100x | Limit today |
|---|---|---|---|---|
| Tasks running at once | 0.4 | 4.2 | 42 | 4 (the queue's limit), on purpose |
| Vercel function calls a month | 0.08M | 0.8M | 8M | 1M on Hobby: near 12x, counting the page and API requests a task makes¹ |
| Tasks admitted at once by the day budget | 0.4 | 4.3 | 43 | 12, because admission reserves the full $0.40 |
| Model tokens a minute | ~1% | ~10% | ~100% | Anthropic's limits on the service's key: 2M input, 400k output tokens a minute (read 12 Dec); 4 tasks at once used about 10% |
| Valyu searches a day | 1,200 | 12,000 | 120,000 | the key's plan |
| Writes a second to the one daily-budget document | 0.01 | 0.1 | 1.1 | contention near 1 a second |

**What breaks first, in order:** the $5 day cap, already at 1x (a demo guard; in a product, a budget per customer);
the queue's 4 at once near 10x (tasks wait, not fail); the browsers' polling near 12x (Vercel Hobby's calls; near 6x
if the access-code check is also billed, which I did not measure); admission near 28x (reserve the 99th-percentile
real cost instead of the full cap); and near 100x Valyu's volume, the model's output-token limit and the one
daily-budget document (one shared limiter per phase, prompt caching, sharded counters).

```
10x:   browsers → Vercel Pro (304 + version cache) → api ×3 → Cloud Tasks (≈8 at once) → worker ×8 → Firestore
                                                         └→ shared limiter → Valyu, Anthropic
100x:  browsers ⇠ server-sent events; API clients ⇠ webhooks
       api → queue per customer tier → worker ×100 → limiter sized per phase → Valyu, Anthropic (higher tiers)
       Firestore: sharded counters → nightly export to BigQuery for COGS
```

**Measure before scaling:** age of the oldest queued task; 429 rate per supplier; p95 time per step; cost per
completed task; reserved against charged per step; lease conflicts; polls per task; Firestore transaction retries
(0 of 1,533 on the deployed run <!-- claim: deployed-run-store-tx -->). For the client tier: a short version cache,
then server-sent events, and webhooks for API clients.

## Task 3: research orchestration

**Implemented: named-study search**, behind one switch (`FOLLOW_UP_ARM`): the system searches by name for the
studies a question turns on, the ones the plan expects and up to 3 that the first round's sources mention but the
task does not hold, and hands the found ones to the writer so each gets a row in the key-studies table
([in full](docs/research.md#task-3-research-orchestration)). **Before and after:** the first table under
[What I measured](#what-i-measured), where "without named-study search" is the switch off and "same number of extra
ordinary searches" is the control. The control shows much of the gain comes from searching more; with 18 studies
the two overlap, so I cannot say how much searching by name adds.

**One question, before and after** (chosen by a rule committed before any result was looked at; one run each
<!-- claim: task3-example -->): on nirmatrelvir with ritonavir, the answer turns on the EPIC-HR trial. With the switch
off it was not found ($0.024, 10 s); with it on, it was found by its paper's title ($0.054, 51 s); the control found
it too ($0.051, 49 s). The counter-case, CRISPR: the switch missed the Broad patent that "off" found, since
named-study search does not look in patents ([both in full](docs/experiments.md#the-before-and-after-example-in-full)).

**Techniques I explored**, each rule written before its run ([figures, rules and runs](docs/experiments.md)).
Kept: source families fixed in code; named-study search by name and by recalled title; telling a study's own report
from a source that only names it; named-study search in preprints; a report led by a headline, an answer and a
key-studies table (as well supported, twice the writing cost). Dropped: an agent loop (tied, and once wrote about
another drug); deeper searches; two wordings per planned search; searching patents by title; the trial's paper in
full through Valyu Contents (paywalled papers came back as abstracts); asking the writer again about numbers not
found. Not taken: more thinking or a larger model for the writer (no better beyond noise, dearer).

**What I would try next:** for run-to-run variation, the union of two planner calls' named studies, since the
variation is in the plan, not the wording (a second wording of each search did not steady repeats
<!-- claim: tuning-e19 -->); a code check that a study label's names appear in the source its row cites (a narrow form
flags 2 of 935 saved rows, fitted on those rows <!-- claim: writer-label-check -->); and choosing which passages
reach the writer by content ([more](docs/experiments.md#what-i-would-try-next)).

## Example output

From the final dexamethasone task, `fdcm4vefexalgpchfaxv`, in `evals/examples/fdcm4vefexalgpchfaxv/`:
`queries.json` (every Valyu search in order, with its settings, cost and results), `sources.json` (the selected
sources, their metadata and which passages the report cites) and `report.md` (the report as served).

The home page links four example tasks, made once on the final version: dexamethasone (`fdcm4vefexalgpchfaxv`),
LK-99 (`yhszzxkvvvdikp4525tz`), an invented drug, nothing found (`hscpa7ug2eovfow2s3ov`), and a simulated provider
failure (`fdnipsci5dxluxzawumb`). Each is a single unselected run, published as it came. Whenever the code that lays out the report
changed, the examples were made again the same way; every earlier set stays openable
([ids](docs/system.md#example-output)).

**Two faults to know before clicking**, on my reading of each sentence against its passages. The dexamethasone
answer states the higher-dose RECOVERY results against "usual care" without saying that most usual-care patients
already had the standard low dose, and calls that comparison "a separate RECOVERY trial" when it is part of the
same trial. And three of its table rows show the whole RECOVERY platform's planned enrolment and condition, taken by
code from its one registry record, in place of each comparison's own size: a code fault. In the LK-99 example, the
gaps list says the Max Planck single-crystal study's own report was not found, while the report cites a web article
on its result. Every fault found is listed in [docs/limitations.md](docs/limitations.md#the-final-examples-faults).

## Local setup, environment variables, tests and deploy

Needs Node 24 and pnpm 11; `verify:clean` also needs the gcloud CLI with its Firestore emulator component, and Java.
Four commands cover a first look and the checks (`<repo>` is the repository's address, given with the submission):

```bash
git clone <repo> && cd <repo> && pnpm install --frozen-lockfile
pnpm --filter web preview      # no keys, no spend: the site on a fake backend with the live site's four examples, at http://localhost:3000
pnpm test                      # every unit and contract test, the website's too; no network, no keys; without a Firestore emulator it skips the store, API and worker tests, and its last line says how many
pnpm test:store                # starts the Firestore emulator (needs the gcloud CLI component and Java) and runs every test, none skipped
pnpm verify:clean              # a fresh clone of HEAD: install, typecheck, lint, every test (emulator ones too), the bundle check
```

On every push to main, GitHub Actions runs the commit-message rule, the typecheck, lint and every test on the Firestore
emulator ([its runs](https://github.com/zennicalles/passage/actions/workflows/checks.yml)).

Running the real backend on your machine (it makes real, paid calls), the emulator tests, the browser tests and
what `verify:clean` runs are in [docs/setup.md](docs/setup.md).

**Required environment variables.** Everything else has a default or is set by the deploy scripts
([all variables](docs/setup.md#environment-variables)).

| Variable | Set on | What |
|---|---|---|
| `VALYU_API_KEY`, `ANTHROPIC_API_KEY` | worker | the provider keys (Secret Manager in the deployed service) |
| `API_KEYS` | api | the bearer keys the API accepts (Secret Manager) |
| `BACKEND_URL`, `BACKEND_API_KEY`, `SITE_ACCESS_CODE` | Vercel, server only | the API, its web key, the access code |

**What the daily cap means for a reviewer.** The service spends at most $5 a day. At the measured cost (mean $0.066 a
completed task <!-- claim: deployed-run-per-task -->, plus about $0.009 for the report shape
<!-- claim: writer-full-set -->) that is about 60 reports a day.
After that, `POST /tasks` answers 429 `daily_cap_reached`, and the form says so.

## Where to start reading the code

Ten files, in the order a request travels:
1. `packages/shared/src/task.ts`: the API contract as zod schemas, shared by api, worker, web and the evaluation scripts.
2. `apps/api/src/http/api-app.ts`: `POST /tasks` writes and queues, then returns.
3. `apps/api/src/http/queue.ts`: the Cloud Tasks message named after the task.
4. `apps/api/src/store/store.ts`: every change to a task is one Firestore transaction; lease and generation.
5. `apps/api/src/worker/run-task.ts`: one delivery, one call; 200 when final, 503 otherwise.
6. `packages/providers/src/run-step.ts`: each paid step at most once per task.
7. `packages/providers/src/budget.ts`: the budget rule as one pure function.
8. `packages/providers/src/valyu-client.ts`: the one place that calls Valyu.
9. `packages/research/src/pipeline.ts`, with `check.ts` and `render.ts`: plan, search, select, named-study search,
   write, check every citation and number by code, build the Markdown links.
10. `evals/src/faults/`: the fault-injection tests; each proves its fault fired.

Also: `apps/web/lib/backend.ts` (the only file with the backend key), `apps/web/scripts/check-bundle.ts`,
`infra/deploy.sh`.

The `record/<id>` tags keep each code state a run record names, so every commit id in `evals/` can still be
checked out after the history was condensed; `evals/history/commit-map.json` lists them.

## Known limitations

The three a user is most likely to meet ([every limitation](docs/limitations.md)):
- **The same question can give a different report on another run:** a key study was kept in one repeat and not
  another 10 times in 58 chances on the development questions <!-- claim: tuning-variance -->.
- **A named study is found only if the model recalls its paper's title**, and a web copy of a paper is not
  recognised as the study's own report.
- **A result can be cited to a review rather than the study's own paper**: 6 of 35 held-out table rows
  <!-- claim: heldout-w10 -->.

A figure can be given to the wrong group. I read all 72 saved headline and answer sentences that pair a ratio with
a patient group; 1 gives the overall figure to a subgroup: the headline of an earlier
dexamethasone example (`76krjh3eujdwznyoc63d`) <!-- claim: writer-subgroup-check -->. The reading
was not blind. A check by proximity would fire on 57 of the 72, all but one on right sentences, so it is not built.

Also: the writer is not told to rank randomised above observational evidence, and no code check reads which
patients a figure is said of or the words of a study's label; earlier examples show both ([example
output](#example-output)). Papers, the trial registry and the web are searched
on every question, a physics one included. A step that read each question as clinical or not, and searched
preprints in place of the registry for the rest, was tried and failed the rule I set before its run: it gained on
LK-99 and lost key papers on two other questions, so it is not shipped ([figures](docs/experiments.md#retrieval)). The held-out set informed three later fixes, so later figures on it are labelled a check.
