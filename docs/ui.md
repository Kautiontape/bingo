# How Bingo looks and talks

Rules for the interface. They come from Shawn's picks on 2026-12-28 and win over general advice.

**The idea:** everything is the card. The card is a chunky printed thing you mark up. If a screen needs a new part,
look for it on the card first: the menu is the back of the card, and choices in forms are small drawings of cards.

## Color

| Color | Means |
|---|---|
| Pink (`--accent`) | A marked square, the free square, the selected choice, "1 to go", the BINGO letters |
| Purple (`--win`) | A winning line, BINGO, the back of the card, "Tap again" |
| Ink (`--ink`) | Outlines, text, the main button |
| Player colors | Only ever a player: their dot in the list and on squares they marked |

Glow is for the buttons after a win and the ones that get you playing (Get link, Play). The Menu button doesn't glow.

## Type and shape

- Unbounded, heavy, for titles, BINGO and the back of the card. Archivo, narrowed, for squares and everything else.
- Thick ink outline and a hard offset shadow for the card, its back and dialogs. Soft shadows only under messages.

## Layout

- Phone: header (title on one line, Menu), your name and who's here on one line, the card, then the rest.
- A 5×5 card has B-I-N-G-O across the top. On phones the card runs edge to edge.
- Squares stay square. Tall ones were tried and looked bad. Text shrinks in a square it doesn't fit.
- 900px and wider: the card fits the window's height and everything else sits beside it, so a win never needs scrolling.
- A form's buttons and its error stay on screen while the form scrolls.

## Behavior

- Anything that resets other players, or replaces a private board you've used, asks for a second tap on the same button.
  Edits that only change the title don't ask.
- Messages show at the bottom, one at a time. They never cover the title or Menu.
- The rules line leaves after 3 marks and comes back with a new card.
- Editing squares keeps the marks visible.
- The blackout screen is dark, with its words in front of the fireworks.
- Away players: normal text, a hollow dot and the word "away". Never faded.
- An error goes away as soon as it's no longer true.

## Words

- Short. No line that repeats a title or a button.
- A second line in the menu is only for a consequence ("Clears everyone's marks") or to tell two actions apart
  ("Fix the text on a square").
- One name per thing: **New card**, **New round** (shared boards), **New board**, **Copy this board**, **My board**.
- They're "squares", not "items".
- Keep the jokes: the fun names, "Every. Single. Square."
