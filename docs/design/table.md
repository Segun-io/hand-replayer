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

Everything is sized in one unit, `u`. It starts at `min(width / 66, height / (60 + bands))`, the largest size at which the table's height or two facing seats with their bets fill the canvas, and shrinks 3% at a time until no part touches another. The same rules lay out every shape, so the live player can be any size.

- **Seats** sit on a stadium-shaped ring. The hero is at the bottom centre and the other occupied seats follow clockwise by seat number, spaced evenly along the ring. Empty chairs are not drawn. A seat that would sit beside the board slides along the ring until its bet has room.
- **A seat** is a plate of 20 × 7.5u. Two hole cards (6 × 8.4u) stand behind its top edge with their rank and suit in the part that shows, the action tag hangs on its bottom edge, and the dealer button sits on the plate corner nearest the felt.
- **Bet marker** (chip and amount tag): just inside the seat, towards the middle of the table.
- **Centre block**: the pot tag, then the board row of five slots (cards 7.2 × 10u). Empty slots show as outlines. With side pots, a second line in the pot tag lists them.
- **Room for amounts**: the layout keeps 12u for a bet marker and 26u for the pot tag, which fit a bet of six characters (`49,600`) and two pots of six characters. When a hand has a wider bet or pot line at any step, in the units being drawn, the room grows by the extra width and the unit shrinks if it must. The widths come from the font's figures (no digit is wider than 0.55em), so the layout needs no canvas. The whole hand is measured once, so the table does not move when a large bet appears.
- **Bands**: a stats strip above the table (6.4u a row) and a note band below it (14u). Each is reserved for the whole hand when the caller passes stats or the hand has notes, so the table never jumps between steps.

| Shape | Size | `u` with 6 seats, no bands | `u` with 9 seats, no bands | Table |
| --- | --- | --- | --- | --- |
| 16:9 | 1920 × 1080 | 17.5px | 17px | Landscape racetrack, seats along top and bottom |
| 9:16 | 1080 × 1920 | 15.4px | 12.9px | Upright racetrack, at most 1.85 times as tall as wide, centred |
| 1:1 | 1080 × 1080 | 13.7px | 10.4px | Near circle |
| Phone live player | 390 wide | 5.6px | 4.6px | Same as 9:16; with 9 seats names are 11.6px and stacks 13.9px |

States:

