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
