#!/usr/bin/env bash
#
# refresh-dev-from-prod.sh: replace the development database and artwork files
# with a scrubbed copy of production.
#
# Runs on the VPS, from the development checkout only. Production is read, never
# written. The development database is backed up first, then emptied, loaded and
# scrubbed inside ONE transaction: if anything fails, development is unchanged.
#
# Scrubbed, because dev is a test server that can send real email:
#   - emails become undeliverable, and every login is removed except KEEP_LOGINS
#   - sessions, reset codes, push tokens, passkeys and player tokens: not copied
#   - player keys, certificates and owner-typed names
#   - IP addresses (replaced by stable fakes) and text purged by moderators
#   - raw event tables: not copied (the daily statistics are)
#
# Usage:
#   KEEP_LOGINS="1,2" scripts/refresh-dev-from-prod.sh [-y]
#     KEEP_LOGINS      production user ids whose login keeps working on dev
#     KEEP_DEV_USERS   dev-only handles to carry over (default: e2e-playwright)
#     BACKUP_DIR       default: ~/makapix-dev-db-backups
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[[ "$ROOT" != "/opt/makapix" ]] || { echo "error: run this from the development checkout" >&2; exit 1; }

KEEP_LOGINS="${KEEP_LOGINS:-}"
KEEP_DEV_USERS="${KEEP_DEV_USERS:-e2e-playwright}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/makapix-dev-db-backups}"
[[ "$KEEP_LOGINS" =~ ^[0-9]+(,[0-9]+)*$ ]] || { echo "error: set KEEP_LOGINS to production user ids, e.g. \"1,2\"" >&2; exit 1; }
[[ "$KEEP_DEV_USERS" =~ ^[A-Za-z0-9_-]+(,[A-Za-z0-9_-]+)*$ ]] || { echo "error: bad KEEP_DEV_USERS" >&2; exit 1; }

PROD_DB=makapix-prod-db DEV_DB=makapix-dev-db
PROD_VAULT=/mnt/vault-1 DEV_VAULT=/mnt/vault-dev
PROD_URL=https://vault.makapix.club DEV_URL=https://vault-dev.makapix.club

in_db() { docker exec -i "$1" sh -c "$2"; }
value() { in_db "$1" "psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -At" <<<"$2"; }

a="$(value $PROD_DB 'select version_num from alembic_version')"
b="$(value $DEV_DB 'select version_num from alembic_version')"
[[ "$a" == "$b" ]] || { echo "error: schema versions differ (prod $a, dev $b)" >&2; exit 1; }

if [[ "${1:-}" != "-y" ]]; then
  read -r -p "Replace ALL development data with a scrubbed copy of production? [y/N] " ok
  [[ "$ok" == [yY] ]] || exit 1
fi

