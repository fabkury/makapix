import { IconX } from './kit/icons';
import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter } from 'next/router';

interface ReactionUserItem {
  emoji: string;
  created_at: string;
  user_handle: string;
  user_avatar_url: string | null;
  user_public_sqid: string | null;
}

// Signed-out visitors have no identity to list: the API sends them as one
// count per emoji (docs/guest-reactions/).
interface ReactionGuestCount {
  emoji: string;
  count: number;
}

interface SPOReactionUsersOverlayProps {
  postId: number;
  isOpen: boolean;
  onClose: () => void;
}

export default function SPOReactionUsersOverlay({
  postId,
  isOpen,
  onClose,
}: SPOReactionUsersOverlayProps) {
  const [items, setItems] = useState<ReactionUserItem[]>([]);
  const [guests, setGuests] = useState<ReactionGuestCount[]>([]);
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const API_BASE_URL = typeof window !== 'undefined'
    ? (process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin)
    : '';

  useEffect(() => {
    if (!isOpen || !postId) return;
    setLoading(true);
    fetch(`${API_BASE_URL}/api/post/${postId}/reaction-users`)
      .then((res) => {
        if (res.ok) return res.json();
        throw new Error('Failed to load');
      })
      .then((data) => {
        setItems(data.items || []);
        setGuests(data.guests || []);
      })
      .catch((err) => {
        console.error('Failed to load reaction users:', err);
      })
      .finally(() => {
        setLoading(false);
      });
  }, [isOpen, postId]);

  const navigateToUser = (sqid: string) => {
    onClose();
    void router.push(`/u/${sqid}`);
  };

  const guestTotal = guests.reduce((sum, g) => sum + g.count, 0);

  if (!isOpen) return null;
  if (typeof document === 'undefined') return null;

  // Portal to body so zIndex applies at document root, not inside SPO's
  // stacking context. See SPOCommentsOverlay for the full reasoning.
  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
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
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
          transition={{ duration: 0.2 }}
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
              Reactions ({items.length + guestTotal})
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

          {/* Reaction Users List */}
          <div style={{
            flex: 1,
            overflowY: 'auto',
            padding: 16,
          }}>
            {loading ? (
              <div style={{ textAlign: 'center', color: '#6a6a80', padding: 24 }}>
                Loading reactions...
              </div>
            ) : items.length + guestTotal === 0 ? (
              <div style={{ textAlign: 'center', color: '#6a6a80', padding: 24 }}>
                No reactions yet.
              </div>
            ) : (
              <>
              {items.map((item, idx) => (
                <div
                  key={`${item.user_handle}-${item.emoji}-${idx}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    marginBottom: 12,
                  }}
                >
                  {/* Avatar */}
                  <div
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: '50%',
                      background: '#1a1a24',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      overflow: 'hidden',
                      cursor: item.user_public_sqid ? 'pointer' : 'default',
                      marginRight: 10,
                    }}
                    onClick={() => item.user_public_sqid && navigateToUser(item.user_public_sqid)}
                  >
                    {item.user_avatar_url ? (
                      <img
                        src={item.user_avatar_url}
                        alt=""
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: 'cover',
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

                  {/* Handle */}
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: '#00d4ff',
                      flex: 1,
                      minWidth: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      cursor: item.user_public_sqid ? 'pointer' : 'default',
                      marginRight: 10,
                    }}
                    onClick={() => item.user_public_sqid && navigateToUser(item.user_public_sqid)}
                  >
                    {item.user_handle}
                  </span>

                  {/* Date */}
                  <span style={{
                    fontSize: 11,
                    color: '#6a6a80',
                    flexShrink: 0,
                    marginRight: 10,
                    whiteSpace: 'nowrap',
                  }}>
                    {new Date(item.created_at).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}{' '}
                    {new Date(item.created_at).toLocaleTimeString(undefined, {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>

                  {/* Emoji */}
                  <span style={{ fontSize: 18, flexShrink: 0 }}>
                    {item.emoji}
                  </span>
                </div>
              ))}
              {guests.length > 0 && (
                <div
                  style={{
                    borderTop: items.length > 0 ? '1px solid rgba(255, 255, 255, 0.1)' : 'none',
                    paddingTop: items.length > 0 ? 12 : 0,
                  }}
                >
                  {guests.map((g) => (
                    <div
                      key={`guest-${g.emoji}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        marginBottom: 12,
                      }}
                    >
                      <div
                        style={{
                          width: 32,
                          height: 32,
                          borderRadius: '50%',
                          background: '#1a1a24',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                          marginRight: 10,
                        }}
                      >
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#6a6a80" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                          <circle cx="9" cy="7" r="4" />
                          <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                        </svg>
                      </div>
                      <span style={{ fontSize: 13, color: '#a0a0b8', flex: 1, minWidth: 0, marginRight: 10 }}>
                        {g.count} {g.count === 1 ? 'guest' : 'guests'}
                      </span>
                      <span style={{ fontSize: 18, flexShrink: 0 }}>
                        {g.emoji}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              </>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body
  );
}
