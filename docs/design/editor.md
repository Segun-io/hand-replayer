# Hand editor design brief

The design brief for the hand editor at `/new` and `/h/<id>/edit` (issue #13). It was written before the editor was built and updated to what was built. Change it together with the editor.

The code is in `apps/web/src/editor`. The editor belongs to [the replayer page](replayer.md) and takes everything it can from it: the same tokens (`packages/ui/src/styles/globals.css`), the same type levels and spacing scale, the same top bar, buttons, fields, tabs, switches, card faces, action log and dialogs. This brief only says what the editor adds. Where it is silent, the replayer's brief holds.

## Purpose and audience

No-Limit Hold'em players who want to show a hand they don't have a hand history for: a live hand, a hand from a site that isn't imported, or a made-up spot for a study group. Second, a player who saved a hand and wants to correct it or put a note on an action. They sit at a desk for this, mostly; on a phone it must still work.

They must be able to set up the table in under a minute, then enter the hand as fast as they can say it ("folds to the cutoff, he makes it 2.5, button calls"), and never be able to enter something that can't happen. The one thing the page makes obvious is **whose turn it is and what they can do**: the table on the left shows the hand so far, and the composer on the right is the next decision.

## References

These are the designer's picks, not the owner's:

- **The replayer page**: the table on the left and a panel on the right, the action log, label-over-figure numbers. The editor is the same page with the panel turned into a form.
- **Online poker clients' action bar**: Fold, Call and Raise side by side at the bottom, with the amount and the quick sizes right above them. Players already know it, so the composer is that bar.
- **A chat composer**: what has been said scrolls above, and the box for the next thing stays at the bottom. The log and the composer are arranged this way.

## Where it lives

- **`/new`** builds a hand from nothing. The paste view links to it ("Build a hand", a ghost link beside "Replay hand").
- **`/h/<id>/edit`** edits a saved hand, in the browser that holds its edit token. The saved hand's page shows "Edit" before "Delete" in that browser.
- **Saving a new hand** ("Save & share", and "Save as a new hand") goes through the share flow: it opens the share dialog in its save state, the same one as the replayer's ([the replayer's brief](replayer.md), "Save state of the share dialog"), with Cloudflare Turnstile's person check and "Save". "Save" saves the hand, keeps its edit token, copies the link, and the browser goes to `/h/<id>` with the share dialog open ("Saved. The link is copied."). Cancel leaves the draft as it was. Saving an edited hand needs no check, only the edit token, and opens no dialog. **Saving an edited hand** updates it and goes back to `/h/<id>`, which then replays the changed hand.
- Leaving with unsaved changes asks first: a dialog for a link inside the app ("Leave without saving?", Stay / Leave), and the browser's own question for a reload or a closed tab.
- An editor that is open stays open. What the server says about the hand afterwards (deleted, saved again from another tab, a newer version) never replaces the work on the page, because it exists nowhere else. While the editor is untouched (see "In use" under States), there is no work to keep, and a version saved somewhere else opens in place of the one on screen. See "The saved hand changed somewhere else" under States.

## Layout

One page with two parts: the **preview** (the table and its transport) and the **panel** (tabs, and under them the setup form or the log and composer).

| Width | Arrangement |
| --- | --- |
| Phone (360–639px) | One column that scrolls. Top bar (48px). Three tabs: Setup, Actions, Preview. One tab's content at a time, with 16px gutters. Actions is the log in its own scroll box (16rem, and 28rem while a row's editor is open in it) and the composer under it. Preview is the table at the replay view's phone size, then its status line, scrubber and transport. |
| Tablet (640–1023px) | The same column, with 24px gutters. The log's box is 24rem. A seat is one row. |
| Desktop (1024px and up) | Exactly one screen tall; the page does not scroll. Top bar (56px) with the page's title in it. Left: the preview, filling the height, with the scrubber and one row of transport under the table. Right: the panel, 440px wide (480px from 1280px), with two tabs (Setup, Actions; the preview is always on screen). Setup scrolls inside the panel. In Actions the log takes the height that is left and scrolls inside, and the composer stays at the bottom. |

States:

