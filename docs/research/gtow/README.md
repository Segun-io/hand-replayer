# GTO Wizard acceptance of generated hand histories

Spike for [issue #4](https://github.com/Segun-io/hand-replayer/issues/4). The question was whether GTO Wizard accepts hand histories that we write ourselves, and which header fields it checks.

## Result

GTO Wizard imported all three hand-written files, one PokerStars cash hand, one PokerStars tournament hand and one GGPoker tournament hand. The owner uploaded them on 2026-11-28 and reported no error. For each hand, the site, game type, date, hero cards, position, pot type, board and win/loss that GTO Wizard shows match what the file says.

Whether GTO Wizard **analysed** the hands is not confirmed. Each row in its hand list shows a blue dashed circle with "!", and nobody has yet said what that icon means. See [Open question](#open-question).

No header field was rejected, so this test found no field that must be exact. It shows that the values in these three files are accepted. It does not show which of them GTO Wizard requires, because no file was sent with a field missing or malformed.

## The files

Each file holds one hand. The ids, table names and player names are made up but follow each site's shape.

| File | Format | Hand |
|---|---|---|
| [`pokerstars_cash_6max_3bet.txt`](pokerstars_cash_6max_3bet.txt) | PokerStars cash, 6-max, $0.50/$1 | The button 3-bets the hero's cutoff open, and the hand goes to a river showdown. |
| [`pokerstars_mtt_8max_bbante_allin.txt`](pokerstars_mtt_8max_bbante_allin.txt) | PokerStars MTT, 8-max, 600/1200 with a 1200 big blind ante | The hero 3-bets all-in from the cutoff for 18 big blinds and is called. |
| [`ggpoker_mtt_8max.txt`](ggpoker_mtt_8max.txt) | GGPoker MTT, 8-max, 600/1,200 with a 150 ante from every player | The hero opens from the cutoff, the big blind calls, and the hand goes to a river showdown. |

Upload the files themselves, not text copied from a web page. The PokerStars cash file ends 14 lines with a space and the GGPoker file ends 7 lines with a space, as real exports do, and copying can drop those spaces.

## What GTO Wizard showed

The owner's two screenshots of the GTO Wizard hand list are in [their comment on the issue](https://github.com/Segun-io/hand-replayer/issues/4#issuecomment-7237979384). Every value in them matches the files.

| | PokerStars cash | PokerStars MTT | GGPoker MTT |
|---|---|---|---|
| Type and site icon | CASH, PokerStars | MTT, PokerStars | MTT, GGPoker |
| Date | 11/27/26 | 11/27/26 | 11/27/26 |
| Hero cards | A K | A K | A J |
| Position | CO | CO | CO |
| Pot type | 3BET | PRE | SRP |
| Board | K 7 2 5 9 | K 8 3 6 2 | A 8 3 Q 6 |
| Win/loss | 69 BB | 20.5 BB | 9.66 BB |

How each value follows from the file:

- **Position.** In each file the hero sits one seat before the button: seat 2 with the button on seat 3 (cash, 6 players), seat 4 with the button on seat 5 (PokerStars MTT, 8 players), and seat 2 with the button on seat 3 (GGPoker, 8 players). That is the cutoff every time.
- **Pot type.** The cash hand has an open and a 3-bet. The GGPoker hand has one raise and a call. The PokerStars MTT hand ends all-in before the flop, and "PRE" is GTO Wizard's label for it. Reading "PRE" as "ended preflop" is my interpretation.
- **Card suits.** The screenshots show suits only as colours. With spades grey, hearts red, diamonds blue and clubs green, all 21 cards match the files.
- **Win/loss.** It is what the hero collected, minus what the hero put in, divided by the big blind:

| File | Hero put in | Hero collected | Win/loss |
|---|---|---|---|
| PokerStars cash | $8.50 + $6 + $20 + $35 = $69.50 | $138.50 | $69.00 / $1 = 69 BB |
| PokerStars MTT | 21600 | 46200 | 24600 / 1200 = 20.5 BB |
| GGPoker MTT | 150 ante + 2,640 + 2,300 + 5,000 = 10,090 | 21,680 | 11,590 / 1,200 = 9.658 BB, shown as 9.66 |

The win/loss figures also show how GTO Wizard treated three lines that were uncertain when the files were written:

- **Rake (cash file).** The pot is $140.50 and the rake $2. GTO Wizard shows 69 BB, which is the figure after rake. Before rake it would be 71 BB. The test can't tell whether GTO Wizard took this from the `collected` line or from `Total pot` minus `Rake`, because both give $138.50.
- **Ante from every player (GGPoker file).** GTO Wizard shows 9.66 BB, which includes the hero's own 150 ante in what the hero put in. Without it the figure would be 9.78 BB. So GTO Wizard read the hero's `posts the ante` line as money the hero paid.
- **Big blind ante (PokerStars MTT file).** The file writes it as one line, `HRspike_Kit: posts the ante 1200`, from the big blind only and before the blinds. GTO Wizard shows 20.5 BB, which is right for a 46200 pot that contains the ante. This does not prove GTO Wizard read that line as an ante. The hero did not post it, and the `collected 46200` line alone gives the same figure. It does rule out one failure: a parser that rebuilt the pot from the action and dropped the ante would show 19.5 BB.

## Header fields

### Read correctly

These show up in the hand list, so GTO Wizard read them:

- **Site.** `PokerStars Hand #` and `Poker Hand #TM` each got the right site icon. The test can't tell which part of the line decides it.
- **Game type.** The cash header gave CASH and both `Tournament #` headers gave MTT.
- **Date.** All three show 11/27/26, the date in each header.
- **Hero and hero cards**, from the `Dealt to` line. The cash file names the hero `HRspike_Hero`, so the hero does not need to be called `Hero`. In the GGPoker file every seat has a `Dealt to` line and only the hero's has cards.
- **Button seat and seat lines**, which give the position.
- **Big blind size**, which the BB figures need. It is in the header stakes and in the `posts big blind` line, and the test can't tell which one GTO Wizard uses.

### Accepted as written

GTO Wizard took these made-up values without an error:

| Field | PokerStars cash | PokerStars MTT | GGPoker MTT |
|---|---|---|---|
| Hand id | `999000000001` | `999000000002` | `TM9990000003` |
| Tournament id | | `9990000002` | `99900003` |
| Tournament name or buy-in | | `$10.00+$1.00 USD` | `Replayer Spike $5.50` |
| Stakes or level | `($0.50/$1.00 USD)` | `Level XII (600/1200)` | `Level12(600/1,200)` |
| Time | `2026/11/27 14:05:12 ET` | `2026/11/27 19:42:07 UTC [2026/11/27 14:42:07 ET]` | `2026/11/27 20:14:36` |
| Table name | `Replayer II` | `9990000002 14` | `7` |
| Player names | `HRspike_…` | `HRspike_…` and `Hero` | 8-character hex and `Hero` |

Trailing spaces were not isolated by this test. The PokerStars cash file has them on 14 lines and was uploaded only with them; the PokerStars MTT file has none and was uploaded only without them; the GGPoker file has them on 7 lines and was uploaded only with them. Each imported as written, which doesn't show whether any of them would import the other way.

### Not shown by this test

- **Which fields are required.** One accepted file per format shows these values pass. Finding the required ones needs files that fail.
- **Whether hand ids are checked against real ones.** Made-up ids passed. Whether GTO Wizard rejects or merges a second hand with the same id was not tested.
- **Time zones.** The list shows a date and no time, and every header's date is 27 November in each zone it names. The test doesn't show whether GTO Wizard converts the time.
- **The summary section.** Nothing in the hand list has to come from it.
- **GGPoker's ante inside the level.** The tested file writes `Level12(600/1,200)` with the antes as separate lines. That matches a real GGPoker tournament hand from January 2023 quoted on the [PokerTracker forum](https://www.pokertracker.com/forums/viewtopic.php?p=369541&t=102399), which has an ante from every player and `Level28(10,000/20,000)`. The form `Level1(50/100(10))` in `docs/research/samples/ggpoker_mtt_synthetic.txt` was not uploaded and is not confirmed against a real export.
- **A PokerStars hand with an ante from every player.** The PokerStars MTT file uses a big blind ante. Only the GGPoker file has an ante from every player.
- **Position, beyond the cutoff.** The hero is in the cutoff in all three files.
- **More than one hand in a file.**

## Open question

Did GTO Wizard analyse the hands, or only import them? The owner's answer covers import. Each row shows a blue dashed circle with "!" where an analysed hand would presumably show a result, and a web search found no GTO Wizard page that explains the icon.

To settle it, a person opens each of the three hands in GTO Wizard and reports whether it shows solver output (an EV loss or a GTO score for the hero's actions), and the text GTO Wizard shows for the "!" icon.

## Recommendation

1. **Build the exporters as planned, with PokerStars text as the default.** GTO Wizard does not reject generated hands for their ids, table names, tournament ids or player names, which was the risk this spike was for.
2. **Treat these three files as the format to reproduce.** They are the only texts known to import. For these three hands the PokerStars and GGPoker exporters should write the same text line for line, trailing spaces included, since dropping them is untested.
3. **Write the GGPoker level as `Level12(600/1,200)`, without the ante.** The parser should still read the form with the ante inside, since the synthetic sample uses it.
4. **Write a PokerStars big blind ante as one `posts the ante` line from the big blind, before the blinds.** It imports and the result is right. It stays unproven that GTO Wizard treats it as an ante.
5. **Don't build a list of required header fields from this spike.** It found none.
6. **Keep the check in the spec's "Only a person can do" list.** A person still uploads real exporter output and confirms that it imports and analyses. That upload also answers the open question.

One thing for the export warnings in issue #14: it says an all-ante structure "doesn't parse" on GTO Wizard. This README reads "all-ante" as an ante from every player. Under that reading the claim doesn't hold for import: the GGPoker file here has an ante from every player and it imported, with the hero's ante counted. If #14 means a game with antes and no blinds, this test says nothing about it. Whether a hand with an ante from every player analyses is part of the open question.

GTO Wizard can change its importer at any time. This result is for 2026-11-28.
