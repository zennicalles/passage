# Known limitations, in full

The README lists the three a user is most likely to meet and the examples' faults; this file keeps every limitation.

## Known limitations

**The three a user is most likely to meet**
- **The same question can give a different report on another run.** A key study was kept in one repeat and not
  another 10 times in 58 chances on the development questions <!-- claim: tuning-variance -->; the two example sets
  above show it. The first thing I would try is the union of two planner calls' named studies
  ([why](../README.md#task-3-research-orchestration)).
- **A named study is found only if the model recalls its paper's title.** A wrong title means "not found", which the
  gaps section shows (LK-99, one run each way). A study the model gives no title for (often an author-style name)
  gets no title search, and a web copy of its paper is not recognised as its own report: the final LK-99 example lists
  the Max Planck single-crystal study as "own report not found" while the report cites a web article on its result.
- **A result can be cited to a review rather than the study's own paper,** when the study's own text that reached
  the writer does not state it: 6 of 35 held-out table rows <!-- claim: heldout-w10 -->. Paywalled journals give
  the abstract only, so a report rests on the abstract and the registry record, not the full paper.

**Finding the evidence**
- Every question is searched as a clinical one: the plan always includes the trial registry, which on a question
  outside medicine comes back empty (the final LK-99 example searched it three times,
  all empty). Reading each question as
  clinical or not first, and searching preprints in place of the registry when it is not, was tried and kept fewer
  key papers, so it is not shipped ([figures](experiments.md#retrieval)).
- Named-study search is worded for clinical trials; it never looks in the patent datasets, and looks in preprints
  only when the plan already does.
- Some key patents are missed whatever the query.
- A trial's paper is linked to its registry record only when the paper prints the registry number, so a trial can
  appear twice; a registry record of another study whose title names the trial is still accepted as its own; and a
  platform trial such as RECOVERY counts as found without saying which of its comparisons was found.
- "Registry records with no results posted" means only that the registry posts none, not that the trial is
  unpublished; the report says so under that heading. A search by a listed trial's acronym and registry number was tried once: for COVIDSTEROID2 it returned
  the trial's protocol, not its results paper, so it cannot tell a published trial from an unpublished one.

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
  passage, and no code check reads which patients it is said of: the dexamethasone headline in the set before
  (`76krjh3eujdwznyoc63d`) gives RECOVERY's
  rate ratio for all patients as the figure for those on ventilation or oxygen. It is the kind of sentence the blind
  readers mark "partly supported". I read all 72 saved headline and answer sentences that pair a ratio with a
  patient group, and 1 gives the overall figure to a subgroup <!-- claim: writer-subgroup-check -->. A check by proximity would fire on 57 of the
  72, all but one on right sentences, and a prompt line would restate a rule the prompt already has, so neither is
  shipped; the reading was not blind.
- A study's label in the key-studies table is written by the model, and no code check reads its words. The same
  dexamethasone example labels the high-against-low-dose trial whose paper it cites "(Oklahoma)", the site of a
  different trial among the sources that the report does not cite. The same trial's registry record (HIGHLOWDEXA,
  whose lead sponsor is the paper's first author, with the same doses and the same day for its primary outcome) is listed under completed
  trials with no results posted (the heading then), because the paper does not print the registry number (see Finding the evidence).
- A summary claim can rest on news coverage of a report the search did not return; the source list shows it.
- A title cut short by the provider stays cut. The report as the API returns it keeps the provider's title as given;
  the site shows arXiv TeX as sub- and superscripts but cannot restore the missing end. A named study's name is
  clipped at 80 characters.

**How it was evaluated**
- 41 questions I wrote, mostly biomedical; the blind readers are a model, not people.
- The held-out set is no longer unseen: its tallies informed three later fixes, so every later figure on it is
  labelled a check ([details](evaluation.md#checks-after-changes-these-results-suggested)).
- A single run's number-flag count decides nothing: identical runs gave 1 and 13 <!-- claim: writer-flag-variance -->.

**Running it**
- Admission reserves the full $0.40 per task, so at most 12 tasks are in flight per $5.
- A real SIGTERM during a request was tested in process, not live.

## The final examples' faults

On my reading of every sentence and table cell of the four final examples against the passages they cite. Nothing
here is fixed: the examples are single runs, published as they came.

**Dexamethasone (`fdcm4vefexalgpchfaxv`).** The headline's figures sit with their own patient groups.
- Wrong or misleading: the higher-dose RECOVERY results (in the answer, the second table row and a limits sentence)
  are stated against "usual care" without saying that most usual-care patients already had the standard low dose, so
  a dose comparison can read as steroid against none; the third table row does say it.
- Wrong: the answer calls the higher-dose comparison "a separate RECOVERY trial"; it is part of the same trial, under
  the same registration.
- Understated: a sentence on a veterans' cohort says "no mortality benefit" for patients on no oxygen, where the
  paper reports a higher risk of death for them; the next sentence's "evidence of potential harm" only partly
  covers it.
- Code-filled cells: the design cell of all three RECOVERY rows gives the whole platform trial's planned enrolment
  and registered condition, from its one registry record, not each comparison's own size; CoDEX's intervention cell
  gives only the drug's name, from its registry record, with no dose or comparator. The fix is a named next step in
  `docs/experiments/writer.md`; it is not made.
- Check artefact: the headline's dose is flagged as not found because its citation leaves out the passage that
  states it.
- Trial flag, sentence right: the limits sentence that RECOVERY was open-label, had no placebo group or defined
  standard of care, and had high control-group mortality cites only a 2023 cohort paper, which says exactly that;
  the page flags it because it names a trial without citing the trial's own record or paper, and the sentence
  attributes it to "a 2023 paper" as it should.
- Unclear: a meta-analysis sentence gives event counts without saying they are serious adverse events; and the
  passage's "no evidence of other later emerging harms" becomes "no other later emerging harms found".
- Not a fault: HIGHLOWDEXA is listed under "Registry records with no results posted" while its paper is in the table;
  the paper does not name the trial, and the note under that heading covers this case.

**LK-99 (`yhszzxkvvvdikp4525tz`).**
- Check artefact: the number check flags a correct resistivity twice, because the provider's text lost the
  superscript of its power of ten.
- Citation gap: one table row's description of the samples is cited to two passages that do not say it; a third
  passage of the same source does.
- Unclear: a limits sentence opens "Sample 1 showed…" without naming whose samples they are; the gaps list gives the
  Max Planck single-crystal study as "own report not found", which is true, without saying that a web article on its
  result is cited.

**Nothing found (`hscpa7ug2eovfow2s3ov`)** reads as it should. **The failure (`fdnipsci5dxluxzawumb`)** is the
simulated-failure page.
