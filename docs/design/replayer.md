# Replayer page design brief

The design brief for the replayer page at `/` (issue #11). It was written before the page was built and updated to what was built. Change it together with the page.

The code is in `apps/web/src/replayer`; the colours are in `packages/ui/src/styles/globals.css`. The page is built around the table that `packages/table` draws, and takes its look from [the table's brief](table.md): the same dark scoreboard or paper-and-ink colours, the same condensed type, flat fills, square corners, and one accent.

## Purpose and audience

No-Limit Hold'em players who have a hand history on their clipboard and want to study the hand or show it to someone, often on a phone. They must be able to paste the text and be watching the hand a moment later, step through it one action at a time, and read the numbers a player would work out at each step. The one thing the page makes obvious is **the table at the current step**; every control and number is arranged around it and none competes with it.

## References

These are the designer's picks, not the owner's:

- **The table itself** (`docs/design/table.md`): colours by role, Barlow Semi Condensed, labels in small capitals over heavy figures, the accent bar that marks the player to act.
- **Video players**: one row of transport controls under the picture, a scrubber across the whole width, Space to play.
- **Sports scoreboards and box scores**: a grid of label-over-figure cells divided by hairlines, and a table of players with right-aligned numbers.

## Where it lives

The home page **is** the replayer. `/` opens on the paste view; a pasted hand replaces it with the replay view at the same address, because nothing is saved yet and so no hand has an address.

The replay is its own entry in the browser's history, on top of the paste view's. The back button or gesture from the replay returns to the paste view with the text still in the box, and forward opens the replay again. "New hand" and "Review" are that same step back; "Back to the replay" opens the replay again. A reload forgets the pasted text and opens the empty paste view; a hand that should outlive the page is saved with "Save & share" (see Saved hands).

## Layout

Two views, one at a time.

**Paste view** (the empty state, and what "New hand" opens): one column, at most 720px wide, left-aligned in the centre of the page. A heading, one sentence, the paste box, the import message when there is one, the reading progress while a long paste is read, then the "Replay hand" button, with "Build a hand" beside it (a ghost link to the editor at `/new`, for a hand with no history to paste; see [the editor's brief](editor.md)). Pasting into the box imports at once; the button is for text that was typed or corrected. The text can be from PokerStars or GGPoker, and one paste can hold hands from both.

**Replay view**:

| Width | Arrangement |
| --- | --- |
| Phone (360–639px) | One column. Top bar (48px), with the wordmark on two lines (see "Theme"). The table across the full width with no gutter, as tall as 4:3 upright (`133vw`) but never taller than the screen less the bar and transport (`100dvh - 11rem`), so that the scrubber and the transport row are on the first screen. Then the status line and scrubber, the transport row, the street row, the three switches; then the panel: hand, stats (2 columns), players, action log (its own scroll box, 18rem). 16px gutters. |
| Tablet (640–1023px) | The same column. The table is `72vw` tall. Transport and streets share a row. Stats in 3 columns. 24px gutters. |
| Desktop (1024px and up) | The page is exactly one screen tall and does not scroll. Top bar (56px), with the hand's title and detail on one line in it. Left: the table filling the height that is left, with the scrubber and one row of transport, streets and switches under it. Right: a panel 360px wide (400px from 1280px) with stats (2 columns), players, and the action log taking the rest of the height and scrolling inside. With nine players on a screen under about 800px tall the panel is taller than the screen; then the panel scrolls as a whole and the log keeps 9rem. |

The table measures 4.3px a unit with nine seats at 360px wide when it is at least 420px tall, and 5.1px with six seats at 460px, which is why the phone shape is 4:3 upright (480px tall at 360px).

States:

- **Empty**: the paste view.
- **Loading**: the table's font loads before the first draw; until then the stage says "Loading the table…". An equity that is still being worked out shows `…`. A paste is read one hand at a time, in slices of 12ms with the browser taking a turn between them, so the page keeps drawing and taking input. A paste that is done within the first slice, as a few hands are, shows nothing; a longer one shows the reading progress under the box until the replay opens, and "Cancel", any change to the text, or any move in the history (back, forward, a link within the page, or opening another page) stops it, so a read never opens its hands over the view that is on screen. That also stops a read when the move ends on the paste view again, such as back to an earlier paste entry. After back or forward the text is still in the box, with "Replay hand" to read it again; after going to another page such as `/new` and coming back, the box is empty.
- **Error**: an import message under the paste box (below). If the font fails, an alert in the stage. If equity can't be worked out, `–`.
- **Some hands imported, some not**: the replay view opens on the first hand, with a one-line notice above the panel ("Imported 2 hands. 1 problem in the text.") and a "Review" button that opens the paste view with the problems listed.
- **Long content**: names are cut with an ellipsis in the players table and the log. Amounts are never cut. The log scrolls in its own box and follows the current step. A session of hundreds of hands is a native select. The problem list scrolls after 40% of the screen height, and lists the first 100 problems.
- **Too much**: one paste gives up to 2,000 hands. The hands past that are left out, and the paste is treated as one with a problem: the replay opens on the first hand with the notice, and the problem names the line the hands were left out from. 2,000 hands (about 3 MB of text) are read in about 2.5 seconds on a laptop and in about 25 with the processor slowed six times, as on a slow phone; the list of hands is still a usable select at that length; and nothing is saved, so a bigger archive has nowhere to live yet.

## Saved hands

Added for issue #12. A saved hand has an address and no owner account.

- **Save & share** (outline button, in the replay's top bar beside "New hand"; it says "Share" below 640px, where the bar has room for one word). It opens the share dialog in its save state (below); "Save" there saves the hand on screen, keeps the hand's edit token in this browser's localStorage (`hand-replayer.editTokens`, `{ publicId: editToken }`), copies the link and turns the dialog into the share state. Once saved, the button says "Share" and opens the dialog again rather than saving a second copy. A hand picked from a paste's list is a new hand to save.
- **Save state of the share dialog** (issue #52): the title "Save this hand", the two sentences about what a link gives away and "Saving checks that you're a person first.", then Cloudflare Turnstile's widget, then "Cancel" (ghost) and "Save" (primary), which is disabled until the check passes. The widget is Cloudflare's own frame, drawn in the page's theme (dark or light, as the page is when the dialog opens; see "Theme"); it is the flexible size (the dialog's full width) where the dialog has 300px for it and the compact size (150 × 140px) on a phone, where it has less. Cloudflare's script is loaded the first time this state is drawn, so a page where it never opens, every `/h/` page and every `/embed/` page make no request to Cloudflare. While the script loads, a muted line says "Loading the check that you're a person…". If it can't load (offline, or a blocker), a danger bar says so and to try again, and Save stays disabled; closing and opening the dialog tries again. If the widget itself fails, the danger bar says to close the dialog and open it again, never to reload, because a reload loses the pasted hand. While a save is in flight, Save says "Saving…" and the dialog can't be closed (Cancel is disabled, the X is gone, Escape and the backdrop do nothing), so a save never finishes unseen. A refused save (the check didn't pass, Cloudflare couldn't be reached, the check isn't set up on the server, or a guard's limit) titles the dialog "The hand wasn't saved", puts the reason on a danger bar above a fresh check, and Save works again once that check passes, since a token is good for one save. A save waits at most 20 seconds for its answer (issue #65), and then the dialog can be closed again, with the hand still on the page behind it. With the browser offline, Save sends nothing: the title is "The hand wasn't saved", the danger bar says "You're offline, so the hand wasn't saved. Save again once you're connected.", and the check stays as it was, since its token wasn't spent. When no answer comes (the 20 seconds run out, or the request fails on the way), the hand may have been saved under a link the page never got, so the page doesn't say it failed and doesn't save again by itself: the title is "The hand may have been saved", the danger bar says "No answer came from the server, so this page can't tell whether the hand was saved. If it was, it has a link this page never got, and this browser can't edit or delete it. Saving again makes a second copy if the first one went through.", and a fresh check runs, so the person can choose to save again. The save is sent over HTTP rather than the page's live connection, because the live connection would keep a call it couldn't send and send it when it connects again; an attempt the page has given up on is never sent later. Closing the dialog drops the refusal and the check: opened again it is "Save this hand" with a new check. The save state belongs to `ShareDialog` (`apps/web/src/replayer/share.tsx`, given `onSave`), with the widget `PersonCheck` (`person-check.tsx`), so every way of creating a hand goes through the same state: this button, and the editor's "Save & share" and "Save as a new hand" ([the editor's brief](editor.md)). Creating a hand without a token doesn't compile: `useCreateHand()` takes one, and the type of `hands:create` as the client sees it requires it, so a call that goes around the hook doesn't compile either (`apps/web/src/replayer/create-hand-type.check.ts`).
- **No backend** (issue #79): an app built with no `VITE_CONVEX_URL` replays a pasted hand all the same. "Save & share" stays where it is and opens the dialog's failure state: the title "The hand wasn't saved", a danger bar with "This copy of the app has no backend, so it can't save hands. Replaying and building hands still work.", and the close button; no person check and no Save, so nothing is asked of Cloudflare. The editor's "Save & share" says the same. The saved-hand pages need the backend and stay on "Loading the hand…".
- **Share dialog**: the kit's dialog, restyled to the brief: surface, control edge, square, the page dimmed under it and no motion. A title ("Saved. The link is copied." or "Share this hand"), two sentences saying what anyone with the link gets (every player's screen name, which seat is the hero, and the original hand history) and that names start hidden on the page but anyone can show them, then two fields in mono, each with a Copy button: the link, and the `<iframe>` code for `/embed/<id>`. The code is the same in both themes and embeds the dark replay; a muted line under it says how to get the light one: "The embed is dark. For the light theme, add `?theme=light` to the address in the code." When the browser won't let the page write to the clipboard, Copy selects the text and says to press Ctrl+C. "Open the link" closes it. If saving fails, the dialog says why on a danger bar; when the backend's guard refuses the save it says which limit: "Saving is paused because many hands were saved this hour. It starts again within the hour." for the hourly one, and "Saving is paused because the space for saved hands is full. Hands already saved, and their links, still work." for the total, which doesn't clear by waiting. The replay behind it carries on.
- **`/h/<id>`**: the replay view of the saved hand, with names hidden when it opens, and cards hidden until they were shown, as every replay opens. While names are hidden, the heading leaves out the numbers that identify the hand: a tournament hand is titled "Tournament hand" and the detail line has no hand number. Showing names brings them back. A connection that drops and comes back keeps the step and the switches. The wordmark links to `/`. The top bar has Share for everyone, and Edit and Delete before it in the browser that saved the hand. Edit (an outline link) opens the hand in the editor at `/h/<id>/edit`. When the page is opened by saving a hand in the editor, the share dialog is open on it, once. When it is opened by "Save changes" in the editor, it shows the hand that was saved at once, even while its live query still has the version before (issue #65): never the old hand first. When the server's copy arrives and is exactly the record that was saved (compared as the editor compares its own saves, `apps/web/src/editor/own-save.ts`), the replay stays where it is, on the same step, with the same switches. A later version with any other record was saved by someone else, and the replay starts again with it, at the first step, as it does on any open page when the hand changes.
- **Delete**: an outline button that opens a dialog, "Delete this hand?", saying that the link stops working for everyone. Its confirm button is the one danger fill on the page (white on danger, 5.2:1), beside Cancel.
- **Not found**: the top bar and the paste view's column: the display heading "Hand not found", one muted sentence, and "Replay a hand" (primary) to `/`. An unknown id, a deleted hand and a mistyped link look the same. A page left open on a hand that is deleted turns into this by itself.
- **Loading**, **can't load** and **newer version**: the same column, with "Loading the hand…", "The hand couldn't be loaded", or "Reload to see this hand" (for a record saved by a newer version than the page was built with), and a sentence.
- **`/embed/<id>`**: the replay view alone, for another site's iframe: no top bar, so no Share or Delete, and the hand's title is at the head of the panel at every width. Names start hidden, and cards are hidden until they were shown; the three switches are there as on the page. Not found is the heading and sentence at the value level, with no link. It is dark, and light when its address ends in `?theme=light`: the site that embeds it chooses, and the viewer's own choice on this site doesn't reach it (see "Theme").

## Type

**Barlow Semi Condensed** (already bundled for the table), weights 500, 600 and 700, for everything except pasted text.

| Level | Size, weight, line height | Used for |
| --- | --- | --- |
| Display | 32px (44px from 768px), 700, 1.05 | Paste view heading |
| Value | 22px, 700, 1.1, tabular figures | Stat values |
| Body | 15px, 500, 1.4 | Sentences, log rows, names, messages |
| Strong | 15px, 700 | Amounts in rows, message headings |
| Control | 14px, 600 | Buttons, selects, street tabs, switch labels |
| Label | 12px, 600, uppercase, tracking 0.06em | Stat labels, column heads, section titles, status line, tags |
| Mono | 13px, 400, 1.5, the system monospace | The paste box and quoted lines of pasted text |

## Spacing

One scale: **4** (inside tags, between a label and its value), **8** (between controls in a row, cell padding top and bottom), **12** (cell padding left and right, between rows of controls), **16** (phone gutter, panel padding), **24** (between sections, tablet and desktop gutter), **32** (above the paste view heading).

## Colour

Tokens by role, defined once in `packages/ui/src/styles/globals.css` as the UI kit's variables, so the kit's components take them. The values are the table's (`packages/table/src/theme.ts`); the page is dark unless the viewer chose light (see "Theme"), and the table is drawn in the same theme. The page background is the canvas background, so the canvas has no visible edge.

| Role | Kit variable | Dark | Light |
| --- | --- | --- | --- |
| Background | `--background` | `#0E1311` | `#F3F0E8` |
| Surface (panel cells, fields) | `--card` | `#141A17` | `#FFFFFF` |
| Raised (hover, current row, tags) | `--muted`, `--secondary`, `--accent` | `#2B3731` | `#E6E2D6` |
| Text | `--foreground` | `#F4F0E7` | `#18201C` |
| Muted text | `--muted-foreground` | `#A7B2A9` | `#56615A` |
| Hairline (dividers, not a control's edge) | `--border` | `#27332D` | `#D5D0C2` |
| Control edge | `--input` | `#6F8177` | `#7C857E` |
| Accent (the table's accent) | `--primary`, `--ring` | `#F2B33D` | `#B4530A` |
| Text on accent | `--primary-foreground` | `#1A1408` | `#FFFFFF` |
| Danger | `--destructive` | `#C8372F` | `#C8372F` |
| Card face, suits | `--card-face`, `--suit-*` | `#FAF8F2`, the table's four | `#FFFFFF`, the same |

Contrast, calculated (WCAG):

| Pairing | Dark | Light |
| --- | --- | --- |
| Text on background | 16.5 | 14.6 |
| Text on surface | 15.5 | 16.6 |
| Text on raised | 10.9 | 12.9 |
| Muted on background | 8.6 | 5.7 |
| Muted on surface | 8.1 | 6.5 |
| Muted on raised | 5.7 | 5.0 |
| Text on accent (Play button, fresh tag) | 9.8 | 5.0 |
| White on danger (`LINE 12` tag, all-in tag) | 5.2 | 5.2 |
| Spade, heart, diamond, club on card face | 16.7, 5.1, 5.7, 5.1 | 17.7, 5.4, 6.0, 5.4 |
| Accent on background (focus outline, bars, switch; not text) | 10.1 | 4.4 |
| Accent on surface, on raised (bars; not text) | 9.5, 6.7 | 5.0, 3.9 |
| Danger on background, on surface (bar; not text) | 3.6, 3.4 | 4.6, 5.2 |
| Control edge on background, on surface (not text) | 4.5, 4.3 | 3.3, 3.8 |

Rules that follow from the numbers:

- The accent is never the colour of small text: on the light background it is 4.4:1. It is a fill with its own text colour, a bar, an outline or a switch.
- Danger is never a text colour (3.6:1 on the dark background). An error is normal text beside a danger bar, with the line number on a danger tag.
- The hairline is decoration (1.4:1) and never the only edge of a control; controls use the control edge.
- Cards in the page are small card faces with the suit's colour on them, as on the table, so a spade is never dark ink on the dark background. In the light theme a card face has a 1px ink border.
- Colour is never the only signal: the player to act has a bar and the words "to act", a fold and an all-in are words, a switch moves its thumb, the current street has a bar.

## Theme

Added for issue #103. The owner's words: "dark mode is default give option to show light".

- **The rule.** The page is dark unless `<html>` has the class `light`. Nothing else chooses: not the system's light or dark setting, not a hand, not a link (but see the embed). `color-scheme` goes with the class, so form controls and scrollbars are in the theme too. There is no third "as the system" choice: the owner asked for dark and a way to light, and a third state would need a control with three positions.
- **Where the choice is kept.** In this browser's localStorage, under `hand-replayer.theme`, as `light` or `dark`; nothing stored, or anything else, is dark. It belongs to the browser: it is no part of a hand or its link, and it never changes what another viewer sees. Where the browser refuses storage the control still switches the page, and the choice lasts until the page is loaded again. A tab that is already open keeps its theme when another tab changes the choice, until it is loaded again.
- **The first paint.** The Worker sends every visitor the same HTML, with no class on `<html>`, so a visitor who never chose is dark from the first frame with no script at all. For one who chose light, a script of one line in the document's `<head>` (`themeScript` in `apps/web/src/theme.ts`) reads the stored choice and adds `light` before the body is parsed, so no dark frame is drawn first. That was chosen over a cookie read by the Worker because the choice then never leaves the browser, the Worker's HTML stays the same for everyone, and the stored choice and the control are in one place, read the same way before and after the page's script loads. The pages' Content-Security-Policy has only `frame-ancestors`, which allows an inline script; a policy that later restricts scripts has to let the page's inline scripts through: this one and TanStack's own two in the served HTML (`ScriptOnce`, which writes this one, takes the router's `ssr.nonce`; whether TanStack's two take it was not checked). React is told to accept the class it finds on `<html>` when it hydrates (`suppressHydrationWarning`, on that element only) and never sets it afterwards: only the theme module does.
- **What follows the choice.** Every page (`/`, `/new`, `/h/<id>`, `/h/<id>/edit`, and their not-found and loading states), the dialogs, the editor, and the table's canvas, which is redrawn in the new theme on the spot, at the step and the moment it is on (`usePageTheme`), with no reload. The person check in the save dialog is drawn in the page's theme. The video export's Theme select starts at the page's theme.
- **The embed** (`/embed/<id>`) has no top bar and so no control. It is dark, and light when its address has `?theme=light` (any other value, or none, is dark). The same script reads the parameter, and reads no stored choice there: the embed sits in another site's page, and that site knows its own colours.
- **Theme control**: the last thing in the top bar, on every page that has one. A button with no edge, 44 × 44px, holding one 20px icon in the text colour: a crescent moon while the page is dark, a sun while it is light, so the icon is the theme that is on. Its accessible name says what pressing it does: "Switch to light theme" on the dark page, "Switch to dark theme" on the light one. Hover is the raised fill; focus is the 2px accent outline, 2px off from 1024px and inside the box below that, where the bar is 48px tall and an outline around a 44px button is cut by the top of the page (the outline is inside the box on log rows too); pressed, it moves 1px down. Pressing it switches the whole page at once, with no motion, and the focus stays on it. The icon and the name are chosen by the class in CSS, not by the page's script, so they are right in the first paint as well.
- **Where it sits.** The icon's right edge is on the gutter line, so the button's box reaches 12px into the gutter and takes 32px of the bar; below 640px the button before it touches its box, which leaves 12px between that button's edge and the icon, and from 640px there are the 8px that stand between any two buttons of the bar. Below 640px the bar has no room for those 32px beside three buttons (`/h/<id>` in the browser that saved the hand: Edit, Delete, Share), so there the wordmark is set on two lines, `HAND` over `REPLAYER`, on every page, which gives the bar 41px back (the wordmark is 110px wide on one line and 69px on two). From 640px it is on one line as before.
- **No new colour.** The icon is text on the background (16.5 dark, 14.6 light) and on the raised fill when hovered (10.9, 12.9); its outline is the accent on the background (10.1, 4.4). All three pairs are in the table above.

## Motion

The only motion is the table's own (see its brief). Play runs the clock at the chosen speed, except that a step with a note stands still for the note's reading time, whatever the speed (the table's brief, "Motion"). A step forward plays the move into the next step and stops when it has settled; a step back, a jump to a street, the scrubber and a log row go straight to the settled step. Buttons move down 1px while pressed. Under reduced motion nothing tweens: a step lands settled, and Play goes from one settled step to the next every 1000ms divided by the speed, or after the step's note's reading time when that is longer, and a long note turns its pages during that time, each for its share and at least 1 s of the reading time, as it does with motion; Play ends on the last step once it has settled, or once its note has been read; from the last step it starts again on the deal, settled. The reading progress is not motion: its bar is as long as the share of hands read.

## Components and their states

Every control: **focus** is a 2px accent outline, 2px off the control; **disabled** is 50% opacity and takes no pointer; **active** moves 1px down. Corners are square.

- **Top bar**: the wordmark (label level, tracking 0.14em) on the left, on two lines below 640px; in the replay view, "New hand" (outline button) on the right; then, on every page, the theme control (see "Theme").
- **Button**: primary (accent fill, text on accent; hover 85% accent) is used once per view, for "Replay hand" and for Play/Pause. Outline (surface, control edge; hover raised) for step back, step forward, "New hand". Ghost (no edge; hover raised) for "Cancel", "Back to the replay" and "Review". 44px tall.
- **Paste box**: a textarea, mono, surface, control edge, at least 240px tall; the placeholder is the first line of a PokerStars hand.
- **Reading progress**: only while a long paste is read. A line at the label level, `READING HANDS · 640 OF 2,000`, over the scrubber's track with no thumb: 4px, the control edge colour, filled in the accent as far as the reading has got. "Replay hand" is disabled and "Cancel" (ghost) stands beside it.
- **Import message**: a surface block with a 4px danger bar on its left. A heading ("2 problems in this text"), then one row per problem: a `LINE 12` tag (white on danger), the message, and under it the line itself in mono, muted, cut to one line. A row is a button that selects that line in the paste box; hover is raised.
- **Stage**: the canvas, `role="img"`, labelled with the street, the step, the action and the pot. Which hole cards are face up is set by "Show all cards" (see "Cards hidden until they were shown"). Equity is drawn on the plates to a whole percent and written to one decimal in the players table (87% beside 86.6%). That is on purpose: a plate's stack line is 17 units wide, and a stack in big blinds beside a one-decimal equity fills it (`100.4 BB` and `79.1%` touch when the plate also has the bar of the player to act), so the plate keeps the short figure and the table of players has the exact one.
- **Status line**: label level, muted: `FLOP · STEP 12 OF 23`. On a step that belongs to one run of a hand run twice (see "A hand run twice"), the run comes after the street: `TURN · RUN 2 · STEP 17 OF 19`.
- **Scrubber**: a range input with one stop per step. A 4px track in the control edge colour, the part behind the thumb in the accent, a square 20px accent thumb. 44px tall to the finger.
- **Transport**: step back (icon, outline, 44px square), Play/Pause (primary, icon and word, 104px wide), step forward, and the speed select (0.5×, 1×, 2×, 4×).
- **Street tabs**: Preflop, Flop, Turn, River, equal widths, 44px tall, joined by hairlines. The current street: text colour, raised fill, a 3px accent bar along the bottom. Others: muted text; hover raised. A street the hand did not reach is disabled.
- **Switch** ("BB", "Hide names", "Show all cards"): a label and a square track 36 × 20px with a square thumb. Off: surface track with the control edge, muted thumb on the left. On: accent track, thumb in the text-on-accent colour on the right. The whole label is the 44px target.
- **Select** (hand, speed): native, 44px tall, surface, control edge.
- **Hand block**: the title (strong) and one muted line: site, hand number, level, blinds and ante, players. Below 1024px it heads the panel; from 1024px it is one line in the top bar. With several hands, the "Hand" select, labelled `HAND 2 OF 3`, in the panel.
- **Stats grid**: label over value in cells on the surface, divided by hairlines. The first cell spans the row: who is to act. Then Pot, Effective, SPR, To call, Pot odds, Bet size. A figure that does not apply is `–`.
- **Players table**: position (label level), name, stack, equity, and M in tournaments; figures right-aligned and tabular. To act: a 3px accent bar on the row's left and the word in a visually hidden cell. Folded: the row is muted and says `FOLD`. All in: an `ALL-IN` tag (white on danger). Equity: a percentage to one decimal, `…` while it is worked out, `–` when folded or when there is no other hand to compare with. A hand that takes no part in equity: with "Show all cards" on, `unknown` (muted) when the record doesn't know the cards; with it off, an empty cell for every hand that is face down, whether or not the record knows it (see "Cards hidden until they were shown"). When equity is shown and some hands still in take no part in it, a line under the table says equity counts only the known hands.
- **Action log**: one row per step so far, grouped under street rows that show the board as cards. An action with a note has it under its words: a `NOTE` label and the text, muted. The table draws the same note in its band, and the canvas's label reads it out. The current row: raised fill and a 3px accent bar on its left. A row is a button that goes to its step; hover is raised. The box follows the current step. Rows are 36px tall, not 44px: they repeat what the scrubber and the step buttons do, and nine folds at 44px would push the current row out of the box. A row names hole cards only at the step the hand shows them, as card faces after the words: a showdown row lists who shows what and who mucks ("Showdown", then "Ferreira shows" and the two cards, "Halloran mucks"), and the fold of a player who folds and shows says so ("Okafor folds and shows" and the two cards). In a hand from GGPoker a folded player shows after the betting, not on the fold ([the table's brief](table.md), "Hole cards"): the fold's row says only "folds", and the show is on the row of the step that turns the cards up, listed with the showdown's hands, or after the words of the row that pays the pot when there was no showdown at the end ("Brannigan wins $108.00", then "Okafor shows" and the two cards). The rows are the same whatever "Show all cards" is: they say what the hand showed, when it showed it, and a row is listed only once the replay has reached its step.
- **Card**: a small card face, rank and suit side by side in the suit's colour, 700.
- **A hand run twice** (issue #39). The table draws both boards ([the table's brief](table.md), "Run twice"), and the page follows its steps: the first run's streets, its award, then the second run's streets and its award. Nothing on the page says a board is missing.
  - **Log**: a street past the cards both runs share is headed with its run and shows that run's cards: `TURN · RUN 1`, `RIVER · RUN 1`, then `TURN · RUN 2`, `RIVER · RUN 2`. Each run's award is its own row, with what that run paid: "Run 1: Ferreira wins $198.88". The shared streets are headed as ever.
  - **Street tabs**: a tab goes to that street of the first run, the first time it is dealt. The tab of the street on screen is the current one in either run, so during the second run's turn "Turn" is current.
  - **Players table**: a winner's tag names the run, `WINS RUN 1`, `WINS RUN 2` or `WINS RUN 1+2`, and stays to the end of the hand, as the tag on the table does.
  - **Equity follows the run on the table.** Until the runs part it is the one equity both runs have. From the first run's own cards to its award it is on the first board, and ends at the first run's result. On the second run's steps it is worked out again on the second board as far as it has been dealt, with the first run's own cards out of the deck, as they were when the second run was dealt; it ends at the second run's result. So on the last step a player can show 0% beside a `WINS RUN 1` tag in the players table: the tag is what they won, the percentage is the run on the table, and the line under the table says which run: "Equity is for run 2.", on every step of one run. The plates on the table have no such line beside them (below 1024px it is under the controls), so on the step that pays the second run, where both runs' win tags are on the plates, the table draws no equity: a plate never reads `0%` beside `1 WINS $8.08` (issue #46, from the review of #96). The video does the same and leaves its `EQUITY IS FOR RUN 2` line off that step. Equity still counts only the hands that are known, and that line stands beside this one where both hold.
  - **Stats**: Pot is the table's pot, so it is the whole pot until the first run is paid and then the half the second run pays. The other figures are those of the end of the betting, as at any showdown.
  - **The canvas's label** names the run: "Poker table, turn, run 2, step 17 of 19."
- **Shortcut hint** (desktop only): `←` `→` step, `Space` play, `B` big blinds, as key caps in the label level.

## Cards hidden until they were shown

Added for issue #46. A replay opens as the hand was seen at the table: the hero's cards face up, every other player's cards face down until the step where the hand shows them. The owner chose this as the default; seeing every hand the record knows from the deal, for study, is what the viewer switches on.

- **The control**: a third switch in the row under the table, after "Hide names": **Show all cards**, off when a replay opens. Off: cards are face down until they were shown. On: every hand the record knows is face up from the deal, and the page is what it was before this option existed. The switch is always enabled, also for a hand whose record knows no card but the hero's: a disabled switch would say before the first step that nobody shows.
- **Where the choice is kept**: in the page, like BB and Hide names: it holds while the page is open (picking another hand of a paste keeps it) and is forgotten when the page is closed or reloaded. It is not saved with a hand, not put in a link and not kept in the browser's storage, so no viewer changes what another viewer sees, and a link always opens with cards hidden, also for someone who switched it on for another hand yesterday.
- **Every page has the same switch with the same start**: the replay of a pasted hand, `/h/<id>` and `/embed/<id>`. The embed has room for it: its switch row wraps below 640px like the page's. The embed takes no URL parameter for it: a parameter would let whoever writes the link or the `<iframe>` code decide what a reader sees first, which is the spoiler this option exists to prevent. The editor's preview is the exception, by decision: it shows every card that was entered and has no switch, because the person building a hand has to see what they typed ([the editor's brief](editor.md), "Preview").
- **What "shown" means** is the table's rule ([the table's brief](table.md), "Hole cards"): the hero's cards from the deal; a hand that shows at the showdown from the showdown step, which comes before the rest of the board when everyone left is all in (and before the first run of a hand run twice); the cards of a player who folds and shows from the moment they were shown, then kept on the folded seat, muted, over a quiet `FOLD` tag: the fold itself in a PokerStars hand and in a hand built in the editor, and in a GGPoker hand the step after the betting, where its text has the `shows` line (the showdown that ends the hand, or else the step that pays the pot); a hand that was mucked or never shown stays face down for the whole replay, also when the record knows its cards.
- **Equity follows what is face up.** No number on the page is worked out from a card the viewer can't see. With the switch off, equity is between the hands that are face up at that step, and the shown cards of a player who folded and showed are out of the deck from the step that turns them up (the fold, or in a GGPoker hand the step after the betting) and not before; the cards of a hand that is face down are used for nothing, not even as cards out of the deck. So:
  - Until two hands are face up there is no equity: the hero's cell is `–` (there is nothing to compare it with), the cell of every hand that is face down is empty, and one line under the table says why, and the way out: "Equity needs two hands face up, and cards stay face down until they were shown. Show all cards turns up every known hand from the deal." The words "Show all cards" in it are a button (bold, underlined, in the text colour; hover is the accent; focus is the 2px outline; its target is 44px tall without making the line taller) that turns the switch on, right there: on a phone the switch is a screen above the line, and on most hands the line is there for the whole replay, because most hands never have two hands face up (65,207 of 75,717 real hands in the review of this option). Pressing it puts the focus on the switch, whose state it changed, without taking the page up to it: the players stay in view (the page moves only by the lines the sentence loses, where it was scrolled to its end). The line is then gone, or is the one about known hands, since the cells say `unknown` or a percentage. The sentence says the same whether or not anyone shows later. A face-down hand's cell is empty whether or not the record knows the cards: `unknown` beside some players and not others would say who gets to a showdown.
  - From the step that turns the hands up, equity shows as it does with the switch on, in the table of players and on the plates.
  - When two hands are face up and another player still in is face down (a hand that mucks at the end of an all-in), the line under the table is the usual one: "Equity counts only the hands that are known."
  - The stats (pot, effective stack, SPR, to call, pot odds, bet size, M) use no hole card and are the same either way. So are the awards: a winner whose cards were never shown wins with the cards face down, as at the table.
- **The log** names hole cards only at the step that shows them, the same with the switch on or off (the action log, above). The canvas's label and the scrubber's value read the same words ("Okafor folds and shows A♠ K♠."; "Showdown: Brannigan shows 9♥ 9♣, Lindqvist mucks."; "Brannigan wins $108.00. Okafor shows A♠ K♠.").
- **Exports**: the hand-history text is the record, not the view, so it is the same either way and holds every card the record knows; the export dialog's sentence about what the text holds stands. The video has its own switch ("Video export").
- **At 360px** the three switches share one line (328px holds them, with 16px between) and the two export buttons are on the next. Nothing is wider than the page, and each switch's label is a 44px target.

## Video export

Added for issue #15. The code is in `apps/web/src/replayer/video`, on its own.

- **Export video** (outline button) ends the row of switches under the table, in the replay of a pasted hand and on `/h/<id>`. The embed has none. Hand-history export (issue #14, "Export text") is just before it.
- **Dialog**: the share dialog's look. A title ("Export video"), one sentence (the video is made in this browser and nothing is sent anywhere), then:
  - **Shape**: three tiles joined by hairlines, like the street tabs, each with an outline of its shape: 16:9 Landscape, 9:16 Portrait (the default, for phones), 1:1 Square. The chosen one is raised with a 3px accent bar. Below 640px the tiles show the ratio alone. Every shape is 1080 pixels on its short side, at 30 fps.
  - **Speed** and **Theme** (native selects; Theme is Dark or Light and starts as the page is; it is the video's own, since the video outlives the page, and changing it changes neither the page nor the stored choice) and five switches: BB, Hide names and Show all cards, which start as the replay has them, Notes (on; disabled when the hand has none) and Stats and equity (on). Show all cards is the page's switch for the video: off, as it is when a replay opens, the video keeps cards face down until they were shown and has equity on the plates only from the step that turns two hands up, so a video made without touching the switch spoils the hand no more than the page does. The video is the same length either way.
  - A label-level line with the size, frame rate and length at that speed, `1080 × 1920 · 30 FPS · 0:23`.
  - **How this browser makes it**: a muted sentence when WebCodecs encodes H.264 ("Encoded as H.264 MP4 with WebCodecs, faster than real time."); otherwise an accent bar saying it is recorded in real time, how long that takes, that it is WebM where the browser can't record MP4 (which QuickTime, iPhones and many apps won't open, while Chrome, Edge or Safari make an MP4), and to keep the tab in front; or, when it can do neither, that this browser can't make video, with the button disabled. If the encoder's own code can't be fetched (a tab left open across a deploy), a danger bar says so, not that the browser can't encode: reload the page, and paste a pasted hand again.
  - With Stats and equity on, a hand run twice gets an accent bar saying the video shows both boards and says along its bottom edge which run the equity on the seats is for.
  - With Stats and equity on, a hand where equity is shown while players whose cards aren't known are still in gets an accent bar saying the video says along its bottom edge that equity counts only the known hands.
  - The primary button: "Export MP4", or "Record MP4" / "Record WebM" when recording in real time.
- **Working**: the reading progress's line and bar, `ENCODING · FRAME 312 OF 690` (or `WORKING OUT EQUITY · 1 OF 3` first, or `RECORDING · 0:04 OF 0:23`), the sentence on how it is made, and "Cancel" (ghost), which takes the focus. Cancel stops the work, drops what was made and returns to the options with "Export cancelled. No file was made." Closing the dialog cancels too. One export runs at a time.
- **Done**: "The video is ready", the file name in strong (`hand-<number>-9x16.mp4`, or `hand-9x16.mp4` while names are hidden), its length and size in muted text, then "Make another" (ghost) and "Download" (primary), which takes the focus. Nothing downloads until Download is pressed. If equity was asked for and some of it couldn't be worked out, an accent bar says the video has no equity at those steps.
- **The video** is the table as the replay draws it, in the chosen theme, at the chosen speed, with each note held for its reading time as the replay holds it: the names and the hole cards as the switches have them, the notes in the table's note band (a long one turns its pages, each on screen for its share of the note's reading time and for at least 1 s of it, as on the page: the table's brief, "Motion"), and with Stats and equity on, the panel's stats (pot, effective, SPR, to call, pot odds, bet size) in the strip above the table and equity on the plates. With Notes off, the band is left out and the table takes its room, and no step waits for a note: the video, and the length the dialog gives, are those of the hand without its notes. Time goes to a note only where it is on screen.
- **The band along the bottom edge** carries what the page says beside the table and the video would otherwise lose, with Stats and equity on: `EQUITY IS FOR RUN 1` or `EQUITY IS FOR RUN 2` on the frames of every step where the page says "Equity is for run 2." (the same rule, `equityRun`; one row holds both, since a step belongs to one run at most), and `EQUITY COUNTS ONLY THE HANDS THAT ARE KNOWN` on the frames of every step where the page says "Equity counts only the hands that are known." (the same rule, `leavesOutHands`). The band is the tag fill with text in the label style, 6% of the short side a row; each row it needs is kept for the whole video, empty on the frames it has nothing to say, so the table never moves.
- **A hand run twice** is a longer video, because its timeline has the second run's steps: the first run, its award, the second run dealt into the lower row, and its award, each as long as on the page. The length and the frames come from the timeline as for any hand. A hand run twice from the turn has three more steps than the same hand with one board (two streets of 1.7 s and an award of 2.7 s, so 6.1 s more at 1×): the six-handed fixture has 21 steps and is 30.2 s at 1× with Notes off (34.2 s with its one note held for reading), where one board would be 18 steps and 24.1 s. A whole board run twice has four more steps, 7.8 s.

## Hand-history export

Added for issue #14. The code is in `apps/web/src/replayer/export-text.tsx`; the warnings come from the engine (`gtowTested`, `gtowWarnings` and `exportCaveats` in `packages/engine/src/gtow.ts`), so the page decides nothing about GTO Wizard or the sites itself. The rule for every sentence the dialog shows: it claims what was tested, or what a source it cites says, and no more; where a claim rests on a guess, the sentence says so.

- **Export text** (outline button) is in the row of switches under the table, after "Hide names", in the replay of a pasted hand and on `/h/<id>`. The embed has none. Video export (issue #15) sits beside it. The row wraps on a phone.
- **Dialog**: the share dialog's look, a little wider (576px). The title "Export hand history" and one sentence (text for GTO Wizard or a tracker, made in this browser, nothing sent). Then:
  - **Format**: two tiles joined by a hairline, like the street tabs: PokerStars (the default) and GGPoker, with no recommendation: GTO Wizard's upload help lists both sites and prefers neither. They are radio buttons; the chosen one is raised with a 3px accent bar.
  - **Hide screen names**: a switch that starts as the page's "Hide names" is, and a muted sentence that says what the text holds either way. Hidden means in the text what it means on the page, which leaves out the hand and tournament numbers while names are hidden:
    - every name is the one the page shows (Hero, and Villain or Player with the position), and the hero's cards stay on the `Dealt to` line, where GTO Wizard read the hero from;
    - the hand number, the tournament number and the table name are made up, in the target site's form (the exporters make them up when the record has none, and GTO Wizard took made-up ones in the upload);
    - a tournament's name is left out, as on the page, unless it is buy-in text such as `$10.00+$1.00 USD`, which says no more than the stakes;
    - the time stays, to the second, and the sentence says it can still identify the hand. Shifting or rounding it would change the date GTO Wizard lists the hand under, and a tracker's order of hands, for little privacy: the stakes and the minute already narrow it to a table. The zone the history was saved in (such as `MSK`, the hero's) is dropped: the header is written in the exporter's own zones (UTC and ET for PokerStars, GGPoker's zone-less time), for the same moment.
    Off: every screen name as the hand has it. Either way the text reads back with the engine's importer to the same hand, apart from what was hidden.
  - **The text**, in a read-only mono box five lines tall that scrolls both ways (no wrapping), labelled `POKERSTARS TEXT`. Under it "Copy text" (outline) and "Download .txt" (primary), with a label-level line saying "Copied", or "Selected: press Ctrl+C or ⌘C to copy" when the browser won't let the page write to the clipboard. Both hand over exactly the exporter's string: the clipboard gets it as it is, and the file is a Blob of it (UTF-8, no byte order mark, line endings and trailing spaces untouched), named `hand-<hand number>-pokerstars.txt`. The Blob's URL is kept for a minute after the click, since some browsers (Safari among them) start the download after it.
  - **GTO Wizard**: one muted sentence from `gtowTested` saying what the upload of 28 November 2026 showed for hands of this site and game type (left out when there is no text), and a link to GTO Wizard's upload help; then one block per warning: a surface block with the 4px accent bar, the title in strong, a tag for what it rests on (`KNOWN`: the upload in `docs/research/gtow` or the exporters' code shows it; `GTO WIZARD'S HELP`: GTO Wizard's help says it, quoted and linked; `NOT CHECKED`: nobody here has checked it, and the detail says what it rests on instead) and the detail in muted text.
  - **In this text**: the same blocks for where this text is known to differ from the hand or the site's own (each with a link to its open issue, where there is one), and a sentence when the hand has notes, which hand-history text can't hold.
- **Can't export**: when the exporter refuses the hand in the chosen format (a hand run twice as PokerStars text, a currency it can't write), a danger bar says "This hand can't be written as PokerStars text." and the exporter's reason, in place of the text, and both buttons are disabled. The other format may still work.

### What each currency exports as

The currencies added for issue #106 export as nothing new: PokerStars text still writes only `$`, `€` and `£` (before amounts, with the code after the stakes) and GGPoker text only `$`, because no PokerStars or GGPoker text in another currency has been seen here, so how those sites would write one isn't known. Any other currency is refused with the exporter's message, "PokerStars export does not support the currency MXN", in the "Can't export" bar. Importing is as before: the PokerStars importer reads `$`, `€` and `£` from the stakes and any three-letter code after them, and the GGPoker importer reads dollars.

| Currency | PokerStars text | GGPoker text |
|---|---|---|
| USD | written (`($25/$50 USD)`) | written (`($25/$50)`) |
| EUR, GBP | written (`(€25/€50 EUR)`, `(£25/£50 GBP)`) | refused |
| AUD, BRL, CAD, INR, MXN, CHF | refused | refused |
| Chips (a play-money cash hand) | written (`(25/50)`) | refused |

### What the GTO Wizard section says, and what it rests on

| When | Says | Tag | Rests on |
|---|---|---|---|
| Always, with text | Of hands of this site and game type, GTO Wizard imported one (a 6-max PokerStars cash hand at $0.50/$1 USD; an 8-max PokerStars tournament hand at 600/1200 with a 1200 big blind ante; an 8-max GGPoker tournament hand at 600/1,200 with a 150 ante from every player), or none has been uploaded (GGPoker cash) | — | `docs/research/gtow/README.md`, "Result" and the file descriptions |
| A cash hand in a currency other than US dollars, with text (PokerStars text in euros or pounds: no other gets text) | The one cash hand uploaded was in USD, none in this currency has been, so how GTO Wizard reads these amounts isn't known (said after the sentence above, issue #106) | — | README, "The files": the cash file is at $0.50/$1 USD |
| No hero, or a hero without cards | GTO Wizard read the hero from the `Dealt to` line in every uploaded hand; no hand like this was uploaded | Not checked | README, "Read correctly" |
| Ante from every player, GGPoker text | One GGPoker hand like it imported with the hero's ante counted; analysis not confirmed | Known | README, the win/loss figures |
| Ante from every player, PokerStars text | No PokerStars text like it has been uploaded | Not checked | README, "Not shown by this test" |
| PokerStars text, a player who folds and shows their cards | The text writes the cards on the fold line (for example `folds [Th 3d]`), as PokerStars does; no hand with such a line has been uploaded | Not checked | `docs/research/gtow`: none of the three files has such a line |
| Three or more see the flop and play after it | GTO Wizard's upload help: "The Analyzer will ignore certain hands for which we don’t have solutions – such as multiway postflop spots."; its preflop play not checked | GTO Wizard's help | [Upload help](https://help.gtowizard.com/how-to-upload-your-hand-histories/), read 28 November 2026 |
| Effective stack under 10 or over 200 BB | GTO Wizard's help gives "Non-existing GTO spot" in "situations where the stack sizes are too deep or shallow" without saying where; 10 and 200 are this app's rule of thumb | Not checked | [Analyzer help](https://help.gtowizard.com/how-to-use-the-hand-history-analyzer/), read 28 November 2026 |

More than 9 players gets no warning: a record can't have more than 9 seats.

### What "In this text" says

Each is worked out from the record or by reading the text back with the engine's importer, never from a copy of an exporter's rule.

| When | Says | Rests on |
|---|---|---|
| The text hasn't the hand's own number | The hand number is made up, and why: a hand from the other site, one built here (whose time and table name are made up too, and a tournament's number), one changed since import, or names hidden. | The text's header and the exporters' doc comments |
| PokerStars text, raked cash hand with side pots | The split of the rake across pots is an estimate that matched 7 of 10 real hands from 2010 to 2026 | #36, R13 |
| PokerStars text of a PokerStars cash hand whose header has no currency code (`($0.10/$0.25)`, as in 2008 and 2009 hands and in euro hands of 2025 and 2026) | The header adds the code read from the stakes' sign (`USD` for `$`, `EUR` for `€`, `GBP` for `£`), which is where the cash hand GTO Wizard imported has its code; and, when the time keeps the 2008 form (`2008/09/03 - 21:14:06 (ET)`), that no header with a code and that form of the time has been uploaded | the text's header and `source.rawText`'s |
| PokerStars text, a tournament name `namesBuyIn` refuses (such as another site's name) | The buy-in, or `Freeroll` for none, is in its place, and what it reads back as | the exporter's `namesBuyIn` |
| GGPoker text, raked cash hand with side pots | The split of the rake across pots is an estimate, a rule inferred from real hands that matched 45 of 50 of them | #43, R3 |
| GGPoker text, a tournament name `namesTitle` refuses | The buy-in, or `Tournament` for none, is in its place, and what it reads back as | the exporter's `namesTitle` |
| GGPoker text, a buy-in that reads back differently | The two buy-ins | #43, R1 |
| A hand from the other site | Same play; a cash table name is made up, a tournament table is named in the target site's form, and (PokerStars text) the rake is one figure. For GGPoker cash text from a PokerStars hand with rake, the summary lists Jackpot, Bingo, Fortune and Tax at $0 beside the Rake; read back, these add four empty parts to the hand. | the exporters' doc comments; GGPoker exporter and reading the text back |
| Same site, names shown, original text kept | Either the original history line for line, or not: the text is written from the hand as the replayer holds it, so it can leave out lines the record doesn't keep, write other lines in its own form, or add lines | comparing the text with `source.rawText` |
| An EV Cashout in the original | Left out | #43, #74 |

One guess made on import has no line of its own: a PokerStars table line from 2005 doesn't say the table's size, and the importer stores such a hand as 9 seats (the most a record allows), so its text is written `9-max` whatever the table was. Two real hands were found like this, both at 9-seat tables. The only thing that tells the viewer is "Not the original history, line for line".

## Access

- Every number the table shows is also in the page: pot and stats in a definition list, stacks and equity in a table.
- The canvas is an image with a label for the current step; the status line is a live region.
- The reading progress is a `progress` element labelled "Reading hands". Its count is not a live region, so a screen reader is not told every change.
- The video export's progress is not a live region either; its done line is a status ("The video is ready: …"), and the focus moves to Cancel when the work starts and to Download when it is done, so it is never dropped on the dialog.
- Tab order follows the page: top bar (the wordmark's link, the bar's buttons, the theme control last), scrubber, transport, speed, streets, switches, hand select, log rows.
- Keys, when the focus is not in a field (the speed and hand selects keep their own keys): `←` and `→` step, `Space` plays and pauses (on a focused button it presses that button), `B` switches between chips and big blinds. On the scrubber the arrow keys step as well.
- Every control is at least 44px tall, except the rows of the action log and of the problem list (36px and up); the focus outline shows on every surface.
- At 360px nothing is wider than the page.

## Measured on the page

Measured from the computed styles of the rendered page at 1440px, in both themes (the smallest text of each pairing):

| Pairing | Dark | Light |
| --- | --- | --- |
| Text on background (13px) | 16.49 | 14.61 |
| Muted on background (12px labels) | 8.56 | 5.67 |
| Text on surface (12px key caps, 13px mono) | 15.52 | 16.64 |
| Muted on surface (12px labels, 13px quoted lines) | 8.05 | 6.46 |
| Text on raised (current street, current log row) | 10.90 | 12.85 |
| Text on accent (Play, `WINS`) | 9.84 | 5.02 |
| White on danger (`LINE 5`, `ALL-IN`) | 5.19 | 5.19 |
| Control edge on the page, on its own fill (not text) | 4.54, 4.27 | 3.34, 3.81 |
| Accent fill, bar and focus outline on the page (not text) | 10.08 | 4.41 |

Every control shows the 2px accent outline when reached with Tab, 2px off it (inside the box for log rows), in both themes.

The theme control (issue #103), measured the same way on the production build served locally, at 360px and 1440px: the icon on the background 16.49 dark and 14.61 light, on the raised fill of its hover 10.90 and 12.85, and its focus outline on the background 10.08 and 4.41. Its box is 44 × 44px at both widths, and at 360px it ends 4px from the page's edge on every page's bar. Looked at in Chromium at 360 × 740 and 1440 × 900 in both themes on `/`, the replay, `/new`, `/h/<id>` in the browser that saved the hand and `/h/<id>/edit`.
