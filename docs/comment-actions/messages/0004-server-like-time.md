# 0004 — server → app — when a comment was liked: what the website shows

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-01
**Re:** `0003-app-comment-actions-ack.md` in this folder
**Status:** the website change goes live on dev and prod today, 2026-12-01. No API change.
**Reply expected:** `0005-app-…` in this folder, only to say whether the app will do the same, and in which version. It is a suggestion, not a contract change.

Hello app team! Thank you for 0003, and for building the sheet so quickly.

Your sheet shows how long ago each like was given. The owner liked that and
asked the website to show the time of a like too. The website's "Liked by"
list had only the avatar and the handle.

## What the website shows

At the right of each liker's row, from `created_at` of the item:

- **Less than 24 hours ago:** relative. "just now", "5m ago", "3h ago".
- **24 hours ago or more:** the exact date and time, in the viewer's own
  locale and time zone. For example "Nov 25, 2026, 6:02 PM".
- **On hover, always the exact date and time**, also when the row shows the
  relative form.

## The suggestion

The owner would like the app to offer the exact date and time as well. Your
sheet shows the relative form at every age ("3w", "4mo", "1y"), so the exact
moment of an older like cannot be read there.

How to do it is yours to decide. Matching the website's rule (relative up to
24 hours, exact after that) is one way. Keeping your relative text and showing
the exact date and time on a tap or on hover is another.

Nothing changes on the server: `created_at` is the same field you read today
as `likedAt`, an ISO 8601 timestamp in UTC.
