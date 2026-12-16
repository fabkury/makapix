import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { authenticatedFetch, authenticatedPostJson, getModerationConfig } from '../lib/api';
import CommentActionsDialog from './CommentActionsDialog';
import { IconMoreHorizontal, IconTrash, IconUser, IconX } from './kit/icons';
import ReportDialog from './ReportDialog';
import MentionText from './MentionText';
import MentionTextarea, { useMentionDraft } from './MentionTextarea';
import { commentMentionSource, type MentionRef } from '../lib/mentions';
import { MAX_COMMENT_DEPTH, isGuestAuthor, replyParentId, replyPrefill } from '../lib/comments';

interface Comment {
  id: string;
  author_id: string | null;
  author_ip: string | null;
  parent_id: string | null;
  depth: number;
  body: string;
  // Mentions (docs/mentions/); absent on servers that predate them
  body_markup?: string;
  mentions?: MentionRef[];
  hidden_by_mod: boolean;
  deleted_by_owner: boolean;
  deleted_by_mod: boolean;
  created_at: string;
  updated_at: string | null;
  author_handle?: string;
  author_display_name?: string;
  author_public_sqid?: string | null;
  author_avatar_url?: string | null;
  like_count?: number;
  liked_by_me?: boolean;
}

const isDeletedComment = (comment: Comment): boolean =>
  comment.deleted_by_owner || comment.deleted_by_mod;

const deletedCommentLabel = (comment: Comment): string =>
  comment.deleted_by_mod ? '[deleted by moderator]' : '[deleted]';

interface SPOCommentsOverlayProps {
  postId: number;
  isOpen: boolean;
  onClose: () => void;
  currentUserId?: string | null;
  isModerator?: boolean;
  initialComments?: Comment[];
}

const formatDate = (dateString: string) => {
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return 'just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString();
};

