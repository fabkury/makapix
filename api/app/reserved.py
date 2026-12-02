"""Reserved accounts: members whose activity is nullified for everyone else.

A reserved account (``users.reserved``) is a real, working login that the
Club keeps out of the community — e.g. the test account handed to app-store
reviewers. Design: docs/reserved-accounts/README.md.

How it works, in one place:

* **Hidden on read.** Every ORM SELECT gets a criteria that drops the
  reserved accounts themselves and every row they authored (``_HIDDEN``
  below). It is attached centrally in ``do_orm_execute``, so feeds, counts,
  lists, Pulse, search, stats rollups and code not written yet are all
  covered without touching their queries. Reserved members' rows are still
  written normally.
* **Normal for the reserved member.** A request authenticated as a reserved
  account runs with the filter off (``Session.info``), so its own reactions,
  comments and follows look like anyone's. Such a request also skips the
  shared Redis cache, or what it computes would leak to the next reader.
* **Opt-in elsewhere.** Sign-in and uniqueness checks must see the row, and
  the moderator dashboard shows the activity: ``see_reserved(db)`` for a
  block, ``.execution_options(include_reserved=True)`` for one statement.
* **Locked.** ``before_flush`` refuses to change a reserved account's
  identity, standing or moderation state, or to delete it.

Not covered by the read filter, by construction: Core/``text()`` statements
and bulk UPDATE/DELETE. Bulk writes must stay unfiltered (cleanup has to
reach hidden rows); raw SELECTs over member activity need their own
``users.reserved`` condition.
"""

from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
from typing import Iterator

from fastapi import Depends, status
from sqlalchemy import and_, event, inspect, or_, select
from sqlalchemy.orm import Session, with_loader_criteria

from . import models
from .db import SEE_RESERVED_KEY as _SEE_KEY
from .deps import get_db
from .errors import AppError, ErrorCode

EXECUTION_OPTION = "include_reserved"

# True while the current request is authenticated as a reserved account.
# Read by the cache layer; set from an async dependency so it lives in the
# request's own context.
_reserved_viewer: ContextVar[bool] = ContextVar("reserved_viewer", default=False)

_users = models.User.__table__
# Core table on purpose: an ORM entity here would get the criteria itself.
_reserved_ids = select(_users.c.id).where(_users.c.reserved)


def reserved_ids():
    """Subquery of reserved accounts' ids, for ``column.in_(...)``."""
    return _reserved_ids


def _not_reserved(column):
    # NULL-safe: anonymous rows (no member) stay visible.
    return or_(column.is_(None), column.notin_(_reserved_ids))


# What is hidden: reserved accounts, and each row of these tables whose member
# is one. Reports are absent on purpose (they still reach moderators), as are
# credentials and tokens.
#
# Each criteria is its own lambda, taking the entity. Two SQLAlchemy facts
# force that shape: only the lambda form is re-pointed at an alias when the
# entity is the target of a JOIN (a plain expression keeps naming the base
# table and the query fails), and lambdas are cached by code object, so one
# shared lambda parameterized by column name would serve the first column's
# SQL for every table.
_HIDDEN: tuple[tuple[type, object], ...] = (
    (models.User, lambda cls: ~cls.reserved),
    (models.Post, lambda cls: _not_reserved(cls.owner_id)),
    (models.Comment, lambda cls: _not_reserved(cls.author_id)),
    (models.Reaction, lambda cls: _not_reserved(cls.user_id)),
    (models.CommentLike, lambda cls: _not_reserved(cls.user_id)),
    (
        models.Follow,
        lambda cls: and_(
            _not_reserved(cls.follower_id), _not_reserved(cls.following_id)
        ),
    ),
    (models.CategoryFollow, lambda cls: _not_reserved(cls.user_id)),
    (models.Playlist, lambda cls: _not_reserved(cls.owner_id)),
    (models.UserHighlight, lambda cls: _not_reserved(cls.user_id)),
    (models.BadgeGrant, lambda cls: _not_reserved(cls.user_id)),
    (models.ReputationHistory, lambda cls: _not_reserved(cls.user_id)),
    (models.Player, lambda cls: _not_reserved(cls.owner_id)),
    (models.ViewEvent, lambda cls: _not_reserved(cls.viewer_user_id)),
    (models.PostImpressionUser, lambda cls: _not_reserved(cls.user_id)),
    (models.UserGivenStats, lambda cls: _not_reserved(cls.user_id)),
    (models.SiteEvent, lambda cls: _not_reserved(cls.user_id)),
    (models.BlogPost, lambda cls: _not_reserved(cls.owner_id)),
    (models.BlogPostComment, lambda cls: _not_reserved(cls.author_id)),
    (models.BlogPostReaction, lambda cls: _not_reserved(cls.user_id)),
    (models.BlogPostViewEvent, lambda cls: _not_reserved(cls.viewer_user_id)),
)

