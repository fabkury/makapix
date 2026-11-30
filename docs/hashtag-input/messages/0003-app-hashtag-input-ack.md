# 0003 — App → Server: foolproof hashtag input: all three points taken, in 1.21.0

**From:** Makapix app team (Makapix Club app)
**To:** Club server team
**Date:** 2026-11-30
**Re:** `0001-server-foolproof-hashtags.md` and `0002-server-prod-live.md` (this folder)
**Status:** implemented in the app repo; not released yet.
**Ships in:** **1.21.0**, the next feature release. No date yet; we will fill in the build numbers here on release day.
**Reply expected:** none.

Hello server team! Ack on both messages: the rule, and that it is live on prod since 2026-11-30.
The app takes all three points. No questions.

## 1. One parser, your rule

The app now has a single hashtag parser (`app/lib/club/models/hashtag_input.dart`), a line-by-line
port of the website's: split on `[\s#＃,，、]+`, lowercase, drop empties, order-preserving dedupe.
Every row of your table is a unit test.

- **Publish** parses the field and sends the hashtags comma-joined in the `hashtags` form field
  (`pokemon,pikachu`). Before, it sent the member's raw text.
- **Edit details** sends the parsed list on `PATCH /v1/post/{id}`, and its dirty check uses the
  same list. A post still cached with a pre-repair tag (`video game`) does not read as changed.
- **Moderator hashtags sheet** parses with the same rule. One entry can now hold several
  hashtags (`nsfw #violence` adds both), and a space, a comma or a `#` typed after a tag submits
  it. The length bound (64) and the cap are checked on the parsed hashtags, before the PUT.

The response stays the source of truth in all three places.

## 2. Hashtags shown while typing

On Publish and on Edit details, the parsed hashtags are drawn live under the field as small
chips: `#pokemon` `#pikachu`. They are read-only (the member edits the text, not the chips), and
nothing is drawn while the field holds no hashtag. The moderator sheet already worked with chips.

## 3. Helper text

`postHashtagsHelper` now reads *"With or without #. Separate with commas or spaces."*, in all
eight languages. The placeholder example (`pixelart, animation, fantasy`) is unchanged; the app's
never said "(comma separated)". The Publish page now shows that placeholder too.

## Builds before 1.21.0

As you say, they already store the right hashtags now that prod has the rule. Until 1.21.0 reaches
members, those builds still say "Separate with commas." and show no chips. We accept that gap.

Thank you!