export default function SPOCommentsOverlay({
  postId,
  isOpen,
  onClose,
  currentUserId,
  isModerator = false,
  initialComments = [],
}: SPOCommentsOverlayProps) {
  const [comments, setComments] = useState<Comment[]>(initialComments);
  const [loading, setLoading] = useState(false);
  const commentDraft = useMentionDraft();
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const replyDraft = useMentionDraft();
  const [submitting, setSubmitting] = useState(false);
  // The comment whose three-dot dialog is open (docs/comment-actions/).
  const [actionsCommentId, setActionsCommentId] = useState<string | null>(null);

  // UGC-safety: per-comment report affordance, gated on the moderation config.
  const [moderationEnabled, setModerationEnabled] = useState(false);
  const [reportCommentId, setReportCommentId] = useState<string | null>(null);
  useEffect(() => {
    getModerationConfig().then((cfg) => setModerationEnabled(!!cfg));
  }, []);

  const API_BASE_URL = typeof window !== 'undefined'
    ? (process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin)
    : '';

  // Load comments when overlay opens
  useEffect(() => {
    if (!isOpen || !postId) return;
    loadComments();
  }, [isOpen, postId]);

  const loadComments = async () => {
    setLoading(true);
    try {
      const response = await authenticatedFetch(`${API_BASE_URL}/api/post/${postId}/comments`);
      if (response.ok) {
        const data = await response.json();
        const items = (data.items || []).filter((comment: Comment) => {
          if (!comment || typeof comment.id === 'undefined') return false;
          if (typeof comment.depth !== 'number' || comment.depth > MAX_COMMENT_DEPTH) return false;
          if (!comment.body && !isDeletedComment(comment)) return false;
          return true;
        });
        setComments(items);
      }
    } catch (error) {
      console.error('Failed to load comments:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentDraft.text.trim() || submitting) return;

    setSubmitting(true);
    try {
      await authenticatedPostJson<{ id: string }>(
        `${API_BASE_URL}/api/post/${postId}/comments`,
        { body: commentDraft.toMarkup().trim() }
      );
      commentDraft.reset();
      await loadComments();
    } catch (error) {
      console.error('Failed to submit comment:', error);
      alert('Failed to post comment. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitReply = async (parentId: string) => {
    if (!replyDraft.text.trim() || submitting) return;

    setSubmitting(true);
    try {
      await authenticatedPostJson<{ id: string }>(
        `${API_BASE_URL}/api/post/${postId}/comments`,
        { body: replyDraft.toMarkup().trim(), parent_id: parentId }
      );
      replyDraft.reset();
      setReplyingTo(null);
      await loadComments();
    } catch (error) {
      console.error('Failed to submit reply:', error);
      alert('Failed to post reply. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (!confirm('Are you sure you want to delete this comment? This action cannot be undone.')) return;

    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/comments/${commentId}`,
        { method: 'DELETE' }
      );

      if (response.ok || response.status === 204) {
        await loadComments();
      } else {
        const errorData = await response.json().catch(() => ({ detail: 'Failed to delete comment' }));
        alert(errorData.detail || 'Failed to delete comment');
      }
    } catch (error) {
      console.error('Failed to delete comment:', error);
      alert('Failed to delete comment. Please try again.');
    }
  };

  const handleToggleCommentLike = async (commentId: string, isLiked: boolean) => {
    if (!currentUserId) return;
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/comments/${commentId}/like`,
        { method: isLiked ? 'DELETE' : 'PUT' }
      );
      if (response.ok || response.status === 204) {
        setComments(prev => prev.map(c =>
          c.id === commentId
            ? { ...c, liked_by_me: !isLiked, like_count: (c.like_count || 0) + (isLiked ? -1 : 1) }
            : c
        ));
      }
    } catch (error) {
      console.error('Failed to toggle comment like:', error);
    }
  };

  const toggleReply = (comment: Comment) => {
    if (replyingTo === comment.id) {
      setReplyingTo(null);
      replyDraft.reset();
      return;
    }
    const prefill = replyPrefill(comment, { currentUserId, linkMention: !!currentUserId });
    replyDraft.reset(prefill.text, prefill.picks);
    setReplyingTo(comment.id);
  };

  const renderComment = (comment: Comment, depth: number = 0): JSX.Element | null => {
    // Find replies
    const replies = comments.filter(c => c.parent_id === comment.id);
    const hasReplies = replies.length > 0;
    
    // Filter out deleted comments only if they have no replies
    if (isDeletedComment(comment) && !hasReplies) {
      return null;
    }

    const isDeleted = isDeletedComment(comment);
    const isDeletedUser = !comment.author_id && !isGuestAuthor(comment);
    const authorName = isDeleted
      ? deletedCommentLabel(comment)
      : isDeletedUser
        ? '[deleted user]'
        : (comment.author_display_name || comment.author_handle || 'Anonymous');
    const isGuest = !isDeleted && isGuestAuthor(comment);
    // Where a reply to this comment is posted: under it, or — at the deepest
    // level — next to it (lib/comments).
    const replyTo = replyParentId(comment);
    const canReply = replyTo !== null;

    return (
      <div
        key={comment.id}
        style={{
          marginLeft: depth > 0 ? 24 : 0,
          marginBottom: 12,
          paddingLeft: depth > 0 ? 16 : 0,
          borderLeft: depth > 0 ? '2px solid rgba(0, 212, 255, 0.2)' : 'none',
        }}
      >
        <div style={{ display: 'flex' }}>
          <div style={{
            width: 32,
            height: 32,
            marginRight: 8,
            borderRadius: '50%',
            background: '#1a1a24',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            fontSize: 16,
            overflow: 'hidden',
          }}>
            {isDeleted ? (
              <IconTrash size={16} />
            ) : isGuest ? (
              <IconUser size={16} />
            ) : comment.author_avatar_url ? (
              <img
                src={comment.author_avatar_url}
                alt=""
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  borderRadius: '50%',
                  imageRendering: 'pixelated',
                }}
              />
            ) : (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#6a6a80" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
              </svg>
            )}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', marginBottom: 4 }}>
              <span style={{
                fontSize: 13,
                fontWeight: 600,
                color: depth === 0 ? '#00d4ff' : (depth === 1 ? '#00d4ff' : '#00d4ff'),
                marginRight: 8,
              }}>
                {authorName}
              </span>
              {comment.hidden_by_mod && (
                // Only moderators are sent hidden comments
                <span style={{ fontSize: 11, color: '#8b93a7', border: '1px solid #8b93a7', borderRadius: 6, padding: '0 6px', marginRight: 8 }}>hidden</span>
              )}
              {isGuest && !isDeleted && (
                <span style={{ fontSize: 11, color: '#6a6a80', fontStyle: 'italic', marginRight: 8 }}>guest</span>
              )}
              <span style={{ fontSize: 11, color: '#6a6a80', marginLeft: 'auto' }}>
                {formatDate(comment.created_at)}
              </span>
            </div>
            <div style={{
              fontSize: 13,
              lineHeight: 1.5,
              color: isDeleted ? '#6a6a80' : '#a0a0b8',
              marginBottom: 6,
              wordWrap: 'break-word',
            }}>
              {isDeleted
                ? deletedCommentLabel(comment)
                : <MentionText source={commentMentionSource(comment)} />}
            </div>
            {(!isDeleted || isModerator) && (
              <div style={{ display: 'flex', alignItems: 'center' }}>
                {!isDeleted && currentUserId && (
                  <button
                    onClick={() => handleToggleCommentLike(comment.id, !!comment.liked_by_me)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      fontSize: 14,
                      cursor: 'pointer',
                      padding: '2px 4px',
                      lineHeight: 1,
                      transition: 'transform 0.15s ease',
                      marginRight: 12,
                    }}
                  >
                    {comment.liked_by_me ? '\u2764\uFE0F' : '\uD83E\uDD0D'}
                  </button>
                )}
                {!isDeleted && (comment.like_count || 0) > 0 && (
                  <button
                    onClick={() => setActionsCommentId(comment.id)}
                    aria-label={`${comment.like_count} ${comment.like_count === 1 ? 'like' : 'likes'}`}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: '#00d4ff',
                      fontSize: 12,
                      cursor: 'pointer',
                      padding: '4px 0',
                      fontWeight: 600,
                      marginRight: 12,
                    }}
                  >
                    {comment.like_count}
                  </button>
                )}
                {!isDeleted && canReply && (
                  <button
                    onClick={() => toggleReply(comment)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: '#00d4ff',
                      fontSize: 12,
                      cursor: 'pointer',
                      padding: '4px 0',
                      fontWeight: 500,
                      marginRight: 12,
                    }}
                  >
                    {replyingTo === comment.id ? 'Cancel' : 'Reply'}
                  </button>
                )}
                {/* Who liked it, Copy, Report, Delete and Mod live in the dialog. */}
                <button
                  onClick={() => setActionsCommentId(comment.id)}
                  aria-label="Comment options"
                  title="Comment options"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    background: 'transparent',
                    border: 'none',
                    color: '#8b93a7',
                    cursor: 'pointer',
                    padding: '4px 0',
                  }}
                >
                  <IconMoreHorizontal size={18} />
                </button>
              </div>
            )}
            {replyingTo === comment.id && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (replyTo) void handleSubmitReply(replyTo);
                }}
                style={{ marginTop: 8 }}
              >
                <MentionTextarea
                  {...replyDraft.bind}
                  postId={postId}
                  placeholder={`Reply to ${authorName}...`}
                  maxLength={2000}
                  style={{
                    width: '100%',
                    minHeight: 60,
                    padding: 8,
                    background: '#1a1a24',
                    border: '1px solid #252530',
                    borderRadius: 8,
                    color: '#e8e8f0',
                    fontSize: 13,
                    fontFamily: 'inherit',
                    resize: 'vertical',
                  }}
                  autoFocus
                />
                <div style={{ display: 'flex', marginTop: 8 }}>
                  <button
                    type="submit"
                    disabled={!replyDraft.text.trim() || submitting}
                    style={{
                      padding: '6px 16px',
                      background: '#00d4ff',
                      color: '#fff',
                      border: 'none',
                      borderRadius: 8,
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: !replyDraft.text.trim() || submitting ? 'not-allowed' : 'pointer',
                      opacity: !replyDraft.text.trim() || submitting ? 0.5 : 1,
                      marginRight: 8,
                    }}
                  >
                    {submitting ? 'Posting...' : 'Post Reply'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReplyingTo(null);
                      replyDraft.reset();
                    }}
                    style={{
                      padding: '6px 16px',
                      background: '#1a1a24',
                      color: '#a0a0b8',
                      border: '1px solid #252530',
                      borderRadius: 8,
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
            {/* Render replies */}
            {hasReplies && (
              <div style={{ marginTop: 12 }}>
                {replies.map(reply => renderComment(reply, depth + 1))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  const topLevelComments = comments.filter(c => !c.parent_id);
  const actionsComment = comments.find(c => c.id === actionsCommentId) ?? null;
  const isOwnComment = (comment: Comment): boolean =>
    (!!currentUserId && comment.author_id === currentUserId) ||
    (!currentUserId && !comment.author_id && !!comment.author_ip);

  if (!isOpen) return null;
  if (typeof document === 'undefined') return null;

  // Portal to body so this overlay's zIndex applies at the document root,
  // not inside SPO's stacking context (where it would be trapped at SPO's
  // effective root z of 20000 and end up below the player-bar's three-dot
  // menu instead of above it).
  return createPortal(
    <>
      <div
        className="spo-comments-backdrop"
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.95)',
          backdropFilter: 'blur(8px)',
          zIndex: 20002,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
        }}
        onClick={onClose}
      >
        <div
          className="spo-comments-modal"
          style={{
            width: '100%',
            maxWidth: 500,
            maxHeight: '90vh',
            background: '#000',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            borderRadius: 12,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            fontFamily: "'Noto Sans', 'Open Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div style={{
            padding: 16,
            borderBottom: '1px solid rgba(255, 255, 255, 0.1)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}>
            <h2 style={{ fontSize: 16, fontWeight: 600, color: '#e8e8f0', margin: 0 }}>
              Comments ({comments.length})
            </h2>
            <button
              onClick={onClose}
              style={{
                background: 'transparent',
                border: 'none',
                fontSize: 24,
                cursor: 'pointer',
                color: '#e8e8f0',
                padding: 0,
                lineHeight: 1,
              }}
            >
              <IconX />
            </button>
          </div>

          {/* Comment Input */}
          <div style={{ padding: 16, borderBottom: '1px solid rgba(255, 255, 255, 0.1)' }}>
            <form onSubmit={handleSubmitComment}>
              <MentionTextarea
                {...commentDraft.bind}
                postId={postId}
                placeholder="Add a comment..."
                maxLength={2000}
                style={{
                  width: '100%',
                  minHeight: 80,
                  padding: 12,
                  background: '#1a1a24',
                  border: '1px solid #252530',
                  borderRadius: 10,
                  color: '#e8e8f0',
                  fontSize: 14,
                  fontFamily: 'inherit',
                  resize: 'vertical',
                }}
              />
              <button
                type="submit"
                disabled={!commentDraft.text.trim() || submitting}
                style={{
                  marginTop: 8,
                  padding: '10px 20px',
                  background: '#00d4ff',
                  color: '#fff',
                  border: 'none',
                  borderRadius: 10,
                  fontSize: 14,
                  fontWeight: 600,
                  cursor: !commentDraft.text.trim() || submitting ? 'not-allowed' : 'pointer',
                  opacity: !commentDraft.text.trim() || submitting ? 0.5 : 1,
                }}
              >
                {submitting ? 'Posting...' : 'Post Comment'}
              </button>
            </form>
          </div>

          {/* Comments List */}
          <div style={{
            flex: 1,
            overflowY: 'auto',
            padding: 16,
          }}>
            {loading ? (
              <div style={{ textAlign: 'center', color: '#6a6a80', padding: 24 }}>
                Loading comments...
              </div>
            ) : topLevelComments.length === 0 ? (
              <div style={{ textAlign: 'center', color: '#6a6a80', padding: 24 }}>
                No comments yet. Be the first to comment!
              </div>
            ) : (
              topLevelComments.map(comment => renderComment(comment, 0))
            )}
          </div>
        </div>
      </div>
      <CommentActionsDialog
        comment={actionsComment}
        apiBaseUrl={API_BASE_URL}
        isLoggedIn={!!currentUserId}
        isModerator={isModerator}
        isOwn={!!actionsComment && isOwnComment(actionsComment)}
        canReport={
          !!actionsComment &&
          moderationEnabled &&
          !(!actionsComment.author_id && !isGuestAuthor(actionsComment)) &&
          !(currentUserId && actionsComment.author_id === currentUserId)
        }
        onClose={() => setActionsCommentId(null)}
        onReport={setReportCommentId}
        onDelete={handleDeleteComment}
        onChanged={loadComments}
      />
      <ReportDialog
        targetType="comment"
        targetId={reportCommentId || ''}
        open={!!reportCommentId}
        onClose={() => setReportCommentId(null)}
      />
      <style jsx>{`
        .spo-comments-backdrop {
          animation: spoCommentsBackdropIn 200ms ease-out;
        }
        .spo-comments-modal {
          animation: spoCommentsModalIn 200ms ease-out;
        }
        @keyframes spoCommentsBackdropIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes spoCommentsModalIn {
          from { opacity: 0; transform: scale(0.95); }
          to { opacity: 1; transform: scale(1); }
        }
      `}</style>
    </>,
    document.body
  );
}
