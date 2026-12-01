import { useState, useEffect } from 'react';
import { useRouter } from 'next/router';
import { authenticatedFetch, authenticatedPostJson, clearTokens, getModerationConfig } from '../lib/api';
import CommentActionsDialog from './CommentActionsDialog';
import { IconMoreHorizontal } from './kit/icons';
import ReportDialog from './ReportDialog';
import MentionText from './MentionText';
import MentionTextarea, { useMentionDraft } from './MentionTextarea';
import { commentMentionSource, type MentionRef } from '../lib/mentions';
import { MAX_COMMENT_DEPTH, replyParentId, replyPrefill } from '../lib/comments';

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

  const loadWidgetData = async () => {
    // Try combined endpoint for artwork posts
    const widgetEndpoint = getWidgetDataEndpoint(contentType, contentId);
    if (widgetEndpoint) {
      try {
        const response = await authenticatedFetch(`${API_BASE_URL}${widgetEndpoint}`);
        if (response.ok) {
          const data = await response.json();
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
    !(!comment.author_id && !comment.author_ip) &&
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
    const isDeletedUser = !comment.author_id && !comment.author_ip;
    const authorName = isDeleted
      ? deletedCommentLabel(comment)
      : isDeletedUser
        ? '[deleted user]'
        : (comment.author_display_name || comment.author_handle || 'Unknown');
    const isGuest = !isDeleted && !isDeletedUser && !comment.author_id && comment.author_ip !== null;
    // Where a reply to this comment is posted: under it, or — at the deepest
    // level — next to it. The blog has no sibling replies: no button there.
    const replyTo =
      isArtwork || comment.depth < maxDepth ? replyParentId(comment, maxDepth) : null;

    return (
      <div key={comment.id} className={`makapix-comment ${isFolded ? 'makapix-folded' : ''}`} data-comment-id={comment.id}>
        <div className="makapix-comment-header">
          <button
            className="makapix-comment-fold-btn"
            onClick={() => toggleFold(comment.id)}
            aria-label={isFolded ? 'Unfold comment' : 'Fold comment'}
          >
            {isFolded ? '▶' : '▼'}
          </button>
          <span className={`makapix-comment-author ${isGuest ? 'makapix-guest' : ''} ${isDeleted ? 'deleted' : ''}`}>
            {authorName}
          </span>
          <span className="makapix-comment-date">{formatDate(comment.created_at)}</span>
          {comment.hidden_by_mod && (
            // Only moderators are sent hidden comments
            <span className="makapix-comment-hidden-tag">hidden</span>
          )}
        </div>
        {!isFolded && (
          <div className="makapix-comment-content">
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
                  >
                    {comment.liked_by_me ? '\u2764\uFE0F' : '\uD83E\uDD0D'}
                  </button>
                )}
                {!isDeleted && (comment.like_count || 0) > 0 && (
                  <button
                    className="makapix-comment-like-count"
                    onClick={() => isArtwork && setActionsCommentId(comment.id)}
                    aria-label={`${comment.like_count} ${comment.like_count === 1 ? 'like' : 'likes'}`}
                  >
                    {comment.like_count}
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
                    <IconMoreHorizontal size={18} />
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
                className="makapix-reply-form"
                onSubmit={(e) => handleSubmitComment(e, replyTo)}
              >
                <MentionTextarea
                  {...replyDraft.bind}
                  mentions={isArtwork}
                  postId={isArtwork ? Number(contentId) : null}
                  className="makapix-comment-input"
                  placeholder="Write a reply..."
                  maxLength={2000}
                />
                <div className="makapix-reply-actions">
                  <button type="submit" className="makapix-comment-submit" disabled={!replyDraft.text.trim() || submittingComment}>
                    {submittingComment ? 'Posting...' : 'Post Reply'}
                  </button>
                  <button type="button" className="makapix-reply-cancel" onClick={() => { setReplyingTo(null); replyDraft.reset(); }}>
                    Cancel
                  </button>
                </div>
              </form>
            )}
            {hasReplies && (
              <div className="makapix-comment-replies">
                {replies.map(reply => renderComment(reply)).filter(Boolean)}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const topLevelComments = comments.filter(c => !c.parent_id);
  const isAuthenticated = !!currentUserId;

  return (
    <div className="makapix-widget">
      {/* Reactions Section */}
      <div className="makapix-reactions-section">
        <h3>Reactions</h3>
        {loadingReactions && !reactions ? (
          <div className="makapix-loading">Loading reactions...</div>
        ) : (
          <div className="makapix-reaction-picker">
            {EMOJI_OPTIONS.map(emoji => {
              const count = reactions?.totals[emoji] || 0;
              const isActive = reactions?.mine.includes(emoji) || false;
              return (
                <button
                  key={emoji}
                  className={`makapix-reaction-btn ${isActive ? 'makapix-reaction-btn-active' : ''}`}
                  onClick={() => toggleReaction(emoji)}
                  aria-label={`${isActive ? 'Remove' : 'Add'} ${emoji} reaction`}
                  disabled={loadingReactions}
                >
                  {emoji}
                  {count > 0 && <span className="makapix-reaction-btn-count">{count}</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Comments Section */}
      <div className="makapix-comments-section">
        <h3>Comments</h3>
        
        {/* Comment Form */}
        <form className="makapix-comment-form" onSubmit={(e) => handleSubmitComment(e, null)}>
          <MentionTextarea
            {...commentDraft.bind}
            mentions={isArtwork}
            postId={isArtwork ? Number(contentId) : null}
            className="makapix-comment-input"
            placeholder={`Add a comment... ${isAuthenticated ? '' : '(posting as guest)'}`}
            maxLength={2000}
          />
          <button
            type="submit"
            className="makapix-comment-submit"
            disabled={!commentDraft.text.trim() || submittingComment}
          >
            {submittingComment ? 'Posting...' : 'Post Comment'}
          </button>
        </form>

        {/* Comments List */}
        {loadingComments ? (
          <div className="makapix-loading">Loading comments...</div>
        ) : topLevelComments.length === 0 ? (
          <div className="makapix-no-comments">No comments yet. Be the first to comment!</div>
        ) : (
          <div className="makapix-comments-list">
            {topLevelComments.map(comment => renderComment(comment))}
          </div>
        )}
      </div>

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

      <style jsx global>{`
        .makapix-widget {
          font-family: 'Noto Sans', 'Open Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          display: flex;
          flex-direction: column;
        }

        .makapix-widget > * + * {
          margin-top: 24px;
        }
        
        .makapix-reactions-section,
        .makapix-comments-section {
          background: transparent;
        }
        
        .makapix-widget h3 {
          font-size: 1rem;
          font-weight: 600;
          margin: 0 0 16px 0;
          color: #e8e8f0;
          letter-spacing: 0.02em;
        }
        
        .makapix-reaction-picker {
          display: flex;
          flex-wrap: wrap;
          margin: -4px;
        }

        .makapix-reaction-picker > * {
          margin: 4px;
        }
        
        .makapix-reaction-btn {
          position: relative;
          padding: 10px 14px;
          font-size: 1.25rem;
          background: #1a1a24;
          border: 2px solid #252530;
          border-radius: 10px;
          cursor: pointer;
          transition: all 0.15s ease;
        }
        
        .makapix-reaction-btn:hover {
          border-color: #00d4ff;
          transform: scale(1.1);
        }
        
        .makapix-reaction-btn-active {
          background: rgba(0, 212, 255, 0.15);
          border-color: #00d4ff;
          box-shadow: 0 0 12px rgba(0, 212, 255, 0.3);
        }
        
        .makapix-reaction-btn-active:hover {
          border-color: #00d4ff;
          box-shadow: 0 0 16px rgba(0, 212, 255, 0.5);
        }

        .makapix-reaction-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        .makapix-reaction-btn:disabled:hover {
          transform: none;
          border-color: #252530;
          box-shadow: none;
        }
        
        .makapix-reaction-btn-count {
          position: absolute;
          bottom: -4px;
          right: -4px;
          background: #00d4ff;
          color: #1a1a24;
          font-size: 0.7rem;
          font-weight: 700;
          padding: 2px 6px;
          border-radius: 10px;
          min-width: 18px;
          text-align: center;
          line-height: 1.2;
          box-shadow: 0 2px 4px rgba(0, 0, 0, 0.3);
        }
        
        .makapix-comment-form,
        .makapix-reply-form {
          margin-bottom: 20px;
        }
        
        .makapix-comment-input {
          width: 100%;
          padding: 14px 16px;
          background: #1a1a24;
          border: 1px solid #252530;
          border-radius: 10px;
          font-family: inherit;
          font-size: 0.95rem;
          color: #e8e8f0;
          resize: vertical;
          min-height: 80px;
          box-sizing: border-box;
          transition: border-color 0.15s ease, box-shadow 0.15s ease;
        }
        
        .makapix-comment-input::placeholder {
          color: #6a6a80;
        }
        
        .makapix-comment-input:focus {
          outline: none;
          border-color: #00d4ff;
          box-shadow: 0 0 0 3px rgba(0, 212, 255, 0.15);
        }
        
        .makapix-comment-submit {
          margin-top: 10px;
          padding: 12px 24px;
          background: #00d4ff;
          color: #fff;
          border: none;
          border-radius: 10px;
          font-size: 0.95rem;
          font-weight: 600;
          cursor: pointer;
          transition: all 0.15s ease;
        }
        
        .makapix-comment-submit:hover:not(:disabled) {
          transform: translateY(-1px);
        }

        .makapix-comment-submit:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        
        .makapix-reply-cancel {
          margin-top: 10px;
          padding: 12px 24px;
          background: #1a1a24;
          color: #a0a0b8;
          border: 1px solid #252530;
          border-radius: 10px;
          font-size: 0.95rem;
          font-weight: 600;
          cursor: pointer;
          transition: all 0.15s ease;
          margin-left: 8px;
        }
        
        .makapix-reply-cancel:hover {
          background: #252530;
          color: #e8e8f0;
        }
        
        .makapix-reply-actions {
          display: flex;
        }

        .makapix-reply-actions > * + * {
          margin-left: 8px;
        }
        
        .makapix-comment {
          padding: 16px;
          border: 1px solid rgba(255, 255, 255, 0.05);
          border-radius: 12px;
          margin-bottom: 12px;
          background: #16161f;
        }
        
        .makapix-comment-header {
          display: flex;
          align-items: center;
          margin-bottom: 10px;
        }

        .makapix-comment-header > * + * {
          margin-left: 10px;
        }
        
        .makapix-comment-fold-btn {
          padding: 4px 8px;
          background: transparent;
          border: none;
          color: #6a6a80;
          font-size: 0.75rem;
          cursor: pointer;
          line-height: 1;
          min-width: 24px;
          text-align: center;
          transition: color 0.15s ease;
          border-radius: 4px;
        }
        
        .makapix-comment-fold-btn:hover {
          color: #00d4ff;
          background: rgba(0, 212, 255, 0.1);
        }
        
        .makapix-comment-content {
          /* Content wrapper - hidden when comment is folded */
        }
        
        .makapix-comment.makapix-folded .makapix-comment-content {
          display: none;
        }
        
        .makapix-comment-author {
          font-weight: 600;
          color: #00d4ff;
        }
        
        .makapix-comment-author.makapix-guest {
          color: #6a6a80;
          font-style: italic;
        }

        .makapix-comment-author.deleted {
          color: #6a6a80;
          font-style: italic;
        }
        
        .makapix-comment-date {
          font-size: 0.8rem;
          color: #6a6a80;
          margin-left: auto;
        }
        
        .makapix-comment-body {
          color: #a0a0b8;
          line-height: 1.6;
          margin-bottom: 10px;
          white-space: pre-wrap;
          word-wrap: break-word;
        }
        
        .makapix-comment-reply-btn {
          padding: 6px 14px;
          background: transparent;
          color: #00d4ff;
          border: none;
          font-size: 0.85rem;
          font-weight: 600;
          cursor: pointer;
          border-radius: 6px;
          transition: all 0.15s ease;
        }
        
        .makapix-comment-reply-btn:hover {
          background: rgba(0, 212, 255, 0.1);
          color: #c77aff;
        }
        
        .makapix-comment-actions {
          display: flex;
          margin-top: 10px;
        }

        .makapix-comment-actions > * + * {
          margin-left: 8px;
        }
        
        .makapix-comment-delete-btn {
          padding: 6px 14px;
          background: transparent;
          color: #ef4444;
          border: none;
          font-size: 0.85rem;
          font-weight: 600;
          cursor: pointer;
          border-radius: 6px;
          transition: all 0.15s ease;
        }
        
        .makapix-comment-delete-btn:hover {
          background: rgba(239, 68, 68, 0.1);
          color: #f87171;
        }

        .makapix-comment-report-btn {
          padding: 6px 14px;
          background: transparent;
          color: #8b93a7;
          border: none;
          font-size: 0.85rem;
          font-weight: 600;
          cursor: pointer;
          border-radius: 6px;
          transition: all 0.15s ease;
        }

        .makapix-comment-report-btn:hover {
          background: rgba(139, 147, 167, 0.12);
          color: #b0b7c8;
        }

        .makapix-comment-more-btn {
          display: inline-flex;
          align-items: center;
          padding: 4px 8px;
          background: transparent;
          color: #8b93a7;
          border: none;
          cursor: pointer;
          border-radius: 6px;
          transition: all 0.15s ease;
        }

        .makapix-comment-more-btn:hover {
          background: rgba(139, 147, 167, 0.12);
          color: #e8e8f0;
        }

        .makapix-comment-hidden-tag {
          margin-left: 8px;
          padding: 1px 6px;
          border: 1px solid #8b93a7;
          border-radius: 6px;
          color: #8b93a7;
          font-size: 0.7rem;
        }

        .makapix-comment-like-btn {
          padding: 4px 8px;
          background: transparent;
          border: none;
          font-size: 1rem;
          cursor: pointer;
          border-radius: 6px;
          transition: all 0.15s ease;
          line-height: 1;
        }

        .makapix-comment-like-btn:hover {
          background: rgba(0, 212, 255, 0.1);
          transform: scale(1.15);
        }

        .makapix-comment-like-btn.liked {
          transform: scale(1.1);
        }

        .makapix-comment-like-count {
          padding: 4px 6px;
          background: transparent;
          border: none;
          color: #00d4ff;
          font-size: 0.8rem;
          font-weight: 600;
          cursor: pointer;
          border-radius: 6px;
          transition: all 0.15s ease;
        }

        .makapix-comment-like-count:hover {
          background: rgba(0, 212, 255, 0.1);
          text-decoration: underline;
        }

        .makapix-comment-replies {
          margin-left: 24px;
          margin-top: 12px;
          padding-left: 16px;
          border-left: 2px solid rgba(0, 212, 255, 0.2);
        }
        
        .makapix-no-comments,
        .makapix-loading {
          color: #6a6a80;
          font-style: italic;
          text-align: center;
          padding: 24px;
          background: #16161f;
          border-radius: 12px;
        }
      `}</style>
    </div>
  );
}

