# evals

Everything behind the main README's "How we know it works": the questions, the scoring code, the runs, and the
numbers built from them. No figure in the README or on the `/evals` page is typed by hand: `claims/numbers.json` and
`site/evals.json` are built by code from the committed run files, and tests fail if either drifts from its build.

| Folder | What it holds | Backs |
|---|---|---|
| `questions/` | The question set (development and held-out splits), its expected studies and how each was checked to be reachable | every retrieval figure |
| `src/retrieval/`, `src/run/arms-run.ts` | The retrieval arms (one plain search, named-study search off and on, an extra-searches control, an agent loop) and their scoring | Retrieval on the held-out questions; Task 3 orchestration |
| `src/judge/`, `planted/` | The citation checker and the planted-error set it is tested on; the blind readers' batch, agreement and settling code | The citation checker |
| `src/writer/` | Old report shape against new on the same evidence, read blind; the number-flag count | The report |
| `src/outside/` | Valyu DeepResearch on the held-out questions, scored with the same code as ours | A reference point: Valyu DeepResearch |
| `src/faults/` | The injected faults, each with the one outcome the task must end in | Reliability tests |
| `src/checks/`, `src/run/score-deployed.ts`, `src/run/crash-checks.ts` | Checks on the deployed service's task views, ledgers and receipts; the live crash checks | The deployed run |
| `runs/` | One folder per run: counts, ids, verdict labels, cost. Publishers' text and full reports stay in each run's git-ignored `.private/` | all of the above |
| `claims/`, `src/claims.ts` | Every public number with its run, what it was counted on, who counted it, and its limit; `check` refuses prose with a number not in it | README, cost note |
| `site/`, `src/site*.ts` | The `/evals` page's data, built from the same runs | the web app's `/evals` page |

Rebuild the numbers and the page data (no paid call):

```
node --conditions=source src/claims.ts
node --conditions=source src/site-build.ts
node --conditions=source src/claims.ts check ../README.md --section "How we know it works"
```

Paid runs read `VALYU_API_KEY` and `ANTHROPIC_API_KEY` from the environment, log every call's cost to
`runs/spend.jsonl` and `runs/valyu-spend.jsonl`, and stop at the first out-of-credit answer. Each script's header
gives its command line.
