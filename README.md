# Passage

A deep-research service for scientific questions. You ask a question and the API returns a task ID at once. A
worker on Google Cloud then searches Valyu's papers, trial registry, preprints, patents, drug labels and web
index, and writes a short Markdown report. Every claim in the findings carries a citation that opens the
passage it cites. Sections written by code (the as-of line, "Gaps in the evidence") say so.

- **Web app:** https://passage-tau-nine.vercel.app (open to read; asking a new question needs the access code, sent separately)
- **API:** https://api-swvnonoweq-ew.a.run.app (public; every route but `/health` needs the reviewer key, sent separately)

**Start here:** open the web app, open a finished example, and click any numbered citation to see the passage
behind the sentence.

```bash
API=https://api-swvnonoweq-ew.a.run.app; KEY=<reviewer key>
curl -sS -X POST "$API/tasks" -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $(uuidgen)" -d '{"question":"Do PCSK9 inhibitors reduce cardiovascular events?"}'
curl -sS "$API/tasks/<task id from the first reply>" -H "Authorization: Bearer $KEY"
```

**How it was made.** I built this with Claude Code, which wrote and tested the code under my direction. I set the
goals, the constraints and the standard of evidence, made the main scope and product decisions, and I answer for all
of it.

## Architecture

```
browser ──HTTPS──▶ Vercel (Next.js) ──Bearer web key──▶ Cloud Run "api" (checks the key)
                                                          │ writes the task (Firestore), enqueues
                                                          ▼
                                               Cloud Tasks queue "research"
                                                          │ POST /run {taskId}, OIDC token
                                                          ▼
                              Cloud Run "worker" (internal ingress; only the queue's service account may call it)
                                 │ Valyu Search (valyu-js)          │ Anthropic API (Claude Haiku 5.5)
                                 ▼                                  ▼
                           Firestore: task, step ledger (each step with its whole Valyu response), cost ledger
```

