#!/usr/bin/env python3
"""Reserve an account: keep its login working and its activity out of sight.

See docs/reserved-accounts/README.md. Reserving is an operator decision made
per environment, so it is this script and not a migration — and the account
is named on the command line, never in the repository.

What it does, in one transaction:

  1. sets users.reserved, which hides the account and everything it has
     done or will do from every other member and every count;
  2. deletes the notifications it already caused, the one trace that sits
     in other members' inboxes rather than behind the read filter.

Nothing else is deleted: past reactions, comments, likes and follows stay in
the database and stay visible to the account itself and to moderators
(Moderator Dashboard → Reserved).

Refuses an account with a moderator or owner role, which the lock would then
freeze in place. Idempotent.

Usage (inside the api container):

    python /workspace/api/scripts/reserve_account.py --email someone@example.com
    python /workspace/api/scripts/reserve_account.py --handle some-handle --dry-run
    python /workspace/api/scripts/reserve_account.py --email ... --release

Run separately per environment (dev and prod have separate databases).
"""

from __future__ import annotations

import argparse
import sys

sys.path.insert(0, "/workspace/api")


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    who = parser.add_mutually_exclusive_group(required=True)
    who.add_argument("--email", help="The account's email address")
    who.add_argument("--handle", help="The account's handle")
    parser.add_argument(
        "--dry-run", action="store_true", help="Report what would change, write nothing"
    )
    parser.add_argument(
        "--release",
        action="store_true",
        help="Undo: make the account an ordinary member again "
        "(deleted notifications are not restored)",
    )
    args = parser.parse_args()

    from sqlalchemy import func

    from app import models
    from app.db import SessionLocal
    from app.reserved import show_reserved

    db = SessionLocal()
    show_reserved(db)
    try:
        query = db.query(models.User)
        if args.email:
            query = query.filter(
                func.lower(models.User.email) == args.email.strip().lower()
            )
        else:
            query = query.filter(models.User.handle == args.handle.strip())
        user = query.one_or_none()
        if user is None:
            print("No such account.")
            return 1

        print(
            f"Account: id={user.id} handle={user.handle} sqid={user.public_sqid} "
            f"reserved={user.reserved}"
        )

        # Bulk UPDATE on purpose: the ORM lock refuses changes to `reserved`.
        flag = db.query(models.User).filter(models.User.id == user.id)

        if args.release:
            if not args.dry_run:
                flag.update({models.User.reserved: False}, synchronize_session=False)
                db.commit()
            print("Released." if not args.dry_run else "Would release.")
            return 0

        roles = set(user.roles or [])
        if roles & {"moderator", "owner"}:
            print("Refusing: the account has a moderator or owner role.")
            return 1

        footprint = {
            "reactions": db.query(models.Reaction).filter_by(user_id=user.id),
            "comments": db.query(models.Comment).filter_by(author_id=user.id),
            "comment likes": db.query(models.CommentLike).filter_by(user_id=user.id),
            "follows": db.query(models.Follow).filter_by(follower_id=user.id),
            "followers": db.query(models.Follow).filter_by(following_id=user.id),
            "posts": db.query(models.Post).filter_by(owner_id=user.id),
        }
        for label, rows in footprint.items():
            print(f"  hidden from now on: {rows.count()} {label}")

        caused = db.query(models.SocialNotification).filter(
            models.SocialNotification.actor_id == user.id
        )
        print(f"  notifications to delete from members' inboxes: {caused.count()}")

        if args.dry_run:
            print("Dry run: nothing written.")
            return 0

        caused.delete(synchronize_session=False)
        flag.update({models.User.reserved: True}, synchronize_session=False)
        db.commit()
        print("Reserved.")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