- **Empty hand** (no actions yet): seats with full stacks, five empty slots, no pot tag.
- **Unfinished hand** (the editor's case): the scene stops at the last action, with no showdown or award.
- **Winner not recorded**: the hand is over, but the record doesn't say who won a pot and the known cards can't settle it (the editor's usual record: the hero's cards and the betting). The scene stops at the showdown with the pot still in the middle, and the pot tag's second line reads `WINNER NOT RECORDED` in place of the side pots. No pot moves and no seat is marked as the winner. The table never compares a hand it knows with one it doesn't.
- **Long content**: names are cut with an ellipsis to fit the plate. Amounts are never cut or squeezed: a seven-figure bet (`6,295,000`) or an eight-figure pot gets its room from the layout. A note wraps to three lines; a word wider than a line, such as a link, starts a line and is broken where the line ends, so the bubble is never wider than the canvas. A note longer than three lines is shown a page of three lines at a time (`pageText`). A page that doesn't hold the rest ends with an ellipsis after the last whole word that fits beside it, and the next page starts with one and carries on from the next word; only a word wider than a line by itself is cut inside it, where its line ends. A word that fits a line by itself but not beside the ellipsis, when it would start a page's last line, isn't cut either: that page ends a line earlier and the word starts the next page. When no line of the page can take the ellipsis without cutting such a word (several of them in a row, or a page of one line), the page keeps the lines it has and ends without an ellipsis, and the next page starts with the word and no ellipsis either. Such a page is left without a mark on purpose (issue #93): every mark there is room for costs more than it gives. An ellipsis there cuts a word that fits a line, which the rule above exists to avoid; an ellipsis on a line of its own takes a line of text from the page, and from a one-line page all of it; a page count or an arrow is a new thing on the bubble for a case that takes three words in a row that each nearly fill a line. The page still turns while the step stands still, and the replay's log has the whole note. Text is broken and cut only between characters as a reader sees them (grapheme clusters, `graphemes` in `text.ts`), so a Thai letter with its marks, an emoji joined from several, such as a family, or a flag is never split across lines or cut at an ellipsis. Where `Intl.Segmenter` doesn't exist (Chromium before 87, Safari before 14.1, Firefox before 125) it falls back to code points, which keeps a single emoji whole but can split a joined one. Nothing is cut to make room for an ellipsis while the rest fits, so an ellipsis always stands for text on a later page. A note that fits three lines is drawn exactly as before. The pages turn while the step stands still, each held for its share of the note's characters but at least 1 s of the note's reading time (see Motion), so a still step shows the first page, and the replay's log has the whole note. A note of only white space is not drawn and takes no time.
- **Loading and error** don't exist in a pure draw function. Callers wait for the font before the first draw; the dev route does.

## Type

**Barlow Semi Condensed** (OFL, bundled, no system fonts), weights 500, 600 and 700. Condensed so nine names fit at phone width.

| Level | Size | Weight | Used for |
| --- | --- | --- | --- |
| Card rank | 0.6 × card width | 700 | Cards |
| Amount | 3u | 700 | Stack, pot, stats values |
| Bet | 2.5u | 700 | Bet marker amount, equity |
| Name | 2.5u | 500 | Player name, note text (line height 1.3) |
| Tag | 2u | 700, uppercase, tracking 0.04em | Action tags |
| Label | 1.9u | 600, uppercase, tracking 0.06em | Position, "POT", side pots, stats labels |

## Spacing

One scale, in `u`: **0.5** (gap between hole cards, drop of the tag below the plate), **1** (inside padding of tags, gap between plate and bet marker), **1.5** (plate padding, note padding top and bottom, margin to the canvas edge), **2.5** (note padding left and right).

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
| Accent on plate (equity, to-act border) | 9.5 | 5.0 |
| Text on accent (fresh tag, wins) | 9.8 | 5.0 |
| White on danger (all-in of the current step) | 5.2 | 5.2 |
| Text on tag (earlier tags, earlier all-in) | 10.9 | 12.9 |
| Muted on tag (earlier fold) | 5.7 | 5.0 |
| Text on background (stats values) | 16.5 | 14.6 |
| Muted on background (stats labels) | 8.6 | 5.7 |
| Spade, heart, diamond, club on card face | 16.7, 5.1, 5.7, 5.1 | 17.7, 5.4, 6.0, 5.4 |
| Card face on felt (not text) | 9.1 | dark 1px card border, 12.5 on felt |
| Danger outline of an earlier all-in (not text) | 3.4 on plate, 2.4 on tag | 5.2 on plate, 4.0 on tag |

The dark theme's outline is under 3:1 against the tag fill. It is not the signal on its own: the tag says `ALL-IN` in text at 10.9:1 and the stack reads 0.

## Motion

Time is an input: the renderer draws whatever time it is given, so motion is the same on screen and in video.

| Step | Moves | Tween | Hold |
| --- | --- | --- | --- |
| Deal | Hole cards slide out from the centre, one seat after another | 700ms | 500ms |
| Blinds and antes | Chips fly from stacks to bet markers or the pot | 500ms | 700ms |
| Action | Chips fly from the stack to the bet marker; folded cards slide to the centre and fade | 350ms | 750ms |
| Street | Bets fly to the pot, then board cards drop in one after another | 900ms | 800ms |
| Showdown | Hole cards flip; mucked cards leave. When everyone is all in, the hands flip before the board runs out, and a mucked hand leaves in a second showdown step after it | 600ms | 1200ms |
| Award | The pot flies to each winner's stack | 900ms | 1800ms |

A step with a note stands still for at least the note's **reading time**: 1 s and 50 ms a character (20 characters a second, an ordinary reading pace), no less than 2 s and no more than 15 s, in tenths of a second (`readingTime` in `timeline.ts`). Characters here are Unicode code points, not characters as a reader sees them, so a joined emoji (a family is five code points) or a Thai letter with its marks is given more time than it takes to read; the editor's 280 and the paging count characters as a reader sees them. Counting them so would shorten the hold of every saved hand with such a note, so whether to is the owner's decision, not changed here (issue #93). The replay's speed doesn't shorten it: speed is for getting through the hand, and a note is no quicker to read at 4×. So at a speed the hold of a step lasts its own hold divided by the speed, or the reading time if that is longer (`holdLength`), and the moves still play at the speed. Times on the timeline stay in ms at normal speed; `timelineTimeAt` and `realTimeAt` turn real time at a speed into timeline time and back, and both the page's clock and every frame of a video go through them, so the two are the same replay. A 32-character note holds its step 2.6 s at any speed, where an action holds 0.75 s at 1× and 0.19 s at 4×. A note shown a page at a time (see Long content) shares its reading time among its pages by their characters, but every page has at least 1 s of it (`READING.page`), taken from the other pages in proportion to their shares; when there isn't 1 s for each, every page has the same share. A last page of a word or two, which by its characters would be on screen for a fraction of a second, is so on screen for a second, and in a video for 30 frames at 30 fps. This only moves where the pages turn: the step holds for as long as before, and a hand without notes, or with notes that fit one page, plays exactly as before (issue #63). Time goes to a note only where it can be read: a note of only white space has no reading time, and where notes aren't drawn at all, as in a video made with Notes off, the hand plays from `withoutNotes(timeline)`, at the length it has without its notes. The page, `/embed/` and the editor's preview always draw the note of the step on screen, so they always hold it.

Chips ease in and out (cubic); cards ease out. Numbers change when chips leave their source or land at their target, never in between. Under reduced motion the caller draws only settled times, so nothing moves; the dev route does this. While a step with a note waits for it to be read, its time runs through the step's hold, where nothing moves, so a long note still turns its pages, each for its share and at least 1 s of the reading time; only the tweens are dropped.

## Components and their states

A canvas has no hover or focus, so the states are game states.

- **Seat plate**: default; to act (accent border 0.4u and an accent bar down the left edge); folded (all text muted, no cards); winner (accent border).
- **Action tag**: one tag has a solid colour, the action of the current step: accent fill, or danger fill with white text when the action is an all-in. Earlier in the street a tag has the tag fill (muted text for a fold). An earlier all-in has the tag fill with a danger outline of 0.3u and is kept on later streets, so a player who shoved two actions ago never looks like the one who just did. Wins with the amount is accent fill. Tags clear when the next street is dealt.
- **Card**: face up (rank over suit, in the suit's colour); face down (blue back with an inner frame); empty board slot (outline).
- **Chip**: one flat disc with six edge marks. Used in the bet marker, in the pot tag and in flight.
- **Bet marker**: chip and amount on a tag.
- **Pot tag**: "POT" label and the total, including bets on the table. A second line lists main and side pots when there are several; they always add up to the total, also while chips are moving. On the last step of a hand whose winner is not recorded, the second line says so instead.
- **Dealer button**: light disc with a "D".
- **Stats strip** (overlay): label over value in a row above the table, six to a row when wide and four otherwise.
- **Equity** (overlay): a percentage in the accent colour on the right of the stack line.
- **Note bubble** (overlay): plate surface with an accent bar on its left, in the band under the table. One page of up to three lines; a longer note turns its pages, with an ellipsis where a page is cut and where the next one carries on.

## Dev route

`/dev/table`, development builds only. One column: a toolbar of native controls (fixture, shape, theme, amounts, hole cards, anonymize, overlay), the canvas, then step back, play and step forward with the scrubber under them. It uses the UI kit's tokens and button. At 390px the toolbar wraps and the canvas keeps its shape at full width; at 768px and 1440px the page is centred with a maximum width of 1200px.

## Access

- The canvas has `role="img"` and a label that names the step, the player who acted and the pot, and says when the winner is not recorded. The replayer page will carry the numbers in the DOM.
- Dev route controls are native, labelled, reachable by Tab with a visible focus outline, and 44px tall.
- Arrow keys on the scrubber move one step.
