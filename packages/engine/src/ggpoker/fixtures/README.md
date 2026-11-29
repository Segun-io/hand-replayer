# GGPoker fixtures

`mtt_2020_total_pot_no_parts.txt` was written for this repo and is not a real
hand: its players, hand and tournament numbers, table, date, cards, stacks and
amounts are invented. It is a tournament hand in GGPoker's 2020 layout, with a
space after the level (`Level4 (100/200)`), which the exporter doesn't write,
and no trailing space on the other players' `Dealt to` lines. Three players
ante, the button raises, the big blind calls, and the big blind folds to a bet
on the turn, so the bet comes back. Its `Total pot 2,375` line lists no rake
parts, as 54 of 47,620 real GGPoker hands do (review of #45, R1); the tests
check that such a line is read, and written back, with no parts.

It replaces a hand copied from FPDB's public GGPoker regression files, which
was removed under issue #84.
