# Experiments: how the research pipeline's choices were settled

Each choice in the pipeline (how much the model thinks, whether the writer gets a second try, whether the follow-up
check earns its cost, how much evidence the writer sees) is settled by a small experiment. Each one's rule for
keeping a setting is written here **before** it runs. Each entry is finished when the run ends: the numbers, the
verdict ("cannot tell" counts as a verdict) and what it cost.

Ground rules:
- Questions: the tuning questions Q1 (semaglutide), Q2 (SGLT2 inhibitors) and Q7 (PCSK9) only. Never the
  evaluation questions.
- Valyu: saved Valyu responses wherever the experiment does not depend on new searches, so those runs cost $0 in Valyu.
- Every call is logged in the run's folder under `runs/`: prompt, answer, tokens (thinking included), cost and time.
- Outputs are read by eye as well as counted.
- Budget for this round: $3 of model spend and $1 of Valyu spend.

Model: `gemini-3.8-flash` on Vertex AI (global). Prices used: $1.50 per million input tokens, $7.50 per million
output tokens; thinking tokens are billed as output.

## Planned (rules fixed before running)

**E0. Run-to-run noise.** The same input sent twice, at each step.
- Measure: how much two identical runs differ. Planner: the share of queries that are the same. Gap check: whether
  it names the same set of studies. Writer: the share of sentences failing the code checks, and the citations.
- No keep-if rule: the result is the noise band. A later difference smaller than this band is "cannot tell".

**E1. Thinking level, per step (planner, gap check, writer).**
- Arms: Gemini's default level against `low` against `minimal`. This needs the thinking setting in the model request.
- Measure: the same quality measures as E0, plus thinking tokens, cost and time per call.
- Keep-if: keep the cheapest level whose quality is within E0's noise band of the best level.

**E2. Writer: one call, or one call plus a re-ask when the code checks reject it.**
- Measure: the share of sentences that fail the checks on the first call; how often a re-ask is needed; whether the
  re-ask fixes it.
- Keep-if: keep the re-ask if the first call fails the checks in at least one run, and the re-ask fixes most of
  those failures. If the first call never fails, the re-ask costs nothing (it only runs on failure), so it stays as
  a safety net. The verdict then says it was never needed.

**E3. Gap check: does it name the studies the round-1 sources point to?**
- Input: the saved round-1 selections for Q2 and Q7, so the arms differ only in the model call ($0 Valyu).
- Measure: of the 4 studies picked by hand in the retrieval research (EMPEROR-Preserved, EMPEROR-Reduced for Q2;
  FOURIER, ODYSSEY OUTCOMES for Q7), how many it names. Also how many of its accepted names are useless: not a
  distinct study, or one already held.
- Keep-if: the gap check stays on by default if, on both repeats, it names at least 3 of the 4 and at most 1 useless
  name per question. Otherwise the default goes to the plain-search control or off; the evals' recall comparison has
  the final say.

**E4. How much evidence the writer sees.**
- Arms: up to 8 passages per source (90,000 characters) against up to 4 (45,000 characters).
- Measure: citation failures, numbers not found in their cited passages, missing landmark studies in the report,
  and cost.
- Keep-if: keep the smaller one if its failures are no worse beyond E0's noise and it costs less.

**E5 (added). Are the cost estimates safe?** Free, from the logged calls.
- The budget rule assumes input tokens ≤ characters / 3, and that thinking counts inside the output limit.
- Measure: real input tokens against characters for every call, and output plus thinking against the limit.
- Verdict: the estimate holds, or the corrected figure goes to the engine.

## Finished

(Entries are added here as each run ends.)
