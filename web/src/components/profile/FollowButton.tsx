/**
 * FollowButton component - displays follow/unfollow button.
 */

import { useState } from 'react';
import { authenticatedFetch } from '../../lib/api';
import ClubIcon from '../kit/ClubIcon';

interface FollowButtonProps {
  userSqid: string;
  initialFollowing: boolean;
  onFollowChange?: (following: boolean, newFollowerCount: number) => void;
  disabled?: boolean;
}

export default function FollowButton({
  userSqid,
  initialFollowing,
  onFollowChange,
  disabled = false,
}: FollowButtonProps) {
  const [isFollowing, setIsFollowing] = useState(initialFollowing);
  const [isLoading, setIsLoading] = useState(false);

  const handleClick = async () => {
    if (isLoading || disabled) return;

    setIsLoading(true);
    const API_BASE_URL = typeof window !== 'undefined'
      ? (process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin)
      : '';

    try {
      const method = isFollowing ? 'DELETE' : 'POST';
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/user/u/${userSqid}/follow`,
        { method }
      );

      if (response.ok) {
        const data = await response.json();
        setIsFollowing(data.following);
        onFollowChange?.(data.following, data.follower_count);
      }
    } catch (error) {
      console.error('Follow action failed:', error);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <button
      type="button"
      className={`mx-btn follow-button ${isFollowing ? 'line' : ''}`}
      onClick={handleClick}
      disabled={isLoading || disabled}
      aria-label={isFollowing ? 'Unfollow' : 'Follow'}
    >
      {!isFollowing && <ClubIcon name="follow" size={26} />}
      {isFollowing ? 'Following' : 'Follow'}
    </button>
  );
}
