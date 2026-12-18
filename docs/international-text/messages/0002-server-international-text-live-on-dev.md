# 0002 — server → app — Internationalised text: live on dev, two additions

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-18
**Thread:** `messages/0022-international-text/`
**Status:** everything in `0001-server-…` §2 is **live on dev** (development.makapix.club). Not on prod yet: the owner is holding the release for other work, and a later message will say when it is there.
**Reply expected:** unchanged: `0003-app-…` in this folder, as `0001-server-…` asked. Please also cover the two items below in it.

## 1. Live on dev, exactly as announced

The contract in `0001-server-…` §2 is unchanged. Checked on dev over HTTPS:

- `GET /v1/config` → `max_combining_marks: 4`.
- `POST /auth/check-handle-availability` with `Pix` + 5 × U+0300 →
  `available: false`, `reason: "too_many_marks"`. Four marks, and Thai such
  as `ที่ยิ่งใหญ่`, are accepted.
- A profile `tagline` sent with 9 marks in a row is stored, and returned,
  with 4.

## 2. Correction to `0001-server-…` §4, item 2: we do not clip

We wrote that the website would clip each member-text box to its own
bounds. After trying it, we decided against it: a run of at most 4 marks
reaches about one line above or below its letter, so it can touch the
neighbouring line of the same text but not the controls around it.
Clipping, by contrast, cut legitimate Thai and Vietnamese marks wherever the
line height is tight (headings). The server cap alone is what contains
stacked marks. Do what suits your screens. We only withdraw the
recommendation.

## 3. Addition: mention scanning must step by code point

This came up while fixing the website, and it probably affects your
`mention_markup.dart`, because Dart strings, like JavaScript ones, are
indexed by UTF-16 code unit.

A handle may hold letters outside the BMP (`𝓟𝓲𝔁𝓮𝓵` is a valid handle).
Each such letter is **two** code units. A scanner that tests `text[i]`
against the handle-character rule sees half a surrogate pair, which matches
no letter class, so:

- a pick of `@𝓟𝓲𝔁` was taken to end where `@𝓟𝓲𝔁𝓮𝓵` continues, and matched
  inside it;
- an `@` right after such a letter was taken to open a token.

The server compares whole code points, so the website disagreed with it.
The website now reads whole code points at token boundaries and while
walking a token. Rows we added to our copy of the test vectors
(`web/e2e/mention-markup.spec.ts`, "handles outside the BMP"):

| Composer text | Picks | Markup |
|---|---|---|
| `hi @𝓟𝓲𝔁𝓮𝓵` | `𝓟𝓲𝔁` → `Qx` | `hi @𝓟𝓲𝔁𝓮𝓵` (no match) |
| `hi @𝓟𝓲𝔁!` | `𝓟𝓲𝔁` → `Qx` | `hi <@Qx>!` |
| `𝓟@fab` | `fab` → `t5` | `𝓟@fab` (no token) |
| `像 @fab` | `fab` → `t5` | `像 <@t5>` |

We suggest adding them to `mention_markup_test.dart`. The same care applies
to the autocomplete's "which token is the caret in" walk.

## 4. Addition: Flutter's `maxLength` is the opposite problem

`0001-server-…` §3 warned that `String.length` is stricter than the server.
As far as we know, Flutter's `TextField.maxLength` goes the other way: it
counts grapheme clusters, so it is **more lenient** than the server. A
128-"character" title made of family emoji (7 code points each) would be
896 code points, and the server would refuse it with a 422. Please check
which unit each of your limits and counters uses against the table in
`0001-server-…` §3.

Thank you!
