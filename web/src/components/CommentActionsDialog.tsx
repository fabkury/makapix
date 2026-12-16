/**
 * The dialog behind a comment's three-dot button (docs/comment-actions/):
 * who liked the comment, and under that list the comment's actions — Copy
 * comment, Report, Delete (own comment) and, for moderators, Mod.
 *
 * The app opens the same thing with tap-and-hold on a comment.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { authenticatedFetch } from '../lib/api';
import { IconShield, IconX } from './kit/icons';

interface CommentLikeUserItem {
  created_at: string;
  user_handle: string;
  user_avatar_url: string | null;
  user_public_sqid: string | null;
}

/** The comment fields the dialog needs. */
export interface ActionComment {
  id: string;
  body: string;
  hidden_by_mod: boolean;
  deleted_by_owner: boolean;
  deleted_by_mod: boolean;
}

interface CommentActionsDialogProps {
  /** The comment the dialog is open for; null when closed. */
  comment: ActionComment | null;
  apiBaseUrl: string;
  /** Who liked a comment is shown to signed-in members only. */
  isLoggedIn: boolean;
  isModerator: boolean;
  /** The viewer wrote this comment. */
  isOwn: boolean;
  canReport: boolean;
  onClose: () => void;
  onReport: (commentId: string) => void;
  /** The caller's own delete flow (confirmation, request, reload). */
  onDelete: (commentId: string) => void;
  /** A moderator action changed the comment: reload the list. */
  onChanged: () => void;
}

/** The exact local date and time of a like, e.g. "Nov 25, 2026, 6:02 PM". */
export function exactLikeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * When a like was given, as the list shows it: relative for the first 24
 * hours ("just now", "5m ago", "3h ago"), the exact date and time after that.
 */
export function likeTimeLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const mins = Math.floor((now.getTime() - date.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  if (mins < 24 * 60) return `${Math.floor(mins / 60)}h ago`;
  return exactLikeTime(iso);
}

type LikersState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; items: CommentLikeUserItem[]; total: number };

