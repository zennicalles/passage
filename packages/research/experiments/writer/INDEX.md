# Writer experiments: from selected evidence to the checked report

The same ground rules as `../INDEX.md`: the rule for keeping a change is written before the run; the writer's own
output is never labelled by whoever changed the writer (the evals package labels it); writer-only replays use the
saved evidence of the E10 runs (`../runs/e10/`), so they cost nothing in Valyu.

Replay tool: `replay-render.ts` re-renders and re-checks saved runs from the writer's saved sentences, with no model
or Valyu call ($0):

    node experiments/writer/replay-render.ts experiments/runs/e10 <out dir> --show Q2-A-r1,Q7-A-r1

## W3. Report tail and the number check, code only (no prompt change)

**What changed.**
- Sources list: numbered 1, 2, 3 in the order first cited (the source ids stay underneath, on the data); titles
  cleaned by the same rule as the web app (site names, "N/A:", a title repeated inside itself); PubMed pages that
  arrive as web results are named "PubMed" and keep their year.
- An "as of" line, built by code: the day searched, how many searches of which collections, how many failed, and
  the newest source found and cited. Dates are only ones code trusts: not web pages (often the crawl date: a 2019
  NEJM paper's page is dated 2026-10-09 in E10) other than PubMed's, and not registry records (their date is the
  registration).
- "Looked for, not found": registry records held that have no results posted, one line each from the record's own
  fields (phase, status, enrolment, actual or planned), each citing the record. Valyu writes "N/A" for an absent
  date or acronym; that counts as absent.
- The number check stops raising four kinds of false alarm: a decimal printed with a middle dot ("11·5", The
  Lancet's style); the 95 of "95% CI"; the 1 of "includes / excludes / crosses 1"; a number that is part of a name
  ("AlphaFold 3", "TRIUMPH-2") when a cited passage, a cited source's title or the question writes that name. A
  PubMed page's year now counts as its source year.

**Why PubMed page dates are trusted.** Of 81 E10 web sources on pubmed.ncbi.nlm.nih.gov, all 81 carry a year within
one of the PubMed records whose ids are nearest theirs. Other web domains are not trusted.

**Rule (written before the replay).** Keep the number-check changes if the flags fall and every flag they remove is a
false alarm when read against its cited passages; any removed flag that is a real mismatch sends the change back.

**Result (12 Dec, every E10 run with a report at the time, 85 runs; per-run counts in `runs/w3/flags.tsv`).** Flags 174 → 97. Every removed flag read by eye against
its passages: 77 removed, all false alarms (middle-dot decimals, "95% CI", "includes / excludes 1", name numbers;
two years now checked against PubMed page dates and found to match). Of the 97 left, most are real: a figure not in
the cited passage, or a year cited to a web page whose date cannot be trusted. Kept. Cost $0.

**Side by side.** `runs/w3/` holds old and new Markdown for Q1, Q2, Q7 and Q9 (A arm, first repeat). The "as of"
search counts there are rebuilt from the saved Valyu calls, as the runs did not store their search records.

**Not changed here (needs the writer prompt, measured as its own entry).** The registry records with no results are
still also described in the prose; the writer is told to stop that in the next prompt change.

## W4. Report shape: headline, key studies table, evidence by topic, limits by outcome

**What changes (writer prompt and code).**
- The writer returns parts, not a free list of sentences: a one-sentence headline (shown in bold), a short answer, a
  key studies table (at most 6 primary studies with a number: trials, cohorts, benchmarks; none when fewer than two),
  the evidence under short subheadings, safety, and what the evidence does not establish, organised by outcome.
  Headings are fixed by code.
- Every table cell is a cited claim and goes through the same checks as a sentence. A cell the passages do not
  support stays empty and reads "not reported in the sources". On a trial row, design and intervention are filled by
  code from the registry record and cite it. A result cell on a trial row that cites neither the trial's record nor a
  paper linked to it is marked † with a footnote.
- The writer is told to prefer a trial's own paper or record, to give a source's year and kind ("a 2021 review"),
  and never to speak of passages, excerpts or text being cut off. Code checks the last (reader language).
- One re-ask at most, carrying every problem at once (code checks, reader language, a conflict cited to one source),
  each quoting its sentence. What still fails after it is left out of the report.
- The report also carries item 20(b) (named studies: found_cited set by the writer) and 20(d) (trial flags).

**Effort and output limit.** The first look (Q2, Q7, Q9 at the default effort) ran out of the 16,000-token output
limit twice on Q2 (thinking 10-12k plus a 3.4-4.2k answer). The lead's preference: lower effort before a higher limit,
keeping cost and time flat. The scored arm uses the effort chosen on Q2, Q7 and Q9 from call counts, tokens, time
and whether a report came out.

**Rule (written 12 Dec, before the scored run).** Old: the stored E10 A-arm reports, first and second repeat, 11
tuning questions (22 reports). New: the W4 writer on the same saved evidence (22 reports, one writer run each). The
13 held-out questions are not used. Scored by the evals package, which does not know which arm wrote which report:
1. Supported share of sentences and table cells (the chosen judge, majority of three): new no lower than old by more
   than 3 points, pooled. Lower by more sends W4 back.
2. Rubric score (same judge, evals' rubric): new mean at least old mean.
3. Blind readers (two Opus readers, a third on splits) on a sample of new sentences and cells: reported beside 1.
By code:
4. Failures: no new report ends without a report (truncation or schema failure): 0 of 22.
5. Denser, not longer: median words outside the table, links removed, new at most old.
6. Reported, not gates: trial flags and numbers not found per report (new and old), the re-ask rate, writer cost and
   time per report (mean and slowest), with old beside each.
Keep W4 if 1, 2, 4 and 5 hold.

*Added before the run (13 Dec):* old reports are E10's own writer sentences re-rendered with today's code tail
(numbered Sources with the passage ids each is cited as, the as-of line, the gaps section), so the two arms differ
only in the writer's shape and prompt; cost and time are the writer calls alone in both arms. Files are packed by
`pack-for-evals.ts`, which also writes the code counts for 4 to 6 (`code-counts.tsv`). The writer runs at effort low
(first look: the only setting with no truncation on Q2, Q7, Q9). Q6 is left out of both arms: E10 saved no result
for its A arm in any repeat, so there is neither an old report nor saved evidence to replay. 10 questions x 2 repeats
= 20 reports per arm; evals pools each question's two repeats into one unit (10 units).

**Code counts (13 Dec, 20 reports per arm, `runs/w4-scored/for-evals/code-counts.tsv`).** Old → new: median words
outside the table 876 → 604; failed reports 0 → 0; numbers not found 18 → 60; trial flags 25 → 46; writer calls
20 → 29 (re-ask rate 0% → 45%; 12 of 13 re-ask problems were reader language, "the passages", one was invalid
JSON); writer cost per report $0.0090 → $0.0115; writer time mean 44 s → 46 s, slowest 59 s → 96 s. Where the
numbers not found are found: new, 41 of 60 in another passage of a cited source, 17 in a source not cited, 2
nowhere; old, 14, 3 and 1 of 18. Of the new arm's 60, 50 are in prose (headline, answer, limits: sentences that pull
figures from several passages), 10 in 301 table cells. Judge and reader scores below.

**Result (13 Dec, evals e391c56; tallies only, evals labelled, not the writer). Not kept as it stands.**
- Blind readers (two, 150 seeded sentences per arm, kappa 0.93): supported old 78%, new 54%; paired by question
  (10 units) new − old = −22 points (95% range −33 to −12). Rule 1 allows −3.
- Judge (majority of three, all 1,292 sentences): old 72%, new 46%; paired −26 points. The judge is stricter on
  the new shape than the readers are, so the readers' gap is the one to quote.
- Where (judge): old prose 72%; new table cells 59% (169/286); new prose 36% (143/399). The loss is mainly in the new
  prose: the headline, answer, evidence and limits sentences claim more than their passages say.
- Shape (one blind reader, both orders, a win only when both agree): new 18, old 0, ties 0; Q9 not read (the reader
  declined all four reads).
- Cost and time as in the code counts. Rules 4 and 5 held; rule 1 failed, so rule 2 is moot.
- What follows: keep the shape, fix the prose (W4c below), score again.

## W4b. Numbers not found join the one re-ask

**What changes.** The re-ask (still at most one per report) also quotes each sentence with a number none of its
cited passages holds, naming the number, and asks for the sentence to cite the passage that holds it or to drop the
number. Nothing else changes. If a sentence still fails after the re-ask, it stays, with its flag shown, as today.

**Rule (written 13 Dec, before any run).** New arm = W4b on the same 20 saved evidence sets; compared with the W4
arm above (same writer prompt and effort). Keep W4b if, by code: numbers not found fall by at least half (60 → 30
or fewer); no report fails; mean writer time per report at most 60 s and the slowest at most 120 s; and, by evals'
judge on both arms' sentences, supported share is not lower than W4's. The re-ask rate and cost are reported.

**Result (13 Dec, 20 reports, `runs/w4b-scored/`). Not kept.** Numbers not found 60 → 52 (rule: 30 or fewer); no
report failed; re-ask rate 45% → 90%; mean writer time 46 s → 62 s (rule: at most 60), slowest 96 s → 102 s; cost
per report $0.0115 → $0.0154; trial flags 46 → 52. The re-ask rewrites the whole report, and the rewrite makes new
slips about as often as it mends the quoted ones. The judge run was not needed: the code rule already failed. The
switch stays in the code, off (`WRITER_CALL.numbersInReask`; `replay-writer.ts --number-reask`). Cost $0.31.

## W5a. The trial's own paper in full text (research's E17 passages), measured on the writer side

**What changes (research's side).** For each held trial with a paper linked to it, research fetches that paper with
Valyu Contents and adds its abstract and Results paragraphs (paragraph-sized, at most about 6 per paper, at most 3
papers per task) as passages of the same source. The writer is not changed.

**Rule (written 13 Dec, before any run).** The W4 writer (prompt f2c9cb961732, effort low) on the saved E10 evidence
of Q1, Q2, Q5 and Q7 (A arm, first and second repeat), with and without research's added passages; one writer run
per arm per evidence set. By code: (1) trial-row result cells that cite the trial's own record or linked paper (no
†), as a share of trial-row result cells, new at least old + 15 points; (2) numbers not found and trial flags per
report, new at most old; (3) no report fails, and mean writer time at most old + 10 s. Then evals' judge on both
arms: supported share not lower than old. Keep (recommend to research for the product) if 1 to 3 and the judge hold.
Valyu cost is research's to state; the writer's model cost is reported.

**Result (13 Dec, `runs/w5a/`). Not a test of the idea: the added passages never reached the writer.** 0 of 36 added
passages were in the writer's prompt. The prompts were already at 83-86k of the 90,000-character input cap
(`writerInput` trims by passage priority), and the added passages came last, so all were trimmed. The code counts
therefore compare two runs of the same evidence: trial-row result cells citing the trial's own source 21/43 (49%)
without, 17/35 (49%) with; numbers not found 28 and 27; trial flags 39 and 34. To test it, a trial's own passages
must survive the trim; that is a writer-input change and is measured as part of W5. Writer cost $0.07; Valyu $0.0175
(research's fetches, counted against the writer's Contents budget).

## W4c. The new shape, reporting only

**Why.** W4's support loss is in the sections that ask for reasoning (evals' split of the W4 data, judge / readers):
limits 32% / 31%, headline 30% / 1 of 4, answer 36% / 5 of 10, evidence 34% / 59%, table cells 59% / 63%; old prose 73%
/ 79%. The old prompt at effort low (Q2, Q5, Q7) added one number flag in all, so effort alone is not the cause by code;
the readers' score of that split decides the effort used here.

**Effort split (13 Dec, evals 2e22d74, readers; old prompt and shape, Q2/Q5/Q7 first repeat).** Supported: default
effort 78/90 = 87%, effort low 61/86 = 71% (−16 points, every question the same way; one reader on all 176, a second
on 70, kappa 0.78). Writer cost and time: default $0.0098 / 46 s, low $0.0068 / 23 s. So effort low explains most of
W4's drop. W4c therefore runs at the default effort with a 24,000-token output limit (default effort ran out of room
at 16,000 on the new shape). Evals' cost for this round: $2.11.

