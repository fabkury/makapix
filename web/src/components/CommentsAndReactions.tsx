import { useState, useEffect, useRef } from 'react';
import { useLiveHint } from '../lib/liveHints';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { authenticatedFetch, authenticatedPostJson, clearTokens, getModerationConfig } from '../lib/api';
import CommentActionsDialog from './CommentActionsDialog';
import { IconChevronDown, IconChevronRight, IconHeart, IconMoreHorizontal, IconSend, IconUser, IconX } from './kit/icons';
import ReportDialog from './ReportDialog';
import MentionText from './MentionText';
import MentionTextarea, { useMentionDraft } from './MentionTextarea';
import { commentMentionSource, type MentionRef } from '../lib/mentions';
import { MAX_COMMENT_DEPTH, isGuestAuthor, replyParentId, replyPrefill } from '../lib/comments';

interface ReactionTotals {
  totals: Record<string, number>;
  authenticated_totals: Record<string, number>;
  anonymous_totals: Record<string, number>;
  mine: string[];
}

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
  author_avatar_url?: string | null;
  author_display_name?: string;
  author_public_sqid?: string | null;
  like_count?: number;
  liked_by_me?: boolean;
}

const isDeletedComment = (comment: Comment): boolean =>
  comment.deleted_by_owner || comment.deleted_by_mod;

const deletedCommentLabel = (comment: Comment): string =>
  comment.deleted_by_mod ? '[deleted by moderator]' : '[deleted]';

interface CommentsAndReactionsProps {
  contentType: 'artwork' | 'blog';
  contentId: string | number;
  API_BASE_URL: string;
  currentUserId?: string | null;
  isModerator?: boolean;
  /** The artwork's sqid: with it, reactions and comments follow live hints. */
  liveSqid?: string | null;
  /** Called with each widget-data response, so a parent can show its counts. */
  onWidgetData?: (data: any) => void;
}

export const EMOJI_OPTIONS = ['👍', '❤️', '🔥', '😊', '💎'];

// API endpoint helpers
const getReactionsEndpoint = (contentType: 'artwork' | 'blog', contentId: string | number): string => {
  return contentType === 'artwork'
    ? `/api/post/${contentId}/reactions`
    : `/api/blog-post/${contentId}/reactions`;
};

const getCommentsEndpoint = (contentType: 'artwork' | 'blog', contentId: string | number): string => {
  return contentType === 'artwork'
    ? `/api/post/${contentId}/comments`
    : `/api/blog-post/${contentId}/comments`;
};

const getCommentDeleteEndpoint = (contentType: 'artwork' | 'blog', commentId: string): string => {
  return contentType === 'artwork'
    ? `/api/post/comments/${commentId}`
    : `/api/blog-post/comments/${commentId}`;
};

const getWidgetDataEndpoint = (contentType: 'artwork' | 'blog', contentId: string | number): string | null => {
  // Widget data endpoint only exists for artwork posts
  return contentType === 'artwork'
    ? `/api/post/${contentId}/widget-data`
    : null;
};