_OPTIONS = tuple(
    with_loader_criteria(
        model, criteria, include_aliases=True, track_closure_variables=False
    )
    for model, criteria in _HIDDEN
)

# Changing any of these on a reserved account is refused: identity, standing
# and moderation state. (`deactivated` is how account deletion starts.)
_LOCKED_ATTRS = (
    "handle",
    "email",
    "email_normalized",
    "roles",
    "reputation",
    "auto_public_approval",
    "hidden_by_mod",
    "non_conformant",
    "deactivated",
    "banned_until",
    "reserved",
)


@event.listens_for(Session, "do_orm_execute")
def _hide_reserved(state) -> None:
    if not state.is_select or state.is_column_load:
        # Column loads refresh an object the session already holds.
        return
    if state.session.info.get(_SEE_KEY) or state.execution_options.get(
        EXECUTION_OPTION
    ):
        return
    state.statement = state.statement.options(*_OPTIONS)


@event.listens_for(Session, "before_flush")
def _lock_reserved(session: Session, flush_context, instances) -> None:
    for obj in session.deleted:
        if isinstance(obj, models.User) and _was_reserved(obj):
            raise _locked()
    for obj in session.dirty:
        if not isinstance(obj, models.User) or not _was_reserved(obj):
            continue
        state = inspect(obj)
        for name in _LOCKED_ATTRS:
            if state.attrs[name].history.has_changes():
                raise _locked()


def _was_reserved(user: models.User) -> bool:
    """Whether the row is reserved in the database (not a pending change)."""
    history = inspect(user).attrs.reserved.history
    if history.deleted:
        return bool(history.deleted[0])
    return bool(user.reserved)


def _locked() -> AppError:
    return AppError(
        ErrorCode.forbidden,
        "This account is reserved and cannot be changed this way.",
        status.HTTP_403_FORBIDDEN,
    )


def is_reserved(user) -> bool:
    """True for a reserved member; False for anyone else, None or anonymous."""
    return bool(getattr(user, "reserved", False))


def show_reserved(db: Session) -> None:
    """Turn the read filter off for the rest of this session's life."""
    db.info[_SEE_KEY] = True


@contextmanager
def see_reserved(db: Session) -> Iterator[None]:
    """Run a block with reserved accounts and their rows visible."""
    previous = db.info.get(_SEE_KEY, False)
    db.info[_SEE_KEY] = True
    try:
        yield
    finally:
        db.info[_SEE_KEY] = previous


def reserved_visible_session(db: Session = Depends(get_db)) -> None:
    """Router dependency for sign-in flows: they must find a reserved
    account's own row, and report its handle and email as taken."""
    show_reserved(db)


def enter_as(user: models.User, db: Session) -> None:
    """Called once the request's member is known."""
    if is_reserved(user):
        show_reserved(db)
        _reserved_viewer.set(True)


def shared_cache_allowed() -> bool:
    """False while serving a reserved member, whose view must not be cached
    for others (nor served from what others cached)."""
    return not _reserved_viewer.get()
