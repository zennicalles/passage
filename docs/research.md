# Retrieval, the report, the model and named-study search, in full

The README gives these in short form; this file keeps the full text. Links to README sections point back to it.

## Retrieval strategy

A scientific question usually rests on a few specific studies: a trial, its main paper, a patent family. One
search of the question finds some and misses others. Parts 2 to 4 below were each added because a measured run
showed what went missing without them ([the record](experiments.md)).

1. **A plan from one model call.** Sub-questions, each routed to a family of Valyu sources with its own queries;
   the names the user wrote (drug, gene, trial) and their synonyms; and up to 5 studies the answer is expected to
   rest on, by name. Round 1 runs at most 6 planned searches, in parallel with the named-study searches (item 4).
   The question is passed as data, never as instructions.
2. **Families searched with their own settings** (`packages/research/src/families.ts`): papers (PubMed), trials
   (the clinical-trials registry) and web on every question; patents, preprints, drug labels and compound
   databases when the plan asks for them. Each family has its own result count and length per result
   ([the settings](experiments.md#source-family-settings)).
3. **Papers, trials and web are fixed in code**, not left to the model: when the model chose, it skipped the
   registry on some questions and the web on others (key studies kept of 50 over two repeats on the tuning
   questions: model's choice 12, fixed by code 16 <!-- claim: tuning-e3-e12 -->).
4. **Named-study search** (the Task 3 improvement, [below](../README.md#task-3-research-orchestration)). Each study the plan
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
   [What I measured](../README.md#what-i-measured); it costs $0.058 and 47 s of retrieval a task against $0.027 and 16 s
   without it <!-- claim: heldout-retrieval -->. Its weak point is the recalled title: when the model recalls it wrongly, the
   study is reported as not found ([Known limitations](../README.md#known-limitations)).
5. **Selection by code.** A result naming none of the user's names is dropped, so a question about an invented drug
   ends with "nothing found", not a report about another drug. Copies of one record from different searches are
   merged; a paper that prints a trial's NCT number is linked to that trial. Each source keeps at most 8 passages,
   numbered once, so the writer cites IDs that code can check.

### How Valyu is called

Only `search`, through the official `valyu-js` SDK: datasets named by ID, a result count and a response length on
every call (without the length, one trial record came back longer than a whole report's input), a price ceiling,
and the user's date range. Each source keeps the structured fields Valyu returns for its type, shown on its card. I
did not use DeepResearch or Answer; Contents was tried for full text and dropped
([experiments](experiments.md)). The adapter, `valyu-client.ts`, undoes three things the SDK does, found
against a fake server: `search()` has no timeout (the adapter sets 30 s); it never throws and hides the HTTP status
(the adapter puts the status in the error, so a 402 and a 500 are told apart); and it retries 429 itself (turned
off: the adapter retries with Retry-After and paces request starts to one a second per task). A search Valyu
refuses for price is a free, visible failure. Every parameter: [docs/api.md](api.md#valyu-search-parameters).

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
evidence" (registry records with no results posted: trials marked complete on ClinicalTrials.gov with none posted there,
with the months since, and a note that their results may still be in a paper the search did not return; where a held
paper states the trial's registration number, the line says whether that paper is cited, never that results were
published; and named studies not found) and the numbered Sources list.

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
([the figure](../README.md#what-i-measured)); neither more thinking nor a larger
model did better beyond noise (below); and it supports the structured output the citation check needs. The key is in
Secret Manager, injected into the worker as `ANTHROPIC_API_KEY`, never logged.

- **Price** (read on Anthropic's pricing page, 12 Dec): $0.10 / $0.50 per million input / output tokens; thinking is
  billed as output.
- **Input bound, measured:** Haiku's tokenizer gave 1.914 to 2.985 characters per token on the Valyu text the pipeline sends it, so a
  reservation counts 1.8 characters per token plus overhead <!-- claim: chars-per-token -->.
- **A refusal** ends the task as `model_refused` with its own plain message.

**More thinking or a larger model** did not write better beyond noise on three tuning questions, and cost more
<!-- claim: writer-model-choice --> ([the comparison](experiments.md#more-thinking-or-a-larger-model)).

| Limit per task | Value |
|---|---|
| Spend cap | $0.40 (the writer's and compute's share set aside first) |
| Paid calls | 30 |
| Worker time | 8 minutes, summed across attempts |
| Wall clock | 30 minutes from creation |
| Running tasks per client / day budget | 2 / $5. The per-client limit is a courtesy: in the web app a client is a browser cookie, so clearing it starts a new count. The day budget is the guard |

## Task 3: research orchestration

**Implemented: named-study search**, behind one switch (`FOLLOW_UP_ARM`). The system searches by name for the
specific studies a question turns on: the ones the plan expects, and the ones the first round's sources mention but
the task does not hold. A name is accepted only if it appears in a passage the task holds (or the plan named it); at most 3
follow-ups. The switch also hands the found studies, with their sources, to the writer, so each found study with a
result gets a row in the key-studies table; with the switch off, the writer gets no names.

**Before and after** across the held-out questions: the first table under [What I measured](../README.md#what-i-measured),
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
([both questions in full](experiments.md#the-before-and-after-example-in-full)).

**Techniques I explored.** Each rule was written before its run; the figures, rules and runs are in
[docs/experiments.md](experiments.md).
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
source reach the writer by content rather than position ([more](experiments.md#what-i-would-try-next)). And
a code check that the names in a study label (places, authors) appear in the source its row cites: on 935 saved
key-studies rows in 234 reports, a narrow form flags 2, both mislabels on my reading
<!-- claim: writer-label-check -->. The form was fitted on these same rows, the reading was not blind, and it cannot
catch a wrong name found in no held source.
