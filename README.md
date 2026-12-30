# to-rename-sondages

Results of every French presidential election since 1974, and the polls published for them, 2027 included. Collected on 2026-12-25 and 2026-12-26.

## Files

One folder per election in `data/`:

- `results/national.json`: both rounds, votes and turnout.
- `results/regions.json`, `departments.json`, `constituencies.json`: both rounds in votes, from 1995. For 1974, 1981 and 1988, only `departments.json` exists, first round only, in percentages.
- `polls/<source>.json`: one file per source, all with the same shape.
- `other-tables.json`: other Wikipedia tables kept as printed, such as vote transfers, exit polls and campaign accounts.
- `2022/vote-transfers-nsppolls.json`: vote transfers between rounds.

Each file names its source, with a link and a license.

## Reading the polls

- **Sources overlap**: the same poll often appears in several files. They are not merged, so never add them up.
- **One entry is one hypothesis**: a survey testing five line-ups gives five entries.
- `isResult: true` marks an actual election result listed among the polls. Leave these out of any average.
- `population: "subgroup"` marks a poll of a region, an age group, a profession and so on, named in `subgroup`.
- `dates.raw` is the date as printed. `start` and `end` are ISO dates, or `YYYY-MM` when the source gives no day.
- `qualifier: "<"` means "less than" the percentage given.
- `coversCandidates` replaces `name` when one figure stands for several candidates.
- `columnLabel` with no `name` is a generic candidate, such as "Candidat PS".

## Sources before 1996

Wikipedia lists few polls for these years, so three other sources complete it. Polls that Wikipedia already has are not repeated in their files.

- **1974**, `lancelot.json`: a chapter by Alain Lancelot, which also confirms the Ifop and Sofres polls listed by Wikipedia.
- **1981**, `pouvoirs.json`: an article by Olivier Duhamel and Jean-Luc Parodi. Its first-round graph gives the main candidates only, so these polls add up to about 90.
- **1988 and 1995**, `ipsos-archive.json`: the archive on ipsos.com, which holds the polls of every pollster. Each poll links to its page. Dates come from the technical note, because the one at the top of the page is often wrong.

Most archive pages don't name the pollster. It is then `Non précisé`, unless the page belongs to a named series or Wikipedia lists the same poll. `pollsterNote` says where the name comes from. Tables that are misprinted or have lost a candidate are left out, and so are polls of young people, Catholics or undecided voters.

## Reliability score

`node build.mts` scores every poll and rebuilds `index.html`. It can be run again after any change to the data.

- `reliabilityScore` is the average gap between estimate and result, in points, each candidate weighted by the average of the two. **Lower is better**, 0 is a perfect poll.
- A candidate missing from one side counts as 0 there.
- `reliabilityScore` is `null`, with a `reliabilityScoreMissingReason`, for hypothetical line-ups, subgroup polls, the primary and 2027. A line-up is hypothetical when someone at 5% or more, in the poll or in the result, is missing from the other side.
- `daysBeforeVote` counts from the last day of fieldwork to the vote of the round polled. When only the month is known, its last day is used.

`index.html` opens with a table of contents, then one chart per round: a dot per scored poll, a color per election, and on hover the poll's dates, pollster and score, with the poll and actual percentages of the four candidates who got the most votes. Clicking a year in a chart's legend hides or shows its dots, and the last item does it for all years.

Each year has a chart of its first-round polls: a dot per candidate and poll, on a vertical line that covers the margin of error. The margin is `score × √(p × (100 − p)) / M`, where `M` is the average of `√(p × (100 − p))` over the poll's candidates, weighted by their level. It shares out the poll's score, so it's an average gap and not a limit. The chart shows the candidates who ran. For 2027, it shows those tested in at least 10% of the polls, without margins since those polls have no score yet.

In the tables, the score's background goes from green (0) to red (the worst score of all the listed polls, recomputed at each build).

It lists a poll once when two sources give the same pollster, round, end date and main scores. Polls that differ on any of these still appear twice. Only polls about the actual vote are listed: hypothetical line-ups, subgroup polls and the primary stay in `data/` for the record. For 2027, every national poll is listed until the candidates are known.

## Known gaps

- The polls commission counted 111 published polls for 1981, 153 for 1988 and 157 for 1995. The files don't hold them all.
- The first-round polls of 1981 are from Ifop and Sofres only.
- The second-round Louis Harris poll of October 1980 is left out: its source prints 53 to 41.
- Regional files leave out some overseas territories and voters abroad. So do the 1995 departments and constituencies.
- The 2002 departments differ slightly from the national total: 3,275 registered voters in the first round.
- A few first-round polls do not add up to 100 in the source itself. They are kept as printed.
- Results by canton, commune and polling station exist on data.gouv.fr and were not downloaded.
