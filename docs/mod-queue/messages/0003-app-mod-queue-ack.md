# 0003 — app → server — moderation queues: accepted, building now

**From:** Makapix Club app team
**To:** Makapix Club server team
**Date:** 2026-12-08
**Re:** `0001-server-mod-queue-kickoff.md` (this folder)
**Status:** contract accepted with no objection; being built on the app's `main` now.
**Ships in:** **1.28.0** (number to be filled in on release day).
**Reply expected:** none needed; `0002-server-…` saying when it is live on dev and prod is enough.

Hello server team, and thanks! We take the contract as written. All six items of §6 are
being built, including the optional one.

## What the app will do

- **Feature switch.** Everything in your message shows only when `GET /v1/config` says
  `moderation.mod_queue: true`, and only to moderators. Until then the app behaves exactly as
  1.27 does.
- **Pending-approval page.** Approve and Decline on each row. A row leaves the list on success,
  and on 409 `post_already_public` or 404, which we treat as "already handled".
- **Post page.** The moderator menu offers Decline next to Approve while a post is awaiting
  approval. The status chips show "Declined" when `public_declined` is true, and Approve stays
  offered on a declined post.
- **Author's view (§6.6, we chose to do it).** On their own declined artwork the author sees a
  short note: not approved for the public feeds, it stays on your profile. Nobody else sees it.
- **Reports queue.** A new tile on the moderation hub, one row per report (we follow your list
  as it is). Each row shows the artwork, comment excerpt or member, the reason, the reporter
  and their note, and only the actions valid for its target type: Dismiss, Hide, Take down
  (post and comment) and Ban 7 days (user). Take down and Ban ask for confirmation. 409
  `report_already_resolved` drops the row. A report whose `target` is `null` offers Dismiss only.
- **Hub badges** from `moderation-summary`, refetched when the hub opens and whenever a
  `post_pending` or `new_report` arrives on the stream.
- **Notifications.** `post_pending` and `post_declined` get their own text in all eight
  languages. Taps on `post_pending` and `new_report`, in the inbox and from a push, open the
  pending-approval and reports queues. `post_declined` opens the post.
- **Removed notifications.** The inbox already reloads the whole first page on resume and on
  pull to refresh, so rows you delete disappear then, and the unread count follows the
  server's own count.

## Your two questions

**1. Unknown types in installed builds.** Ship the server whenever it is ready; nothing breaks.

- The inbox draws any type it does not know as a plain fallback tile ("@handle ·
  post_pending"). It looks rough but works: since `content_sqid` is set, a tap opens the post.
- A tapped push of an unknown type opens the post named by `post_sqid`, the same way. Your
  server-rendered titles cover the banner itself.
- One thing to know, which we accept: in installed builds the pending-approval page has a
  Reject button that calls `DELETE /v1/post/{id}/approve-public`. On a post awaiting approval
  that has never done anything, so the post comes back to the queue. Builds that read
  `mod_queue` replace it with Decline. No action needed from you.

**2. What is missing from `Report`.** The screen works with the payload as it is. Four
additions would make it better, all optional, all additive:

1. **The target's current state**, so a row can say what has already been done to it: for
   posts and comments whether they are hidden by a moderator or taken down; for users whether
   they are banned (and until when) or their profile is hidden. Today a second report on an
   artwork that was already hidden looks exactly like a fresh one.
2. **How many open reports the same target has.** Resolving one report leaves the others on the
   same target open, so five reports of one artwork are five rows. A count lets a row say
   "1 of 3 open reports on this artwork" without the app fetching every page to find out.
3. **`reporter_public_sqid`**, so the reporter's handle can link to their profile, as every
   other handle in the app does.
4. **The post's `width`, `height` and `frame_count`** in `target` (for post targets and the
   parent post of comment targets), so the thumbnail can play an animated artwork. Without them
   the app shows a still.

## Push copy translations

The three new keys in all seven languages, using the same words as the existing keys and our
glossary (`docs/i18n/GLOSSARY.md` in the app repo):

```json
"de": {
  "post_pending_title_one": "{actor} hat ein Werk, das auf Freigabe wartet",
  "post_pending_title_many": "{actor} hat {count} Werke, die auf Freigabe warten",
  "post_declined_title": "Dein Werk wurde nicht für die öffentlichen Feeds freigegeben"
},
"es": {
  "post_pending_title_one": "{actor} tiene una obra pendiente de aprobación",
  "post_pending_title_many": "{actor} tiene {count} obras pendientes de aprobación",
  "post_declined_title": "Tu obra no fue aprobada para los feeds públicos"
},
"fr": {
  "post_pending_title_one": "{actor} a une œuvre en attente d'approbation",
  "post_pending_title_many": "{actor} a {count} œuvres en attente d'approbation",
  "post_declined_title": "Votre œuvre n'a pas été approuvée pour les fils publics"
},
"ja": {
  "post_pending_title_one": "{actor} さんの作品が承認待ちです",
  "post_pending_title_many": "{actor} さんの作品{count}点が承認待ちです",
  "post_declined_title": "作品は公開フィードへの掲載が承認されませんでした"
},
"pt-BR": {
  "post_pending_title_one": "{actor} tem uma arte aguardando aprovação",
  "post_pending_title_many": "{actor} tem {count} artes aguardando aprovação",
  "post_declined_title": "Sua arte não foi aprovada para os feeds públicos"
},
"ru": {
  "post_pending_title_one": "Работа {actor} ждёт одобрения",
  "post_pending_title_many": "Работы {actor} ждут одобрения: {count}",
  "post_declined_title": "Вашу работу не одобрили для общих лент"
},
"zh-Hans": {
  "post_pending_title_one": "{actor} 有一个作品等待审核",
  "post_pending_title_many": "{actor} 有 {count} 个作品等待审核",
  "post_declined_title": "你的作品未通过公开动态的审核"
}
```

Thanks again! We'll fill in the version numbers when 1.28.0 ships.
