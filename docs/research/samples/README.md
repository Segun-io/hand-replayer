# Sample hand histories

Four hands, one per site and game, that the tests, the browser tests and the
smoke test paste into the replayer. Every one was written for this repo. None
is a real hand: the players, hand, tournament and table numbers, table names,
dates, cards, stacks and amounts are invented. Where a layout is said below to
match real hands, it was compared with the real hands in public regression
files (FPDB's PokerStars and GGPoker files, the XerOssa/poker corpus) on a
developer's machine; none of that text is in the repo.

| File | What it is |
| --- | --- |
| `pokerstars_mtt.txt` | A PokerStars knockout tournament hand of July 2016 (`$3.00+$3.00+$0.60 USD`) at a 9-max table. Every seat antes. The hero moves all in over a raise, the big blind calls, and the board runs out to a showdown with both hands shown, so equity shows on every street. On the flop neither hand has a heart and the flop is all hearts, so two more hearts would tie them. The text ends with a bounty line and the hero's finishing place. |
| `pokerstars_cash.txt` | A PokerStars cash hand of September 2017, $0.02/$0.05, at a 6-max table with five players. A player with no seat line, due neither blind, is sitting out after the blinds are posted and leaves on the flop; another joins the empty seat 1 on the river. Three players reach a river showdown: the river bettor shows first, the hero mucks, and the button shows the same three of a kind with a lower kicker (`- lower kicker`), so the showdown is not in seat order. |
| `ggpoker_cash.txt` | A 2024 GGPoker cash hand at a 6-max table with five players. The button raises, the big blind calls, and both show on the river. The `Total pot` line lists the rake and GGPoker's other fees. The exporter writes it back byte for byte. |
| `ggpoker_mtt_synthetic.txt` | A GGPoker tournament hand with an ante from every player and the ante written inside the level (`Level1(50/100(10))`), a form not confirmed against a real export (see `../gtow/README.md`). It came with the spec and was written for this repo: its players are placeholders and its stacks round. |

## What the layouts were checked against

**PokerStars**, against the 1,614 hand headers in 156 PokerStars files of one
copy of FPDB's regression files:

- No header has a `UTC` time zone. The tournament hand is timed in MSK with ET
  in brackets: seven of the eight 2016 headers give a local zone with ET in
  brackets (CET, EET, PT), and MSK with ET in brackets is in headers of 2010,
  2019 and 2021, though none from 2016. The cash hand is timed in ET alone,
  with a one-digit hour not padded (`9:42:07 ET`): the one 2017 cash header
  that gives a zone gives ET alone. Of the 351 headers in this form with an
  hour under 10, one (from 2012) pads it with a zero; the older form,
  `2007/10/15 - 05:34:03 (ET)`, pads it.
- No line ends with a space, as in the real hands: no `joins the table`,
  `leaves the table` or `is sitting out` line there does, and of the seat,
  `folds`, `checks`, `mucks hand` and `Total pot` lines only those of one 2026
  file from another skin of the client do. (The importer's trimming of
  trailing spaces is tested by `cash_heads_up_trailing_spaces.txt` and
  `game_header_three_allins_side_pots.txt` in
  `packages/engine/src/pokerstars/fixtures/`.)
- A player with no seat line is `sitting out` before the deal 10 times in the
  real hands, and players leave or join at every point of a hand, from before
  the deal to the summary. Where the line goes depends on the blind the player
  is due (issue #97, item 7, over the real PokerStars cash hands on a
  developer's machine): it comes before the small blind's post in 216 hands,
  215 of them with an empty seat between the button and the small blind (the
  player due that blind); between the two blinds' posts in 1,972 hands; and
  after the big blind's post in 104 hands. The sample's player is due neither
  blind, so since #97 its line is after the big blind's post; it was before
  the small blind's.
- The tournament hand's seat lines don't give each player's bounty. The real
  knockout hands of November 2016, May 2017 and September 2019 write it there
  (`(N in chips, $N bounty)`); those of 2010, 2011, 2012 and 2014, and the July
  2016 hand this sample replaced, don't. So the sample is dated July 2016.
- The bounty line (`wins $1.50 for eliminating Hero and their own bounty
  increases by $1.50 to $4.50`) has the form of real hands of 2014, 2016 and
  2019. The `- lower kicker` showdown line, with nothing added to the
  winner's, has the form of real hands.

Not checked for PokerStars: its rake at $0.02/$0.05 in 2017 (the sample takes
5%, rounded down), a 2016 structure with a level XVI of 250/500 and an ante of
60, and whether MSK with ET in brackets was written in 2016.

**GGPoker**: the review of #90 compared the cash hand with 4,405 real 2024
GGPoker hands: the trailing space on other players' `Dealt to` lines, the
`Total pot … | Tax` form, the hand words, the rake of 5% rounded down, and no
jackpot fee on a pot under 30 big blinds all match.

## Where they came from

The first three replace earlier samples with the same names. The PokerStars
tournament hand had been copied from Wikipedia's "Hand history" article and
the GGPoker cash hand from the XerOssa/poker corpus; the PokerStars cash hand
had players' screen names in it and no known source. The owner chose on issue
#70 to replace copied hands with hands written here, and these three were
replaced under issue #84. The earlier versions remain in git history.
