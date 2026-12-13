# How I know it works

Every number here is rebuilt from the committed run files ([raw data](#raw-data)), and each sits beside its limit.
The summary is in the [README](../README.md#what-i-measured); the longer account is in [system.md](system.md#how-i-know-it-works).

## The question set

41 questions (28 development, 13 held out) with 57 expected studies, 55 reachable by a Valyu search
<!-- claim: question-set -->. Written by me, mostly biomedical: not a benchmark. Choices were tuned on development
questions only; the held-out 13 were run once the pipeline was pinned.

## Retrieval on the held-out questions

Expected studies found of 18, on the 13 held-out questions, with the mean retrieval cost and time per question
<!-- claim: heldout-retrieval -->:

| Arm | Found | Cost | Time |
|---|---|---|---|
| One plain search of the question (10 results) | 9 | $0.014 | 7 s |
| Pipeline, named-study search off | 12 | $0.027 | 16 s |
| Same extra searches, ordinary queries (control) | 15 | $0.065 | 32 s |
| **Pipeline, named-study search on** | **17** (over 3 repeats) | $0.058 | 47 s |
| Agent loop with one search tool | 17 | $0.055 | 48 s |

Limits, as counted by the evaluation scripts: 18 studies only, so the intervals of named-study search and the
extra-searches control overlap; one run of every setting but named-study search; the pipeline's settings are counted on the sources
the pipeline kept, the plain search on its raw results; my questions and my scorer. Three identical repeats on 13
questions are weak evidence of stability and do not cancel the run-to-run variance in the
[README's limitations](../README.md#known-limitations). The agent loop tied on this set. On a tuning run (an
observation, not a counted result) it wrote a report about another drug for an invented one, having no list of the
user's names. No held-out plan searches preprints, so the later preprint search leaves these figures unchanged.

## A reference point: Valyu DeepResearch

I ran Valyu's own DeepResearch (`fast`) on the same 13 held-out questions as a reference for this exact task. It
wrote no part of any of my reports.

Where their reports are stronger, read side by side:
- the title states the finding, and 11 of 13 reports carry a table <!-- claim: deepresearch-shape -->;
- results come with denominators, authors' conclusions are quoted, and publication dates are written in the text;
- every source carries a quality tier; 182 of 182 sources come with an excerpt and 114 with a link to the passage
  itself <!-- claim: deepresearch-shape -->.

Per measure:
- Expected studies cited in the report, of 18: theirs 12 <!-- claim: deepresearch-heldout -->; mine 17
  <!-- claim: heldout-studies-cited -->. One run each, my questions and my scorer; on a hand check, 1 of their 7
  misses was not a miss.
- Time: median 197 s a report <!-- claim: deepresearch-heldout -->; mine median 76 s a task on the deployed run,
  development questions <!-- claim: deployed-run -->.
- Price: $0.156 a report at Valyu's price <!-- claim: deepresearch-heldout -->; mine at most $0.10 a task on the
  deployed run, development questions <!-- claim: deployed-run -->.
- Sentences without a citation: 150 of 817 of theirs, by my sentence split <!-- claim: deepresearch-shape -->; in
  mine, every claim in the findings carries one, enforced by code.

## The reports on the held-out questions

Once the pipeline and the writer were fixed, they wrote one report for each of the 13 held-out questions, with the
writer prompt as it was then (`c18c66ba71bd`). 13 of 13 completed, at $0.018 and 93 s of writing a report. Blind
readers, shown each cited passage and the source's title, venue and year, marked 547 of 615 cited sentences
supported (89%, 86 to 91), 67 partly supported and 1 not supported <!-- claim: heldout-writer -->. Limit: 15
sentences went unanswered (the reader declined them); one report per question; the readers are one model family.
A second reader read a seeded 30% of the sentences; where both answered they agreed on 178 of 184 (kappa 0.85), and
a third reader settled the 6 splits <!-- claim: heldout-readers -->. The tuning set scored 89% under the same
instrument, on different questions.

- **The studies the reports were given are used.** Of the 18 expected studies among the reports' sources, the
  reports cite 17 <!-- claim: heldout-studies-cited -->: at least one sentence cites a passage of a source that is
  that study. That says the report used the study, not that it described it correctly; the readers cover that
  sentence by sentence.
- **Whose paper a study's result is cited to.** In 54 of the 62 key-studies rows, the "Primary result" cell cites
  the study's own paper or record, or a paper linked to its trial. In 8 it cites a review, editorial or news item:
  in 1 a passage of the study's own paper that reached the writer stated the finding (a writer slip); in 2 the
  study's own paper was held but its result passage was cut by the writer's input limit; in 3 its own sources held
  no result (methods only, or a registry record without results); in 2 the evidence held no report of the study's
  own <!-- claim: heldout-report-checks -->. Limit: one reader, by hand; which passages reached the writer was read
  from its prompt, rebuilt from the saved run with no model call. 56 of the rows are on clinical questions, and the
  6 on the question outside medicine all cite their own paper.
- **Number flags.** The check flagged 25 numbers in 22 sentences: 6 stand in another cited passage, 9 are part of a
  trial's name, 10 neither <!-- claim: heldout-report-checks -->. A flag is a prompt for a reader, not a confirmed
  error.

## Checks after changes these results suggested

These are not held-out results. The tally above prompted three changes, so the held-out questions are no longer
unseen for them: the key-studies table rules; the order in which the writer's input is cut, which keeps a found
study's own sources ahead; and telling a study's own report from a source that only names it. The writer was not
changed on these questions. The 13 reports were rewritten on the same evidence after each change:
- **After the table rules:** 13 completed; 17 of 18 expected studies cited; one row per study (62 rows became 34);
  blind readers marked 121 of 138 table cells supported (88%) against 200 of 231 before (87%), ranges overlapping.
  A review, editorial or news item gave the result in 7 rows (8 before); the one writer slip was gone, and in every
  other row no passage of the study's own that reached the writer stated the result
  <!-- claim: heldout-after-table-fix -->.
- **After the input-cut order:** 13 completed; 18 of 18 expected studies cited; 32 rows; a review, editorial or news
  item gives the result in 5 rows (7 before). Of the 3 rows whose result passage had been cut, 2 then cited their own
  paper's result; the third was still cut because named-study search matched a review naming the trial, not the
  trial's own page. Of the rows whose own text held no result, one is a journal page whose passages that reached the
  writer were an author list, a supplement list and figure captions <!-- claim: heldout-shipped -->.
- **The final version, with the own-report rule:** 13 completed, 0 of them by a writer fallback; 18 of 18 expected
  studies cited; 35 rows. A review, editorial or news item gives the result in 6 rows (5 before): in none did a
  passage of the study's own that reached the writer state it; in 1 the own paper's result passage was cut by the
  input limit, in 4 the own text that reached the writer held no result, in 1 the evidence held no report of the
  study's own. Named studies: 27 found and cited, 4 found and not cited, 5 with the main report not found but related
  sources held, 6 not found. Of the 16 "found" labels on expected studies, 16 rest on a source carrying that study's
  ID and 0 only on another work (1 of 17 before), which is what the own-report rule was for. One own paper that is
  held is labelled not found: CLEAR SYNERGY's journal page, whose title does not carry the trial's name; its result
  passage is cut, as before <!-- claim: heldout-w10 -->.

The number check flagged 16 numbers after the table rules, 29 after the input-cut order and 21 on the final version
<!-- claim: heldout-after-table-fix, heldout-shipped, heldout-w10 -->. These are counts, not a comparison: the same
writer flagged 1 and 13 numbers in two identical runs <!-- claim: writer-flag-variance -->. The figures in the
section above stay as measured before the changes.

## The report shape, and a fault in my own instrument

A blind reader preferred the headline-answer-table shape for 18 of 18 questions <!-- claim: writer-shape-preference -->,
but its first test found 54% of its sentences supported by their passages against 78% for the old shape
<!-- claim: writer-first-w4 -->. Two causes, both found and both measured:
- **A setting.** I had lowered the writer's effort to keep cost flat. On the old shape, effort low alone cost 16
  points (87% to 71%) <!-- claim: writer-effort-split -->: 3 questions only, too few to call by my rule, enough to
  go back to the default effort.
- **My instrument.** The readers saw only the cited passages, while the page prints each source's title, venue and
  year beside the citation, so a sentence that named a study's year or venue could not be supported from what the
  reader saw. Later rounds show the readers that line too. Figures from the two instruments are never compared with
  each other.

With both fixed, on 10 tuning questions: old shape 88%, new shape 89%, paired +1 point (−4 to +6), so no worse, not
shown better <!-- claim: writer-full-set -->. It costs about twice as much to write.

## The citation checker

The judge (Claude Opus 5.5) caught 196 of 197 planted faults with 0 of 100 false alarms
<!-- claim: judge-planted-opus -->. Planted faults are single edits: a floor, not a measure of real faults. On 91
real sentences, two blind readers agreed on 88 <!-- claim: labels-batch1-readers -->, and the judge, run three
times, changed its verdict on 7 <!-- claim: labels-batch1-judge -->. The readers are a larger model, not people.

## Reliability tests

24 of 24 fault rows <!-- claim: fault-rows -->, each first proving its fault fired (`evals/src/faults/`). Limit:
against fakes and the Firestore emulator, not the deployed service.

## The deployed run

One run of 20 tasks on the deployed service: 19 completed and kept 22 of 27 expected studies; 0 failed a code check;
$1.26 in all, at most $0.10 a task, median 76 s <!-- claim: deployed-run -->. Limit: development questions the
pipeline was tuned on, so not a held-out figure; one run each. The task that did not complete is the invented-drug
question, which now ends as a completed "nothing found" result.

**The live crash check.** 3 of 3 tasks whose worker was killed mid-task on the deployed service completed under a
second lease, with the cut call shown as possibly charged ($0.002 to $0.021) <!-- claim: deployed-crash -->. While
the lease was held, the queue's redeliveries got 503; when it ran out, a new attempt kept the finished steps and
re-ran only the unfinished ones. Limit: the kill is triggered by a flag (a hard exit after a paid call), not a real
outage; three checks over three versions of the service.

## Raw data

`evals/runs/` keeps every file a claim is rebuilt from or a claim's run points to, with passages clipped. Files that
nothing reads were taken out: each blind reader's and judge's own batch records and raw agreement for sets whose
settled labels are kept, early superseded rounds, and the spend logs, whose totals are kept in
`evals/claims/spend-snapshot.json`. Full Valyu responses and model replies quote publishers' text and stay local.
From `app/`, with Node 24 and no build step (the scripts run the TypeScript sources directly):

```bash
pnpm --filter evals rescore runs/heldout-1 --check   # rebuilds the held-out retrieval scores from the saved responses, no network, $0
pnpm --filter evals claims build                     # rebuilds claims/numbers.json, every number in the README, from the run files
```

The development history was condensed before submission. The run records keep the commit ids they were written with, and
each such state is kept in the repository under the tag `record/` plus the id's first seven characters: a record naming
`e13539a32219` is checked with `git checkout record/e13539a`, which gives the files that run used.
`evals/history/commit-map.json` lists every one with its tree and the submitted commit, and a test checks it against git.
Five early states are not included in this repository; the map marks them, and the claims that rest on them say so.
Three of them are the code behind early tuning runs. One is
the commit of the key records for the tuning questions: the records in `evals/questions/tuning-records.json` are
unchanged since then (only the file's description line was reworded), so the evidence that they were named before the
runs they score is the commit time in the map and the start times in the run folders' names.

The first exits 1 if a fresh rescore differs from the saved scores. The second rebuilds the file every number here is
checked against. The site's [/evals page](https://passage-tau-nine.vercel.app/evals) shows the same figures.
