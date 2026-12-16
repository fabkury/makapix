import { IconCheckCircle, IconShield } from '../components/kit/icons';
import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/router";
import Link from "next/link";
import Layout from "../components/Layout";
import {
  useSocialNotificationsContext,
  SocialNotificationFull,
} from "../contexts/SocialNotificationsContext";
import { ensureCompatibleArtUrl } from "../utils/imageCompat";
import { reportReasonLabel } from "../lib/reportReasons";

/**
 * Notifications Page.
 *
 * Displays a list of social notifications (reactions and comments on user's artwork).
 * Automatically marks all notifications as read when opened.
 */
export default function NotificationsPage() {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const hasMarkedAsReadRef = useRef(false);

  // Check authentication on mount
  useEffect(() => {
    const token = localStorage.getItem("access_token");
    const storedUserId = localStorage.getItem("user_id");

    if (!token || !storedUserId) {
      router.push("/auth?redirect=/notifications");
      return;
    }

    setUserId(storedUserId);
  }, [router]);

  const {
    notifications,
    loading,
    fetchNotifications,
    markAllAsRead,
  } = useSocialNotificationsContext();

  // Fetch initial notifications and mark all as read
  useEffect(() => {
    if (userId && !hasMarkedAsReadRef.current) {
      hasMarkedAsReadRef.current = true;
      
      // Fetch notifications first, then mark all as read
      fetchNotifications().then(({ nextCursor }) => {
        setNextCursor(nextCursor);
        // Mark all as read after fetching
        markAllAsRead();
      });
    }
  }, [userId, fetchNotifications, markAllAsRead]);

  // Load more notifications
  const loadMore = useCallback(async () => {
    if (!nextCursor || isLoadingMore) return;

    setIsLoadingMore(true);
    const result = await fetchNotifications(nextCursor);
    setNextCursor(result.nextCursor);
    setIsLoadingMore(false);
  }, [nextCursor, isLoadingMore, fetchNotifications]);

  // Format relative time
  const formatRelativeTime = (dateStr: string): string => {
    const date = new Date(dateStr);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return "just now";
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString();
  };

  // Handle notification click - no need to mark individual as read since all are marked on page load
  const handleNotificationClick = (_notification: SocialNotificationFull) => {
    // All notifications are already marked as read when the page loads
  };

  // Check if notification is a system notification (no artwork)
  const isSystemNotification = (notification: SocialNotificationFull): boolean => {
    return notification.notification_type === "moderator_granted" ||
           notification.notification_type === "moderator_revoked" ||
           notification.notification_type === "trust_granted" ||
           notification.notification_type === "follow" ||
           notification.notification_type === "reputation_change";
  };

  // Report notifications are presented impersonally (a glyph, never the
  // system actor's avatar) and carry what was reported instead
  // (docs/report-artwork/): the post in content_*, or the user in
  // target_user_*.
  const isReportNotification = (notification: SocialNotificationFull): boolean =>
    notification.notification_type === "new_report" ||
    notification.notification_type === "report_resolved";

  // Where the whole card goes; null renders a non-link card.
  const cardHref = (notification: SocialNotificationFull): string | null => {
    if (isSystemNotification(notification)) return null;
    // Moderators land where the Hide / Take down / Dismiss buttons are.
    if (notification.notification_type === "new_report") {
      return "/mod-dashboard?tab=reports";
    }
    // ...and where the Approve / Decline buttons are (docs/mod-queue/).
    if (notification.notification_type === "post_pending") {
      return "/mod-dashboard?tab=pending";
    }
    // A batch from a followed artist opens the artist; one artwork opens it.
    if (
      notification.notification_type === "followed_post" &&
      (notification.content_count ?? 1) > 1 &&
      notification.actor_public_sqid
    ) {
      return `/u/${notification.actor_public_sqid}`;
    }
    if (notification.content_sqid) return `/p/${notification.content_sqid}`;
    if (notification.target_user_public_sqid) {
      return `/u/${notification.target_user_public_sqid}`;
    }
    return null;
  };

  // What a report notification is about, for the copy.
  const reportSubject = (notification: SocialNotificationFull): string => {
    const reason = reportReasonLabel(notification.reason_code);
    if (notification.target_user_handle) {
      return `${notification.target_user_handle} was reported for ${reason}`;
    }
    const title = notification.content_title
      ? `"${notification.content_title}"`
      : "an artwork";
    if (notification.comment_preview) {
      return `A comment on ${title} was reported for ${reason}`;
    }
    return `${title} was reported for ${reason}`;
  };

  // Avatar URLs are absolute vault-subdomain URLs; the relative-path branch is
  // legacy tolerance (the /api/vault form was retired 2026-07-22)
  const resolveAvatarUrl = (url: string): string =>
    url.startsWith("http")
      ? url
      : `${process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin}${url}`;

  // Notification-type glyph, full-size in the icon slot or small in the avatar badge
  const renderTypeGlyph = (
    notification: SocialNotificationFull,
    size: number = 20,
  ) => {
    if (isSystemNotification(notification)) {
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z" />
        </svg>
      );
    }
    if (notification.notification_type === "mod_hashtags_updated") {
      return <span className="emoji"><IconShield size={24} /></span>;
    }
    if (notification.notification_type === "post_approved") {
      return <span className="emoji"><IconCheckCircle size={24} /></span>;
    }
    if (
      notification.notification_type === "post_pending" ||
      notification.notification_type === "post_declined"
    ) {
      return <span className="emoji"><IconShield size={24} /></span>;
    }
    // Both report types share the shield, matching the app's single
    // moderation glyph (docs/report-artwork/ message 0002).
    if (
      notification.notification_type === "new_report" ||
      notification.notification_type === "report_resolved"
    ) {
      return <span className="emoji"><IconShield size={24} /></span>;
    }
    if (notification.notification_type === "post_promoted") {
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z" />
        </svg>
      );
    }
    if (notification.notification_type === "reaction") {
      return <span className="emoji">{notification.emoji || "..."}</span>;
    }
    if (notification.notification_type === "comment_like") {
      return <span className="emoji">{"❤️"}</span>;
    }
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
        <path d="M21.99 4c0-1.1-.89-2-1.99-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14l4 4-.01-18z" />
      </svg>
    );
  };

  // Navigate to the actor's profile from inside the card link
  const goToProfile = (
    e: { preventDefault: () => void; stopPropagation: () => void },
    sqid: string,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    router.push(`/u/${sqid}`);
  };

  // Render notification message
  const renderNotificationMessage = (notification: SocialNotificationFull): string => {
    const actor = notification.actor_handle || "Someone";
    const title = notification.content_title || "your artwork";

    if (notification.notification_type === "reaction") {
      return `${actor} reacted ${notification.emoji || ""} to "${title}"`;
    } else if (notification.notification_type === "comment") {
      return `${actor} commented on "${title}"`;
    } else if (notification.notification_type === "comment_reply") {
      return `${actor} replied to your comment on "${title}"`;
    } else if (notification.notification_type === "mention") {
      // comment_id null = a mention in the post's description (docs/mentions/)
      if (notification.comment_id === null) {
        return `${actor} mentioned you in the description of "${title}"`;
      }
      if (notification.comment_id) {
        return `${actor} mentioned you in a comment on "${title}"`;
      }
      return `${actor} mentioned you on "${title}"`;
    } else if (notification.notification_type === "followed_post") {
      const count = notification.content_count ?? 1;
      return count > 1
        ? `${actor} published ${count} artworks`
        : `${actor} published "${title}"`;
    } else if (notification.notification_type === "profile_banner") {
      return `${actor} is using "${title}" as their profile banner`;
    } else if (notification.notification_type === "comment_like") {
      return `${actor} liked your comment on "${title}"`;
    } else if (notification.notification_type === "moderator_granted") {
      return `${actor} granted you moderator status`;
    } else if (notification.notification_type === "moderator_revoked") {
      return `${actor} revoked your moderator status`;
    } else if (notification.notification_type === "follow") {
      return `${actor} started following you`;
    } else if (notification.notification_type === "reputation_change") {
      return `${actor} adjusted your reputation (${notification.content_title || ""})`;
    } else if (notification.notification_type === "post_promoted") {
      const category = notification.comment_preview || "Recommended";
      return `${actor} promoted "${title}" to ${category}`;
    } else if (notification.notification_type === "post_approved") {
      return `Your artwork "${title}" was approved by a moderator — it's now publicly released to the community`;
    } else if (notification.notification_type === "post_pending") {
      const count = notification.content_count ?? 1;
      return count > 1
        ? `${actor} has ${count} artworks awaiting approval`
        : `${actor} has an artwork awaiting approval: "${title}"`;
    } else if (notification.notification_type === "post_declined") {
      return `Your artwork "${title}" was not approved for the public feeds — it stays on your profile`;
    } else if (notification.notification_type === "trust_granted") {
      return `${actor} granted you Trust — your posts are now auto-approved for public release`;
    } else if (notification.notification_type === "mod_hashtags_updated") {
      const diff = notification.comment_preview;
      return `A moderator updated the tags on "${title}"${diff ? `: ${diff}` : ""}`;
    } else if (notification.notification_type === "new_report") {
      return `New report: ${reportSubject(notification)}`;
    } else if (notification.notification_type === "report_resolved") {
      return `Thanks — we've reviewed your report (${reportSubject(notification)})`;
    }
    return `${actor} interacted with "${title}"`;
  };

  if (!userId) {
    return (
      <Layout title="Notifications">
        <div className="page-container">
          <div className="loading">Loading...</div>
        </div>
      </Layout>
    );
  }

  return (
    <Layout title="Notifications">
      <div className="page-container">
        <header className="page-header">
          <h1>Notifications</h1>
        </header>

        {loading && notifications.length === 0 ? (
          <div className="loading">Loading notifications...</div>
        ) : notifications.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <svg width="48" height="48" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 22c1.1 0 2-.9 2-2h-4c0 1.1.9 2 2 2zm6-6v-5c0-3.07-1.63-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.64 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z" />
              </svg>
            </div>
            <p>No notifications yet</p>
            <span className="empty-hint">
              When someone reacts to or comments on your artwork, mentions you,
              follows you, or when you receive system notifications, you&apos;ll
              see them here.
            </span>
          </div>
        ) : (
          <>
            <ul className="notification-list">
              {notifications.map((notification) => {
                const isSystem = isSystemNotification(notification);
                const isReport = isReportNotification(notification);
                const href = cardHref(notification);
                // A decline comes from the system account, never a person.
                const actorSqid =
                  isReport || notification.notification_type === "post_declined"
                    ? null
                    : notification.actor_public_sqid;
                // Report notifications about a user show that user's avatar in
                // the thumbnail slot, tapping to their profile.
                const targetUserSqid = isReport
                  ? notification.target_user_public_sqid
                  : null;
                const notificationContent = (
                  <>
                    {actorSqid ? (
                      <span
                        role="link"
                        tabIndex={0}
                        aria-label={`View ${notification.actor_handle || "user"}'s profile`}
                        className="notification-icon actor-link"
                        onClick={(e) => goToProfile(e, actorSqid)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            goToProfile(e, actorSqid);
                          }
                        }}
                      >
                        {notification.actor_avatar_url ? (
                          <>
                            <img
                              src={resolveAvatarUrl(notification.actor_avatar_url)}
                              alt=""
                              width={32}
                              height={32}
                              className="actor-avatar"
                            />
                            <span className="type-badge" aria-hidden="true">
                              {renderTypeGlyph(notification, 10)}
                            </span>
                          </>
                        ) : (
                          renderTypeGlyph(notification)
                        )}
                      </span>
                    ) : (
                      <div className="notification-icon">
                        {renderTypeGlyph(notification)}
                      </div>
                    )}
                    <div className="notification-content">
                      <p className="notification-message">
                        {renderNotificationMessage(notification)}
                      </p>
                      {(notification.notification_type === "comment" ||
                        notification.notification_type === "mention" ||
                        isReport) &&
                        notification.comment_preview && (
                          <p className="comment-preview">
                            &ldquo;{notification.comment_preview}&rdquo;
                          </p>
                        )}
                      <span className="notification-time">
                        {formatRelativeTime(notification.created_at)}
                      </span>
                    </div>
                    {!notification.is_read && (
                      <div className="unread-indicator" aria-hidden="true" />
                    )}
                    {notification.content_art_url && (
                      <span
                        className="artwork-link"
                        aria-hidden="true"
                        onClick={(e) => {
                          if (notification.content_sqid) {
                            e.preventDefault();
                            e.stopPropagation();
                            router.push(`/p/${notification.content_sqid}`);
                          }
                        }}
                      >
                        <img
                          src={ensureCompatibleArtUrl(notification.content_art_url)}
                          alt=""
                          width={64}
                          height={64}
                          className="notification-artwork pixel-art"
                        />
                      </span>
                    )}
                    {targetUserSqid && notification.target_user_avatar_url && (
                      <span
                        className="artwork-link"
                        aria-hidden="true"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          router.push(`/u/${targetUserSqid}`);
                        }}
                      >
                        <img
                          src={resolveAvatarUrl(notification.target_user_avatar_url)}
                          alt=""
                          width={64}
                          height={64}
                          className="notification-artwork notification-avatar pixel-art"
                        />
                      </span>
                    )}
                    {isSystem && notification.actor_avatar_url && (
                      <img
                        src={resolveAvatarUrl(notification.actor_avatar_url)}
                        alt=""
                        width={64}
                        height={64}
                        className="notification-artwork notification-avatar pixel-art"
                        aria-hidden="true"
                      />
                    )}
                  </>
                );

                return (
                  <li
                    key={notification.id}
                    className={`notification-item ${!notification.is_read ? "unread" : ""}`}
                  >
                    {!href ? (
                      <div className="notification-link system-notification">
                        {notificationContent}
                      </div>
                    ) : (
                      <Link
                        href={href}
                        onClick={() => handleNotificationClick(notification)}
                        className="notification-link"
                      >
                        {notificationContent}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>

            {nextCursor && (
              <div className="load-more-container">
                <button
                  className="load-more-btn"
                  onClick={loadMore}
                  disabled={isLoadingMore}
                >
                  {isLoadingMore ? "Loading..." : "Load More"}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      <style jsx>{`
        .page-container {
          max-width: 600px;
          margin: 0 auto;
          padding: 24px 16px;
        }

        .page-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 24px;
        }

        h1 {
          font-size: 24px;
          font-weight: 700;
          margin: 0;
        }

        .loading {
          text-align: center;
          color: var(--text-secondary, #888);
          padding: 48px 0;
        }

        .empty-state {
          text-align: center;
          color: var(--text-secondary, #888);
          padding: 64px 0;
        }

        .empty-icon {
          margin-bottom: 16px;
          opacity: 0.5;
        }

        .empty-state p {
          font-size: 18px;
          margin: 0 0 8px;
        }

        .empty-hint {
          font-size: 14px;
          opacity: 0.7;
        }

        .notification-list {
          list-style: none;
          padding: 0;
          margin: 0;
        }

        .notification-item {
          height: 64px;
        }

        .notification-item.unread {
          background: rgba(0, 212, 255, 0.05);
        }

        .notification-item :global(.notification-link) {
          display: flex;
          align-items: center;
          height: 64px;
          padding: 0 8px 0 12px;
          text-decoration: none;
          color: inherit;
          transition: background var(--transition-fast);
        }
        .notification-item :global(.notification-link) > :global(* + *) {
          margin-left: 8px;
        }

        .notification-item :global(.notification-link:hover:not(.system-notification)) {
          background: var(--bg-tertiary, #222);
        }

        .notification-icon {
          flex-shrink: 0;
          width: 32px;
          height: 32px;
          border-radius: 50%;
          background: var(--bg-tertiary, #222);
          display: flex;
          align-items: center;
          justify-content: center;
          color: var(--text-secondary, #888);
        }

        .notification-icon .emoji {
          font-size: 16px;
        }

        .notification-item :global(.notification-avatar) {
          border-radius: 50%;
        }

        .notification-icon .actor-avatar {
          width: 32px;
          height: 32px;
          border-radius: 50%;
          object-fit: cover;
          image-rendering: pixelated;
        }

        .notification-item :global(.actor-link) {
          position: relative;
          cursor: pointer;
        }

        .notification-item :global(.actor-link:hover .actor-avatar) {
          box-shadow: 0 0 0 2px var(--accent-cyan);
        }

        .notification-item :global(.actor-link:focus-visible) {
          outline: 2px solid var(--accent-cyan);
          outline-offset: 2px;
        }

        .notification-item :global(.type-badge) {
          position: absolute;
          right: -3px;
          bottom: -3px;
          width: 16px;
          height: 16px;
          border-radius: 50%;
          background: var(--bg-secondary, #111);
          border: 1px solid var(--border-color, #333);
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 9px;
          line-height: 1;
          color: var(--text-secondary, #888);
        }

        .notification-item :global(.type-badge .emoji) {
          font-size: 9px;
        }

        .notification-item :global(.artwork-link) {
          flex-shrink: 0;
          display: block;
          cursor: pointer;
        }

        .system-notification {
          cursor: default;
        }

        .notification-content {
          flex: 1;
          min-width: 0;
          overflow: hidden;
        }

        .notification-message {
          margin: 0;
          font-size: 13px;
          line-height: 1.3;
          color: var(--text-primary, #fff);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .comment-preview {
          margin: 2px 0 0;
          font-size: 12px;
          color: var(--text-secondary, #888);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          max-width: 100%;
        }

        .notification-time {
          font-size: 11px;
          color: var(--text-tertiary, #666);
        }

        .unread-indicator {
          flex-shrink: 0;
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: var(--accent-cyan);
          box-shadow: 0 0 6px rgba(0, 212, 255, 0.5);
        }

        .notification-item :global(.notification-artwork) {
          flex-shrink: 0;
          width: 64px;
          height: 64px;
          display: block;
        }

        .load-more-container {
          padding: 24px 0;
          text-align: center;
        }

        .load-more-btn {
          padding: 12px 32px;
          background: var(--bg-tertiary, #222);
          border: 1px solid var(--border-color, #333);
          border-radius: 8px;
          color: var(--text-primary, #fff);
          font-size: 14px;
          cursor: pointer;
          transition: all var(--transition-fast);
        }

        .load-more-btn:hover:not(:disabled) {
          background: var(--accent-cyan);
          color: var(--bg-primary, #000);
          border-color: var(--accent-cyan);
        }

        .load-more-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
      `}</style>
    </Layout>
  );
}