| The brief asks | Answer |
|---|---|
| How HTTP requests are served | Cloud Run service `api` (1 vCPU, 512 MiB, scales to zero). `POST /tasks` does one Firestore write and one Cloud Tasks call and returns 202; it never runs research |
| How background work is queued | One Cloud Tasks queue. The message is named after the task, so a second enqueue is refused by Cloud Tasks itself. At most 4 tasks run at once; 10 attempts, 10–300 s backoff. The worker runs one task per instance |
| Where task state is stored | Firestore (europe-west1): the task document, one record per step, the cost ledger. Nothing lives only in process memory between steps |
| Where larger artifacts are stored | Also Firestore: each step record holds its whole Valyu response, capped under the 1 MiB document limit, and the report sits in the task document. One store, one place to read a task back from. Cloud Storage would be the next step if responses grew |
| How secrets are stored and injected | Secret Manager. The Valyu and Anthropic keys are readable only by the worker's service account, the API's bearer keys only by the api's. Cloud Run injects them as environment variables, pinned to a version at deploy. Vercel holds only the web key and the site's access code, server-side; `check-bundle` searches the built site and, after each deploy, the live pages for it ([how](#the-web-app)) |
| Which model provider | Claude Haiku 5.5 through Anthropic's API ([why](#model-choice-and-limits-per-task)) |
| How Valyu Search is called | The official `valyu-js` SDK (2.13.1) behind one adapter, `packages/providers/src/valyu-client.ts` ([details](#how-valyu-is-called)) |
| How it is deployed and updated | `infra/setup.sh` once (safe to rerun), then `infra/deploy.sh` per release: one image built in Cloud Build from the committed tree, the worker deployed first, then the api, then `infra/smoke.sh`. Rollback is one `gcloud run services update-traffic`. A deploy refuses a commit that has not passed `pnpm verify:clean` |

The web app's /evals page reads data that the evaluation scripts (`evals/`) build from the committed runs.

Five service accounts, one per role (api, worker, queue invoker, image builder, a read-only one for the
evaluation scripts). A budget alert was set on the project before anything was deployed.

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

**Weaknesses I measured and did not fix**, each with its figure under [Known limitations](#known-limitations):
the same question does not always find the same records; the report's shape costs about twice the writing of the old
one; some results are cited to a review rather than the study's own paper; some key patents are missed whatever the
query.

## Contents

1. [Try it](#try-it)
2. [Retrieval strategy](#retrieval-strategy)
3. [The report](#the-report)
4. [Model choice and limits per task](#model-choice-and-limits-per-task)
5. [Reliability](#reliability)
6. [Cost and budget (COGS)](#cost-and-budget-cogs)
7. [The web app](#the-web-app)
8. [How I know it works](#how-i-know-it-works)
9. [Task 3: scaling to 10x and 100x](#task-3-scaling-to-10x-and-100x)
10. [Task 3: research orchestration](#task-3-research-orchestration)
11. [Example output](#example-output)
12. [Local setup, environment variables, tests and deploy](#local-setup-environment-variables-tests-and-deploy)
13. [Where to start reading the code](#where-to-start-reading-the-code)
14. [Known limitations](#known-limitations)

Two longer files hold the detail: [docs/evaluation.md](docs/evaluation.md) (every measurement, with its limits) and
[docs/experiments.md](docs/experiments.md) (every technique I tried, and what I would try next).

## Try it

**In the browser:** open a finished example on the home page, click any numbered mark to see the passage behind
the claim, then ask your own question: the form asks once for the access code. Under "For reviewers: simulate a
fault" you can make the worker crash mid-task and watch it recover, watch a task fail with a readable reason, or see
a search that finds nothing end as a completed "Nothing found" result; these start real tasks, so they need the code
too.

**With the API.** Every route but `/health` needs `Authorization: Bearer <key>`.

```bash
# Create: 202 with a queued task. The same Idempotency-Key returns the same task (200).
curl -sS -X POST "$API/tasks" -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"question":"What did the phase 3 trials of semaglutide show for cardiovascular outcomes?","options":{"dateRange":{"from":"2018-01-01"}}}'
# Poll: status, progress (stage, steps done of total), cost so far, then the report and sources, or the failure.
curl -sS "$API/tasks/<task id>" -H "Authorization: Bearer $KEY"
```

An error is `{ "error": { "code", "message", "retryAfterSeconds"? } }`; switch on `code`. For example, when the
day's budget is spent, `POST /tasks` answers 429 with `retryAfterSeconds` set to the time left until midnight UTC:

```json
{ "error": { "code": "daily_cap_reached", "message": "Today's research budget is used up. New tasks open again after midnight UTC.", "retryAfterSeconds": <seconds> } }
```

Every status code, the polling pace and the simulated failures: [docs/api.md](docs/api.md).

## Retrieval strategy

A scientific question usually rests on a few specific studies: a trial, its main paper, a patent family. One
search of the question finds some and misses others. Parts 2 to 4 below were each added because a measured run
showed what went missing without them ([the record](docs/experiments.md)).

1. **A plan from one model call.** Sub-questions, each routed to a family of Valyu sources with its own queries;
   the names the user wrote (drug, gene, trial) and their synonyms; and up to 5 studies the answer is expected to
   rest on, by name. Round 1 runs at most 6 planned searches, in parallel with the named-study searches (item 4).
   The question is passed as data, never as instructions.
2. **Families searched with their own settings** (`packages/research/src/families.ts`): papers (PubMed), trials
   (the clinical-trials registry) and web on every question; patents, preprints, drug labels and compound
   databases when the plan asks for them. Each family has its own result count and length per result
   ([the settings](docs/experiments.md#source-family-settings)).
3. **Papers, trials and web are fixed in code**, not left to the model: when the model chose, it skipped the
   registry on some questions and the web on others (key studies kept of 50 over two repeats on the tuning
   questions: model's choice 12, fixed by code 16 <!-- claim: tuning-e3-e12 -->).
4. **Named-study search** (the Task 3 improvement, [below](#task-3-research-orchestration)). Each study the plan
   names is searched by its name and by its main paper's title, which a second short model call supplies. After
   round 1, up to 3 studies that the held passages name, but whose own record is not held, are searched for by name.
   The found studies are handed to the writer, so each gets a row in the key-studies table.

   **Where it looks.** The trial registry and PubMed; the web for the follow-ups; and preprints, by title or arXiv
   ID, when the plan already searches preprints.

   **How a study counts as found.** Only by its own report: its registry record or registration number, a title
   matching its paper (90% of the words both ways, read through LaTeX and footnote marks), its arXiv ID, or a title
   in a journal's report form ("...: The NAME Randomized Clinical Trial"). A review, editorial, design paper or blog
   that only names the study is kept and may be cited, but is listed as a related source; a study with only such sources reads "main report
   not found".

   **What it cost and gained.** What it found on the held-out questions is the first table under
   [What I measured](#what-i-measured); it costs $0.058 and 47 s of retrieval a task against $0.027 and 16 s
   without it <!-- claim: heldout-retrieval -->. Its weak point is the recalled title: when the model recalls it wrongly, the
   study is reported as not found ([Known limitations](#known-limitations)).
5. **Selection by code.** A result naming none of the user's names is dropped, so a question about an invented drug
   ends with "nothing found", not a report about another drug. Copies of one record from different searches are
   merged; a paper that prints a trial's NCT number is linked to that trial. Each source keeps at most 8 passages,
   numbered once, so the writer cites IDs that code can check.

### How Valyu is called

Only `search`, through the official `valyu-js` SDK: datasets named by ID, a result count and a response length on
every call (without the length, one trial record came back longer than a whole report's input), a price ceiling,
and the user's date range. Each source keeps the structured fields Valyu returns for its type, shown on its card. I
did not use DeepResearch or Answer; Contents was tried for full text and dropped
([experiments](docs/experiments.md)). The adapter, `valyu-client.ts`, undoes three things the SDK does, found
against a fake server: `search()` has no timeout (the adapter sets 30 s); it never throws and hides the HTTP status
(the adapter puts the status in the error, so a 402 and a 500 are told apart); and it retries 429 itself (turned
off: the adapter retries with Retry-After and paces request starts to one a second per task). A search Valyu
refuses for price is a free, visible failure. Every parameter: [docs/api.md](docs/api.md#valyu-search-parameters).

## The report

A short Markdown report in fixed sections: a headline that states the finding; the answer; **Key studies**, one row
per study (design and population, intervention or comparison, primary result, key secondary result); the evidence;
safety; and "Where the studies differ, and their stated limits". The writer reports what the passages say and draws
no inference a passage does not make. In the table, each named study found gets one row; randomised trials come
first, and an observational study only where no trial makes the comparison; outside medicine the columns use plain
labels. Registry cells are filled by code. A † marks a trial result whose cited source is not one code knows as the
trial's own: read it as "check this", since it is often the trial's own paper that code cannot link.

Code then checks what the model wrote, and asks the writer once more if it finds a sentence without a citation or
citing a passage the task does not hold; a "disagreement" resting on one source; wording that talks to the reader about
passages or IDs; a kind word ("meta-analysis", "randomised", "preprint") that neither the source's title nor a cited
passage backs; a year that describes a source but is not its own date; or a table cell without a citation. After
that one re-ask, sentences that still have such a fault are dropped and uncited cells emptied. If the re-ask is cut
off or unusable, the report is the first answer with its faults taken out (`writerFallback: first_answer`), and the
task still completes.

Numbers are checked but never re-asked: a number not found in the passages the sentence cites is flagged on the page,
with where else the same source has it, or the trial name it belongs to.

Code, not the model, writes the as-of line ("Searched on …", the newest evidence found and cited), "Gaps in the
evidence" (completed trials with no results posted, with the months since completion, listed apart when the task holds the
trial's own paper and say whether it is cited; and named studies not found) and the numbered Sources list.

## Model choice and limits per task

The planner, the two short retrieval checks (main-paper titles, studies to follow up) and the writer run on **Claude
Haiku 5.5** (`claude-haiku-5-5`) through Anthropic's API; everything else runs on Google Cloud. I planned on Gemini
through Vertex AI, but on this project's free-trial billing account Vertex AI soon began refusing Gemini calls at
its global and EU endpoints ("Access requires an eligible paid billing account in a supported region"), and Claude
on Vertex had no quota on a new project. So the one model dependency sits outside Google Cloud, behind one
interface, `ModelClient` (one call, its worst-case cost, its cost lines). The live service builds the Anthropic client in one place (`apps/api/src/wiring.ts`); planning and writing see only the
interface, so another provider is one adapter that brings its own prices and token bound (its schema checks may
need adapting: the response schemas follow Anthropic's structured-output rules).

Why Haiku: it is cheap enough to keep a task far under its cap; blind readers marked most of its cited sentences on the held-out questions supported by their passages
([the figure](#what-i-measured)); neither more thinking nor a larger
model did better beyond noise (below); and it supports the structured output the citation check needs. The key is in
Secret Manager, injected into the worker as `ANTHROPIC_API_KEY`, never logged.

- **Price** (read on Anthropic's pricing page, 12 Dec): $0.10 / $0.50 per million input / output tokens; thinking is
  billed as output.
- **Input bound, measured:** Haiku's tokenizer gave 1.914 to 2.985 characters per token on the Valyu text the pipeline sends it, so a
  reservation counts 1.8 characters per token plus overhead <!-- claim: chars-per-token -->.
- **A refusal** ends the task as `model_refused` with its own plain message.

**More thinking or a larger model** did not write better beyond noise on three tuning questions, and cost more
<!-- claim: writer-model-choice --> ([the comparison](docs/experiments.md#more-thinking-or-a-larger-model)).

| Limit per task | Value |
|---|---|
| Spend cap | $0.40 (the writer's and compute's share set aside first) |
| Paid calls | 30 |
| Worker time | 8 minutes, summed across attempts |
| Wall clock | 30 minutes from creation |
| Running tasks per client / day budget | 2 / $5. The per-client limit is a courtesy: in the web app a client is a browser cookie, so clearing it starts a new count. The day budget is the guard |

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
| Task status survives process restarts | lease, generation, ledger | `apps/api/src/worker/run-task.test.ts`; `worker_crash` on the live service ([result](#what-i-measured)) |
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
the full $0.40 per task although real tasks cost a sixth of that ([scaling](#task-3-scaling-to-10x-and-100x)).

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

The headline figures are in [What I measured](#what-i-measured), each with its limit. One more: of the 18 expected
studies among the held-out reports' sources, the reports cite 17 <!-- claim: heldout-studies-cited -->, which says a
report used the study, not that it described it correctly; the readers cover that sentence by sentence.

The question set is 41 questions I wrote, mostly biomedical: 28 for development and 13 held out until the
pipeline was pinned <!-- claim: question-set -->. The readers are a model, shown each cited passage and the source's
title, venue and year. Every number in this README is rebuilt by one command from files committed
with it ([raw data](docs/evaluation.md#raw-data) says which files are kept and which stay local). The full
account, with each limit beside its number, is in [docs/evaluation.md](docs/evaluation.md); the same figures are on
the site's [/evals page](https://passage-tau-nine.vercel.app/evals).

**A reference point: Valyu DeepResearch** (`fast`), run on the same 13 held-out questions; it wrote no part of my
reports. Its reports are stronger in shape: the title states the finding, most carry a table, results come with
denominators, and every source has an excerpt <!-- claim: deepresearch-shape -->. Expected studies cited in the
report, of 18: theirs 12 <!-- claim: deepresearch-heldout -->, mine the 17 above; one
run each, my scorer ([per measure](docs/evaluation.md#a-reference-point-valyu-deepresearch)).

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

## Task 3: research orchestration

**Implemented: named-study search**, behind one switch (`FOLLOW_UP_ARM`). The system searches by name for the
specific studies a question turns on: the ones the plan expects, and the ones the first round's sources mention but
the task does not hold. A name is accepted only if it appears in a passage the task holds (or the plan named it); at most 3
follow-ups. The switch also hands the found studies, with their sources, to the writer, so each found study with a
result gets a row in the key-studies table; with the switch off, the writer gets no names.

**Before and after** across the held-out questions: the first table under [What I measured](#what-i-measured),
where "Pipeline without named-study search" is the switch off and "Same number of extra ordinary searches" is the
control. The control shows that much of the gain comes simply from searching more. With 18 studies, the intervals of "on" and the control
overlap, so I cannot say how much more searching by name adds.

**One question, before and after.** Chosen by a rule committed before any per-question result was looked at: the
first held-out question, in id order, where the switch found an expected study that "off" missed; and, as the
counter-case, the first where "on" missed one (`evals/runs/task3-example/`: `RULE.md`, `example.json`; first run
of each arm) <!-- claim: task3-example -->. Two questions, one run each: they show the mechanism and its limit, not
a rate.

*Does nirmatrelvir with ritonavir prevent hospitalisation or death in high-risk unvaccinated adults with COVID-19?*
The answer turns on the EPIC-HR trial. The plan named it, and round 1 searched it by name and by its paper's title
("Oral Nirmatrelvir for High-Risk, Nonhospitalized Adults with Covid-19"), which brought it in.

| Setting | Expected studies found | Cost | Time |
|---|---|---|---|
| Switch off | 0 of 1 | $0.024 | 10 s |
| **Switch on** | **1 of 1** | $0.054 | 51 s |
| Same number of extra ordinary searches | 1 of 1 | $0.051 | 49 s |

The control found it too, so this shows the switch working, not that it finds more than spending the same on ordinary searches.

*The counter-case: the foundational papers and patents on CRISPR-Cas9.* The switch found the 2012 Jinek paper and
missed the Broad Institute patent (1 of 2), while "off" found both with ordinary searches (2 of 2). Named-study search
looks for papers and trials, not patents, and its name query adds the word "trial" even to a paper: known faults
([both questions in full](docs/experiments.md#the-before-and-after-example-in-full)).

**Techniques I explored.** Each rule was written before its run; the figures, rules and runs are in
[docs/experiments.md](docs/experiments.md).
- **Source families fixed in code**, not chosen by the model: kept; the model skipped the registry.
- **Named-study search**, by name and by recalled title: kept; the improvement described above.
- **Telling a study's own report from a source that only names it**: kept; "found" now means its own report.
- **Named-study search in preprints**, keeping only the study itself: kept; costs little, rests on one live case.
- **An agent loop** in place of the fixed pipeline: dropped; tied, and once wrote about another drug.
- **Deeper searches**, up to three times the results: dropped; found no more key studies.
- **Two wordings per planned search**, for steadier repeats: dropped; repeats were no steadier.
- **Searching patents by title**: dropped; found no more patents.
- **The trial's paper in full through Valyu Contents**: dropped; paywalled papers came back as abstracts.
- **A report led by a headline, an answer and a key-studies table**: kept; as well supported, twice the writing cost.
- **More thinking, or a larger model, for the writer**: not taken; no better beyond noise, dearer.
- **Asking the writer again about numbers not found**: dropped; doubled the re-asks for little.

**What I would try next:** for run-to-run variation, the union of the named studies from two planner calls,
measured against a control with the same number of searches. The variation is in the plan, not in the search
wording: a second wording of each search did not steady repeats <!-- claim: tuning-e19 -->. A plan cache would make
a repeat question repeat, a plan that missed included: it is the product fix for stability, not for the miss. Also a
named-study query worded for what the study is (trial, paper or patent), and choosing which passages of a long
source reach the writer by content rather than position ([more](docs/experiments.md#what-i-would-try-next)). And
a code check that the names in a study label (places, authors) appear in the source its row cites: on 935 saved
key-studies rows in 234 reports, a narrow form flags 2, both mislabels on my reading
<!-- claim: writer-label-check -->. The form was fitted on these same rows, the reading was not blind, and it cannot
catch a wrong name found in no held source.

## Example output

From the final dexamethasone task, `76krjh3eujdwznyoc63d`, in `evals/examples/76krjh3eujdwznyoc63d/`:
- `queries.json`: every Valyu search in the order run, with its sub-question or named study, family, datasets,
  settings, result count, cost and time, and the results it returned (title, URL, and which source each became);
- `sources.json`: the selected sources with their metadata (kind, dataset, DOI, PMID, PMCID or NCT number, date,
  citation count, the structured card), which of them the report cites and with which passages, and each named
  study's own and related sources;
- `report.md`: the report as served.

It is built from the stored task and its ledger by `evals/src/run/example-output.ts`; long strings are cut. The
ledger stores each search's response, not its request, so the settings shown are what the pipeline's code at that
commit sends (the script refuses to run if that code has changed), not a record of the request itself.

The home page links four example tasks, each one unselected run on the final version: dexamethasone
(`76krjh3eujdwznyoc63d`), LK-99 (`llpmcphnuchuenxo6kec`), an invented drug, nothing found
(`qy7wmch6i53unwkhry7i`), and a simulated provider failure (`i4q4vulggehg3hxzlchi`). I remade the examples once,
because the code that lays out the report changed after the set before was made; each is a single run, published
whatever it showed. The set before stays openable: dexamethasone (`fprjqda6xiuwwwhcocob`), LK-99
(`azdkv4ihkuqelwzmi6n6`), nothing found (`xzrsarkd7kzu6hv7lg4s`) and the failure (`gmpheg4p53qqy7pn5da6`), with
`evals/examples/fprjqda6xiuwwwhcocob/` beside the new folder. What differed between the two sets is run-to-run
variation in the plan: the earlier dexamethasone run's plan named CAPE COD (a pneumonia trial), and its answer set a
2022 meta-analysis that pools cohort studies beside RECOVERY ([Known limitations](#known-limitations)); the final
run's plan named RECOVERY, CoDEX and the prospective meta-analysis of randomised trials, all found and cited, and it
puts its one cohort study under its own "Observational data" heading. The earlier LK-99 report had the original
claim as its only key study; the final one adds five later studies to its table. The final reports have faults of their
own, published as they came: the dexamethasone headline attaches RECOVERY's rate ratio for all patients to the
ventilated and oxygen groups, whose own ratios are in the same cited passage (the answer below it states the overall
figure correctly); its table gives a study a label the model got wrong; and the LK-99 gaps list names a paper the
report cites through other copies. All three are under Known limitations. Three more in the same set: the
dexamethasone gaps list puts COVIDSTEROID2 under "completed trials with no results posted" because its
registry record has no posted results, which is not the same as unpublished, and the search did not find a paper for
it; the CoDEX row's intervention cell gives no dose where the other rows do; and the LK-99 task searched the
clinical-trials registry twice for a physics question (both empty), because papers, trials and web are searched on
every question. An older set (`iyaqettk6kvvayqptolu`, `kailtu6loeaqlckvsxtm`) shows the LK-99 title
recall failing. Neither set is typical.

## Local setup, environment variables, tests and deploy

Needs Node 24 and pnpm 11; `verify:clean` also needs the gcloud CLI with its Firestore emulator component, and Java.
Three commands cover a first look and the checks (`<repo>` is the repository's address, given with the submission):

```bash
git clone <repo> && cd <repo> && pnpm install --frozen-lockfile
pnpm --filter web preview      # no keys, no spend: the site on a fake backend with the live site's four examples, at http://localhost:3000
pnpm test                      # unit and contract tests; no network, no keys; skips the emulator tests (saying so) and the website's own
pnpm verify:clean              # a fresh clone of HEAD: install, typecheck, lint, every test (emulator ones too), the bundle check
```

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

**Deploy.** `infra/setup.sh` once (safe to rerun), then `infra/deploy.sh` per release: one image built in Cloud
Build, the worker deployed first, then the api, then `infra/smoke.sh`. A deploy refuses a commit that has not passed
`pnpm verify:clean`. Vercel builds the web app from the repo; `infra/vercel-env.sh` sets its variables.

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

## Known limitations

**The three a user is most likely to meet**
- **The same question can give a different report on another run.** A key study was kept in one repeat and not
  another 10 times in 58 chances on the development questions <!-- claim: tuning-variance -->; the two example sets
  above show it. The first thing I would try is the union of two planner calls' named studies
  ([why](#task-3-research-orchestration)).
- **A named study is found only if the model recalls its paper's title.** A wrong title means "not found", which the
  gaps section shows (LK-99, one run each way). A study the model gives no title for (often an author-style name)
  gets no title search, and a web copy of its paper is not recognised as its own report: the final LK-99 example
  lists the Matter paper on a Cu2S transition as "own report not found" while its headline cites that paper's arXiv
  copy and journal page, held as web pages.
- **A result can be cited to a review rather than the study's own paper,** when the study's own text that reached
  the writer does not state it: 6 of 35 held-out table rows <!-- claim: heldout-w10 -->. Paywalled journals give
  the abstract only, so a report rests on the abstract and the registry record, not the full paper.

**Finding the evidence**
- Named-study search is worded for clinical trials; it never looks in the patent datasets, and looks in preprints
  only when the plan already does.
- Some key patents are missed whatever the query.
- A trial's paper is linked to its registry record only when the paper prints the registry number, so a trial can
  appear twice; a registry record of another study whose title names the trial is still accepted as its own; and a
  platform trial such as RECOVERY counts as found without saying which of its comparisons was found.

**Writing the report**
- The report's shape costs about twice as much to write as the old one, with support no worse and not shown better
  <!-- claim: writer-full-set -->, and gives more number flags <!-- claim: writer-number-flags -->.
- Its weakest section is "Where the studies differ": 78 of 99 sentences supported, 19 partly, 1 not
  <!-- claim: writer-limits -->.
- The writer is not told to rank randomised above observational evidence. In the dexamethasone example from the set
  before (`fprjqda6xiuwwwhcocob`, still openable), the answer set a 2022 meta-analysis that pools cohort studies beside RECOVERY without weighing them. Four replays of
  that task's evidence at the shipped prompt did not repeat it <!-- claim: writer-evidence-rule -->, but nothing in the prompt or code prevents it. A rule to
  prevent it was tested and failed its pre-set clauses, so it is not shipped.
- A right number can be attached to the wrong group. The number check passes when the figure is in the cited
  passage, and no code check reads which patients it is said of: the final dexamethasone headline gives RECOVERY's
  rate ratio for all patients as the figure for those on ventilation or oxygen. It is the kind of sentence the blind
  readers mark "partly supported".
- A study's label in the key-studies table is written by the model, and no code check reads its words. The final
  dexamethasone example labels the high-against-low-dose trial whose paper it cites "(Oklahoma)", the site of a
  different trial among the sources that the report does not cite. The same trial's registry record (HIGHLOWDEXA,
  whose lead sponsor is the paper's first author, with the same doses and the same day for its primary outcome) is listed under completed
  trials with no results posted, because the paper does not print the registry number (see Finding the evidence).
- A summary claim can rest on news coverage of a report the search did not return; the source list shows it.
- A title cut short by the provider stays cut. The report as the API returns it keeps the provider's title as given;
  the site shows arXiv TeX as sub- and superscripts but cannot restore the missing end. A named study's name is
  clipped at 80 characters.

**How it was evaluated**
- 41 questions I wrote, mostly biomedical; the blind readers are a model, not people.
- The held-out set is no longer unseen: its tallies informed three later fixes, so every later figure on it is
  labelled a check ([details](docs/evaluation.md#checks-after-changes-these-results-suggested)).
- A single run's number-flag count decides nothing: identical runs gave 1 and 13 <!-- claim: writer-flag-variance -->.

**Running it**
- Admission reserves the full $0.40 per task, so at most 12 tasks are in flight per $5.
- A real SIGTERM during a request was tested in process, not live.
- A task no worker ever starts is failed as timed out 30 minutes after creation when it is next read, listed or
  needed for budget, not on a schedule; a scheduled sweep would do it unprompted.
