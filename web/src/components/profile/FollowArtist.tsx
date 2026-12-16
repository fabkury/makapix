import { useEffect, useState } from 'react';
import { authenticatedFetch } from '../../lib/api';
import FollowButton from './FollowButton';

/** A follow button for pages that do not load the artist's profile themselves. */
export default function FollowArtist({ sqid, apiBaseUrl }: { sqid: string; apiBaseUrl: string }) {
  const [following, setFollowing] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFollowing(null);
    (async () => {
      try {
        const response = await authenticatedFetch(`${apiBaseUrl}/api/user/u/${sqid}/profile`);
        if (!response.ok) return;
        const profile: { is_following: boolean; is_own_profile: boolean; is_blocked_by_viewer?: boolean } =
          await response.json();
        if (!cancelled && !profile.is_own_profile && !profile.is_blocked_by_viewer) setFollowing(profile.is_following);
      } catch {
        // No button, then
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sqid, apiBaseUrl]);

  if (following === null) return null;
  return <FollowButton userSqid={sqid} initialFollowing={following} />;
}
