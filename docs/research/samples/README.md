# Sample hand histories

Four hands, one per site and game, that the tests, the browser tests and the
smoke test paste into the replayer. Every one was written for this repo. None
is a real hand: the players, hand, tournament and table numbers, table names,
dates, cards, stacks and amounts are invented. Each follows the layout its site
used for its year and game.

| File | What it is |
| --- | --- |
| `pokerstars_mtt.txt` | A 2016 PokerStars knockout tournament hand (`$3.00+$3.00+$0.60 USD`) at a 9-max table, timed in MSK with ET in brackets. Every seat antes. The hero moves all in over a raise, the big blind calls, and the board runs out to a showdown with both hands shown, so equity shows on every street. The text ends with a bounty line and the hero's finishing place. |
| `pokerstars_cash.txt` | A 2017 PokerStars cash hand at a 6-max table with five players, timed in UTC with ET in brackets. A player with no seat is sitting out and leaves, another joins an empty seat on the turn, and three players reach a river showdown where two show and the hero mucks. Seat, `folds`, `checks`, `is sitting out`, `joins`, `mucks hand` and rake lines end with a space. |
| `ggpoker_cash.txt` | A 2024 GGPoker cash hand at a 6-max table with five players. The button raises, the big blind calls, and both show on the river. The `Total pot` line lists the rake and GGPoker's other fees. The exporter writes it back byte for byte. |
| `ggpoker_mtt_synthetic.txt` | A GGPoker tournament hand with an ante from every player and the ante written inside the level (`Level1(50/100(10))`), a form not confirmed against a real export (see `../gtow/README.md`). It came with the spec and was written for this repo: its players are placeholders and its stacks round. |

The first three replace earlier samples with the same names. The PokerStars
tournament hand had been copied from Wikipedia's "Hand history" article and
the GGPoker cash hand from the XerOssa/poker corpus; the PokerStars cash hand
had players' screen names in it and no known source. The owner chose on issue
#70 to replace copied hands with hands written here, and these three were
replaced under issue #84. The earlier versions remain in git history.