echo ">> backing up the development database"
mkdir -p "$BACKUP_DIR" && chmod 700 "$BACKUP_DIR"
BACKUP="$BACKUP_DIR/dev-$(date +%Y%m%d-%H%M%S).dump"
(umask 077; in_db $DEV_DB 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$BACKUP")
[[ -s "$BACKUP" ]]; ls -la "$BACKUP"

echo ">> copying artwork files (existing ones are kept; files never change under a name)"
docker run --rm -v "$PROD_VAULT":/src:ro -v "$DEV_VAULT":/dst alpine sh -c \
  'apk add -q rsync && rsync -a --ignore-existing --exclude=/bdr --exclude=/lost+found --stats /src/ /dst/ | grep -E "files transferred|Total transferred"'

echo ">> stopping the development api and worker"
docker stop makapix-dev-worker makapix-dev-api >/dev/null
trap 'docker start makapix-dev-api makapix-dev-worker >/dev/null' EXIT

NOT_COPIED="refresh_tokens password_reset_tokens email_verification_tokens push_tokens webauthn_credentials player_tokens batch_download_requests player_command_logs site_events view_events post_view_events blog_post_view_events"
EXCLUDE=""; for t in $NOT_COPIED; do EXCLUDE+=" --exclude-table-data=public.$t"; done

# No COMMIT until the last line of after(): a dump that dies halfway leaves psql at
# end of input inside an open transaction, which rolls back.
before() { cat <<SQL
BEGIN;
SET client_min_messages = warning;
CREATE TEMP TABLE keep_u AS SELECT * FROM public.users WHERE handle = ANY (string_to_array('$KEEP_DEV_USERS', ','));
CREATE TEMP TABLE keep_a AS SELECT * FROM public.auth_identities WHERE user_id IN (SELECT id FROM keep_u);
DO \$\$ DECLARE l text; BEGIN
  SELECT string_agg(format('public.%I', tablename), ', ') INTO l FROM pg_tables
   WHERE schemaname = 'public' AND tablename <> 'alembic_version';
  EXECUTE 'TRUNCATE ' || l || ' RESTART IDENTITY CASCADE';
END \$\$;
SQL
}

after() { cat <<SQL
SET search_path = public, pg_temp;
-- people
UPDATE users SET email = 'user-' || id || '@example.invalid', email_normalized = 'user-' || id || '@example.invalid',
  webauthn_user_handle = NULL WHERE id NOT IN ($KEEP_LOGINS);
UPDATE users SET webauthn_user_handle = NULL;
DELETE FROM auth_identities WHERE user_id NOT IN ($KEEP_LOGINS);
-- devices
UPDATE players SET player_key = gen_random_uuid(), cert_pem = NULL, key_pem = NULL, cert_serial_number = NULL,
  cert_issued_at = NULL, cert_expires_at = NULL, registration_code = NULL, registration_code_expires_at = NULL,
  connection_status = 'offline', name = CASE WHEN owner_id IN ($KEEP_LOGINS) THEN name ELSE device_model END;
-- addresses and purged text
UPDATE comments SET author_ip = 'x' || substr(md5(author_ip || '$(openssl rand -hex 8)'), 1, 30) WHERE author_ip IS NOT NULL;
UPDATE blog_post_comments SET author_ip = NULL WHERE author_ip IS NOT NULL AND author_id IS NOT NULL;
UPDATE blog_post_comments SET author_ip = 'x' || substr(md5(id::text), 1, 30) WHERE author_ip IS NOT NULL;
UPDATE reactions SET user_ip = 'x' || substr(md5(user_ip || '$(openssl rand -hex 8)'), 1, 30) WHERE user_ip IS NOT NULL;
UPDATE blog_post_reactions SET user_ip = 'x' || substr(md5(user_ip || '$(openssl rand -hex 8)'), 1, 30) WHERE user_ip IS NOT NULL;
UPDATE reports SET reporter_ip = NULL;
UPDATE comments SET original_body = NULL;
-- files are served from the development vault
UPDATE posts SET art_url = replace(art_url, '$PROD_URL', '$DEV_URL');
UPDATE users SET avatar_url = replace(avatar_url, '$PROD_URL', '$DEV_URL') WHERE avatar_url IS NOT NULL;
UPDATE social_notifications SET content_art_url = replace(content_art_url, '$PROD_URL', '$DEV_URL'),
  actor_avatar_url = replace(actor_avatar_url, '$PROD_URL', '$DEV_URL');
-- dev-only accounts come back under new ids (public_sqid is set by the app below)
DELETE FROM keep_u k WHERE EXISTS (SELECT 1 FROM users u WHERE u.handle = k.handle OR u.user_key = k.user_key);
CREATE TEMP TABLE keep_ids AS SELECT id AS old_id, nextval(pg_get_serial_sequence('public.users', 'id')) AS new_id FROM keep_u;
DELETE FROM keep_a WHERE user_id NOT IN (SELECT old_id FROM keep_ids);
UPDATE keep_a a SET user_id = m.new_id FROM keep_ids m WHERE a.user_id = m.old_id;
UPDATE keep_u k SET id = m.new_id, public_sqid = 'tmp-' || m.new_id, avatar_source_post_id = NULL, banner_post_id = NULL
  FROM keep_ids m WHERE k.id = m.old_id;
INSERT INTO users SELECT * FROM keep_u;
INSERT INTO auth_identities SELECT * FROM keep_a;
-- refuse to commit if anything private is left
DO \$\$ BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE id NOT IN ($KEEP_LOGINS) AND id NOT IN (SELECT id FROM keep_u) AND email NOT LIKE '%@example.invalid')
  OR EXISTS (SELECT 1 FROM auth_identities WHERE user_id NOT IN ($KEEP_LOGINS) AND user_id NOT IN (SELECT id FROM keep_u))
  OR EXISTS (SELECT 1 FROM players WHERE key_pem IS NOT NULL OR cert_pem IS NOT NULL)
  OR EXISTS (SELECT 1 FROM push_tokens) OR EXISTS (SELECT 1 FROM refresh_tokens)
  OR EXISTS (SELECT 1 FROM posts WHERE art_url LIKE '$PROD_URL%')
  THEN RAISE EXCEPTION 'scrub check failed'; END IF;
END \$\$;
COMMIT;
SQL
}

echo ">> loading and scrubbing"
{ before
  in_db $PROD_DB "pg_dump -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" --data-only --disable-triggers --no-owner --no-acl --exclude-table-data=public.alembic_version$EXCLUDE"
  after
} | in_db $DEV_DB 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -q -v ON_ERROR_STOP=1 -o /dev/null'
[[ "$(value $DEV_DB "select count(*) from users where email like '%@example.invalid'")" -gt 0 ]] || { echo "error: the load did not commit; development is unchanged" >&2; exit 1; }

echo ">> clearing the app cache and starting again"
docker exec makapix-dev-cache redis-cli -n 1 flushdb >/dev/null
trap - EXIT
docker start makapix-dev-api makapix-dev-worker >/dev/null
for _ in $(seq 60); do [[ "$(docker inspect -f '{{.State.Health.Status}}' makapix-dev-api)" == healthy ]] && break; sleep 2; done
docker exec -i makapix-dev-api python - <<'PY'
from app import models
from app.db import SessionLocal
from app.sqids_config import encode_user_id
db = SessionLocal()
for u in db.query(models.User).execution_options(include_reserved=True).filter(models.User.public_sqid.like("tmp-%")):
    u.public_sqid = encode_user_id(u.id)
db.commit()
PY
value $DEV_DB "select 'users '||(select count(*) from users)||', artworks '||(select count(*) from posts)||', comments '||(select count(*) from comments)||', reactions '||(select count(*) from reactions)||', newest artwork '||(select max(created_at)::date from posts)"
echo ">> done. Undo with: docker exec -i $DEV_DB sh -c 'pg_restore -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" --clean --if-exists' < $BACKUP"