export default function CommentsAndReactions({
  contentType,
  contentId,
  API_BASE_URL,
  currentUserId,
  isModerator = false,
  liveSqid = null,
  onWidgetData,
}: CommentsAndReactionsProps) {
  const router = useRouter();
  const [reactions, setReactions] = useState<ReactionTotals | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [loadingReactions, setLoadingReactions] = useState(true);
  const [loadingComments, setLoadingComments] = useState(true);
  // Mentions are artwork-only; the deprecated blog keeps plain text.
  const isArtwork = contentType === 'artwork';
  // Deepest comment depth the server accepts. Artwork: lib/comments. The
  // deprecated blog has its own, deeper limit (api/app/routers/blog_posts.py).
  const maxDepth = isArtwork ? MAX_COMMENT_DEPTH : 3;
  const commentDraft = useMentionDraft();
  const replyDraft = useMentionDraft();
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [submittingComment, setSubmittingComment] = useState(false);
  const [foldedComments, setFoldedComments] = useState<Set<string>>(new Set());
  // The comment whose three-dot dialog is open (docs/comment-actions/).
  const [actionsCommentId, setActionsCommentId] = useState<string | null>(null);

  // UGC-safety: per-comment report affordance, gated on the moderation config.
  const [moderationEnabled, setModerationEnabled] = useState(false);
  const [reportCommentId, setReportCommentId] = useState<string | null>(null);
  useEffect(() => {
    getModerationConfig().then((cfg) => setModerationEnabled(!!cfg));
  }, []);

  useEffect(() => {
    loadWidgetData();
  }, [contentType, contentId]);

  // Someone else reacted or commented (docs/live-updates-push/): reload
  // quietly. Drafts live in their own state and are not touched.
  useLiveHint(
    (hint) =>
      hint.post === liveSqid &&
      (hint.topic === 'post.reactions' || hint.topic === 'post.comments'),
    () => loadWidgetData(),
    { enabled: !!liveSqid },
  );

  // The comment and reply fields start one line tall and grow with their text.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    rootRef.current
      ?.querySelectorAll<HTMLTextAreaElement>('textarea.makapix-comment-input')
      .forEach((el) => {
        el.style.height = 'auto';
        // +2: the 1px borders, which scrollHeight leaves out (border-box)
        el.style.height = `${el.scrollHeight + 2}px`;
      });
  }, [commentDraft.text, replyDraft.text, replyingTo]);

  // Enter adds a line; Ctrl/Cmd+Enter posts.
  const submitOnModEnter = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.currentTarget.form?.requestSubmit();
    }
  };

  const loadWidgetData = async () => {
    // Try combined endpoint for artwork posts
    const widgetEndpoint = getWidgetDataEndpoint(contentType, contentId);
    if (widgetEndpoint) {
      try {
        const response = await authenticatedFetch(`${API_BASE_URL}${widgetEndpoint}`);
        if (response.ok) {
          const data = await response.json();
          onWidgetData?.(data);
          setReactions({
            totals: data?.reactions?.totals || {},
            authenticated_totals: data?.reactions?.authenticated_totals || {},
            anonymous_totals: data?.reactions?.anonymous_totals || {},
            mine: data?.reactions?.mine || [],
          });
          setComments((data?.comments || []).filter((comment: Comment) => {
            if (!comment || typeof comment.id === 'undefined') return false;
            if (typeof comment.depth !== 'number' || comment.depth > maxDepth) return false;
            if (!comment.body && !isDeletedComment(comment)) return false;
            return true;
          }));
          setLoadingReactions(false);
          setLoadingComments(false);
          return;
        }
      } catch (error) {
        console.warn('Combined endpoint failed, falling back to separate requests');
      }
    }
    
    // Fallback to separate endpoints
    await Promise.all([loadReactions(), loadComments()]);
  };

  const loadReactions = async () => {
    try {
      setLoadingReactions(true);
      const response = await authenticatedFetch(`${API_BASE_URL}${getReactionsEndpoint(contentType, contentId)}`);
      if (response.ok) {
        const data = await response.json();
        setReactions({
          totals: data?.totals || {},
          authenticated_totals: data?.authenticated_totals || {},
          anonymous_totals: data?.anonymous_totals || {},
          mine: data?.mine || [],
        });
      }
    } catch (error) {
      console.error('Failed to load reactions:', error);
    } finally {
      setLoadingReactions(false);
    }
  };

  const loadComments = async () => {
    try {
      setLoadingComments(true);
      const response = await authenticatedFetch(`${API_BASE_URL}${getCommentsEndpoint(contentType, contentId)}`);
      if (response.ok) {
        const data = await response.json();
        setComments((data.items || []).filter((comment: Comment) => {
          if (!comment || typeof comment.id === 'undefined') return false;
          if (typeof comment.depth !== 'number' || comment.depth > maxDepth) return false;
          if (!comment.body && !isDeletedComment(comment)) return false;
          return true;
        }));
      }
    } catch (error) {
      console.error('Failed to load comments:', error);
    } finally {
      setLoadingComments(false);
    }
  };

  const toggleReaction = async (emoji: string) => {
    if (!reactions) return;

    const isMine = reactions.mine.includes(emoji);
    const method = isMine ? 'DELETE' : 'PUT';

    if (!isMine && reactions.mine.length >= 5) {
      alert('You can only add up to 5 reactions per post.');
      return;
    }

    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}${getReactionsEndpoint(contentType, contentId)}/${encodeURIComponent(emoji)}`,
        {
          method,
        }
      );

      if (response.status === 401) {
        // Token refresh failed - clear tokens and redirect
        clearTokens();
        router.push('/auth');
        return;
      }

      if (response.ok || response.status === 204) {
        await loadReactions();
      } else {
        const errorData = await response.json().catch(() => ({ detail: 'Failed to update reaction' }));
        alert(errorData.detail || 'Failed to update reaction');
      }
    } catch (error) {
      console.error('Failed to toggle reaction:', error);
      alert('Failed to update reaction. Please try again.');
    }
  };

  const handleSubmitComment = async (e: React.FormEvent, parentId: string | null = null) => {
    e.preventDefault();
    const draft = parentId ? replyDraft : commentDraft;
    if (!draft.text.trim()) return;
    const body = draft.toMarkup().trim();

    setSubmittingComment(true);
    try {
      const payload: { body: string; parent_id?: string } = { body };
      if (parentId) payload.parent_id = parentId;

      await authenticatedPostJson<{ id: string }>(
        `${getCommentsEndpoint(contentType, contentId)}`,
        payload
      );

      draft.reset();
      if (parentId) setReplyingTo(null);
      await loadComments();
    } catch (error) {
      if (error instanceof Error && error.message.includes('401')) {
        // Token refresh failed - clear tokens and redirect
        clearTokens();
        router.push('/auth');
        return;
      }
      console.error('Failed to submit comment:', error);
      alert('Failed to post comment. Please try again.');
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (!confirm('Are you sure you want to delete this comment? This action cannot be undone.')) return;

    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}${getCommentDeleteEndpoint(contentType, commentId)}`,
        {
          method: 'DELETE',
        }
      );

      if (response.status === 401) {
        // Token refresh failed - clear tokens and redirect
        clearTokens();
        router.push('/auth');
        return;
      }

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

  const toggleFold = (commentId: string) => {
    const newFolded = new Set(foldedComments);
    if (newFolded.has(commentId)) {
      newFolded.delete(commentId);
    } else {
      newFolded.add(commentId);
    }
    setFoldedComments(newFolded);
  };

  const handleToggleCommentLike = async (commentId: string, isLiked: boolean) => {
    if (!currentUserId) return;
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/comments/${commentId}/like`,
        { method: isLiked ? 'DELETE' : 'PUT' }
      );
      if (response.status === 401) {
        clearTokens();
        router.push('/auth');
        return;
      }
      if (response.ok || response.status === 204) {
        // Optimistic update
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

  const canDeleteComment = (comment: Comment): boolean => {
    if (isDeletedComment(comment)) return false;
    // Moderators can delete any comment
    if (isModerator) return true;
    // Anonymous user can delete their own guest comments
    if (!currentUserId && !comment.author_id && comment.author_ip) return true;
    // Authenticated user can delete their own comments
    if (currentUserId && comment.author_id === currentUserId) return true;
    return false;
  };

  const isOwnComment = (comment: Comment): boolean =>
    // A member's own comment, or a guest's own (anonymous) comment
    (!!currentUserId && comment.author_id === currentUserId) ||
    (!currentUserId && !comment.author_id && !!comment.author_ip);

  const canReportComment = (comment: Comment): boolean =>
    moderationEnabled &&
    // not a deleted user's comment, and not one's own
    !(!comment.author_id && !isGuestAuthor(comment)) &&
    !(currentUserId && comment.author_id === currentUserId);

  const toggleReply = (comment: Comment) => {
    if (replyingTo === comment.id) {
      setReplyingTo(null);
      replyDraft.reset();
      return;
    }
    const prefill = replyPrefill(comment, {
      currentUserId,
      linkMention: isArtwork && !!currentUserId,
      maxDepth,
    });
    replyDraft.reset(prefill.text, prefill.picks);
    setReplyingTo(comment.id);
  };

  const actionsComment = comments.find(c => c.id === actionsCommentId) ?? null;

  const renderAvatar = (comment: Comment, kind: 'deleted' | 'guest' | 'member'): JSX.Element => (
    <span className="makapix-comment-avatar" aria-hidden="true">
      {kind === 'member' && comment.author_avatar_url ? (
        <img src={comment.author_avatar_url} alt="" />
      ) : kind === 'guest' ? (
        <IconUser size={14} />
      ) : (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
          <circle cx="12" cy="7" r="4" />
        </svg>
      )}
    </span>
  );

  const renderComment = (comment: Comment): JSX.Element | null => {
    // Find replies first to check if we should render this comment
    const replies = comments.filter(c => c.parent_id === comment.id);
    const hasReplies = replies.length > 0;
    
    // Filter out deleted comments only if they have no replies
    // This ensures deleted middle comments still render (showing "[deleted]") so their children remain visible
    if (isDeletedComment(comment) && !hasReplies) {
      return null;
    }

    const isFolded = foldedComments.has(comment.id);
    const isDeleted = isDeletedComment(comment);
    const isDeletedUser = !comment.author_id && !isGuestAuthor(comment);
    const authorName = isDeleted
      ? deletedCommentLabel(comment)
      : isDeletedUser
        ? '[deleted user]'
        : (comment.author_display_name || comment.author_handle || 'Unknown');
    const isGuest = !isDeleted && isGuestAuthor(comment);
    const profileHref =
      !isDeleted && !isDeletedUser && !isGuest && comment.author_public_sqid
        ? `/u/${comment.author_public_sqid}`
        : null;
    const avatar = renderAvatar(comment, isDeleted || isDeletedUser ? 'deleted' : isGuest ? 'guest' : 'member');
    const authorClass = `makapix-comment-author ${isGuest ? 'makapix-guest' : ''} ${isDeleted ? 'deleted' : ''}`;
    // Where a reply to this comment is posted: under it, or — at the deepest
    // level — next to it. The blog has no sibling replies: no button there.
    const replyTo =
      isArtwork || comment.depth < maxDepth ? replyParentId(comment, maxDepth) : null;

    return (
      <div key={comment.id} className={`makapix-comment ${isFolded ? 'makapix-folded' : ''}`} data-comment-id={comment.id}>
        <div className="makapix-comment-row">
          {profileHref ? (
            <Link href={profileHref} className="makapix-comment-avatar-link" tabIndex={-1} aria-hidden="true">
              {avatar}
            </Link>
          ) : avatar}
          <div className="makapix-comment-main">
            <div className="makapix-comment-header">
              {profileHref ? (
                <Link href={profileHref} className={authorClass}>{authorName}</Link>
              ) : (
                <span className={authorClass}>{authorName}</span>
              )}
              <span className="makapix-comment-date" title={new Date(comment.created_at).toLocaleString()}>
                {formatDate(comment.created_at)}
              </span>
              {comment.hidden_by_mod && (
                // Only moderators are sent hidden comments
                <span className="makapix-comment-hidden-tag">hidden</span>
              )}
              <button
                className="makapix-comment-fold-btn"
                onClick={() => toggleFold(comment.id)}
                aria-label={isFolded ? 'Unfold comment' : 'Fold comment'}
                aria-expanded={!isFolded}
              >
                {isFolded ? <IconChevronRight size={14} /> : <IconChevronDown size={14} />}
              </button>
            </div>
            {!isFolded && (
              <>
                <div className="makapix-comment-body">
                  {isDeleted
                    ? deletedCommentLabel(comment)
                    : isArtwork
                      ? <MentionText source={commentMentionSource(comment)} />
                      : comment.body}
                </div>
                {(!isDeleted || (isArtwork && isModerator)) && (
                  <div className="makapix-comment-actions">
                    {!isDeleted && currentUserId && (
                      <button
                        className={`makapix-comment-like-btn ${comment.liked_by_me ? 'liked' : ''}`}
                        onClick={() => handleToggleCommentLike(comment.id, !!comment.liked_by_me)}
                        aria-label={comment.liked_by_me ? 'Unlike comment' : 'Like comment'}
                        aria-pressed={!!comment.liked_by_me}
                      >
                        <IconHeart size={15} fill={comment.liked_by_me ? 'currentColor' : 'none'} />
                      </button>
                    )}
                    {!isDeleted && (comment.like_count || 0) > 0 && (
                      <button
                        className="makapix-comment-like-count"
                        onClick={() => isArtwork && setActionsCommentId(comment.id)}
                        aria-label={`${comment.like_count} ${comment.like_count === 1 ? 'like' : 'likes'}`}
                      >
                        {!currentUserId && <IconHeart size={14} />} {comment.like_count}
                      </button>
                    )}
                    {!isDeleted && replyTo !== null && (
                      <button
                        className="makapix-comment-reply-btn"
                        onClick={() => toggleReply(comment)}
                      >
                        Reply
                      </button>
                    )}
                    {isArtwork ? (
                      // Who liked it, Copy, Report, Delete and Mod live in the dialog.
                      <button
                        className="makapix-comment-more-btn"
                        onClick={() => setActionsCommentId(comment.id)}
                        aria-label="Comment options"
                        title="Comment options"
                      >
                        <IconMoreHorizontal size={16} />
                      </button>
                    ) : (
                      <>
                        {canDeleteComment(comment) && (
                          <button
                            className="makapix-comment-delete-btn"
                            onClick={() => handleDeleteComment(comment.id)}
                          >
                            Delete
                          </button>
                        )}
                        {canReportComment(comment) && (
                          <button
                            className="makapix-comment-report-btn"
                            onClick={() => setReportCommentId(comment.id)}
                          >
                            Report
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
                {replyingTo === comment.id && (
                  <form
                    className="makapix-comment-form makapix-reply-form"
                    onSubmit={(e) => handleSubmitComment(e, replyTo)}
                  >
                    <MentionTextarea
                      {...replyDraft.bind}
                      mentions={isArtwork}
                      postId={isArtwork ? Number(contentId) : null}
                      className="makapix-comment-input"
                      placeholder="Write a reply…"
                      aria-label="Write a reply"
                      rows={1}
                      autoFocus
                      onKeyDown={submitOnModEnter}
                      maxLength={2000}
                    />
                    <button
                      type="submit"
                      className="makapix-comment-submit"
                      disabled={!replyDraft.text.trim() || submittingComment}
                      aria-label="Post reply"
                      title="Post reply"
                    >
                      <IconSend size={16} />
                    </button>
                    <button
                      type="button"
                      className="makapix-reply-cancel"
                      onClick={() => { setReplyingTo(null); replyDraft.reset(); }}
                      aria-label="Cancel reply"
                      title="Cancel"
                    >
                      <IconX size={16} />
                    </button>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
        {!isFolded && hasReplies && (
          <div className="makapix-comment-replies">
            {replies.map(reply => renderComment(reply)).filter(Boolean)}
          </div>
        )}
      </div>
    );
  };

  const topLevelComments = comments.filter(c => !c.parent_id);
  const isAuthenticated = !!currentUserId;

  return (
    <div className="makapix-widget" ref={rootRef}>
      {/* Reactions */}
      <div className="makapix-reaction-picker" role="group" aria-label="Reactions">
        {EMOJI_OPTIONS.map(emoji => {
          const count = reactions?.totals[emoji] || 0;
          const isActive = reactions?.mine.includes(emoji) || false;
          return (
            <button
              key={emoji}
              className={`makapix-reaction-btn ${isActive ? 'makapix-reaction-btn-active' : ''}`}
              onClick={() => toggleReaction(emoji)}
              aria-label={`${isActive ? 'Remove' : 'Add'} ${emoji} reaction`}
              aria-pressed={isActive}
              disabled={loadingReactions}
            >
              {emoji}
              {count > 0 && <span className="makapix-reaction-btn-count">{count}</span>}
            </button>
          );
        })}
      </div>

      {/* Comment form */}
      <form className="makapix-comment-form" onSubmit={(e) => handleSubmitComment(e, null)}>
        <MentionTextarea
          {...commentDraft.bind}
          mentions={isArtwork}
          postId={isArtwork ? Number(contentId) : null}
          className="makapix-comment-input"
          placeholder={isAuthenticated ? 'Add a comment…' : 'Add a comment as guest…'}
          aria-label="Add a comment"
          rows={1}
          onKeyDown={submitOnModEnter}
          maxLength={2000}
        />
        <button
          type="submit"
          className="makapix-comment-submit"
          disabled={!commentDraft.text.trim() || submittingComment}
          aria-label="Post comment"
          title="Post comment"
        >
          <IconSend size={16} />
        </button>
      </form>

      {/* Comments list */}
      {loadingComments ? (
        <div className="makapix-loading">Loading comments…</div>
      ) : topLevelComments.length === 0 ? (
        <div className="makapix-no-comments">No comments yet.</div>
      ) : (
        <div className="makapix-comments-list">
          {topLevelComments.map(comment => renderComment(comment))}
        </div>
      )}

      <CommentActionsDialog
        comment={actionsComment}
        apiBaseUrl={API_BASE_URL}
        isLoggedIn={!!currentUserId}
        isModerator={isModerator}
        isOwn={!!actionsComment && isOwnComment(actionsComment)}
        canReport={!!actionsComment && canReportComment(actionsComment)}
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

      {/* Compact, boxless layout: the post page renders this inside its info
          panel, so nothing here draws a card of its own. */}
      <style jsx global>{`
        .makapix-widget {
          display: flex;
          flex-direction: column;
          font-size: 0.9rem;
        }

        .makapix-reaction-picker {
          display: flex;
          flex-wrap: wrap;
          margin: -3px;
        }

        .makapix-reaction-btn {
          display: inline-flex;
          align-items: center;
          margin: 3px;
          padding: 4px 10px;
          font-size: 1.05rem;
          line-height: 1.3;
          background: var(--bg-tertiary);
          border: 1px solid transparent;
          border-radius: 999px;
          cursor: pointer;
          transition: border-color 0.15s ease, background 0.15s ease;
        }

        .makapix-reaction-btn:hover:not(:disabled) {
          border-color: var(--accent-cyan);
        }

        .makapix-reaction-btn-active {
          background: rgba(0, 212, 255, 0.15);
          border-color: var(--accent-cyan);
        }

        .makapix-reaction-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        .makapix-reaction-btn-count {
          margin-left: 6px;
          font-size: 0.8rem;
          font-weight: 600;
          color: var(--text-secondary);
        }

        .makapix-reaction-btn-active .makapix-reaction-btn-count {
          color: var(--accent-cyan);
        }

        .makapix-comment-form {
          display: flex;
          align-items: flex-end;
          margin-top: 12px;
        }

        .makapix-comment-form .mention-composer {
          flex: 1;
          min-width: 0;
        }

        .makapix-comment-input {
          display: block;
          flex: 1;
          min-width: 0;
          width: 100%;
          height: 36px;
          min-height: 36px;
          max-height: 160px;
          padding: 7px 12px;
          background: var(--bg-tertiary);
          border: 1px solid transparent;
          border-radius: 8px;
          font-family: inherit;
          font-size: 0.9rem;
          line-height: 20px;
          color: var(--text-primary);
          resize: none;
          box-sizing: border-box;
          transition: border-color 0.15s ease;
        }

        .makapix-comment-input::placeholder {
          color: var(--text-muted);
        }

        .makapix-comment-input:focus {
          outline: none;
          border-color: var(--accent-cyan);
        }

        .makapix-comment-submit,
        .makapix-reply-cancel {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          width: 36px;
          height: 36px;
          margin-left: 6px;
          padding: 0;
          border: none;
          border-radius: 8px;
          cursor: pointer;
          transition: opacity 0.15s ease, background 0.15s ease, color 0.15s ease;
        }

        .makapix-comment-submit {
          background: var(--accent-cyan);
          color: #0e0f13;
        }

        .makapix-comment-submit:disabled {
          background: var(--bg-tertiary);
          color: var(--text-muted);
          cursor: not-allowed;
        }

        .makapix-reply-cancel {
          background: transparent;
          color: var(--text-muted);
        }

        .makapix-reply-cancel:hover {
          background: var(--bg-tertiary);
          color: var(--text-primary);
        }

        .makapix-reply-form {
          margin-top: 6px;
        }

        .makapix-comments-list {
          margin-top: 6px;
        }

        .makapix-comment {
          margin-top: 10px;
        }

        .makapix-comment-row {
          display: flex;
          align-items: flex-start;
        }

        .makapix-comment-avatar-link {
          flex-shrink: 0;
        }

        .makapix-comment-avatar {
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          width: 24px;
          height: 24px;
          margin-right: 8px;
          overflow: hidden;
          background: var(--bg-tertiary);
          color: var(--text-muted);
          font-size: 13px;
          line-height: 1;
          border-radius: 50%;
        }

        .makapix-comment-avatar img {
          width: 100%;
          height: 100%;
          object-fit: cover;
          image-rendering: pixelated;
        }

        .makapix-comment-main {
          flex: 1;
          min-width: 0;
        }

        .makapix-comment-header {
          display: flex;
          align-items: baseline;
          min-height: 24px;
          line-height: 24px;
        }

        .makapix-comment-author {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: 0.85rem;
          font-weight: 600;
          color: var(--accent-cyan);
          text-decoration: none;
        }

        a.makapix-comment-author:hover {
          text-decoration: underline;
        }

        .makapix-comment-author.makapix-guest,
        .makapix-comment-author.deleted {
          color: var(--text-muted);
          font-style: italic;
        }

        .makapix-comment-date {
          flex-shrink: 0;
          margin-left: 6px;
          font-size: 0.75rem;
          color: var(--text-muted);
        }

        .makapix-comment-date::before {
          content: '·';
          margin-right: 6px;
        }

        .makapix-comment-hidden-tag {
          flex-shrink: 0;
          margin-left: 6px;
          padding: 0 5px;
          border: 1px solid var(--text-muted);
          border-radius: 4px;
          color: var(--text-muted);
          font-size: 0.7rem;
          line-height: 1.4;
        }

        .makapix-comment-fold-btn {
          flex-shrink: 0;
          margin-left: auto;
          padding: 0 6px;
          background: transparent;
          border: none;
          color: var(--text-muted);
          font-size: 0.6rem;
          line-height: 24px;
          cursor: pointer;
          border-radius: 4px;
          opacity: 0.6;
          transition: color 0.15s ease, opacity 0.15s ease;
        }

        .makapix-comment-fold-btn:hover,
        .makapix-folded .makapix-comment-fold-btn {
          color: var(--accent-cyan);
          opacity: 1;
        }

        .makapix-comment-body {
          color: var(--text-secondary);
          line-height: 1.45;
          white-space: pre-wrap;
          overflow-wrap: anywhere;
        }

        .makapix-comment-actions {
          display: flex;
          align-items: center;
          margin: 2px 0 0 -6px;
        }

        .makapix-comment-actions button {
          display: inline-flex;
          align-items: center;
          height: 24px;
          padding: 0 6px;
          background: transparent;
          border: none;
          border-radius: 4px;
          font-size: 0.78rem;
          font-weight: 600;
          line-height: 1;
          color: var(--text-muted);
          cursor: pointer;
          transition: background 0.15s ease, color 0.15s ease;
        }

        .makapix-comment-actions button:hover {
          background: var(--bg-tertiary);
          color: var(--text-primary);
        }

        .makapix-comment-actions .makapix-comment-like-btn.liked {
          color: #ff6b81;
        }

        .makapix-comment-actions .makapix-comment-like-btn {
          font-size: 0.85rem;
        }

        .makapix-comment-actions .makapix-comment-like-count {
          margin-left: -4px;
          padding-left: 2px;
          color: var(--accent-cyan);
        }

        .makapix-comment-actions .makapix-comment-delete-btn {
          color: #ef4444;
        }

        /* Each reply level costs 14px of width: a thin thread line, no box. */
        .makapix-comment-replies {
          margin-left: 4px;
          padding-left: 8px;
          border-left: 2px solid rgba(255, 255, 255, 0.08);
        }

        .makapix-no-comments,
        .makapix-loading {
          margin-top: 10px;
          color: var(--text-muted);
          font-size: 0.85rem;
          font-style: italic;
        }
      `}</style>
    </div>
  );
}