**What changes (prompt only; shape, checks and rendering as W4).** "You report; the reader concludes": each sentence
states what its cited passages state, no inference words unless a passage uses them, and no claim that something is
missing unless a passage says so. The headline reports one study's or one meta-analysis's finding; a finding that needs
two sources is two sentences. The evidence section puts estimates side by side without comparing them for the reader.
The last section becomes "Where the studies differ, and their stated limits": every estimate of a disputed outcome
side by side with its own population, follow-up and design, then the limitations the authors state, cited; no reason
for a difference unless a passage gives it. Table cells copy the passage's figures with arms and units.

**Rule (written 13 Dec, before any run).** Iterate on 5 tuning questions (Q2, Q4, Q5, Q7, Q10, first repeat), scored by
evals' blind readers on every sentence and cell of the new arm (about $3.5 a round, up to three rounds, agreed). A round
passes when the readers' supported share on those 5 is within 3 points of the old reports' share on the same questions.
Then the full tuning set (20 reports, both repeats) scored the same way; W4c merges when the readers' supported share,
paired by question, is within 3 points of old (the W4 rule's limit), with no failed report and median words outside the
table at most old's. Code counts, cost, time and the re-ask rate are reported beside it. Cells and prose are reported
separately.

**Round 1 (evals bf4e85b, readers; Q2, Q4, Q5, Q7, Q10 first repeat).** Supported: old 122/150 = 81%, new 149/219 = 68%
(−13, paired range −27 to +1). This fails the 3-point rule.
- New cells 56/77 = 73%, prose 93/142 = 65%.
- By section: headline 2/5, answer 8/15, evidence 37/51 = 73%, safety 10/19, differ/limits 36/52 = 69%.
- Every label that is not "supported" is "partly".
- Writer cost and time per report: old $0.0093 / 45 s, new $0.0128 / 66 s. Slowest wall clock 171 s, with a re-ask.

What the "partly" labels share: sentences that describe their source by year or kind ("a 2022 meta-analysis", "a 2024
paper", "peer-reviewed", "a news page"). Readers see only the passages, and those descriptions come from the source list.

| Sentences | old | new |
|---|---|---|
| With a source description | 12/23 = 52% | 41/87 = 47% |
| Without | 110/127 = 87% | 108/132 = 82% |

The new prompt asked for the year ("give that year") and the kind of evidence, so 40% of new sentences carried one,
against 15% of old.

**Round 2 change (prompt 00ae4a87283b, written before its run).**
- No source is described by year, venue, tier or kind unless a cited passage says it; the Sources list carries title,
  venue and year.
- The kind of study is stated only when a passage says it.
- One study per row (Q5 round 1 had a row holding two trials).
- Same 5 questions, same readers' protocol, same pass rule.

**Round 3 change (prompt df6eca6d4b74 and code, written before its run).** Round 2 tests whether removing source
descriptions closes the gap. Round 3 tests the version we would ship, because the page shows each citation's source
(title, venue, year) beside the sentence and a scientist wants the year in the text.
- The writer may give a cited source's year as the source list gives it.
- Kind words ("meta-analysis", "systematic review", "randomised") are allowed only where the cited source's title or a
  cited passage says them; "preprint" and "registry record" only where the tier backs them; "peer-reviewed" never.
- Code checks both, in the one re-ask (`sourceWordProblems`):
  - A year in a sentence must be in a cited passage or be a cited source's trusted year (reliableDate). If not, the
    writer is asked again; a year that survives the re-ask stays, flagged as a number not found.
  - An unbacked kind word is asked about; a sentence that still has one after the re-ask is dropped.
- Instrument: the readers see each cited source's title, venue and year above its passages, for both arms (as the page
  shows them), so old is read fresh.
- Same 5 questions and same pass rule (within 3 points of old). The re-ask rate and seconds are reported beside the
  score.

**Round 3, first run (13 Dec): not sent to the readers.** Every report was asked again and one failed. The cause was
my new checks, not the writer:
- "meta‑analysis" in titles written with a non-breaking hyphen (U+2011) was not matched.
- "not peer reviewed", said of a preprint, was caught as "peer-reviewed".
- Every year not found triggered the re-ask, data years included; that is W4b's cost again.

Fixed: hyphens are normalised, the negation is allowed, and only a year that describes a source ("a 2023
meta-analysis", "(2021)") asks for the re-ask. Rechecking the saved first answers with the fixed code (no model call,
`recheck.ts`): 2 of 5 would still be asked, both real ("a 2024 CDC report" for a source with no trusted 2024 date;
"the same meta-analysis" citing a passage and title that do not say so).

Separately, the 24,000-token limit cut off 4 of 22 calls across rounds 1-3 (thinking ran past about 20,000 tokens;
successful calls thought for 8,600-17,000). Haiku 5.5 takes no thinking budget, so the limit goes to 32,000 (about
$0.004 more worst case per call). Round 3 is rerun with both changes (`runs/w4c-r3b`); the prompt is unchanged
(df6eca6d4b74).

**Round 2 result (evals 6f21e22, readers, passages only; prompt 00ae4a87283b).** Supported: old 122/150 = 81%, new 195/229 = 85%
(+4, paired range −19 to +28).
- Per question, old → new: Q10 77 → 94%, Q2 75 → 77%, Q4 71 → 100%, Q5 91 → 77%, Q7 93 → 80%.
- New cells 71/81 = 88%, prose 124/148 = 84%.
- By section: headline 4/5, answer 12/15, evidence 56/63, safety 15/19, differ/limits 37/46.
- Writer cost and time per report: $0.0131 / 68 s, against old $0.0093 / 45 s. Evals' cost $2.27.

This passes the round rule on this instrument, but part of the gain fits the instrument's blind spot: readers who see
only passages cannot check a source's description. The merge is judged on round 3 and the full set with the source
cards shown (agreed by the lead and evals). Q5 and Q7 still lose 13-14 points against old; look at their partly labels
in round 3.

**Round 3 result (evals 4a92f02, readers with the source cards shown, both arms read fresh).** Supported: old 133/150 =
89%, new 203/234 = 87% (−2; paired −1, range −20 to +17). Passes the 3-point rule.
- Per question, old → new: Q10 81 → 97%, Q2 79 → 88%, Q4 94 → 93%, Q5 91 → 70%, Q7 96 → 88%.
- New cells 69/82 = 84%, prose 134/152 = 88%.
- By section: headline 4/5, answer 14/15, evidence 49/53, safety 15/18, differ/limits 52/61.
- Writer cost and time per report: new $0.0174 / 94 s, old $0.0093 / 45 s. Evals' cost $4.24.

Where the time goes (writer calls on the same 5 questions):

| | Thinking tokens | Answer tokens | Time per call |
|---|---|---|---|
| Old prompt | 7,200–9,300 | 2,400–3,500 | 40–48 s |
| New prompt | 10,700–19,600 | 2,300–4,500 | 55–93 s |

The extra time is thinking. The 94 s mean includes one report that was asked again (185 s); first calls average about
76 s.

**Q5, the one gap (91 → 70%).** It is one kind of statement: table cells, 9 of 16 supported in Q5 against 60 of 66 in the
other four questions. Prose in Q5 is in line with the others. Read against their passages, the cells give a detail the
cited passage does not hold:
- "TRIUMPH-3, Primary result" cites a company results page whose passage never names TRIUMPH-3.
- A "TRIUMPH-4" cell cites a passage that names only TRIUMPH-1-OA.
- "(treatment-regimen)" is added where the cited passage names a different estimand.

A reader judges each cell alone, so the row's study name and its qualifiers must be in what the cell cites. This is
general (any question with several trials whose papers or pages do not name each one), so the final prompt
(c18c66ba71bd) adds one rule: "Every detail a sentence or cell gives must be in a passage it cites: the study's name, the
dose, the time point, the population, the estimand or analysis. When a detail comes from another passage, cite that
passage too. A table cell is read on its own, so each cell cites a passage that names its study unless the cited
source's title names it." No other change.

**Full-set merge test (rule amended 13 Dec with the lead and evals, before the run).** Readers with the source cards
shown, both arms, first repeat of the 10 tuning questions (Q1-Q5, Q7-Q11; Q6 has no saved A-arm evidence), about $8.
Old labels from round 3 are reused where sentence and passages match exactly. W4c merges if the readers' supported share
is within 3 points of old, with no failed report. Reported beside it:
- cells and prose separately
- cost and seconds
- the re-ask rate
- the cut-off rate at 32,000 (above about 1 in 20 means cutting the writer's input next)