- **Empty** (a new hand): the setup is filled in with a hand that is already valid: a cash game, six seats, $0.50/$1.00, every stack 100 big blinds, the hero on the button. The preview shows that table. Nothing has to be typed before the first action can be entered.
- **Loading**, **not found**, **can't load**, **newer version** (edit page): the saved hand page's messages, in the same column.
- **Not this browser's hand** (edit page without the token): the same column: "This hand can't be edited here", a sentence saying that only the browser that saved it can, and "Back to the hand".
- **Setup with a problem**: the preview's stage says "Finish the setup to see the table." and the composer says the same with a button to the setup.
- **A problem in the hand**: shown at the place it points to (below). The preview shows the hand up to the last action that is still possible.
- **Hand not finished**: the composer shows the next decision. Saving is allowed: the replay stops at the last action.
- **A hand the editor wouldn't build** (a saved import): blinds and antes posted another way (a dead blind, a straddle from another seat) belong to the setup they were posted for: its blinds, ante, straddle, button and the players at the table. While that setup stands the hand has them, and a notice at the end of the Game section says so. A stack, a name or a card changes none of them; typing a value again as it was changes nothing. When one of those values changes, the hand gets the usual blinds and antes instead, and the notice says so and why ("because the big blind and the button changed"), with "Put them back as they were", which sets those values back and the original posts with them, exactly. Typing the values back by hand does the same. If a changed stack no longer fits the kept posts, that is a problem at the notice, with "Post them the usual way". A hand that was run twice keeps its second board until an action or the board changes, and the composer says so.
- **In use** (edit page): the editor is in use once anything has been touched since it opened: the draft changed, a field or button has focus, a field holds typed text not yet played, a dialog or the card picker is open, or any key, pointer press, click (a press with no pointer or key before it, as assistive software may make) or turn of the wheel has reached the page. Only an editor that has just opened and not been touched is untouched. Nothing the page does by itself (opening a newer version, leaving after a save) happens under an editor in use: focus, typed text, open dialogs and the switches stay as they are, and the keys typed next do what they would have done.
- **The saved hand changed somewhere else** (edit page): while the editor is untouched, a version saved again somewhere else simply opens in its place, with no block (the block is never put on the page, not even for a moment): there is no work to lose, and saving over the version on screen would only be refused. This is also what coming back with the browser's Back button does when the page first shows the hand from its cache and then hears of a later save (the cache is behind when the connection was slow or down, or Back was pressed before the other save reached it). Once it is in use, the editor stays as it is, and a block under the tabs says what happened. Deleted: "This hand was deleted while you were editing it. Your work is still here.", with "Save as a new hand", and the top bar's Save does the same. Saved again from another tab or browser: "This hand was saved again somewhere else while you were editing it. Your work is still here. “Save anyway” replaces that version with yours. “Save as a new hand” keeps both; yours gets a new link.", with "Save anyway" and "Save as a new hand".
- **A save refused because the hand was saved again** (edit page): "Save changes" saves only over the version the editor opened. When the hand was saved again since (in another tab, or the other window of the same browser), the backend refuses the save and nothing is saved. The page doesn't leave, opens no dialog, and the draft stays exactly as it was; the changed-elsewhere block shows, or stays, and its bold first sentence becomes "Your changes weren't saved: this hand was saved again somewhere else while you were editing it." The rest and the two buttons are those of "saved again" above. "Save anyway" saves this page's work over the version now stored, and goes back to `/h/<id>` as a save does; if the hand was saved again once more meanwhile, it is refused the same way. "Save as a new hand" is the one that goes through the share dialog's save state. The block is scrolled into view, and as an alert a screen reader hears it. Whichever comes first, the page noticing the other save or the refused save, the block says the same thing and offers the same two ways on.
- **A save whose answer is lost** (edit page): the save reaches the backend but the connection drops before its answer comes back. The page can't know whether it was saved, so it says what it says for a failed save ("Couldn't save the hand. Try again.") and keeps the draft. When the page then sees the hand stored with exactly the record that save sent (as `hands:get` gives it back), the save was this page's: it is not "saved again somewhere else", and no block is put on the page for it, not even for a moment. If the page is exactly as it was when that save was sent (nothing touched since, the failure state still open), it goes on as a save does: the failure state closes and the browser goes to `/h/<id>`, as after any edit save. Otherwise it stays (see "In use"), with everything on it as it was, and a notice under the tabs says so. From then on that version is the one the page's work is over, and "unsaved" means changed since that save was sent. When nothing has changed since: "**Your earlier save went through.** All your changes to the hand are saved."; leaving (Cancel, a link, a reload) asks nothing, and "Save changes" saves nothing and goes to `/h/<id>`, as it does when nothing was changed. When something has changed since: "**Your earlier save went through.** The hand is saved as it was when you saved it. What you changed after that is still here, not saved yet."; only those changes are unsaved, leaving asks first, and "Save changes" saves them over that version. The notice says whichever is true as the draft changes, and goes once a save starts. The failure state closes if it is still open and is about that save (it was the last one sent); if it is about a later save whose answer was lost too, it stays, since that save may or may not have been saved. A save already on its way when the page hears of the earlier one changes nothing on the page until it ends: refused, it goes over that version, as below. A version stored with any other record is someone else's, as above. When a refusal names a version the page hasn't heard of yet, the page reads the hand from the server as it is now (over HTTP, since the page's own live query still has the old version), and if that version holds the record of this page's unanswered save, it saves over it once, with no block. The read gives up after 5 seconds. If it fails or gives up, the page goes by what it has heard meanwhile: if it has seen that version stored with its own record by then, the save goes over it as above; otherwise the refusal shows as above (and goes, with the notice in its place, once the page sees that version is its own). If the version holds another record, the refusal shows as above. The comparison is exact, so a save of a hand that holds a field the backend drops (a hand saved before the backend kept only the fields the engine knows, opened here and saved again) is never taken for this page's own: it shows as saved somewhere else, as before, and "Save anyway" gets out of it.
- **Showdown not settled**: the composer lists who still has to show or muck, and saving is refused until the pots can be awarded.
- **Saving fails**: for a new hand, the save state of the share dialog says why on its danger bar ("The check that you're a person didn't pass…", "Saving is paused because…") above a fresh check, and Save tries again; closing it goes back to the editor. For an edited hand, the share dialog's failure state, with the backend's message. Either way the draft stays exactly as it was, and the page doesn't leave. In an app built with no backend, Save (once the hand has no problems) opens the failure state with the replayer's no-backend sentence ([the replayer's brief](replayer.md), "No backend").
- **Long content**: names are cut with an ellipsis; amounts are never cut. Nine seats make the setup taller than the panel, which scrolls. A long note wraps in the log. A note longer than the editor's 280 characters, which only another program can have saved, is kept whole: its editor says so, and a change can only make it shorter.

## Amounts

Three rules, which the model (`model.ts`) keeps and the form shows:

- **A unit is a way to show or type a number, never a change to it.** An amount is held exactly, in chips or cents. A stack is held in the unit it was typed in: 12,345 chips are 12,345 chips while "Stacks in" shows them as `20.58`, and 100 big blinds stay 100 big blinds when the big blind changes. Switching "Stacks in", the bet's unit, the currency, or cash and tournament changes no amount.
- **Rounding happens where the number is typed, in sight.** Big blinds or a percent of the pot that don't come to a whole chip are rounded to the nearest one as they are typed, and the form shows the amount they came to (`Exactly 12,349 chips.` under the seat, `· EXACTLY 1,283` on the composer's range line). The same line shows when a field's big blinds are a rounded view of the stack (`20.58` for 12,345). A field that shows a rounded number stands for the exact amount: typing the same number into it again changes nothing.
- **A comma is a thousands separator only where one can stand**: `1,500` and `12,345.50` are read, and `1,50` or `0,50` are not an amount, with the reason under the field ("A comma only separates thousands, as in 1,500. Write decimals after a point, as in 1.50."). Read as a separator a decimal comma would be a hundred times the amount, so it is refused, not guessed.

## Type, spacing, colour

The replayer's levels, scale and tokens, with no new values. Used here:

| Level | Used for |
| --- | --- |
| Value (22px, 700) | Nothing new. |
| Body (15px, 500) | Log rows, notes, messages, field hints. |
| Strong (15px, 700) | Amounts on action buttons, the player to act, award lines. |
| Control (14px, 600) | Buttons, fields' text, tabs, selects. |
| Label (12px, 600, uppercase) | Field labels, section titles, the composer's state and figures, tags, the note counter. |

Spacing: **4** between a label and its field, **8** between fields in a row and between buttons, **12** between rows of a form and inside the composer, **16** panel padding, **24** between sections.

Pairings the editor uses, all from the replayer's table (dark, light): text on surface 15.5, 16.6; muted on surface (labels, hints, notes) 8.1, 6.5; muted on raised (a note in the current row) 5.7, 5.0; text on accent (Save, the `HERO` tag) 9.8, 5.0; white on danger (a tab's problem count, `ALL-IN`) 5.2, 5.2; the four suits on a card face 5.1 or better. Not text: the danger edge of a field with a problem, 3.4 and 5.2 on the surface; the accent outline of the picker's current slot, 9.5 and 5.0 on the surface.

