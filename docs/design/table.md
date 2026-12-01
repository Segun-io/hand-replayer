# Table design brief

The design brief for the poker table drawn by `packages/table`. It was written before the renderer was built (issue #10) and updated to what was built. Change it together with the renderer.

The table is a flat scoreboard, not a casino. This brief sets the visual language of the table; the replayer page, editor and video export build around it.

## Purpose and audience

No-Limit Hold'em players replaying a hand for a coach, a study group or social media, often on a phone and often as a video. At any frame the scene must make one thing obvious: **who just acted, for how much, into what pot**. Names, positions and stacks stay quiet around that.

## References

These are the designer's picks, not the owner's:

- **GTO Wizard and GGPoker tables**: a four-colour deck and card faces with only a rank over a suit, because they stay readable at 30px wide.
- **Sports broadcast scoreboards**: rows of name and number in condensed type, with one highlight colour for the live player.
- **Printed chess diagrams** (for the light theme): paper, ink and one accent.

## Rules that hold everywhere

- Flat fills only. No gradients, blur, gloss or textures. Depth comes from a hard offset shadow under cards, chips and plates.
- Text never sits on the felt. Every word and number sits on a plate, tag, card or the page background, so each text pairing has one known contrast.
- Corners are small (0.5u), matching the boxy Lyra style of the UI kit. Only chips and the dealer button are round.
- Colour is never the only signal: suits differ in shape, all-in and fold are words, and the player to act gets a thick border and a bar down the plate's left edge.
- One tag at a time has a solid colour: the action of the current step. Every earlier tag is quiet, so the eye finds who just acted without reading.

## Layout

Everything is sized in one unit, `u`. The layout keeps a **room** for each part (`ROOM` in `layout.ts`) and draws the part smaller than its room, in its middle (`SIZE`), so every part has air around it. The unit starts at `min(width / 66, height / (60 + bands))`, the largest size at which the table's height, or the rooms of two facing seats with their bets, fill the canvas, and shrinks 3% at a time until no room touches another. The same rules lay out every shape, so the live player can be any size. "Sizes" below lists what is drawn and the room it has.

- **Seats** sit on a stadium-shaped ring. The hero is at the bottom centre and the other occupied seats follow clockwise by seat number, spaced evenly along the ring. Empty chairs are not drawn. A seat that would sit beside the board slides along the ring until its bet has room.
- **A seat** is a plate of 18.5 × 6.8u. Two hole cards (6 × 8.4u) stand behind its top edge with their rank and suit in the part that shows (5.7u), the action tag hangs on its bottom edge, and the dealer button sits on the plate corner nearest the felt. In a hand whose stacks leave the equity no room beside them, the equity stands on a tab of its own behind the same top edge, beside the cards (see "Sizes", where the stack line stops). Its room is 20 × 14.8u.
- **Bet marker** (chip and amount tag): inside the seat, towards the middle of the table, in a room of 12 × 3.4u that starts 1u from the seat's.
- **Centre block**: the pot tag, 1.1u, then the board row of five slots (cards 6.4 × 9u, 0.8u apart), stacked around the centre of the table. Empty slots show as outlines. With side pots, a second line in the pot tag lists them.
- **A hand run twice** (see "Run twice" below) keeps room in the centre block for two rows of board cards, on every step of the hand: 10.8u more than the room of one row, half of it above the usual row and half below. When the runs share no card it also keeps 3.6u on each side of the rows, for the run marks. The unit starts at `height / (70.8 + bands)` where that is the smaller, and the seats keep clear of the taller block, so nothing is laid out again when the second board appears.
- **Room for amounts**: the layout keeps 12u for a bet marker and 26u for the pot tag, which fit a bet of six characters (`49,600`, drawn 11.6u wide) and two pots of six characters (25.9u). When a hand has a wider bet or pot line at any step, in the units being drawn, the room grows by the extra width and the unit shrinks if it must. The widths come from the font's figures (no digit is wider than 0.55em), so the layout needs no canvas. The whole hand is measured once, so the table does not move when a large bet appears. The marks of some currencies are wider than 0.55em (`€`, and the `M` and `X` of `MX$`), which the rooms don't count: with two pots in euros or pesos the pot tag can be 0.01u wider than its room (0.04px at 360px), 0.5u short of anything else. Counting them would move the layout of every such hand, so it is left as found (issue #117; `drawn.test.ts` gives the pot tag that hundredth and holds it there).
- **Bands**: a stats strip above the table (6.4u a row) and a note band below it (14u). Each is reserved for the whole hand when the caller passes stats or the hand has notes, so the table never jumps between steps.
- **The to-act callout** (issue #144): a room beside every seat, towards the centre of the table, for the figures of the player whose turn it is (see "To-act callout" under Components). Each seat's room touches no other part's room; it may touch another seat's callout room, since one seat is to act at a time. The rooms are kept for the whole hand, and since issue #161 for every hand, whether the caller asks for the callout or not: there is one layout, the one #144 drew with Stats on, and turning Stats on or off draws or hides the callout and moves nothing else, on the page, in the editor's preview, in the video and on the dev route. A crowded table is drawn smaller for it than it was before #144 (see "What it costs in size" under "To-act callout"). A hand in which nobody is ever to act (everyone all in on the blinds) keeps no callout room.

The units below are those of an ordinary hand, whose callout room is 31.2 × 12.4u wide and 22.5 × 17.3u narrow (issue #161; before it, without the callout's room, in brackets):

| Shape | Size | `u` with 6 seats, no bands | `u` with 9 seats, no bands | Table |
| --- | --- | --- | --- | --- |
| 16:9 | 1920 × 1080 | 15px (17.5px) | 12.5px (17px) | Landscape racetrack, seats along top and bottom |
| 9:16 | 1080 × 1920 | 14.1px (15.4px) | 12.1px (12.9px) | Upright racetrack, at most 1.85 times as tall as wide, centred |
| 1:1 | 1080 × 1080 | 11.7px (13.7px) | 10.4px (10.4px) | Near circle |
| Phone live player | 390 × 519 | 4.8px (5.6px) | 3.9px (4.6px) | Same as 9:16; with 9 seats names are 9.4px and stacks 10.1px (11.1px and 12px) |

A hand run twice is drawn smaller where its taller centre block needs the room. The first figure is for runs that share the flop or the flop and turn; the second, where it differs, for a whole board run twice, whose run marks stand beside the rows:

| Shape | Size | `u` with 2 seats | `u` with 6 seats | `u` with 9 seats |
| --- | --- | --- | --- | --- |
| 16:9 | 1920 × 1080 | 15.3px | 14.8px (15.3px) | 10.9px (15.3px, 14.8px) |
| 9:16 | 1080 × 1920 | 16.4px | 13.6px | 11.4px (12.8px, 11.7px) |
| 1:1 | 1080 × 1080 | 15.3px | 10.6px (12.3px) | 9.7px, 9.1px |
| The page's phone shape | 360 × 480 | 5.3px (5.5px) | 4.3px, 4.1px (4.3px, 4.2px) | 3.5px (4.3px, 3.9px) |

With a note band and a row of stats above the table as well, a whole board run twice at nine seats measures 9.9px in 16:9 (11.8px before issue #161), 11.7px in 9:16 and 8.5px in 1:1 (9px). Every case from 2 to 9 seats fits without a part touching another (`layout.test.ts`).

States:

- **Empty hand** (no actions yet): seats with full stacks, five empty slots, no pot tag.
- **Unfinished hand** (the editor's case): the scene stops at the last action, with no showdown or award.
- **Winner not recorded**: the hand is over, but the record doesn't say who won a pot and the known cards can't settle it (the editor's usual record: the hero's cards and the betting). The scene stops at the showdown with the pot still in the middle, and the pot tag's second line reads `WINNER NOT RECORDED` in place of the side pots. No pot moves and no seat is marked as the winner. The table never compares a hand it knows with one it doesn't.
- **Long content**: names are cut with an ellipsis to fit the plate. Amounts are never cut or squeezed: a seven-figure bet (`6,295,000`) or an eight-figure pot gets its room from the layout, and a stack too long to share its line sends the equity off the line and keeps its own size (see "Sizes", where the stack line stops, which also says what a stack wider than the whole plate does). A note wraps to three lines; a word wider than a line, such as a link, starts a line and is broken where the line ends, so the bubble is never wider than the canvas. A note longer than three lines is shown a page of three lines at a time (`pageText`). A page that doesn't hold the rest ends with an ellipsis after the last whole word that fits beside it, and the next page starts with one and carries on from the next word; only a word wider than a line by itself is cut inside it, where its line ends. A word that fits a line by itself but not beside the ellipsis, when it would start a page's last line, isn't cut either: that page ends a line earlier and the word starts the next page. When no line of the page can take the ellipsis without cutting such a word (several of them in a row, or a page of one line), the page keeps the lines it has and ends without an ellipsis, and the next page starts with the word and no ellipsis either. Such a page is left without a mark on purpose (issue #93): every mark there is room for costs more than it gives. An ellipsis there cuts a word that fits a line, which the rule above exists to avoid; an ellipsis on a line of its own takes a line of text from the page, and from a one-line page all of it; a page count or an arrow is a new thing on the bubble for a case that takes three words in a row that each nearly fill a line. The page still turns while the step stands still, and the replay's log has the whole note. Text is broken and cut only between characters as a reader sees them (grapheme clusters, `graphemes` in `text.ts`), so a Thai letter with its marks, an emoji joined from several, such as a family, or a flag is never split across lines or cut at an ellipsis. Where `Intl.Segmenter` doesn't exist (Chromium before 87, Safari before 14.1, Firefox before 125) it falls back to code points, which keeps a single emoji whole but can split a joined one. Nothing is cut to make room for an ellipsis while the rest fits, so an ellipsis always stands for text on a later page. A note that fits three lines is drawn exactly as before. The pages turn while the step stands still, each held for its share of the note's characters but at least 1 s of the note's reading time (see Motion), so a still step shows the first page, and the replay's log has the whole note. A note of only white space is not drawn and takes no time.
- **Loading and error** don't exist in a pure draw function. Callers wait for the font before the first draw; the dev route does.

## Hole cards

Which hole cards are face up is a setting of the timeline (`showCards` in `buildTimeline`), with two values. It changes only which way up cards are and which step turns them: the steps, their times, the chips and the awards are the same in both, so the replay's clock, the log and a video's length don't depend on it.

- **`shown`** (the default): the hand as it was seen at the table. The hero's cards are face up from the deal. Every other player's cards are face down until the step where the record shows them:
  - **At the showdown**: a player still in whose hand the record shows (a `show` entry of its showdown) turns it over on the showdown step. When everyone left is all in before the river, that step comes as soon as the betting is over, before the rest of the board, as the players saw it; a hand run twice turns its hands over before the first run.
  - **A player who folds and shows** (a seat with a fold and a `show` entry) turns the cards up at the moment they were shown, which depends on the site the hand came from (`record.source.site`; `showsLate` in `timeline.ts`):
    - **On the fold**, for a PokerStars hand, whose text writes the cards on the fold's own line (`folds [As Ks]`), and for a hand with no source (one built in the editor), which has no other moment to give. The cards turn over on the fold's step, in place of sliding to the middle.
    - **After the betting**, for a GGPoker hand, whose text lists such a player's `shows` line after the last action, and after the last card when the board was still to come. At the fold the cards leave face down like any fold's, and the seat has no cards until they come back, face up, from the middle of the table: on the showdown step that ends the hand, with the hands it turns over; when the hand has no such step (it ended without a showdown, or everyone left was all in and the hands were turned over before the board ran out), on the step that pays the pot, which is the last one in a hand run twice. A hand with neither (its winner is not recorded) shows them on its last step. Nothing on the table says before that step that the player will show.
    - Either way the cards then stay on the folded seat for the rest of the hand, **muted**: drawn in the fold tag's colours (the muted ink on the tag surface) in place of the card face and the suit's colour, so the suit is told by its shape. The plate's text is muted like any folded seat's, and the seat keeps a quiet `FOLD` tag (muted, like an earlier action's) on every step where it has no other tag: a fold's own tag is cleared by the next street, and a pair of cards over a plate with no tag would read as a hand still in. The tag is words, so the cue is not colour alone. A hand that was shown stays in sight because equity counts its cards as out of the deck from the step they turn up, and no number rests on a card that can't be seen.
  - **Never**: a hand that was mucked, or that the record never shows, stays face down, also when the record knows its cards (a mucked hand whose cards the history's summary gave; cards entered in the editor for a player who shows nothing). A mucked hand leaves at the end, face down. A winner whose cards were never shown collects the pot with the cards face down.
- **`known`**: every hand the record knows is face up from the deal, for study. A folded hand leaves at its fold, shown or not, as before, and doesn't come back.

The hero is treated like everyone else at a fold: in a GGPoker hand the hero's cards leave at the fold and come back, muted, on the step they were shown.

Two things the record can't say, and what the table does about them:

- **When an all-in hand was turned over.** A PokerStars history writes every `shows` line under `*** SHOW DOWN ***`, after the board; a GGPoker history writes them as soon as the betting is over, before the cards still to come. The record keeps the shows in one list with no moment. The table turns the hands over when the betting is over, on the step it has always had for that (see Motion): that is when both sites put the cards face up on screen, it is where GGPoker's text has the lines, and it is the only way the equity of an all-in is on screen while the board runs out.
- **When a folded player showed.** The record marks a PokerStars fold that shows and a GGPoker one the same way, a fold and a `show` entry with no moment, but it says which site the hand came from, and the two texts differ, so the site decides (above). What GGPoker's text does was checked on the real hands on the machine this was built on, by reading the text, not the importer: of 47,738 GGPoker hold'em hands, 260 folded seats have a `shows` line (135 show both cards, which is what a record keeps; 125 show one card, which it has no place for), and every one of the 260 lines comes after the hand's last action. Of the 135 with both cards: in 84 the hand ended without a showdown, and the line is the only show, before `*** SHOWDOWN ***`; in 24 it stands with the lines of the hands still in (after them in 23, before them in 1); in 27 everyone left was all in with cards to come, and it comes after the last board card, while the hands still in show before the run-out. None of them is in a hand run twice, so there the step that pays the second run follows the engine's GGPoker exporter, which writes such a line after both runs' cards, and is not checked against a real hand. With the cards on the fold, in 76 of the 135 they would have been on screen while betting was still going on, and in 70 a street or more before they were shown.

## Run twice

When every player left is all in before the river, they can agree to deal the rest of the board twice and give half of each pot to the winner of each run. The record holds the second run as a second board. The table shows a hand as run twice when it went to a showdown and the second board has all five cards, which is when the engine splits the pots between the runs (`rankShowdown`); any other hand is drawn exactly as before, whatever its record holds.

What the picture has to make obvious: **there are two boards, which cards belong to both, and who won which**.

- **One board until the all-in.** Up to the last bet the hand looks like any other: one row of five slots in the usual place. Only the pot tag differs: it sits 4.9u higher, above the upper row, and stays there for the whole hand, so no card, chip or number ever changes place.
- **The fork.** On the step that turns the hands over, the empty slots after the cards both runs share part into two rows: the first run's 4.9u up, the second run's 4.9u down. Each row starts with a **run mark**, a square tag of 2.6u with `1` or `2`, 0.8u before the run's first own slot and 1.6u in from the row's outer edge, where it clears the shared cards at mid-height.
- **Shared cards are drawn once.** The cards dealt before the hand was run twice (the flop, or the flop and the turn) stay where they were dealt, at mid-height between the two rows, so the board reads left to right as a fork: the shared cards, then one run above and the other below. A flop that both runs share is never drawn a second time. When the whole board was run twice (all in before the flop) there are no shared cards, and the two rows are two full boards.
- **Order of play.** The first run is dealt as any board is, and its share of the pot is pushed to its winners at once. Then the second run is dealt into the lower row, one street a step, and its share is pushed. An award always follows the board it was won on.
- **Who won which.** A winner's tag carries the mark of the run it was won on, before the words: `1` `WINS $198.88`. A player who wins or shares on both runs has both in one mark, `1+2`, and the amount is what they won in all. The marks on the tags are the marks of the rows.
- **The pot tag** counts down: the whole pot until the first run is paid, then the half the second run pays, with main and side pots listed as ever. The rake leaves with the first run's chips.
- **The amounts** are the engine's `payout` (see "What the pots pay"): each pot is halved after the rake, and each run pays its half as any pot is paid. In a GGPoker hand the half with the odd chip goes to the run whose winner sits first after the button, and in a hand from any other site to the first run. What the two runs pay adds up to what the hand pays.
- **Winner not recorded**: both boards are dealt, no pot moves, and the pot tag says so on the last step, as for any hand.
- A record whose betting goes on after the cards the boards share (which no site writes) has no step that turns the hands over before those cards, so its rows are parted from the first step.

## What the pots pay

Decided for issue #97. A history says what each player collected; the record keeps who put in what, the cards, and the hand's rake as one figure, so the table works out what each pot pays. **It pays by the rule of the site the hand came from, where real hands show that rule, and where they can't, the page says the amounts are an estimate.** It does not keep the history's own amounts: the record has no place for them, and a place for them would be a new field in every saved hand, which the backend would have to accept before any web app sent it. The rule is the engine's `payout` (`packages/engine/src/showdown.ts`), and each exporter writes its collected lines by the same rule, so the replay, the exported text and the history agree wherever the record can say.

- **The rake** comes off each pot as the site takes it. PokerStars rakes a share of each pot and GGPoker takes its fees from the largest; neither publishes the split, so each is the estimate its exporter already wrote (`potRakes` and `splitRake` in `packages/engine/src/rake.ts`). Before #97 the table took the whole rake from the main pot, then from each side pot in order, for every hand. A hand from no site, such as one built in the editor, still pays that way: there is no history to follow.
- **A shared pot** gives each player an even share and the odd chips one at a time from the first player after the button, in the table's smallest chip. That chip is 5 cents in a PokerStars cash hand played before 2009 whose amounts are all in 5-cent steps, and a cent in every other hand (`tableChip`): $0.85 shared by two pays $0.45 and $0.40, not $0.43 and $0.42. A hand written as another site's text is paid by that site's rule and in its chip, so the GGPoker text of that 2008 hand pays $0.43 and $0.42, which GGPoker's importer reads (review of #127, R1), and the export's caveats say the collected lines pay otherwise than the hand's own site's rule.
- **A pot run twice** is halved after the rake. In a GGPoker hand the half with the odd chip goes to the run whose winner sits first after the button; in a hand from any other site, the first run has it.
- **Where the amounts are an estimate**, the page says so under the players ([the replayer's brief](replayer.md), "Components and their states", players table), one sentence for each reason (`Estimate` in `showdown.ts`):
  - **The rake's split** (`rakeSplit`): a raked hand from PokerStars or GGPoker with side pots that more than one player wins. The history may pay those pots otherwise, by up to a few dollars. A hand where one player has the best hand in every pot gets nothing said: the split can't change what that player gets. The winners are counted before the rake, so a side pot the estimate takes whole still has its winner (review of #127, R3).
  - **A pot GGPoker pays to more than one player** (`sharedPot`): a pot shared, or a pot run twice whose runs two players win, in a GGPoker hand that is raked or where a share has odd cents to give. GGPoker paid some of those pots a cent to a few cents otherwise, by no rule found in these hands (below), so they are all said to be estimates (review of #127, R2). The same pots with no rake and even shares, and every PokerStars shared pot, paid as the rule does, and get nothing said.

What the counts rest on, over the real hands on the machine this was built on that import and pay out at the end (PokerStars and GGPoker text, each file read as UTF-8 and as Latin-1). A hand counts as differing when any seat's amount on the table's last step is not what the history's collected lines give it.

| | Before #97 | After |
| --- | --- | --- |
| PokerStars hands that differ | 310: 247 shared pots of 2008 paid in 5-cent chips (2 or 3 cents off), 63 raked hands with side pots (up to $2.25) | 39, all raked hands with side pots: 34 of 2008 and 5 later. 33 of the 310 still differ, and 6 that matched now differ (4 of 2008 and 2 later) |
| GGPoker hands that differ | 37: 18 run twice (a cent each run), 10 raked side pots (up to $0.44), 9 shared pots whose odd cents GGPoker gave otherwise | 10, each a pot paid to two or three players: 9 shared and 1 run twice, which follow no rule these hands show |
| Hands whose page says the amounts are estimated | none | 431: 71 PokerStars (the rake's split) and 360 GGPoker (12 the rake's split, 349 a pot paid to more than one player, 1 of them both), among them every hand that still differs |

- **The 5-cent chip.** Every one of the 55,491 real PokerStars cash hands of 2008 (played from January to September 2008, at $0.10/$0.25 and $0.25/$0.50) has every stack, blind, bet and rake in 5-cent steps, and each of their 257 raked and 28 unraked pots shared unevenly was paid in 5-cent chips, the odd chips first after the button. Real hands from November 2009 on pay a shared pot to the cent. When PokerStars stopped is not known; 2009 is a guess between those dates. Since #97 the importer lets in the 28 unraked 2008 hands it refused, whose pots were paid in those chips (issue #97, item 2).
- **The rake of 2008 side pots** follows no rule found in these hands: two pots of the same size are raked differently in different hands. Of the 58 raked hands of 2008 with side pots that pay more than one player, the estimate, taken in 5-cent steps, gives the history's amounts in 24; taking the whole rake from the main pot gave 5.
- **The odd chip of a pot run twice.** Of the 190 real GGPoker hands run twice, the rule above gives every collected line of 189; the first run taking it, the rule before #97, gives 172 (review of #96, R2). The one it misses has no odd chip: its raked pot, halved evenly, was paid a cent apart on the two runs, so it is one of the pots below.
- **A pot GGPoker pays to more than one player.** Of the 349 GGPoker hands checked that have such a pot and are raked or have odd cents in a share, 338 pay as the rule above does. The 11 that don't are the 10 above and an old copy of this repo's `run_it_twice.txt`, which paid the odd cent to the other run. All 11 are a cent to 3 cents off; 9 of the 10 real ones are raked. That GGPoker rakes each player's part of a shared pot apart is a guess these hands don't settle. The 101 such pots with no rake and even shares all pay as the rule does.

## Sizes

The parts were made a step smaller against the felt in issue #107 (the owner: "reduce a little font size and table components size in relation with table"). The unit did not change, nor the felt, nor where a seat or a bet stands: every table is laid out exactly as before, from the rooms the parts had, and each part is drawn smaller inside its room. That holds for a hand whose bet or pot is wider than the usual room too: the room it adds is worked out at the sizes the parts had (`ROOM.chipR` and the three type levels beside it in `layout.ts`), not at the sizes they are drawn at, and `render.test.ts` pins the unit and every seat and bet of four such hands to the numbers they had. So the tables of units above still hold, and a size in units says how much smaller a part is on every canvas. What a part's room is, and that nothing drawn leaves its room, is in `layout.test.ts` and `drawn.test.ts`: the second draws every step of a crowded hand for 2 to 9 seats in each shape, in every currency the editor offers, in chips and in big blinds, and checks the box of every shape and line of text.

| Part | Before | Now | Change |
| --- | --- | --- | --- |
| Seat plate | 20 × 7.5u | 18.5 × 6.8u | −7.5%, −9% |
| Plate padding, left and right | 1.5u | 1.1u | −27% |
| To-act bar, which the plate's text starts after | 0.9u | 0.8u | −11% |
| Between a name and the position beside it | at least 1u | at least 0.7u | a name has the room it had, in its own size (4.4em beside `UTG+1`, 4em on the plate of the player to act), so no name is cut sooner |
| Hole card | 6 × 8.4u, 5.4u showing | 5.4 × 7.6u, 4.9u showing; since issue #161, 6 × 8.4u, 5.7u showing | −10%, then +11% wide and +16% showing |
| Board card | 7.2 × 10u | 6.4 × 9u | −11%, −10% |
| Rows of a hand run twice | 5.4u above and below the one row | 4.9u | −9% |
| Run mark | 2.8u square | 2.6u square | −7% |
| Action tag | 2.8u tall | 2.6u tall | −7% |
| Chip (bet marker, pot tag, in flight) | radius 1.6u | radius 1.4u | −12.5% |
| Bet marker's amount tag | 3.2u tall | 2.9u tall | −9% |
| Pot tag | 3.5u, and 2.4u for the side pots | 3.1u, and 2.3u | −11%, −4% |
| Dealer button | radius 1.5u, its middle 0.4u inside the plate's side | radius 1.35u, 0.75u inside | −10% |
| Note bubble | lines 3.3u apart | lines 3.1u apart | −6% |

**Bigger hole cards** (issue #161). The owner asked for the hole cards a little bigger against the plate. They are the 6 × 8.4u they were before #107, now on the plate of 18.5u, with 5.7u standing above it and 2.7u behind it, as much as before. So the rank is 3.42u, and the two cards take 12.5u of the plate's width (68%, where they took 61%). The seat's room is as it was, 20 × 14.8u, so nothing else is laid out differently: the seat's footprint is 18.5 × 14.3u, with 0.25u of air above and below it in its room and 0.75u at each side. Taller than that, the cards would leave the seat's room; wider, the equity's tab (below) would cover a suit.

Type, with the size in CSS pixels on the smallest ordinary table (below):

| Level | Before | Now | Change | Smallest, before → now |
| --- | --- | --- | --- | --- |
| Card rank, board | 4.32u | 3.84u | −11% | 18.4 → 16.4px |
| Card rank, hole card | 3.24u | 2.94u; since issue #161, 3.42u | −9%, then +16% | 13.8 → 12.6px, then 12.3px at 3.6px a unit (below) |
| Amount (stack, pot, stats values) | 3u | 2.6u | −13% | 12.8 → 11.1px |
| Bet (bet marker, equity) | 2.5u | 2.3u | −8% | 10.7 → 9.8px |
| Name (names, notes) | 2.5u | 2.4u | −4%, held by the floor | 10.7 → 10.2px |
| Tag (action tags, run marks, the button's `D`) | 2u | 1.9u | −5%, held by the floor | 8.5 → 8.1px |
| Label (position, `POT`, side pots, stats labels) | 1.9u | 1.9u | none: it is the floor | 8.1px |

**The floor.** Text sizes are multiples of the unit, so the smallest table sets how small any text may be. The smallest ordinary table is nine seats on a phone: the page at 360px wide draws the table 360 × 479px, with a unit of 4.27px, and a 9:16 video of nine seats (1080 × 1920, unit 12.82px) shown a third of its size on a phone has the same 4.27px. On that table:

- **Words in mixed case** (names, notes) are at least **10px**. Their lowercase letters are then 5px tall, which is about as small as a letter can be and still be read without effort on a phone screen. Names were 10.7px, so the Name level goes to 2.4u (10.2px) and no further; 2.3u would be 9.8px.
- **Capitals and figures** (labels, tags, amounts) are at least **8px**. They are 0.7em tall, so 5.6px, and they are short words in bold or semi-bold with wide tracking (`BTN`, `POT`, `FOLD`). The Label level was already there (1.9u, 8.1px), so it keeps its size, and the Tag level stops at the same 1.9u. **No text is set smaller than 1.9u.**

**The floor and the callout's room** (issue #161). The floor was set on the table without the callout's room, and `layout.test.ts` holds it there. Since every hand keeps that room, a crowded table on a phone is drawn under it: nine seats at 360 × 479 have 3.6px a unit (labels 6.8px, names 8.6px), and eight seats 3.5px. Issue #144's PR left that price to the owner, who chose the one layout #144 drew with Stats on (issue #161), so it is now the size of a crowded table on a phone.

So the figures took the full step, and names, tags and labels the little the floor leaves. A table that is drawn smaller than the ordinary one keeps the same sizes in units, as before, and its text is smaller with it: with a note band, eight seats at 360px have a unit of 4.15px (labels 7.9px, names 10px); a whole board run twice has 3.9px with five or nine seats (labels 7.4px, names 9.4px); and the smallest table the page can draw at 360px, eight seats with a note band and a whole board run twice, has 3.56px (labels 6.8px, as they were, and names 8.5px where they were 8.9px). `layout.test.ts` holds the two floors on the ordinary table.

**The stack line.** The plate's second line has the stack on the left and the equity on the right. It is 16.3u wide (18.5u less the padding), and 15.5u on the plate of the player to act, beside its bar. `100.4 BB` is 8.9u at the Amount level and `79.1%` 5.3u at the Bet level, which leaves 2.1u between them; the widest percentage, `99.9%`, leaves 1.7u. On the plate of the player to act they leave 1.3u and 0.9u. So a plate can write equity to one decimal, as the page's table of players does. A longer stack leaves less: `121.25 BB` (9.5u) beside `99.9%` leaves 1.1u, and `$1,234.56` (9.9u) leaves 0.65u.

**One form of equity for a hand.** How a hand's plates are written is decided once for the hand (`plateForm` in `render.ts`), as the room for its amounts is, and not for a step. So a replay never goes from `65%` on one step to `78.6%` on the next, nor from an equity beside the stack to one above the plate, nor between a step's motion and its settled picture, and the page, an embed, the editor's preview and a video of the same hand are written the same. The answer comes from one number: the width of the widest stack the hand shows on a settled step, in the units it is drawn in, at the Amount level. The stack is what a viewer reads most, so it is never cut and it keeps its size; the equity gives way, in three steps, and a hand takes the first its widest stack has room for:

| Widest stack | The equity is written | For example |
| --- | --- | --- |
| up to 8.95u | beside the stack, to one decimal (`decimal`) | `100.4 BB` (8.9u), `$999.99` (8.2u) |
| up to 10.09u | beside the stack, to a whole percent (`whole`) | `$1,234.56` (9.9u), `1,000,000` (10u), `434.6 BB` (9.4u) |
| wider | to a whole percent on a tab behind the plate's top edge (`tab`) | `$10,000.00` (11.4u), `A$1,270.80` (11.3u), `200.80 CHF` (11.8u), `21,925,000` (11.2u) |

One decimal needs the widest stack to leave 0.4u beside the widest percentage one decimal can write (`44.4%`, 6.15u; `99.9%` is 5.7u) on the shortest stack line there is, the 15.5u of a player to act: so a stack of up to 8.95u. `100.4 BB` and `$999.99` have that room; `121.25 BB`, `$1,000.00` (10.1u) and `1,000,000` don't. The line is a width and not a number of digits, and the digits are not all one width: `$444.44` (9.04u) and `44.44 BB` have no room where `$999.99` has. The room is 0.4u and not more, because at 0.8u `100.4 BB` would lose the decimal, and with it most cash hands shown in big blinds (13 of the 18 the review of #107 sampled). At one decimal an equity is then never closer than 0.4u to its stack (`100.4 BB` beside `44.4%` on the plate of the player to act keeps 0.45u, beside `99.9%` 0.9u).

A whole percent needs the widest stack to leave 0.5u beside the widest whole percent, `100%` (4.91u), on the same shortest line: so a stack of up to 10.09u, which is every stack of up to eight characters and the narrower ones of nine. Beside it a stack keeps 0.5u or more on the plate of the player to act and 1.3u or more on any other, and more beside a narrower percent.

A hand with one wider stack on any step, be it only the winner's on the last, writes every equity on its tab from the first step. That is the ordinary case, not a rare one, in the currencies written with a long mark (issue #117): with stacks of 100 big blinds at 1/2, `$200.80` has room for the decimal and `A$200.80`, `C$200.80` and `R$200.80` for a whole percent, while `MX$200.80` (11.6u), `200.80 INR` (11.3u) and `200.80 CHF` (11.8u) have none, and nor has any stack from `20.00 CHF` up.

The answer rests on the record and the units alone. It doesn't change with the step, with who is to act or has folded, with which hands are face up ("Show all cards" turns cards over and leaves every stack as it was), with the equity the caller has worked out, or with the canvas's size. It can change when the viewer switches between chips and big blinds, because the same stack is another text in each: at $1/$2 a stack of `$2,400.00` sends the equity to its tab and the same `1,200 BB` has room for one decimal beside it. The stacks asked are those of settled steps; while a pot lands in two parts a stack can show a sum in between, which isn't asked. The widths are the font's own advances, kept as numbers in `metrics.ts` and checked there against the font file, so the answer needs no canvas (`drawn.test.ts` measures what is drawn from the same file). A character the list doesn't have (a lowercase letter in a currency code no site writes) counts as a whole em, wider than any it has, so such a hand is taken for wider than it is and never for narrower.

A caller passes the answer on every scene of the hand (`plates` in `render`'s options; the page, the video export and the dev route do). A caller with one picture and no hand passes nothing, and `render` then asks that scene's own stacks, and writes no decimal.

**Where the stack line stops.** Beside a whole percent, at 10.09u. From there the stack has the line to itself and the equity has a tab (issue #117), on every plate of the hand and on every step:

- **The tab** stands behind the plate's top edge, as the hole cards do, with 2.3u of it showing: the plate's surface and border, with the equity in the accent colour at 1.9u, weight 700 (the Tag level's size and weight without its tracking: it is figures). It is as wide as its text and 0.4u of padding each side, so `100%` makes it 4.9u, `44%` 4.4u and `0%` 3.3u, and it ends flush with the plate's side: the side away from the corner the dealer button has on that seat, so the two never share an end of the plate.
- **It belongs to the cards.** An equity is the chance of the hand whose cards are face up, and only such a hand has one, so the tab stands beside those cards, where poker sites put it. The cards are 12.5u wide in the middle of a plate of 18.5u (11.3u before issue #161), which leaves 3u at each end: a tab wider than that stands in front of the outer edge of the nearer card, by up to 1.9u for `100%`. It covers only the card's margin: the suit is 0.1u clear of it and the rank is above it (`drawn.test.ts` holds both).
- **The stack** is alone on its line of 16.3u, 15.5u on the plate of the player to act, at the Amount level. That holds every stack of up to 13 characters and some of 14: `2,000.00 CHF` (13.8u), `MX$12,345.50` (14.3u), `$1,234,518.40` (14.1u).

What was weighed against the tab, and why it lost: the equity at the 1.9u floor beside the stack gains 0.85u, which holds no stack of ten characters; the stack at a smaller size shrinks the number a viewer reads most on every plate of every hand in francs, pesos and rupees, and beside `100%` it would need the floor for `2,000.00 CHF`; the equity on the name line cuts every name to four or five characters, or cuts it on the step the equity appears, and in the position's place it hides the position of exactly the players a showdown is about; and leaving the equity off the plate takes it from every hand in those three currencies and from every video, which has no table of players beside it.

**A stack wider than its line.** Only then is a stack set smaller, and then every stack of the hand is, on every step: at the Bet level (2.3u), which holds 6.7em on the shortest line, so every stack of 15 characters and some of 16 (`$123,456,789.00` is 16.9u at the Amount level and 14.9u here; `MX$1,234,518.40` 15.2u; `1,234,518.40 CHF` 15.4u), or else at the 1.9u floor, which holds 8.1em (`MX$999,999,999.99`, 14.7u). At the Bet level a stack is 9.8px on the smallest ordinary table, and at the floor 8.1px: no smaller than the labels beside it. This is where the rule stops: a stack wider than the line at the floor (some 19 characters or more, or a currency code as long as a record cares to make it, since a record's currency is any text) is drawn at the floor and narrowed by the canvas to the width of its line, whole and on its plate, the one amount on the table that is ever squeezed.

## Type

**Barlow Semi Condensed** (OFL, bundled, no system fonts), weights 500, 600 and 700. Condensed so nine names fit at phone width.

| Level | Size | Weight | Used for |
| --- | --- | --- | --- |
| Card rank | 0.6 × card width, or 0.6 × the part of a hole card that shows | 700 | Cards |
| Amount | 2.6u | 700 | Stack, pot, stats values |
| Bet | 2.3u | 700 | Bet marker amount, equity, the to-act callout's values |
| Name | 2.4u | 500 | Player name, note text (line height 1.3) |
| Tag | 1.9u | 700, uppercase, tracking 0.04em | Action tags, run marks, the dealer button's `D`; without the tracking, the equity on its tab |
| Label | 1.9u | 600, uppercase, tracking 0.06em | Position, "POT", side pots, stats labels, the to-act callout's labels |

The sizes are `TYPE` in `layout.ts`. "Sizes" above says what each was and why none is smaller than 1.9u.

## Spacing

One scale, in `u`: **0.4** (padding of the equity's tab), **0.5** (gap between hole cards, drop of the tag below the plate), **0.7** (between a name and its position), **1** (inside padding of tags, gap between the rooms of a seat and of its bet marker), **1.1** (plate padding left and right), **1.5** (note padding top and bottom, margin from a seat's room to the canvas edge), **2.5** (note padding left and right).

Between parts there is more than the scale's steps, because each is drawn in the middle of a larger room: a plate is 0.75u inside its seat's room on each side, and a seat's footprint 0.65u inside it above and below, so two neighbouring plates are at least 1.9u apart where they were 0.4u, and a plate is 2.25u from the canvas edge.

## Colour

Tokens are named by role, in `packages/table/src/theme.ts`. Ratios are WCAG contrast; `theme.test.ts` holds each one at 4.5:1 or better.

| Role | Dark | Light |
| --- | --- | --- |
| Background | `#0E1311` | `#F3F0E8` |
| Felt | `#1D4D3D` | `#CFE4D6` |
| Plate (surface) | `#141A17` | `#FFFFFF` |
| Text | `#F4F0E7` | `#18201C` |
| Muted text | `#A7B2A9` | `#56615A` |
| Accent | `#F2B33D` | `#B4530A` |
| Text on accent | `#1A1408` | `#FFFFFF` |
| Danger (all-in) | `#C8372F` | `#C8372F` |
| Tag | `#2B3731` | `#E6E2D6` |
| Card face | `#FAF8F2` | `#FFFFFF` |
| Suits ♠ ♥ ♦ ♣ | `#15191A` `#C92A37` `#1F5FC4` `#177A3E` | same |

| Pairing | Dark | Light |
| --- | --- | --- |
| Text on plate | 15.5 | 16.6 |
| Muted on plate | 8.1 | 6.5 |
| Accent on plate (equity, on the stack line or on its tab; to-act border) | 9.5 | 5.0 |
| Text on accent (fresh tag, wins) | 9.8 | 5.0 |
| White on danger (all-in of the current step) | 5.2 | 5.2 |
| Text on tag (earlier tags, earlier all-in, run marks) | 10.9 | 12.9 |
| Muted on tag (earlier fold; the rank and suit of a folded player's shown card) | 5.7 | 5.0 |
| Text on plate, muted on plate (the to-act callout's values and labels) | 15.5, 8.1 | 16.6, 6.5 |
| Accent border of the to-act callout on felt, on background (not text) | 5.2, 10.1 | 3.8, 4.4 |
| Text on background (stats values) | 16.5 | 14.6 |
| Muted on background (stats labels) | 8.6 | 5.7 |
| Spade, heart, diamond, club on card face | 16.7, 5.1, 5.7, 5.1 | 17.7, 5.4, 6.0, 5.4 |
| Card face on felt (not text) | 9.1 | dark 1px card border, 12.5 on felt |
| Danger outline of an earlier all-in (not text) | 3.4 on plate, 2.4 on tag | 5.2 on plate, 4.0 on tag |

The dark theme's outline is under 3:1 against the tag fill. It is not the signal on its own: the tag says `ALL-IN` in text at 10.9:1 and the stack reads 0.

## Motion

Time is an input: the renderer draws whatever time it is given, so motion is the same on screen and in video.

The motion was made quick in issue #108 (the owner: "animation like ggpoker, snapy and elegant, folds are instant and actions as well"). It is built from this table's own parts and measured against nothing else. Four rules hold:

- **An action is a fact, not a journey.** Who acted and what they did is on screen as the step begins: the tag, the plate, the stack. What moves with it, a chip to the bet marker or a fold's cards, is over in **100ms**, which is this brief's "instant": long enough for the eye to see where a chip came from, and over before it can be watched. Nothing that a fold, a check, a call, a bet, a raise, an all-in or the blinds move takes longer.
- **Time goes to the cards and to the pot's end.** The deal, the board coming out, a hand turned face up, and the pot going to its winner are what a hand is watched for. They keep a move that can be followed, of 300 to 600ms, each shorter than it was.
- **One easing family, the cubic, and nothing past its mark.** What travels from one resting place to another (chips, the rows of a hand run twice) eases in and out; what arrives or leaves (a card dealt, a card folded) eases out. A card turns at a steady rate. No bounce, no overshoot, no spring: every move goes from its start to its end once and never past either (`motion.test.ts` holds this at every moment of every fixture).
- **Nothing moves without a reason.** Every move shows where something came from or where it went. Nothing pulses, glows or shakes to draw the eye: the one solid tag does that.

With the moves this short, **the hold sets the pace**: how long a step stands still before the next. It is set so that a hand can be followed at 1×, by what there is to read on each kind of step.

| Step | What moves | Tween | Easing | Hold | Step in all | Before (tween + hold) |
| --- | --- | --- | --- | --- | --- | --- |
| Deal | Hole cards slide out from the centre, one seat after another from the seat after the button. Each pair takes 200ms; the seats start over the first 300ms | 500ms | Out | 300ms: the hero's two cards to find, and they stay | 0.8 s | 700 + 500ms |
| Blinds and antes | Chips go from the stacks to the bet markers, an ante to the pot, all at once | 100ms | In and out | 600ms: several tags and the first pot, the same at the start of every hand | 0.7 s | 500 + 700ms |
| Fold | The cards fade as they go a fifth of the way to the centre (before: three fifths of the way). The tag and the muted plate are there from the start | 100ms | Out | 500ms: one word to read, the pot doesn't change, and the plate stays muted | 0.6 s | 350 + 750ms |
| Check, call, bet, raise, all-in | A chip goes from the stack to the bet marker; a bet nobody could call goes back to its stack. The tag is there from the start, the stack changes as the chip leaves and the bet and the pot as it lands | 100ms | In and out | 1500ms: the tag, the amount and the pot | 1.6 s | 350 + 750ms |
| Fold that shows | A player folds and shows on the fold (see Hole cards): the cards turn face up and turn muted, and stay. The one action that turns cards over, so it has a turn that can be seen | 300ms | Steady turn | 700ms, unchanged: the cards stay on the seat to the end of the hand | 1 s | 350 + 750ms |
| Street | Bets go to the pot in the first 240ms; then the board cards drop in, 180ms each and 90ms apart, the first from 240ms. A flop is down at 600ms, a turn or a river card at 420ms | 600ms | In and out for the chips, out for the cards | 700ms: up to three new cards | 1.3 s | 900 + 800ms |
| Showdown | Hole cards turn face up; mucked cards leave, three fifths of the way to the centre. With bets still out, they go to the pot in the first 160ms and the hands turn in the 240ms after; with none, the hands turn over the whole tween. When everyone is all in, the hands turn before the board runs out, and a mucked hand leaves in a second showdown step after it. On the showdown that ends a GGPoker hand, the cards of a player who had folded and shows slide back from the centre, face up and muted, as the hands turn | 400ms | Steady turn; out for cards that leave or come back | 1100ms: two cards a hand, against the board, and the equity | 1.5 s | 600 + 1200ms |
| Award | The pot goes to each winner's stack. With bets still out, they go to the pot in the first 175ms and the pot leaves at 225ms; with none, the pot travels the whole tween. In a GGPoker hand with no showdown at its end, the cards of a player who had folded and shows slide back from the centre, face up and muted, over the whole tween | 500ms | In and out | 1500ms: who won and how much, and the last picture of a video | 2 s | 900 + 1800ms |

The figures are `DURATIONS` in `timeline.ts`, by the names `deal`, `posts`, `fold`, `action`, `show`, `street`, `showdown` and `award`; `motion.test.ts` reads this table and fails when the two differ. A step's times follow from the record alone (`timingAt`): an action step is a `fold` when its action is one, and a `show` when the record shows a hand on it, whichever way up the cards are drawn (with "Show all cards" on, the cards of a fold that shows were face up already and leave over the same 300ms), so that the clock is the same in both views of the hole cards. The last step of a GGPoker hand that stops in the betting is a `show` too, when a folded player's shown cards come back on it (see Hole cards).

A hand run twice has the same kinds of step, with these differences:

| Step | What moves | Tween | Hold |
| --- | --- | --- | --- |
| Showdown, all in | As the hands turn, the empty slots after the shared cards part into two rows (ease in and out, over the whole tween) and the run marks fade in | 400ms | 1100ms |
| Award, first run | The first run's share of the pot goes to its winners; the pot tag drops to what is left | 500ms | 1500ms |
| Street, second run | The second run's cards drop into the lower row, one street a step, at the same moments of the tween as the first run's (the first card from 240ms) | 600ms | 700ms |
| Award, second run | The rest of the pot goes to the second run's winners | 500ms | 1500ms |

**The pace.** An ordinary six-handed hand that goes to the river (`typicalHand` in `packages/table/test/hands.ts`: four folds, eleven other actions, three streets, a showdown, 22 steps) plays in **28.9 s** at 1×, where it took 20.1 s after #108. Of that, 4.8 s is motion and 24.1 s is the table standing still to be read. A fold holds less than a bet because there is less to read: no amount, the pot as it was, and a plate that stays muted and keeps its tag. So the folds around the table before the flop go by at 0.6 s each, and the bets that make the hand keep 1.6 s. Issue #143 lengthens the betting hold because the owner found “1x is just too fast that other controls are basically useless”; the moves and folds are unchanged.

**The speeds.** The speed divides the moves and the holds alike (a note's reading time apart, below), so 0.5× is for watching the motion and 4× for getting through a hand:

| At | An action's move | A fold in all | A betting action in all | A street in all | The ordinary hand |
| --- | --- | --- | --- | --- | --- |
| 0.5× | 200ms | 1.2 s | 3.2 s | 2.6 s | 57.8 s |
| 1× | 100ms | 0.6 s | 1.6 s | 1.3 s | 28.9 s |
| 2× | 50ms | 0.3 s | 0.8 s | 0.65 s | 14.45 s |
| 4× | 25ms | 0.15 s | 0.4 s | 0.33 s | 7.23 s |

A tag is on screen from the start of its step, so its whole step is the least it is seen for: at 4× **150ms** for a fold's and 400ms for a betting action's and 250ms for a fold that shows. That is the case of an action that ends its street, whose tag the next street clears; any other tag stays, quiet, until the street ends. 150ms is nine frames of a 60Hz screen and four or five of a 30 fps video, enough to see that the seat acted and went quiet, and a fold leaves the muted plate behind it. At 4× nobody reads each tag; that is what 1× and 2× are for.

**A step taken by hand** shows the same thing as before, and sooner. A step forward (the button, the right arrow key, a new action in the editor) plays the move into the next step at the page's speed and stops: 100ms for a fold, a betting action or the blinds, which is there as the key goes down, and at most 600ms, for a street, where it was up to 900ms. It never waits: a second press goes on to the next step's move from wherever the first had got to. A step back, the scrubber, a jump to a street and a row of the log go straight to the settled step, as before. Whether a step forward should also land settled, with no move, is the owner's to say; the move is kept because it is what shows how the step came about (the bets going in before the flop comes), and it is now short.

**The to-act bar's hand-off** (issue #166). The bar marks the player whose turn it is, so on Play it waits for that turn. Through a check's, a call's, a bet's, a raise's or an all-in's move and hold the bar stays on the player who acted, and it moves to the next player to act **500ms** at 1× before the hold ends, scaled with the speed like the hold: 1 s into the 1.5 s hold at 1×, 0.25 s before the end of the 0.75 s hold at 2×, and so 0.5 s, 0.25 s or 0.125 s before that player's action starts (`HAND_OFF` and `handOffAt` in `timeline.ts`). Where a note holds the step longer, the bar still moves that long before the hold ends, in real time, so it stays on the player who acted while the note is read. Before, the bar moved as the action's chip landed, 0.1 s in, so for the whole hold the next player looked about to act and the next action read as made at once. A fold's hold is short and there is nothing to wait for: the bar moves as the fold lands, as before, and so it does on every step that isn't a betting action. The rule is Play's only. A step taken by hand, a jump and Play started from a settled step land with the bar on the next player to act, since there is no hold to wait through; a pause keeps the bar where it is, and Play goes on from there. Once the bar has moved on in a step it stays on the next player until the clock moves on or is put somewhere, even when the speed changes: in a hold a note makes longer the hand-off falls later at a higher speed, and the bar mustn't go back to the player who acted. Under reduced motion the step stands settled with the bar on the player who acted until its hold ends, when the next step appears; when Play ends, on the last step, the bar is on that step's own player to act, as after a step taken by hand. The page's label, the callout's figures in it and the players table's accent name the player the bar is on, before and after the hand-off; the pot and the stacks there are the step's, settled. A step settled, as the pins, the canvas's label and every still are drawn, has the bar on its own player to act, as before: the caller asks for the hand-off by passing `played` (the speed, and whether motion is reduced) to `sceneAt`, and nothing else in the scene depends on it. The page and the editor's preview pass it while Play has carried the clock into the step's hold (`usePlayback`), and a video always, at its speed. The to-act callout goes with the bar.

**In a video** the same clock runs, so a video of the ordinary hand at 1× is 28.9 s and 867 frames where it was 20.1 s and 603. A video is watched with no step button, which is why the holds are set by what there is to read and not shorter: the page and a video keep one rule, and the export's own speed (0.5× to 4×) is the viewer's way to another pace.

**Reduced motion** (`prefers-reduced-motion`). The caller draws only settled times, so nothing moves. On the page Play shows each step settled from the moment its move would have begun, for as long as the step takes with motion (its move and its hold over the speed, or its move and the note's reading time when that is longer): a hand plays as stills at the pace it has with motion, and Play ends as its last step appears, 26.9 s into the ordinary hand at 1×. Before, every step stood for 1 s over the speed whatever its kind, which was close to the pace of the old motion and would now be faster than the new (21 s to the last step of the same hand). A step taken by hand lands settled, and Play on the last step starts again on the deal, settled. The rows of a hand run twice are parted, or not, on a settled step; nothing moves between. The dev route goes from one settled step to the next once a second.

**Sound** hangs on these moments: every sound starts when its move starts (see "Sound" below). A step's `start` is the moment its action is announced: the tag is up and the chip has left the stack. Inside the longer steps each tween has its own two moments, `start + begin × (settled − start)` and the same with `finish`: a seat's cards leaving for it in the deal, each board card dropping, the pot leaving for a stack.

A step with a note stands still for at least the note's **reading time**: 1 s and 50 ms a character (20 characters a second, an ordinary reading pace), no less than 2 s and no more than 15 s, in tenths of a second (`readingTime` in `timeline.ts`). Characters here are Unicode code points, not characters as a reader sees them; the editor's 280 and the paging count characters as a reader sees them. So a joined emoji is given more time than it takes to read: a family of three is five code points, and a note of 20 families holds 6 s where by its characters it would hold 2 s, and one of 56 families 15 s where it would hold 3.8 s; only a note long enough to reach 15 s either way, such as 280 families, holds the same. A Thai letter with its marks is also one character and several code points, but a Thai mark is a vowel or a tone, which a reader reads as a Latin reader reads a letter, so for Thai code points are arguably the fairer count: counting characters would take 2.6 s from a note of 95 Thai characters (147 code points, 8.4 s to 5.8 s) and 9 s from 100 letters with two marks each (15 s to 6 s). (That is from how the script works, not checked with a reader of Thai.) Counting characters would change the hold of every saved hand with such a note, so whether to, and whether only for joined emoji, is the owner's decision, not changed here (issue #93). The replay's speed doesn't shorten it: speed is for getting through the hand, and a note is no quicker to read at 4×. So at a speed the hold of a step lasts its own hold divided by the speed, or the reading time if that is longer (`holdLength`), and the moves still play at the speed. Times on the timeline stay in ms at normal speed; `timelineTimeAt` and `realTimeAt` turn real time at a speed into timeline time and back, and both the page's clock and every frame of a video go through them, so the two are the same replay. A 32-character note holds its step 2.6 s at any speed, where a betting action holds 1.5 s at 1× and 0.375 s at 4×. A note shown a page at a time (see Long content) shares its reading time among its pages by their characters, but every page has at least 1 s of it (`READING.page`), taken from the other pages in proportion to their shares; when there isn't 1 s for each, every page has the same share. A last page of a word or two, which by its characters would be on screen for a fraction of a second, is so on screen for a second, and in a video for 30 frames at 30 fps. This only moves where the pages turn: the step holds for as long as before, and a hand without notes, or with notes that fit one page, plays exactly as before (issue #63). Time goes to a note only where it can be read: a note of only white space has no reading time, and where notes aren't drawn at all, as in a video made with Notes off, the hand plays from `withoutNotes(timeline)`, at the length it has without its notes. The page, `/embed/` and the editor's preview always draw the note of the step on screen, so they always hold it.

Numbers change when chips leave their source or land at their target, never in between. Under reduced motion, while a step with a note waits for it to be read, its time runs through the step's hold, where nothing moves, so a long note still turns its pages, each for its share and at least 1 s of the reading time; only the tweens are dropped.

## Sound

Added for issue #109 (the owner asked on 29 November whether actions can have sounds). The table makes a sound where it moves: each sound belongs to one move of the motion above, and starts when that move starts. Sound is a layer over the picture and changes nothing in it: every frame, every settled step, the pins in `settled.pins.json` and every video are what they were without it.

Four rules hold:

- **The project's own sounds.** Every sound is synthesised in the browser with the Web Audio API, from noise and sine waves, by the recipes below (`apps/web/src/replayer/sound/voices.ts`). The repo holds no audio file, and none may be added without a note of how it was made. Nothing is taken from another product, a poker client or a sound library.
- **Quiet and dry, like the table's look.** Short sounds with a fast attack and an exponential decay, no reverb, no echo, no tone that rings on, nothing longer than a third of a second. The loudest, an all-in, peaks at −16 dBFS; most sit 4 to 10 dB under that. There is no music, no voice, and no sound for the page's own buttons.
- **One sound a move, and fewer where moves are many.** An action has one sound. Cards have one each as they go out. A showdown and an award have one for the whole step, however many hands turn or stacks are paid. Two of the same sound at the same moment are one.
- **A sound starts with its move, never on its own.** Each sound's start is a moment on the timeline (ms at 1×), so its place in real time comes from `realTimeAt` at the replay's speed, as every frame's does. A sound's own length and pitch are the same at every speed: only when it starts follows the speed.

### What makes a sound

The sounds are named in `SOUNDS` and the moments come from `soundCues(timeline)` in `packages/table/src/sounds.ts`, which reads only the frames and their tweens.

| Step | Sound | Starts at | How many |
| --- | --- | --- | --- |
| Deal | `card` | each seat's `dealHole` move begins | one a seat: 2 to 9, over the deal's first 300ms |
| Blinds and antes | `chip` | the step's start | one, for all the posts |
| Fold (also a fold that shows) | `fold` | the step's start | one |
| Check | `check` | the step's start | one |
| Call, bet | `chip` | the step's start | one |
| Raise | `raise` | the step's start | one |
| All-in (a bet, raise or call that puts the player all in) | `allIn` | the step's start | one, in place of the action's own |
| Street | `card` | each `dealBoard` move begins: 240ms, then 90ms apart | one a card: three for a flop, one for a turn or a river; the bets going to the pot first are silent |
| Showdown | `turn` | the moment the hands turn: once the bets still out are in the pot (40% into the step), or at the start | one, on the step where the record shows a hand, whichever way up the cards are drawn (as a step's times go by the record, so "Show all cards" changes no sound); a showdown that only mucks, such as the second one of an all-in hand, is silent |
| Award | `award` | the first move of the pot to a winner's stack | one, however many winners |

A hand run twice has the same sounds: the second run's cards are `card`s, and each run's award is an `award`. The board parting into two rows is silent.

### The sounds

Levels are the peak of each sound alone, in dBFS, rendered offline from the recipe at 48 kHz. The length is the most it lasts: from its start until it is under −60 dBFS for good. The browser test in `apps/web/e2e/sound.spec.ts` renders each, and checks its peak within 1.5 dB of this table and that it is silent by its length (the recipes end sooner: a `card` is under −60 dBFS after 26ms, an `award` after 277ms). The page plays them through one master gain at these levels; there is no volume control: the device's volume is that.

| Sound | What it is like | How it is made | Silent by | Peak |
| --- | --- | --- | --- | --- |
| `card` | A card landing on felt: a short dry snap | White noise through a band-pass at 2.4 kHz (Q 0.9), 2ms attack, exponential decay | 45ms | −24 dB |
| `turn` | A card turned over: a flick and its landing | Two high-passed (3 kHz) noise snaps of 20ms, 40ms apart, the second softer | 65ms | −24 dB |
| `fold` | Cards slid away: a soft swish that falls | Noise through a low-pass falling from 1.8 kHz to 400 Hz, 15ms attack | 120ms | −27 dB |
| `check` | Two knuckle taps on the table | Two thuds 90ms apart, each a sine falling from 150 to 90 Hz over 50ms with a 30ms low-passed (800 Hz) noise touch, the second softer | 140ms | −20 dB |
| `chip` | One clay chip set on another: a click | Two sine partials, 3.1 kHz and 5.3 kHz, decaying over 35ms and 20ms, over a 6ms high-passed noise click | 45ms | −20 dB |
| `raise` | Two chips, one after the other | The `chip` recipe twice, 55ms apart, the second 6% higher | 100ms | −19 dB |
| `allIn` | A stack pushed forward | Five chip clicks over 140ms at fixed pitches, each softer, over a sine thud at 110 Hz decaying over 120ms | 220ms | −16 dB |
| `award` | The pot raked in | Six chip clicks over 255ms at fixed pitches with falling level, over a soft low-passed (600 Hz) noise slide | 320ms | −18 dB |

The noise comes from a fixed seed, so a sound is the same every time it is made: two renders differ by less than −120 dBFS, the last bits of the browser's own arithmetic.

### When they play

- **Playing.** A sound is given to the audio on the first frame the page draws at or after its moment, so it is never more than one frame (about 17ms at 60 Hz) behind the picture, and with it. Every cue sounds, one each, even when several fall in one frame: the first of them plays at once and each other as far after it as their moments are apart in real time at the replay's speed (`voicesOf` in `apps/web/src/replayer/use-playback.ts`), so the frame's cues are all equally late and keep their spacing. At 4× the deal's cards come 12.5ms apart for six seats and 8⅓ms apart for nine (one card a seat; 50ms and 33⅓ms at 1×), two or so to a frame, and run together into one short riffle of one card a seat; the flop's three come 23ms apart. A note's reading time holds the step, and the sounds after it wait with the picture.
- **A step forward** (the button, the right arrow key, also on the scrubber, a new action in the editor) plays that step's sounds once, as its move plays; a second press goes on to the next step's sounds from wherever the first had got to, and what the first had left unplayed is dropped with its move: the parts of its sounds that have not started yet are stopped (below).
- **Silent**: a step back, the scrubber dragged or clicked, a jump to a street, a row of the log, Pause, loading a hand, picking another hand, switching units, names or "Show all cards", an edit in the editor that is not a new action. Turning sound on plays nothing until the next move; nothing that was missed is played late.
- **Stopping.** A sound can have parts that start after it does: a check's second knock 90ms in, a raise's second chip 55ms in, an all-in's clicks up to 140ms in, an award's raked chips up to 255ms in, and the later cues of a frame by their spacing. When the clock is paused, put somewhere else (the silent moves above) or sent on by a second step forward, every part that has not started yet is stopped (`hush` in `apps/web/src/replayer/sound/player.ts`), and what is already sounding ends on its own, within its length. A move that finishes, a step forward reaching its step or Play reaching the end, stops nothing: its last sounds ring out. When the replay leaves the page (the visitor goes elsewhere, picks another hand or goes back to the paste box), the audio context is closed and every sound stops.
- **Reduced motion** gets sound as everyone else does: it is not motion. A step appears settled, all at once, and its sounds play as it appears, all at once and one of each (the flop is one `card`).
- **Video**: the MP4 export has no audio track; the sound is the page's alone (a track of its own would be a new issue).

## Components and their states

A canvas has no hover or focus, so the states are game states.

- **Seat plate**: default; to act (accent border 0.4u and an accent bar down the left edge; the equity's tab, where the hand has one, keeps its hairline border); folded (all text muted, no cards, except the shown cards of a player who folded and showed, which are drawn muted over a plate that keeps a quiet `FOLD` tag: see Hole cards); winner (accent border).
- **Action tag**: one tag has a solid colour, the action of the current step: accent fill, or danger fill with white text when the action is an all-in. Earlier in the street a tag has the tag fill (muted text for a fold; a folded seat whose shown cards are on the table keeps that fold tag on every later step where it has no other, see Hole cards). An earlier all-in has the tag fill with a danger outline of 0.3u and is kept on later streets, so a player who shoved two actions ago never looks like the one who just did. Wins with the amount is accent fill. Tags clear when the next street is dealt. In a hand run twice a Wins tag has its run mark joined to its left edge, and the tags stay while the second run is dealt: the first run's winner is still marked when the second run's is.
- **Run mark** (a hand run twice): a square of 2.6u in the tag fill with `1` or `2` in the text colour, tag level. One starts each row of the board once the rows have parted; the same mark, `1`, `2` or `1+2` (as wide as its text and 0.6u of padding each side), starts a Wins tag. It is never a solid colour: it names a run, not an action.
- **Card**: face up (rank over suit, in the suit's colour); face up and muted (the shown card of a player who has folded: rank over suit in the muted ink on the tag surface, with the card's border and shadow; see Hole cards); face down (blue back with an inner frame); empty board slot (outline). In a hand run twice the slots of both rows are outlined until their cards land.
- **Chip**: one flat disc with six edge marks. Used in the bet marker, in the pot tag and in flight.
- **Bet marker**: chip and amount on a tag.
- **Pot tag**: "POT" label and the total, including bets on the table. A second line lists main and side pots when there are several; they always add up to the total, also while chips are moving. On the last step of a hand whose winner is not recorded, the second line says so instead.
- **Dealer button**: light disc with a "D", on the plate corner nearest the felt, 0.75u in from the plate's side so that it stays inside the seat's room. Along the top of the table that corner is on the edge the action tag hangs from. There the tag, which is otherwise centred under its plate, moves aside as far as it must to keep 0.3u clear of the button, when it then still lies in the seat's room: a tag of up to 16.85u. A wider one can't clear the button (a win on both runs in big blinds, `1+2 WINS 200.8 BB`, is 18u; `1+2 WINS $123.45` 17.1u): it stays centred under its plate, where every other tag hangs, so the amount stays whole, and it takes the button's place: **the button is not drawn on that step** (issue #117). Up to 19.7u such a tag would cover only a part of the disc and of its `D`, and a sliver of a button reads as a drawing fault; drawing the button whole would cut the amount, as it did before the parts were made smaller, or push the tag out of its seat's room. The dealer is still named on that step by the plate's position, `BTN` (`SB` heads-up, where the dealer is the small blind), and the button is back on the next step whose tag clears it. A tag wider than the seat's whole room of 20u (a seven-figure win on both runs, `1+2 WINS $5,343,841.60`, is 22.3u) is centred too and reaches past the room by the same on each side, 1.15u here, as it did before the parts were made smaller; moving it aside for the button would only push it further out on the other side. That goes for any seat's tag, and in a currency written with a long mark it takes no seven figures: a win on both runs of `1+2 WINS 407.60 CHF` is 20.1u. Such a tag touches nothing else that is drawn (`drawn.test.ts` checks each one against every other part); giving it a place of its own is not this issue's. Before, a tag wider than 16.2u reached the button, which was drawn over the tag's end.
- **Stats strip** (overlay): label over value in a row above the table, six to a row when wide and four otherwise.
- **To-act callout** (issue #144): the figures of the player whose turn it is, beside that player's seat. See "To-act callout" below.
- **Equity** (overlay): a percentage in the accent colour. It is on the right of the stack line, to one decimal, or to a whole percent on every step of a hand in which some stack leaves no room for the decimal; in a hand in which some stack leaves no room for a whole percent either, it is on a tab behind the plate's top edge, beside the hole cards, on every plate and step (see "Sizes": one form of equity for a hand, and where the stack line stops). The caller passes the hand's form with every scene (`plates`, from `plateForm` for the hand's timeline and units); left out, each scene's own stacks decide and no plate writes a decimal. The caller gives the equity for the hands that are face up; a plate whose hand is face down has none, and so no tab. A step's equity is the step's from the moment it starts, while the hands that step turns over (a showdown, a fold that shows) are still face down and then turning, so the caller passes it through `equityInSight` with the timeline and the scene it draws: no plate shows an equity, on its tab or beside the stack, until every hand that step turns face up in this view (`faceUpFrom`, the cards a folded player shows among them) is face up, and every hand the equity is for is face up or was seen on an earlier step and has since left the table, and then every plate shows its own at once. Otherwise the numbers would tell what the cards don't show yet, the hero's new number as much as the hand being turned. A hand mucked at the showdown after it was seen (every known hand is, with "Show all cards") tells nothing new as it goes, so the hero's number stays on the showdown and the award. The page and the video both do this, and the page's table of players asks the same rule (`handsInSight`, which `equityInSight` is built on) for its equity column, so the two show a step's equity from the same moment, and asks `handsTurning` (the hands the step turns face up that aren't face up yet, the same rule's other half) which of its cells wait empty; it changes nothing on a settled step, where a step's equity is drawn whole.
- **Note bubble** (overlay): plate surface with an accent bar on its left, in the band under the table. One page of up to three lines; a longer note turns its pages, with an ellipsis where a page is cut and where the next one carries on.

## To-act callout

Issue #144, the first half of the owner's stats mode. The brief was posted on the issue before it was built; this is what was built.

**Purpose.** At a decision point the viewer asks what the player to act is looking at. The callout answers on the table, beside the seat with the to-act bar, so the price of the decision (to call, pot odds) can be read against the depth (effective stack, SPR) without looking away from the table.

**What it holds.** The page's Stats box (as it was until issue #145 put the callout in its place) without "To act" (its place says who) and without "Pot" (the pot tag says it), from the engine's `stats()` for the step (`turnStats` in `turn.ts`, worked out once for the hand), written as the page writes them (`turnCells`): amounts with `formatAmount` in the units the table is drawn in, SPR with `formatRatio`, pot odds and bet size as percentages.

- The first row, the depth: `EFFECTIVE`, `SPR`.
- The second row, only when the player faces a bet: `TO CALL`, `POT ODDS`, `BET SIZE`.
- A figure that doesn't apply is left out, not written `–`: no SPR before it can be known, no bet size when the only bet faced is a forced blind. The cells of a row close up to the left. M stays in the page's table of players.

**Form.** A small plate: the plate surface, a hairline border in the accent colour (the to-act colour, which ties it to the lit plate), 0.5u corners and the hard 0.3u shadow every plate has. Its cells are label over value: the label at the Label level in the muted colour, the value at the Bet level in the text colour, smaller than a stack so that the stacks stay the loudest numbers at the seat. A **pointer**, a triangle on the side towards the seat's plate, points at the plate's middle as near as that side allows: on a crowded table the callout can stand a few units off its seat, and the pointer says whose it is. Its fill runs over the box's border along its base, so the two read as one shape.

**Two arrangements.** Wide: three columns, `EFFECTIVE` and `TO CALL` in the first, `SPR` and `POT ODDS` in the second, `BET SIZE` in the third. Narrow: two columns, the same, with `BET SIZE` alone on a third row. `TO CALL` is under `EFFECTIVE` in both, so the two amounts share a column. A seat takes the wide one wherever it has room for it, else the narrow one.

**Columns are the hand's.** Each column is as wide as the widest label or value it holds on any step of the hand, in the units drawn, from the font's advances at weight 700 (`metrics.ts`), which the labels at 600 and the canvas's kerning only make narrower. So a callout keeps its grid for the whole hand, no value is ever narrowed, and the room the layout keeps for it is the hand's too (`calloutGrid` in `render.ts`). Only the columns a step uses are drawn, so a step with only the depth row is two columns wide.

**Where.** Each seat's room is found by the layout (`calloutRoom` in `layout.ts`): of the spots towards the centre of the table from the seat, inside the table's area (not the bands), touching no other part's room, at most 6u from the seat's room and level with the seat or over it by at least 4u (never off a corner, where it would read as a neighbour's), the nearest. Nearest counts the gap between the two rooms, and up to 4u more for a spot beside the seat than for one straight towards the centre. The spots are tried a unit apart; the wide arrangement is taken wherever it has a spot. Where any seat has none at a unit, the unit shrinks 3% at a time, as for every other room. In its room the callout stands at the end nearest the seat's plate, with 0.4u of air round it and room for its pointer.

**When.** On a step where some seat is to act, beside that seat; nowhere between streets, at the showdown or on the award. It goes with the to-act bar (`turnAt`): while a step's move runs the bar is still on the seat it was on, and so are the callout and its figures; once the step has settled, its chips landed, the bar and the callout move to the next seat together with the step's figures. On Play a betting action's hold keeps both on the player who acted, with the figures they acted on, until the hand-off 500ms at 1× before the hold ends, and then both move together (issue #166; see "The to-act bar's hand-off" under Motion). It never fades or slides.

**Asked for by the caller.** `render` draws it when its options have `turn`, what `turnStats(timeline)` gives for the hand, passed with every scene as `plates` is. The replay page passes it while its Stats button is on (issue #145; [the replayer's brief](replayer.md), "Stats mode on the board"), the video passes it on every frame while its Stats switch is on (issue #160), and `/dev/table` while its switch is on; the editor's preview doesn't pass it.

**One layout, on or off** (issue #161). The rooms don't depend on `turn`. The layout keeps them from the hand's own figures, which `buildTimeline` works out with `turnStats` and puts with the hand's amounts (`HandAmounts.turn`), so every scene of a hand carries them and `layoutFor` gives the same unit, felt, seats, bets, board and callout rooms with `turn` and without it (`turn.test.ts`, for 2 to 9 seats in every shape, and `drawn.test.ts` for every hand it draws). Turning Stats on or off draws or hides the callout and moves nothing else, and the editor's preview, which never draws it, is laid out as the replay is. The owner chose this (issue #161): the table as #144 drew it with Stats on, with the player's plates smaller against a bigger felt, at all times, rather than a table that changes size under the viewer. The callout's own columns come from the same figures, so the callout drawn is always the one its room was kept for. The settled pins don't cover the figures (`settled.test.ts` leaves `HandAmounts.turn` out of its digests; `turn.test.ts` checks them against the engine's `stats()`), and no settled step changed.

Its sizes, in `u` (`SIZE.callout…` and `ROOM.callout…` in `layout.ts`):

| Part | Size |
| --- | --- |
| Padding, left and right; top and bottom | 0.9u; 0.7u |
| Between columns; between rows | 1.1u; 0.6u |
| From a label's middle to its value's | 2.2u |
| A row | 4.3u |
| The callout, one row; two rows; three (narrow) | 5.7u; 10.6u; 15.5u tall |
| The callout in an ordinary hand, wide; narrow | 29.4u; 20.7u wide, where the labels set the widths (in dollars, in chips and in big blinds alike); 30.6u and 21.8u in francs, whose amounts are wider (`200.80 CHF`) |
| Pointer | stands out 1u, 1.8u at its base |
| Air round it in its room | 0.4u |
| Its room | the callout, its pointer's 1u both ways, and the air: 31.2 × 12.4u wide and 22.5 × 17.3u narrow in an ordinary hand |
| The most its room is from the seat's | 6u |
| How much of the seat's room it lies beside or over, at least | 4u |

**What it costs in size.** A table with few seats has room for the callout as it is; a crowded one is drawn smaller, and since issue #161 it always is, Stats on or off. Measured on the crowded hand of `drawn.test.ts` (a bet at every seat), the unit as it was with Stats off before issue #161, and as it is now:

| Shape | 2 seats | 6 seats | 8 seats | 9 seats |
| --- | --- | --- | --- | --- |
| 16:9, 1920 × 1080 | 14.6 → 14.6px | 14.6 → 13.7px | 14.6 → 11.4px | 14.6 → 10.8px |
| 1:1, 1080 × 1080 | 14.6 → 14.6px | 12.5 → 10.4px | 9.5 → 8.7px | 9.2 → 9px |
| The page at 360 × 479 | 5.5 → 5.3px | 4.7 → 4.1px | 4.1 → 3.5px | 4.3 → 3.5px |
| The page on a desktop, 1040 × 648 | 8.8 → 8.8px | 8.8 → 8px | 8.8 → 6.5px | 8.5 → 6.5px |

So on a phone a crowded table is under the floor in "Sizes": at 3.5px, labels are 6.7px and names 8.4px. That is the price of a room the size of a seat's beside every seat. Issue #144's PR left it to the owner, who chose one layout over a table that changes size (issue #161).

## Dev route

`/dev/table`, development builds only. One column: a toolbar of native controls (fixture, shape, theme, amounts, hole cards: when shown or every known hand, anonymize, overlay, stats on the table: the to-act callout, `?turn=true` to open with it on), the canvas, then step back, play and step forward with the scrubber under them. It uses the UI kit's tokens and button. At 390px the toolbar wraps and the canvas keeps its shape at full width; at 768px and 1440px the page is centred with a maximum width of 1200px.

## Access

- The canvas has `role="img"` and a label that names the step, the player who acted and the pot, and says when the winner is not recorded. On a step of a hand run twice that belongs to one run (its cards, its award) the label names the run. The replayer page will carry the numbers in the DOM.
- Dev route controls are native, labelled, reachable by Tab with a visible focus outline, and 44px tall.
- Arrow keys on the scrubber move one step.
