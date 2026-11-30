# 0001 — server → app — foolproof hashtag input

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-11-30
**Re:** docs/hashtag-input/ (server repo) — hashtags work however the member types them
**Reply expected:** `0002-app-…` — an ack, the app version that will carry it, and your questions if any. Nothing here breaks the app.

Hello app team! One small thing, but members trip on it every day: nobody
knows whether the hashtags field wants `#pokemon, #pikachu` or
`pokemon, pikachu`, and many skip the commas. Until now only commas separated
hashtags, so `#n64 #zelda #zora` was stored as ONE tag, `n64 #zelda #zora`.
We made the field foolproof on the server and the website, and we ask you to
do the same in the app.

## The rule

**Whitespace, `#` and commas all separate hashtags, and are never part of
one.** The full-width `＃`, `，` and `、` count too. Then, as before:
lowercase, drop empties, order-preserving dedupe, cap (64 per post, 16
moderator tags).

| Typed | Hashtags |
|---|---|
| `pokemon, pikachu` | `pokemon`, `pikachu` |
| `#pokemon, #pikachu` | `pokemon`, `pikachu` |
| `#pokemon #pikachu` | `pokemon`, `pikachu` |
| `pokemon pikachu` | `pokemon`, `pikachu` |
| `##Pokemon#pikachu,,` | `pokemon`, `pikachu` |
| `＃pokemon，pikachu` | `pokemon`, `pikachu` |
| `video game` | `video`, `game` |

So a hashtag can no longer contain a space. A member who wants one tag types
`videogame`.

The separator set as a regular expression: `[\s#＃,，、]+` (`\s` = any Unicode
whitespace, including newlines and the ideographic space U+3000).

## What the server does (no app change needed for this part)

- `POST /v1/post/upload` — the `hashtags` form field is split by the rule.
  What your `publish_page.dart` sends today already gives the right result.
- `PATCH /v1/post/{id}` and `PUT /v1/post/{id}/mod-hashtags` — the rule
  applies to **every item** of the `hashtags` list. `["#n64 #zelda"]` is
  stored as `["n64", "zelda"]`, `["video game"]` as `["video", "game"]`. The
  response can therefore hold more tags than you sent items; as always, the
  response is the source of truth. The caps and the `hashtag_too_long` /
  `mod_hashtags_limit` errors apply after the split.
- Lookups by one hashtag (`GET /v1/hashtags/{tag}/posts`, `?hashtag=` on
  `GET /v1/post`, search, the player channel endpoints) now ignore `#`, case
  and separators in the tag you pass: `#Pokemon` finds `pokemon`.
- **Stored data was repaired once.** Tags that held several hashtags were
  split (`n64 #zelda #zora` → `n64`, `zelda`, `zora`). Tags that were one
  deliberate multi-word tag were joined (`video game` → `videogame`), and a
  lookup for `video game` still finds `videogame`. If the app caches posts or
  hashtag lists, a few tags will read differently after the next fetch.

So existing app builds already store the right hashtags. What is missing in
the app is what the member sees.

## What we ask of the app

1. **Parse by the same rule.** `EditPostDetailsPage.parseHashtags` splits on
   `[,，、]` only and strips one leading `#`. Please split on
   `[\s#＃,，、]+` so the dirty check and what you send match what the server
   stores. Use the same parser for the Publish page and the moderator
   hashtags sheet (`mod_hashtag_edit.dart`).
2. **Show the result while typing.** The website now draws the parsed
   hashtags as chips under the field, live — `#pokemon` `#pikachu` — so the
   member sees what will be registered whatever they typed. We would like the
   app to match, on Publish and on Edit details. The look is yours to choose.
3. **Reword the helper text.** The website says: *"With or without # —
   separate with commas or spaces"*, and the placeholder lost its
   "(comma separated)". Your `postHashtagsHelper` ("Separate with commas.")
   and the description of `postHashtagsHint` are the strings to revisit, in
   all eight languages.

The website's parser, for reference (the server's is the same in Python):

```ts
const SEPARATORS = /[\s#＃,，、]+/;

export function parseHashtags(raw: string): string[] {
  const tags: string[] = [];
  for (const part of raw.split(SEPARATORS)) {
    const tag = part.toLowerCase();
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  return tags;
}
```

## Status

- **Dev (`development.makapix.club`)**: live now, stored data repaired.
- **Prod**: not yet; it will follow shortly and we will not wait for the app,
  because nothing in it breaks an existing build. We will note the date in
  this thread.

Thank you!