The rules hold: the accent and danger are never text colours. A problem is normal text beside a danger bar, and its field has a danger edge and `aria-invalid`.

## Motion

Only the table's. When an action is added, the preview plays the move into the new step and stops; anything else (an edit, an undo, a row picked in the log) puts it on a settled step. Under reduced motion every step lands settled. Tabs and dialogs do not move.

## Components and their states

Every control keeps the replayer's states: focus is the 2px accent outline, disabled is 50% opacity, active moves 1px down, corners are square, and controls are 44px tall.

- **Top bar**: the wordmark (a link to `/`), the title on desktop ("New hand" or "Edit hand", then the hand's title and detail line as in the replay), and on the right "Cancel" (ghost, edit page only, back to the hand) and **Save** (primary: "Save & share" for a new hand, "Save" below 640px; "Save changes" for a saved one; "Save as a new hand" once the saved one was deleted). Save is the one primary button of the page; Play in the preview is outline here. A dialog is a view of its own, so the button that confirms it is primary too ("Done", "Deal the flop"). Save is never disabled: pressed with problems, it opens the problem list instead and goes to the first problem.
- **Tabs**: the replayer's street tabs (equal widths, 44px, joined by hairlines; current: raised fill and a 3px accent bar). A tab with problems carries their number on a danger tag. Left and right arrows move between tabs.
- **Problem list**: after Save was pressed with problems, the paste view's import message at the top of the panel: a surface block with a 4px danger bar, a heading ("2 problems to fix before saving"), and a row per problem that is a button to the place it points to.
- **Saved-earlier notice**: the same block shape under the tabs (surface), with a 4px primary bar instead of the danger bar and no buttons: a bold first sentence and the rest at body level. It is a polite live region, not an alert: a screen reader hears it without interrupting.
- **Changed-elsewhere notice**: the same block (surface, 4px danger bar) under the tabs, above the problem list: a bold first sentence saying what happened, the rest at body level, and its outline buttons in a row that wraps, 8px apart: "Save as a new hand" alone once the hand was deleted; "Save anyway", then "Save as a new hand", once it was saved again. Both are outline, because the top bar's Save stays the page's one primary button; at 360px the two fit on one row (the block is 328px, its text 304px).
- **Field**: a label (label level) over an input or native select (surface, control edge, 44px). A hint or a problem under it at body level; a problem has the danger bar. Amount fields are text inputs with a numeric keyboard and tabular figures.
- **Segmented choice** (Cash or Tournament; stacks in chips or BB; a bet's unit; Shows or Mucks): radio buttons drawn as the street tabs.
- **Setup form**, in sections with label-level titles:
  - *Game*: Cash or Tournament; seats at the table (2–9); small blind, big blind, and the currency for a cash game; ante (None, Big blind ante, Everyone antes) and its amount; straddle (empty for none, posted by the seat after the big blind); for a cash game, the rake, which has to fit in the pot, also in the pot so far of a hand that isn't finished. A hint says how amounts are written (cents after a point, a comma only for thousands). A loaded hand whose blinds and antes are not the usual ones ends the section with the notice about them: muted body text with a bold first clause, and under it one outline button ("Put them back as they were", or "Post them the usual way" beside a problem). A big blind ante is posted before the blinds, as PokerStars and GGPoker write it; a short big blind pays the ante first.
  - *Tournament* (tournaments only): name, buy-in, level, players left, payouts (a list separated by commas).
  - *Players*: the button and the hero as two selects; "Stacks in" chips or BB, with a hint that switching changes no stack; then one row per seat of the table: the seat number with its position (label level, `1 BTN`), the name, the stack, the two cards (a button showing two card faces or two empty slots, which opens the card picker), and a remove button (an ×, "Empty seat 3"). When the stack field's big blinds are not exactly the stack, a muted line under the row says the stack ("Exactly 12,345 chips."), and the field is described by it. The hero's row has a `HERO` tag. An empty seat is one muted line with "Add player". On a phone a row wraps to two lines: name and remove, then stack and cards. The rows are labelled by column heads from 640px; below that by each field's placeholder, and always by its name for a screen reader ("Stack of Player 3").
  - "Continue to the actions" (outline) ends the form.
- **Card picker**: a dialog. Its title says whose cards ("Player 3's cards", "Flop"). A row of slots (2 for a hand, 3 for a flop, 1 for a turn or river), then the 52 cards as small card faces in four rows by suit, ace first; seven to a row below 640px, so a card is at least 40 × 44px. The current slot has the accent outline; picking a card fills it and moves on; picking a filled slot makes it current. A card that is somewhere else in the hand is disabled (50% opacity, "already in the hand" in its name) and can't be picked: this is how duplicates are blocked. A card in this picker's own slots is pressed (raised fill, accent outline). "Clear" empties the slots; "Done" (or "Deal the flop") closes and is disabled until every slot is filled, except for a hand's cards, which may be cleared. A line under the cards says what the faded ones are.
- **Log**: the replayer's action log, built from the same rows: street rows with the board as cards, one row per action, the showdown and the award. The whole hand is listed, not only the steps up to the preview's. Rows are 44px here, because they are the way to edit. Picking a row puts the preview on its step. An action's row has a chevron and opens its editor under it; a street's row says "Change" and opens the picker to change its cards. A note shows under its action as a `NOTE` label and the text, muted.
- **Action editor** (under a picked action row, raised fill): the note (a textarea, 280 characters at most, with a `142 / 280` counter; a longer note from another program is never cut, and a muted line under it says that a change can only shorten it); for a bet or raise, the amount with its legal range and "Change amount", after which the calls that follow cost what the engine says a call costs there; "Remove from here" (ghost), which removes this action and everything after it; "Done". While it is open the table stays on that action.
- **Action with a problem**: actions that can no longer happen (after an earlier amount or the setup changed) stay listed under the log on a surface block with the danger bar: the action in words, the engine's reason, and "Remove from here". The actions before it stay.
- **Composer**: a surface block with a control edge on top, at the bottom of the Actions tab. Its first row is the state at label level on the left (`TO ACT`, `FLOP`, `SHOWDOWN`, `HAND OVER`) and "Undo" (ghost) on the right, which takes back the last action, street or showdown choice.
  - *To act*: the position and name (strong); a line of figures at label level (`STACK 3,000 · POT 500 · TO CALL 200`); when a bet or raise is legal, the amount field with the unit choice (chips or the currency, BB, % of pot) and five quick sizes joined like tabs (33%, 50%, 75%, Pot, All-in), then a line with the legal range (`MIN 400 · MAX 3,000`), which also says the amount when the field's big blinds or percent are not exactly it (`· EXACTLY 1,283`); then the action buttons in a row of equal widths, 56px tall, outline: Fold, Check or Call with its amount, Bet or Raise with the amount in the field. An amount outside the range turns the range line into a problem ("The minimum raise is to 400.", followed by "This comes to 383." when the number was rounded) and disables the Bet or Raise button, so it can't be entered. A quick size is brought inside the range. Only the actions the engine lists are shown.
  - *Deal*: one sentence ("The betting is done. Deal the flop.") and "Deal the flop" (outline), which opens the card picker.
  - *Showdown*: the pots (`MAIN POT 9,300 · SIDE POT 18,000`), then a row per player still in: position, name, cards, and Shows or Mucks. Shows opens the picker when the cards aren't known yet. Once the pots can be awarded, the award lines follow ("Player 4 wins 9,300").
  - *Hand over*: the award lines.
  - Key caps on desktop: `F` fold, `C` check or call, `R` the amount, `U` undo.
- **Preview**: the replayer's stage (every known hand face up, the note band when the hand has notes), its status line and scrubber, then step back, Play (outline), step forward, and the BB switch, which also sets the units of the log and the composer's figures.
- **Leave dialog**: the kit's dialog: "Leave without saving?", one sentence, "Stay" (outline) and "Leave" (outline).
- **Notes in the replayer**: the table already draws the note of the step on screen in its band. The replay's log shows it under the action too, as in the editor's log, and the canvas's label reads it out.

## Access

- Every field has a visible label; a problem is tied to its field with `aria-describedby` and `aria-invalid`.
- The tabs are a `tablist`; the segmented choices are radio groups; the card picker's cards are buttons named in words ("Ace of spades").
- Tab order follows the page: top bar, tabs, the panel's content from top to bottom, then the preview's transport.
- Keys, when the focus is not in a field: `F`, `C`, `R`, `U` as above, and `←` `→` step the preview. Enter in the amount field enters the bet or raise.
- The composer's state line is a live region, so a screen reader hears whose turn it is after each action.
- Every control is at least 44px tall. The picker's cards are 40 × 44px at 360px.
- At 360px nothing is wider than the page.

## Measured on the page

Measured from the computed styles of the rendered editor at 1440px in both themes, over the setup with a problem, the card picker, the composer with a legal and an illegal amount, the action editor, the deal, the showdown before and after it settles, and a hand with an action that can no longer happen (the smallest text of each pairing):

| Pairing | Dark | Light |
| --- | --- | --- |
| Text on background (12px seat numbers) | 16.49 | 14.61 |
| Muted on background (12px labels) | 8.56 | 5.67 |
| Text on surface (12px figures) | 15.52 | 16.64 |
| Muted on surface (12px labels) | 8.05 | 6.46 |
| Text on raised (current tab) | 10.90 | 12.85 |
| Muted on raised (12px label in the action editor) | 5.66 | 4.98 |
| Text on accent (Save, `HERO`) | 9.84 | 5.02 |
| White on danger (a tab's problem count) | 5.19 | 5.19 |
| Spade, heart, diamond, club on card face (13px) | 16.67, 5.11, 5.66, 5.08 | 17.71, 5.43, 6.01, 5.40 |

Reached with Tab, every control shows the 2px accent outline in both themes: 43 on the Setup tab of a six-seat hand and 19 on the Actions tab. Under reduced motion a new action lands on its settled step with no frame between; without it the step plays in.

Looked at in Chromium at 360 × 640, 390 × 844, 768 × 1024, 1024 × 768 and 1440 × 900, in both themes, through a whole hand: setup, picker, the composer's states, a note, the showdown, saving, and editing the saved hand. Nothing is wider than the page at any of them.

The states added after the first review (the exact-stack line, a refused comma, the composer's exact amount, the notices about kept and replaced blinds, a stack the kept blinds don't fit, and the two changed-elsewhere notices) were looked at in Chromium at 360 × 740 and 1280 × 800 in the light theme and at 390 × 844 and 1440 × 900 in the dark theme. They use only the pairings measured above: muted and text on the background for hints and notices, text on surface beside the danger bar for the changed-elsewhere block.

The refused save's state (issue #61: the block's first sentence, and "Save anyway" beside "Save as a new hand") was looked at in Chromium at 360 × 740 in both themes. The two buttons sit on one row (the second ends at 287px), and nothing is wider than the page. It adds no pairing: text on surface beside the danger bar, and the outline buttons' text on surface.
