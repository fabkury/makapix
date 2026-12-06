# Push copy (docs/live-updates-push/ §2.4)

One JSON file per locale, named by its BCP 47 tag, exactly like
`../email_copy/`. `en.json` is the source of truth and the per-key fallback;
translations come from the app team. Placeholders (`{actor}`, `{emoji}`,
`{count}`) must survive translation. Lookup: exact tag → the tag with
trailing subtags dropped → another file of the same language (`pt-PT` gets
`pt-BR`; never across Chinese scripts) → English
(`services/push.py:copy_for`).
