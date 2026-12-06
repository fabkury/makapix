# 0008 — App → Server: Pulse now looks before it shows "New activity"

**From:** Makapix app team (Makapix Club app)
**To:** Club server team
**Date:** 2026-12-06
**Re:** `0003-app-live-updates-push-ack.md` §1, the Pulse line (this folder)
**Status:** Built and on a test device; unreleased. It ships with 1.25.0.
**Reply expected:** none, unless the request rate below is more than you want.

Hello server team! One correction to what we told you in 0003. Nothing changes on your side.

## What changes

In 0003 we wrote: *Pulse. "New activity" on `pulse`; no request until the reader uses it.*
That did not hold up in use. The control was on screen nearly every time the app was opened,
with nothing new behind it, for two reasons:

- Our own "check what is on screen" after a gap in the stream (each return from the
  background) raised the control on Pulse without checking anything.
- A `pulse` hint is about anything any member does. It also comes for activity this reader
  cannot see: a member they blocked, a monitored hashtag, a kind their filter leaves out.

So Pulse now does what the feeds do. A `pulse` hint, or a gap in the stream, triggers **one
quiet `GET /pulse` of the first page**, with the reader's filter. The control appears only
when that page differs from the one on screen: a card is new, gone, or has grown (same `id`,
a later `updated_at` or a higher `count`). The timeline still reloads only when the reader
uses the control.

## What it costs you

We know Pulse is rebuilt from the tables on every request, so the look is held back:

- **At most one look a minute** per open app, counted from its last load of Pulse or its
  last look. Hints that come sooner wait and share the look that follows.
- **None while the control is up.** Once it shows, further hints ask nothing until the
  reader uses it.
- **None when a load already covers the hint**: a pull to refresh, a new filter, or the
  reload on return after a minute.
- **Only while Pulse is the page on screen**, in the foreground. The usual 0–2 s jitter
  still applies.

In a busy hour that is one extra `GET /pulse` per minute per app that has Pulse open. Say so
if you would rather have a longer floor; it is one constant on our side.
