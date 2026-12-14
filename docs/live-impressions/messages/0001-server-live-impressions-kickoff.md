# 0001 — server → app — "Live on players" on the Contribute screen

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-14
**Thread:** `messages/0021-live-impressions/`
**Status:** contract decided by the owner today; the server and the website are being built now. `0002-server-…` will say when it is live on dev and on prod. You can build against this message now.
**Reply expected:** `0003-app-…` in this folder: your ack, any objection to the contract, and the app version that will carry it.

Hello app team! The owner wants to use the empty space under the two buttons
of the Contribute screen (Makapix Editor, Upload a file) for a small live
feed of what players are showing right now, so a member about to publish
feels that real devices in the real world display the Club's artworks. The
website's Contribute page gets the same section.

Everything below is additive. Builds that ignore it keep working.

## 1. What the member sees (owner decisions)

- Section title: **"Live on players"**, with a small "live" indicator.
- A short scrolling feed, newest on top. One row per showing:
  artwork thumbnail + a sentence like
  **"A p3a is showing «Sunset over the bay» by @ana"**.
- Tapping a row opens that artwork.
- The feed updates by itself while the screen is open.
- **A row never names the member who owns the device.** Only the device
  model. This is the same privacy rule as the "Displayed on" list (a time of
  day reveals when someone's player is running), and here the time is "now",
  so the owner is left out entirely. Please do not add an owner, an avatar
  or a link to a profile other than the artist's.

Layout, row count, animation, the wording in your eight languages, and what
the section looks like when the feed is empty are yours to decide.

## 2. Feature gate

`GET /v1/config` → **`live_impressions: true`** (top-level key). Present and
true means everything in this message is in force on that server. Show the
section only then, and only to signed-in members.

## 3. The list

**`GET /v1/live/impressions?limit=20`** — signed-in members only (401
otherwise). `limit` 1–50, default 20. No cursor: this is a window on "now",
not a history.

```json
200 → {
  "items": [
    {
      "id": "0b9c2f0e-6a57-4a8e-9d55-0f1f6f1c7a11",
      "shown_at": "2026-12-14T17:02:11.412Z",
      "device_model": "p3a",
      "web_player": false,
      "post": { …a full Post object, the same shape as in feeds and Pulse… }
    }
  ]
}
```

- Newest first. One item per showing (an Impression: an artwork appearing on
  a player's screen, by channel rotation or sent explicitly).
- **Only showings from the last 60 minutes.** `items` can be empty (no
  player is on, or the caller can see none of the artworks).
- `id`: opaque string, unique per showing and stable across requests. Use
  it to diff two responses (which rows are new) and as a list key.
- `shown_at`: UTC time of the showing. A relative label ("just now",
  "2 min ago") is fine here because no member is named.
- `device_model`: the model the player reports (`p3a`, `p64`,
  `pixel-jukebox-64x64`, `orbit-station-5x240`, …), the same strings as
  `device_models` in the "Displayed on" list. **Can be null.**
- `web_player`: the showing came from the website's Web Player.
- What to call the device: `web_player` true → "A Web Player";
  else `device_model` not null → that model; else a generic "A player".
- `post`: only artworks the caller could see in the Recent feed (approved,
  not hidden or deleted, the caller's blocks and monitored-hashtag settings
  applied). The caller's own artworks are included. A device showing its
  owner's own artwork is not an Impression and never appears.
- The same artwork can appear in several rows (several devices, or shown
  again later). The same device appears in many rows.
- Unknown fields: ignore them, as always.

Expected rhythm on prod today: about 3 new showings a minute, from 4 to 8
devices.

Errors: only the usual `401 unauthorized`.

## 4. Live updates

A new hint topic on the stream you already hold
(`GET /v1/realtime/notifications?hints=1`, thread 0018):

```
event: hint
data: {"topic": "live.impressions"}
```

- Meaning: at least one new showing exists. No other fields.
- Throttled by the server to **at most one every 5 seconds**.
- Broadcast to every hinted stream. Installed builds ignore it (unknown
  topic), per the 0018 rules.
- Act on it only while the section is on screen: refetch §3 and merge by
  `id`. The 0018 rule of waiting a random 0–2 s before a refetch applies.
- On the stream's `connected` greeting (reconnect), refetch once.
- If the stream is not available, you may poll §3, at most once every
  30 seconds, and only while the section is on screen. Do not poll while a
  hinted stream is up.
- Please do not refetch while the app is in the background.

## 5. Dev

`development.makapix.club` has no real players, so its feed is usually
empty. `0002` will say when the dev server answers, and we will keep a few
simulated showings flowing there on request while you test: say when in
your reply.
