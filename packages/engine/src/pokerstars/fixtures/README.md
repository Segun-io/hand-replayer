# PokerStars fixtures

Every hand here was written for this repo. None is a real hand: the players
(`HRfix_…`), hand, tournament and table numbers, table names, dates, cards,
stacks and amounts are invented. The first six in the table came with the
importer (#30): they are dated 2026 and written in the layout the exporter
writes, which follows the two GTO Wizard files in `docs/research/gtow/`. The
other seven replaced fixtures copied from other projects (issue #70); each
follows the layout PokerStars used for its year and game, as far as the hand
it replaced and FPDB's regression files show. The last was written for issue
#89 in the layout of real 2008 cash hands.

| Fixture | What it exercises |
| --- | --- |
| `side_pots_3way_allin.txt` | A tournament hand with antes and three players all in before the flop: a main pot and one side pot, won by different players. |
| `uncalled_bet.txt` | A cash hand where a raise on the flop is not called and comes back. |
| `split_pot.txt` | A cash pot split between two players. |
| `heads_up.txt` | A cash hand at a 2-max table that reaches a showdown where one player shows and the other mucks. |
| `ends_preflop.txt` | A tournament hand with a big blind ante where everyone folds to a raise before the flop. |
| `dead_blind_sitting_out.txt` | A cash seat that is sitting out, and a player who posts the small and big blinds together. |
| `game_header_three_allins_side_pots.txt` | A 2009 tournament hand at a 9-max table, headed `PokerStars Game #`, with a buy-in written with no currency code (`$0.25+$0.00`). Every seat antes, including a player sitting out, who then folds. Three players are all in for different amounts before the flop, so there are a main pot and two side pots: one player wins both side pots and another wins the main pot. The showdown settles the top side pot first. The text has a `has returned` line, and trailing spaces on seat, `folds`, side-pot and rake lines, which the hand this one replaces had and FPDB's 2009 hands do not; they are kept so the importer's trimming is tested. |
| `ante_allin_sitting_out_folds.txt` | A 2010 knockout tournament (`$2.00+$0.50+$0.30 USD`, a bounty line and a finishing place). A player sitting out is all in on the ante for less than the ante, and is then written as folding; another player sitting out posts the big blind and folds. The rest goes to a showdown, with a main pot of the short ante from every seat and one side pot. |
| `bb_allin_after_ante_folds.txt` | A 2010 `1FPP` tournament hand at a 6-max table, timed in WET with ET in brackets. A player sitting out antes, is then all in on the big blind for less than the blind, and folds. Three players go all in over it and the small blind calls all in, so there are a main pot and two side pots: the small blind wins the main pot and the first side pot, and two players split the second. |
| `sb_allin_sitting_out_all_fold.txt` | A 2010 sit-and-go at an 8-max table with six players, timed in CET with ET in brackets. A player sitting out is all in on the small blind, a raise is not called, and everyone folds, so the text has one pot and no side pot. Includes a chat line and a `doesn't show hand` line. |
| `short_bb_allin_raise_over_call.txt` | A 2012 play-money sit-and-go (`500+50`), headed `PokerStars Hand #`. A player sitting out posts the big blind all in for less than the blind and folds; after two calls of the full blind, a raise is counted from the call (`raises 100 to 150`), not from the short post (#36, R18). A flop all-in and a call give a main pot of the short blind from each player and one side pot, and the winner's showdown line names a kicker. |
| `cash_9max_hero_folds_turn.txt` | A 2016 cash hand at a 9-max table with eight players, timed in AT with ET in brackets and single-digit hours. The hero raises, is raised on the flop, and folds on the turn with cards dealt; the bet comes back, and the pot is raked. |
| `cash_heads_up_trailing_spaces.txt` | A 2016 cash hand between two players at a 9-max table, with trailing spaces on seat, `checks`, `folds`, `doesn't show hand` and rake lines. Those are the lines in this hand that the exporter ends with a space in a cash hand; it does the same to `mucks hand`, which this hand doesn't have. The hand this one replaces had them, and FPDB's 2016 hands do not. The exporter writes it back byte for byte. |
| `cash_2008_no_currency_code.txt` | A 2008 cash hand at a 9-max table, headed `PokerStars Game #` with stakes that have no currency code (`($0.10/$0.25)`) and the time as `2008/09/03 - 21:14:06 (ET)`, as real 2008 hands are (#89). Trailing spaces on seat, `folds`, `checks`, join and rake lines, as those hands have them; a player joins the table on the turn. The rake is 5 cents for each whole dollar in the pot, as in 45,095 of the 49,066 real 2008 hands at these stakes that give a total pot. The river goes all in and three Kings beat three Nines. |
