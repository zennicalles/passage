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

### Run 0. The first real run (12 Dec, 00:58): two faults the stand-ins could not show

- **What ran:** the whole pipeline on Q1, Q2 and Q7, with real Valyu and real Gemini, the follow-up check on.
  Folders: `runs/2026-12-12T00-58-04-Q{1,2,7}-on`.
- **Result:** all three tasks failed before writing. Nothing in the pipeline's logic was at fault; two faults
  outside it were.
  1. **Every PubMed search was refused by Valyu:** "Insufficient max_price. Search requires max_price >= 1.88 for
     your query". The client sent 1.57 for 5 PubMed results, priced as 5 × $0.0003125 × 1,000, but Valyu wants the
     price of 6. Web and trial searches went through. The client now prices one extra result (fixed in the engine
     at b06fe8f). A free probe grid (every call sent max_price 0.01, so each one is refused and names its minimum)
     measures the exact rule.
  2. **Gemini on Vertex refused some calls:** HTTP 403 "Access requires an eligible paid billing account in a
     supported region, subject to our terms and policies." Calls in the same minute succeeded or failed with no
     pattern in size or format: a 5-word call failed and a 1,500-character call worked. This is a project or region
     setting, under investigation.
- **How the pipeline handled it:** a free replay with the planner's real answers, the same refusals and stand-in
  results (`scripts/replay-run0.ts`):
  - Each refused search is recorded as `failed` with "The search service refused this search."
  - Its money reservation is released, and nothing is counted as possibly charged: Valyu does not charge a refusal,
    and the probe's refusal showed $0 deducted.
  - Q2, where all four searches were PubMed, ended with the refusal as its reason (`provider_rejected`), as the
    contract says.
  - Q1 carried on with its web and trial results until the follow-up check, whose refused model call ended the
    task.
- **What this teaches:**
  - (a) Valyu's minimum price is not "results × price per result". Only a real call could show that.
  - (b) A model failure in the optional follow-up check currently fails the whole task, although round 1 holds
    sources. Going on without round 2 and marking the report partial would be better. That is a proposal, not
    yet built.
  - (c) For Q2 and Q7 the planner sent 4 of its 4 and 4 of its 5 searches to PubMed. One dataset going down then
    takes most of the evidence with it. This is a point for the planner experiments.
- **Cost:** model $0.029 (3 planner calls, 2 refused calls), Valyu $0.021.
