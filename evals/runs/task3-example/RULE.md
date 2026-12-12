# How the Task 3 before-and-after example is chosen

Written and committed before any per-question result was looked at for this purpose.

Source: the held-out retrieval run `evals/runs/heldout-1` (first run of every arm; the on arm's repeats r2 and r3 are
not used for choosing).

1. **The example:** the first held-out question, in question-id order, where the `on` arm (named-study search on)
   found an expected study that the `off` arm (switched off) did not find.
2. **The counter-case:** the first held-out question, in question-id order, where the `on` arm missed an expected
   study (expected, and not marked unreachable).

For each, the code in `evals/src/run/task3-example.ts` reports: the question; every named-study search that ran (the
name searched and where it came from: the plan, or the first round's sources); the expected studies each arm found;
and found count, cost and time for `off`, `on` and `control` on that question.

If no question meets a rule, that is reported as such; the rule is not changed afterwards.