export default function CommentActionsDialog({
  comment,
  apiBaseUrl,
  isLoggedIn,
  isModerator,
  isOwn,
  canReport,
  onClose,
  onReport,
  onDelete,
  onChanged,
}: CommentActionsDialogProps) {
  const router = useRouter();
  const [likers, setLikers] = useState<LikersState>({ status: 'loading' });
  const [copied, setCopied] = useState(false);
  const [modOpen, setModOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const commentId = comment?.id ?? null;

  useEffect(() => {
    setCopied(false);
    setModOpen(false);
    setBusy(false);
    setError(null);
    if (!commentId || !isLoggedIn) return;

    let cancelled = false;
    setLikers({ status: 'loading' });
    authenticatedFetch(`${apiBaseUrl}/api/post/comments/${commentId}/like-users`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        const items: CommentLikeUserItem[] = data.items || [];
        setLikers({ status: 'ready', items, total: data.total ?? items.length });
      })
      .catch((err) => {
        console.error('Failed to load comment like users:', err);
        if (!cancelled) setLikers({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [commentId, isLoggedIn, apiBaseUrl]);

  useEffect(() => {
    if (!commentId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [commentId, onClose]);

  if (!comment) return null;

  const isDeleted = comment.deleted_by_owner || comment.deleted_by_mod;

  const navigateToUser = (sqid: string) => {
    onClose();
    void router.push(`/u/${sqid}`);
  };

  const copyComment = async () => {
    try {
      await navigator.clipboard.writeText(comment.body);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      console.error('Failed to copy comment:', err);
      setError('Could not copy the comment.');
    }
  };

  const modAction = async (path: string, method: 'POST' | 'DELETE', failure: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await authenticatedFetch(
        `${apiBaseUrl}/api/post/comments/${comment.id}${path}`,
        { method },
      );
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.detail || failure);
      }
      onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : failure);
      setBusy(false);
    }
  };

  const modDelete = () => {
    if (
      !confirm(
        'Delete this comment as a moderator? It will show as "[deleted by moderator]". ' +
          'Its text is kept for moderators until purged.',
      )
    ) {
      return;
    }
    void modAction('', 'DELETE', 'Failed to delete the comment.');
  };

  const modPurge = () => {
    if (!confirm("Permanently discard this deleted comment's preserved original text?")) return;
    if (!confirm('This cannot be undone. Purge the text?')) return;
    void modAction('/purge-original', 'POST', 'Failed to purge the text.');
  };

  const likeTitle =
    isLoggedIn && likers.status === 'ready' ? `Liked by (${likers.total})` : 'Liked by';

  return (
    <>
      <div className="cad-backdrop" onClick={onClose}>
        <div
          className="cad-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Comment"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="cad-header">
            <h2>Comment</h2>
            <button className="cad-close" onClick={onClose} aria-label="Close">
              <IconX />
            </button>
          </div>

          <div className="cad-section-title">{likeTitle}</div>
          <div className="cad-likers">
            {!isLoggedIn ? (
              <div className="cad-note">
                <Link href="/auth">Log in</Link> to see who liked this comment.
              </div>
            ) : likers.status === 'loading' ? (
              <div className="cad-note">Loading likes...</div>
            ) : likers.status === 'error' ? (
              <div className="cad-note">Could not load the likes.</div>
            ) : likers.items.length === 0 ? (
              <div className="cad-note">No likes yet.</div>
            ) : (
              <>
                {likers.items.map((item) => {
                  const sqid = item.user_public_sqid;
                  return (
                    <button
                      key={item.user_handle}
                      className="cad-liker"
                      disabled={!sqid}
                      onClick={() => sqid && navigateToUser(sqid)}
                    >
                      <span className="cad-avatar">
                        {item.user_avatar_url ? (
                          <img src={item.user_avatar_url} alt="" />
                        ) : (
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#6a6a80" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                            <circle cx="12" cy="7" r="4" />
                          </svg>
                        )}
                      </span>
                      <span className="cad-handle">{item.user_handle}</span>
                      {/* Hover always gives the exact date and time. */}
                      <time
                        className="cad-liked-at"
                        dateTime={item.created_at}
                        title={exactLikeTime(item.created_at)}
                      >
                        {likeTimeLabel(item.created_at)}
                      </time>
                    </button>
                  );
                })}
                {likers.total > likers.items.length && (
                  <div className="cad-note">
                    and {likers.total - likers.items.length} more
                  </div>
                )}
              </>
            )}
          </div>

          {error && <div className="cad-error" role="alert">{error}</div>}

          {modOpen ? (
            <div className="cad-actions" data-testid="comment-mod-actions">
              {!isDeleted && !isOwn && (
                <button className="cad-btn danger" disabled={busy} onClick={modDelete}>
                  Delete as moderator
                </button>
              )}
              {isDeleted && (
                <button
                  className="cad-btn"
                  disabled={busy}
                  onClick={() => modAction('/undelete', 'POST', 'Failed to undelete the comment.')}
                >
                  Undelete
                </button>
              )}
              {!isDeleted && (
                <button
                  className="cad-btn"
                  disabled={busy}
                  onClick={() =>
                    modAction(
                      '/hide',
                      comment.hidden_by_mod ? 'DELETE' : 'POST',
                      comment.hidden_by_mod
                        ? 'Failed to unhide the comment.'
                        : 'Failed to hide the comment.',
                    )
                  }
                >
                  {comment.hidden_by_mod ? 'Unhide' : 'Hide'}
                </button>
              )}
              {isDeleted && (
                <button className="cad-btn danger" disabled={busy} onClick={modPurge}>
                  Purge preserved text
                </button>
              )}
              <button className="cad-btn quiet" disabled={busy} onClick={() => setModOpen(false)}>
                Back
              </button>
            </div>
          ) : (
            <div className="cad-actions">
              {!isDeleted && (
                <button className="cad-btn" onClick={copyComment}>
                  {copied ? 'Copied' : 'Copy comment'}
                </button>
              )}
              {canReport && !isDeleted && (
                <button
                  className="cad-btn"
                  onClick={() => {
                    onClose();
                    onReport(comment.id);
                  }}
                >
                  Report
                </button>
              )}
              {isOwn && !isDeleted && (
                <button
                  className="cad-btn danger"
                  onClick={() => {
                    onClose();
                    onDelete(comment.id);
                  }}
                >
                  Delete
                </button>
              )}
              {isModerator && (
                <button className="cad-btn" onClick={() => setModOpen(true)}>
                  <IconShield size={14} /> Mod
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <style jsx>{`
        .cad-backdrop {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background: rgba(0, 0, 0, 0.85);
          backdrop-filter: blur(8px);
          z-index: 20003;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 16px;
          animation: cadBackdropIn 200ms ease-out;
        }
        .cad-modal {
          width: 100%;
          max-width: 420px;
          max-height: 80vh;
          background: #000;
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 12px;
          overflow: hidden;
          display: flex;
          flex-direction: column;
          font-family: 'Noto Sans', 'Open Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          animation: cadModalIn 200ms ease-out;
        }
        .cad-header {
          padding: 14px 16px;
          border-bottom: 1px solid rgba(255, 255, 255, 0.1);
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .cad-header h2 {
          font-size: 16px;
          font-weight: 600;
          color: #e8e8f0;
          margin: 0;
        }
        .cad-close {
          background: transparent;
          border: none;
          font-size: 22px;
          cursor: pointer;
          color: #e8e8f0;
          padding: 0;
          line-height: 1;
        }
        .cad-section-title {
          padding: 12px 16px 4px;
          font-size: 12px;
          font-weight: 600;
          color: #6a6a80;
        }
        /* The list scrolls; the buttons under it stay in place. */
        .cad-likers {
          flex: 1 1 auto;
          min-height: 64px;
          overflow-y: auto;
          padding: 4px 8px 8px;
        }
        .cad-note {
          color: #6a6a80;
          font-size: 13px;
          padding: 12px 8px;
        }
        .cad-note :global(a) {
          color: #00d4ff;
        }
        .cad-liker {
          display: flex;
          align-items: center;
          width: 100%;
          padding: 6px 8px;
          background: transparent;
          border: none;
          border-radius: 8px;
          cursor: pointer;
          text-align: left;
          font-family: inherit;
        }
        .cad-liker:disabled {
          cursor: default;
        }
        .cad-liker:hover:not(:disabled) {
          background: rgba(255, 255, 255, 0.06);
        }
        .cad-avatar {
          width: 32px;
          height: 32px;
          margin-right: 10px;
          background: #1a1a24;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          overflow: hidden;
          border-radius: 50%;
        }
        .cad-avatar img {
          width: 100%;
          height: 100%;
          object-fit: cover;
          image-rendering: pixelated;
        }
        .cad-handle {
          flex: 1;
          min-width: 0;
          font-size: 13px;
          font-weight: 600;
          color: #00d4ff;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .cad-liked-at {
          flex-shrink: 0;
          margin-left: 10px;
          font-size: 11px;
          font-weight: 400;
          color: #6a6a80;
          white-space: nowrap;
        }
        .cad-error {
          padding: 0 16px 8px;
          color: #ef4444;
          font-size: 13px;
        }
        .cad-actions {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          padding: 12px 16px;
          border-top: 1px solid rgba(255, 255, 255, 0.1);
        }
        .cad-btn {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 8px 14px;
          background: #1a1a24;
          color: #e8e8f0;
          border: 1px solid #252530;
          border-radius: 8px;
          font-size: 13px;
          font-weight: 600;
          font-family: inherit;
          cursor: pointer;
        }
        .cad-btn:hover:not(:disabled) {
          border-color: #00d4ff;
        }
        .cad-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .cad-btn.danger {
          color: #ef4444;
        }
        .cad-btn.danger:hover:not(:disabled) {
          border-color: #ef4444;
        }
        .cad-btn.quiet {
          background: transparent;
          color: #a0a0b8;
        }
        @keyframes cadBackdropIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes cadModalIn {
          from { opacity: 0; transform: scale(0.95); }
          to { opacity: 1; transform: scale(1); }
        }
      `}</style>
    </>
  );
}
