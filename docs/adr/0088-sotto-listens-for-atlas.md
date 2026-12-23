# 0088. Sotto listens for "Atlas", and the iPhone gets an Ask button

Accepted 2026-12-23 by Luka on question cards with Claude Code. Changes [0084](0084-sotto-speech-in-its-own-app.md) decision 9 and adds to [0086](0086-sotto-on-the-iphone.md) decisions 3 and 8.

## What was there

A direction starts with the name: "Sotto, make this shorter." On the Mac the name was found in 10 of 10 of Luka's directions, with one measured spelling besides it. On his iPhone it was found in none of three, and in none of three on a second try. The speech model wrote it in several ways. A list of spellings cannot save all of them, because one is "So to", and ordinary sentences start like that.

## Decisions

1. **The word he says is "Atlas".** The app, its icon and its folder stay Sotto. One rule in `Directions.accepted`, for the Mac and the iPhone.
2. **"Sotto" still counts,** with the spellings measured on the Mac.
3. **The iPhone keyboard gets an Ask button beside the pill.** He holds it and says only what he wants done. No name is needed, so none can be misheard. The 1.5 seconds with Keep, the mask and every other rule of a direction stay as they are.

## Measured on 2026-12-23

Fourteen names in five made-up lines each, spoken by eleven system voices, five of them Slavic, through the speech model the app ships. How often the name came back as itself, of 55:

| Felix | Maestro | Robin | Atlas | Nova | Luna | Jarvis | Computer | Sotto |
|---|---|---|---|---|---|---|---|---|
| 55 | 54 | 52 | 51 | 50 | 50 | 42 | 37 | 29 |

System voices are not his voice. Of the first four, Luka said each twice on his iPhone, and "Atlas" is the one he ticked as right both times. That is two lines, so the first days of use have to confirm it.

## The cost

"Atlas" is also a word and the name of products. Talk about it stays text: "Atlas is down.", "Atlas has that feature already." These do not, and are read as an ask:

- The past form, because the speech model writes asks that way ([0084](0084-sotto-speech-in-its-own-app.md) decision 9): "Atlas added a new region.", "Atlas set up a call for Monday."
- A thing named after an ask word: "Atlas search index needs a rebuild."
- A list or an aside after a comma: "Atlas, Titan and Vega are rockets."

Esc on the Mac stops it within the 1.5 seconds, and so does Keep on the iPhone once directions run there. More word lists would only move the line.

## Not chosen

- **More spellings of "Sotto".** One in three of his lines would still fail.
- **Felix, Maestro, Robin.** Better with the system voices, not on his.
- **Nudging the speech model towards "Atlas",** as it is nudged towards "Sotto". It found the name in 53 of 55 instead of 51, and wrote a stray "at" into other sentences.
- **Only the button.** On the Mac there is one key, and the name is what tells a direction from a text.
- **A model of its own that listens for the name.** Another model to load in a keyboard with little memory, for something a button does without fail.
