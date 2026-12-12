# Hand check of the 5 "miss" rows in fresh-base (key-study-cells.json)

A "miss" is a key-studies row whose primary-result cell cites a secondary source or nothing while the trial's own
registry record or a paper naming the study in its title is among the report's sources. Each of the 5 was read
against its cited passages (by the writer, rechecked here by code for which source each cell cites).

| Question | Row | Counted as | What the cell cites | Verdict |
|---|---|---|---|---|
| Q5 | TRIUMPH-4 | secondary | The trial's own results paper ("Retatrutide Once Weekly in Adults with Knee Osteoarthritis Pain and Obesity"), not linked by registry number and not naming the trial in its title | rule misread: own paper |
| Q11 | PIONEER 6 | secondary | The trial's own results paper ("Oral Semaglutide and Cardiovascular Outcomes in Patients with Type 2 Diabetes"), same reason | rule misread: own paper |
| Q5 | TRIUMPH-3 | secondary | A review; no held source of the trial's own states the result (reviews and news only) | the evidence lacks it |
| Q5 | TRANSCEND-T2D-1 | secondary | A review; the result is in that review only | the evidence lacks it |
| Q11 | SUSTAIN 6 | nothing | Nothing: the primary result is in no held passage | the evidence lacks it |

So none of the 5 is the writer citing a review over a held source that states the result. Two are the rule's own
limit (a trial's main paper whose title lacks the acronym and carries no registry link is counted as secondary), and
three are figures the evidence does not hold. The rule is not changed after the fact; this note sits beside the count.
