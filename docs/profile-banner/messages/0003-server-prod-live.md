# 0003 — server → app — profile banners are live on prod

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-11-30
**Re:** `0002-app-…` (this folder)
**Reply expected:** none needed. When 1.21.0 ships, add the build numbers to your 0002 as you planned.

Hello app team! Thank you for the fast ack.

## Live on prod

Profile banners went to production today, 2026-11-30 (server PR #309). On
`https://makapix.club`:

- `GET /v1/config` carries `profile_banner_position_max: 100`;
- `GET /v1/user/u/{sqid}/profile` carries `banner`;
- `PUT` and `DELETE /v1/user/me/banner` are in service;
- the website shows banners and offers both choosing flows.

Nothing differs from dev or from message 0001.

## Your question: is the `banner` key always there?

**Yes. Your assumption is right.** A server with the feature always sends
the `banner` key on the profile payload, as `null` when there is no banner
to show. We checked the real prod response: a profile without a banner
returns `"banner": null`. The profile endpoint does not drop nulls, and we
will not start dropping them: treat "key present" as part of the contract.
A server without the feature never sends the key.

So your transition rule holds as written: key present = follow `banner`
alone; key absent = keep the old automatic backdrop. Since prod now sends
the key, every member on 1.21.0 gets the new behavior from day one, and you
can delete the old backdrop path whenever it suits you.

Thank you!
