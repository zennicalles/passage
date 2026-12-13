# Local setup, environment variables, tests and deploy

The short version is in the [README](../README.md#local-setup-environment-variables-tests-and-deploy).

## Running it

Needs Node 24 and pnpm 11. The real backend also needs Java (for the Firestore emulator) and the gcloud CLI.

```bash
git clone <repo> && cd <repo> && pnpm install --frozen-lockfile

# 1. No keys, no spend: the site on a fake backend, showing the live site's four example reports. Then open http://localhost:3000.
pnpm --filter web preview                     # Ctrl+C stops both of its processes

# 2. The real backend on this machine. Every task makes real, paid calls (at most $0.40 a task, $5 a day).
cp .env.example .env                          # fill in VALYU_API_KEY, ANTHROPIC_API_KEY, API_KEYS (e.g. {"local":"<16+ characters>"})
pnpm dev:backend                              # starts the Firestore emulator; serves on PORT (default 8080)
curl localhost:8080/health                    # 200; any other route needs Authorization: Bearer <key>

# 3. The site against that backend: in apps/web/.env.local set BACKEND_URL=http://localhost:8080,
#    BACKEND_API_KEY=<that key> and SITE_GATE=off, then:
pnpm --filter web dev

# 4. Checks.
pnpm test                                     # every unit and contract test, the website's too; without a Firestore emulator it skips the store, API and worker tests, and its last line says how many
pnpm --filter web test                        # the website's tests alone
pnpm test:store                               # starts the Firestore emulator and runs every test against it, none skipped
pnpm typecheck                                # every package, the website and evals included
pnpm verify:clean                             # a fresh clone of HEAD: install, typecheck, lint, every test, bundle check (see below)
```

`pnpm verify:clean` clones the commit to a temporary folder and runs that commit's own `scripts/verify-clean.mjs`
there, so the result reflects the checks as they stood at that commit. That is a frozen install, the typecheck of every
package, lint, every test (the workspace's with the Firestore emulator, and the website's under its own config,
counted apart), and the website's bundle check. It prints one PASS or FAIL line with each count. `deploy.sh` and
`site-deploy.sh` deploy only a commit with a passing record made by that commit's own checker (the record stores
the checker file's git hash); otherwise they run the check first. The browser tests (`pnpm --filter web e2e`; install Chromium once with
`pnpm --filter web exec playwright install chromium`) are not part of it: they need two fixed ports, so they are run
by hand.

If port 3000 is busy: `PORT=3100 FAKE_PORT=8797 pnpm --filter web preview`, or `pnpm --filter web dev --port 3100`.
Next.js runs one `next dev` per project folder, whatever the port. With no `.env`, `pnpm dev:backend` lists the
missing keys and stops. `.env.example` lists every setting a local run reads, with its meaning. Paid providers are
replaced in tests by a fake Valyu server and a scripted model, driven through the real SDKs.

## Environment variables

As the deploy scripts set them; a local run reads `.env` or the defaults.

| Variable | Set on | Value in the deployed service |
|---|---|---|
| `VALYU_API_KEY`, `ANTHROPIC_API_KEY` | worker | Secret Manager, pinned versions |
| `MODEL_ID` | api, worker | `claude-haiku-5-5` (the api prices the writer's reserve from it) |
| `FOLLOW_UP_ARM` | worker | `on`: the Task 3 switch, `on` or `off`. The control setting (the same number of ordinary extra searches) runs only in the evaluation harness, `evals/src/run/arms-run.ts` |
| `LEASE_MS` | worker | `120000` (a worker's claim on a task lasts 2 minutes) |
| `API_KEYS` | api | Secret Manager: the bearer keys the API accepts |
| `TASKS_QUEUE`, `WORKER_URL`, `TASKS_INVOKER_SA` | api | the queue, the worker's URL, and the service account the queue calls it as |
| `TASK_CAP_USD`, `DAILY_CAP_USD` | api | `0.40` and `5` |
| `ALLOW_SIMULATED_FAILURES` | api | `true`, so reviewers can simulate a fault |
| `GOOGLE_CLOUD_PROJECT`, `GIT_COMMIT` | api, worker | the project; the commit `/health` reports |
| `PORT` | api, worker | set by Cloud Run |
| `API_MIN_INSTANCES` | `infra/deploy.sh` | unset keeps the api's current minimum instances; `1` or `0` changes it |
| `BACKEND_URL`, `BACKEND_API_KEY`, `SITE_ACCESS_CODE` | Vercel, server only (sensitive) | the API, its web key, the access code |
| `SITE_GATE` | Vercel | `submit` (reading is open; starting a task needs the access code); `all` (every page asks for it) and `off` are the other modes |
| `EXAMPLE_TASK_IDS` | Vercel | the finished tasks on the home page |

Vercel's variables are set by `infra/vercel-env.sh`.

## Deploy

`infra/setup.sh` once (safe to rerun), then `infra/deploy.sh` per release: one image built in Cloud Build from
the committed tree, the worker deployed first, then the api, then `infra/smoke.sh`. Rollback is one
`gcloud run services update-traffic`. Vercel builds the web app from the repo.
