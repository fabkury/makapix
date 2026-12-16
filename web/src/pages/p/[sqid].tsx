import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import Layout from "../../components/Layout";
import CommentsAndReactions from "../../components/CommentsAndReactions";
import SPOReactionUsersOverlay from "../../components/SPOReactionUsersOverlay";
import SPOImpressionUsersOverlay from "../../components/SPOImpressionUsersOverlay";
import StatsPanel from "../../components/StatsPanel";
import PlayerBar from "../../components/PlayerBarDynamic";
import ArtStage from "../../components/ArtStage";
import FollowArtist from "../../components/profile/FollowArtist";
import MoreByArtist from "../../components/MoreByArtist";
import SiteFooter from "../../components/SiteFooter";
import {
  IconBolt,
  IconBubble,
  IconChart,
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconEye,
  IconFlag,
  IconLink,
  IconMoreVertical,
  IconPencil,
  IconRemix,
  IconShield,
  IconStar,
  IconTrash,
  IconTv,
  IconX,
} from "../../components/kit/icons";
import {
  authenticatedFetch,
  authenticatedRequestJson,
  authenticatedPostJson,
  clearTokens,
  getAccessToken,
  attachMkpx,
  detachMkpx,
  downloadMkpx,
  getMkpxConfig,
  getModerationConfig,
} from "../../lib/api";
import ReportDialog from "../../components/ReportDialog";
import { useLiveHint } from "../../lib/liveHints";
import BannerDialog from "../../components/profile/BannerDialog";
import MentionText from "../../components/MentionText";
import MentionTextarea, { useMentionDraft } from "../../components/MentionTextarea";
import {
  composerStateOf,
  descriptionMentionSource,
  type MentionRef,
} from "../../lib/mentions";
import { MONITORED_HASHTAGS } from "../../lib/constants";
import { ensureCompatibleArtUrl } from "../../utils/imageCompat";
import {
  getNavigationContext,
  updateContextIndex,
  extendContext,
  findPostIndex,
  NavigationContext,
  NavigationContextPost,
} from "../../lib/navigation-context";
import { useSwipeNavigation } from "../../hooks/useSwipeNavigation";
import { useAnchoredMenu } from "../../hooks/useAnchoredMenu";
import { usePlayerBarOptional } from "../../contexts/PlayerBarContext";
import HashtagPreview from "../../components/HashtagPreview";
import { parseHashtags } from "../../lib/hashtags";
import { formatDurationSeconds } from "../../utils/formatDuration";

interface License {
  id: number;
  identifier: string;
  title: string;
  canonical_url: string;
  badge_path: string;
}

interface Post {
  id: number;
  storage_key: string;
  public_sqid: string;
  title: string;
  description?: string;
  // Mentions (docs/mentions/); absent on servers that predate them
  description_markup?: string | null;
  mentions?: MentionRef[];
  hashtags?: string[];
  mod_hashtags?: string[];
  art_url: string;
  width: number;
  height: number;
  frame_count?: number;
  unique_colors?: number | null; // most distinct colors in any one frame
  total_duration_ms?: number | null; // clamped loop length; null for static
  owner_id: string;
  created_at: string;
  artwork_modified_at?: string;
  kind?: string;
  hidden_by_user?: boolean;
  hidden_by_mod?: boolean;
  public_visibility?: boolean;
  public_declined?: boolean;
  promoted?: boolean;
  promoted_category?: string;
  license_id?: number | null;
  license?: License | null;
  files?: Array<{ format: string; file_bytes: number; is_native: boolean }>;
  has_mkpx?: boolean;
  mkpx_file_bytes?: number | null;
  mkpx_attached_at?: string | null;
  // Lineage (docs/artwork-provenance/): public badge facts + permission flag
  remixable?: boolean;
  parent_count?: number;
  child_count?: number;
  owner?: {
    id: string;
    handle: string;
    display_name: string;
    public_sqid: string;
    user_key?: string;
    tagline?: string | null;
    avatar_url?: string | null;
  };
}

// One Parent slot of a Remix (GET /post/{id}/parents). Non-available slots
// carry no identity: "unavailable" = exists but not visible to the viewer,
// "deleted" = tombstone.
interface ParentSlot {
  position: number;
  state: "available" | "unavailable" | "deleted";
  post?: Post | null;
}

interface ReactionTotals {
  totals: Record<string, number>;
  authenticated_totals: Record<string, number>;
  anonymous_totals: Record<string, number>;
  mine: string[];
}

interface WidgetData {
  reactions: ReactionTotals;
  comments: Array<unknown>;
  views_count: number;
  /** Lifetime Impressions (playback exposure, 📺). Optional: older cached payloads lack it. */
  impressions_count?: number;
}

function formatFileSizeCompact(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const k = 1000;
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const value = bytes / Math.pow(k, i);
  if (value >= 100) return `${Math.round(value)} ${units[i]}`;
  if (value >= 10) return `${value.toFixed(1)} ${units[i]}`;
  return `${value.toFixed(2)} ${units[i]}`;
}

// The artwork was replaced after posting (docs/feed-bump/ D18). At upload the
// two stamps differ by a fraction of a second, hence the one-minute margin.
function wasArtworkReplaced(post: {
  created_at: string;
  artwork_modified_at?: string;
}): boolean {
  if (!post.artwork_modified_at) return false;
  return (
    new Date(post.artwork_modified_at).getTime() -
      new Date(post.created_at).getTime() >
    60_000
  );
}

function formatDateTime(isoString: string): string {
  const date = new Date(isoString);
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours().toString().padStart(2, "0");
  const minutes = date.getMinutes().toString().padStart(2, "0");
  return `${year}/${month}/${day} ${hours}:${minutes}`;
}

export default function PostPage() {
  const router = useRouter();
  const { sqid } = router.query;
  const [post, setPost] = useState<Post | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<{
    id: string;
    public_sqid: string;
  } | null>(null);
  const [isOwner, setIsOwner] = useState(false);
  const [isModerator, setIsModerator] = useState(false);

  // Edit mode state
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const editDescription = useMentionDraft();
  const [editHashtags, setEditHashtags] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Lineage (docs/artwork-provenance/): parents/children panels + edit toggle
  const [editRemixable, setEditRemixable] = useState(true);
  const [lineagePanel, setLineagePanel] = useState<"parents" | "children" | null>(
    null,
  );
  const [parentSlots, setParentSlots] = useState<ParentSlot[] | null>(null);
  const [childrenItems, setChildrenItems] = useState<Post[] | null>(null);
  const [childrenCursor, setChildrenCursor] = useState<string | null>(null);
  const [lineageLoading, setLineageLoading] = useState(false);

  // Moderator hashtags edit state (docs/mod-hashtags/)
  const [isEditingModTags, setIsEditingModTags] = useState(false);
  const [editModHashtags, setEditModHashtags] = useState("");
  const [isSavingModTags, setIsSavingModTags] = useState(false);
  const [modTagsError, setModTagsError] = useState<string | null>(null);

  // Stats panel state
  const [showStats, setShowStats] = useState(false);

  // Widget data (reactions + comments + views counts) for the header stats row
  const [widgetData, setWidgetData] = useState<WidgetData | null>(null);

  // Reaction users overlay (opened via ⚡ stat click)
  const [showReactionUsersOverlay, setShowReactionUsersOverlay] =
    useState(false);
  // "Displayed on" overlay (opened via 📺 stat click)
  const [showImpressionUsersOverlay, setShowImpressionUsersOverlay] =
    useState(false);

  // Kebab menu state
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showBannerDialog, setShowBannerDialog] = useState(false);
  const [activeSubMenu, setActiveSubMenu] = useState<string | null>(null);
  const [showFormatSubPanel, setShowFormatSubPanel] = useState(false);

  // UGC-safety: report affordance, gated on the moderation config key.
  const [moderationEnabled, setModerationEnabled] = useState(false);
  const [showReportDialog, setShowReportDialog] = useState(false);
  useEffect(() => {
    let cancelled = false;
    getModerationConfig().then((cfg) => {
      if (!cancelled) setModerationEnabled(!!cfg);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // .mkpx layers file: gated on the server's config advertisement
  const [mkpxEnabled, setMkpxEnabled] = useState(false);
  const mkpxFileInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    let cancelled = false;
    getMkpxConfig().then((cfg) => {
      if (!cancelled) setMkpxEnabled(!!cfg);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const moreMenuStyle = useAnchoredMenu(
    showMoreMenu,
    moreButtonRef,
    moreMenuRef,
  );
  const subPanelCloseTimeoutRef = useRef<number | null>(null);

  // Image error state
  const [imageError, setImageError] = useState(false);

  // Navigation context state
  const [navContext, setNavContext] = useState<NavigationContext | null>(null);
  const [isMobile, setIsMobile] = useState(false);
  const extendingRef = useRef(false);

  const playerBarContext = usePlayerBarOptional();

  const API_BASE_URL =
    typeof window !== "undefined"
      ? process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin
      : "";

  // Set selected artwork in PlayerBar when post loads
  useEffect(() => {
    if (post && playerBarContext) {
      playerBarContext.setSelectedArtwork({
        id: post.id,
        public_sqid: post.public_sqid,
        title: post.title,
        art_url: post.art_url,
      });
    }
    return () => {
      if (playerBarContext) {
        playerBarContext.setSelectedArtwork(null);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post?.id]);

  useEffect(() => {
    if (!sqid || typeof sqid !== "string") return;

    const fetchPost = async () => {
      setLoading(true);
      setError(null);

      try {
        // Fetch post by public_sqid using the new canonical endpoint
        const response = await authenticatedFetch(
          `${API_BASE_URL}/api/p/${sqid}`,
        );

        if (response.status === 401) {
          // Token refresh failed - treat as unauthenticated
          setCurrentUser(null);
          setIsOwner(false);
          setIsModerator(false);
        }

        if (!response.ok) {
          if (response.status === 404) {
            setError("Post not found");
          } else {
            setError(`Failed to load post: ${response.statusText}`);
          }
          setLoading(false);
          return;
        }

        const data = await response.json();
        setPost(data);

        // Try to get current user info if authenticated
        try {
          const userResponse = await authenticatedFetch(
            `${API_BASE_URL}/api/auth/me`,
          );
          if (userResponse.status === 401) {
            // Not authenticated or token refresh failed
            setCurrentUser(null);
            setIsOwner(false);
            setIsModerator(false);
          } else if (userResponse.ok) {
            const userData = await userResponse.json();
            setCurrentUser({
              id: userData.user.id,
              public_sqid: userData.user.public_sqid,
            });
            setIsOwner(userData.user.id === data.owner_id);
            const roles = userData.user.roles || userData.roles || [];
            setIsModerator(
              roles.includes("moderator") || roles.includes("owner"),
            );
          }
        } catch (err) {
          setCurrentUser(null);
          setIsOwner(false);
          setIsModerator(false);
        }
      } catch (err) {
        setError("Failed to load post");
        console.error("Error fetching post:", err);
      } finally {
        setLoading(false);
      }
    };

    fetchPost();
  }, [sqid, API_BASE_URL]);

  // The artwork itself changed somewhere else (edited, replaced, promoted,
  // hidden, deleted — docs/live-updates-push/): reload it quietly.
  useLiveHint(
    (hint) => hint.topic === "post" && hint.post === post?.public_sqid,
    async () => {
      if (!post) return;
      try {
        const response = await authenticatedFetch(
          `${API_BASE_URL}/api/p/${post.public_sqid}`,
        );
        if (response.ok) {
          setPost(await response.json());
        } else if (response.status === 404) {
          setError("Post not found");
        }
      } catch (err) {
        console.error("Error refreshing post:", err);
      }
    },
    { enabled: !!post, resync: false },
  );

  // Register an Artwork View (docs/artwork-views/ D4): the GET no longer
  // records views server-side, so a permalink visit must POST. No dwell
  // timer (removed 2026-11-08; visiting a permalink is already deliberate),
  // once per post per page load. Self-views are skipped client-side (the
  // server excludes them regardless).
  const viewRegisteredRef = useRef<Set<number>>(new Set());
  useEffect(() => {
    const postId = post?.id;
    if (!postId) return;
    if (viewRegisteredRef.current.has(postId)) return;
    if (currentUser && post && currentUser.id === post.owner_id) return;

    viewRegisteredRef.current.add(postId);
    const url = `${API_BASE_URL}/api/post/${postId}/view`;
    void (async () => {
      try {
        if (getAccessToken()) {
          await authenticatedFetch(url, { method: "POST" });
        } else {
          await fetch(url, { method: "POST", credentials: "include" });
        }
      } catch {
        // Best-effort — view registration never blocks the page
      }
    })();
  }, [post?.id, currentUser?.id, API_BASE_URL]);

  // Check if device is mobile
  useEffect(() => {
    if (typeof window === "undefined") return;

    const checkMobile = () => {
      const hasTouch = "ontouchstart" in window || navigator.maxTouchPoints > 0;
      const isSmallScreen = window.innerWidth <= 768;
      setIsMobile(hasTouch && isSmallScreen);
    };

    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  // Load or create navigation context
  useEffect(() => {
    if (!sqid || typeof sqid !== "string" || !post) return;

    const loadContext = async () => {
      // Try to get existing context
      const context = getNavigationContext();

      // Validate context matches current post
      if (context) {
        const index = findPostIndex(context, sqid);
        if (index >= 0) {
          // Context is valid, update index
          updateContextIndex(index);
          setNavContext({ ...context, currentIndex: index });
          return;
        }
      }

      // No valid context (cold entry: shared link, search engine, crawler).
      // Swipe navigation stays disabled; the user can reach the author's
      // grid via the profile link instead.
    };

    loadContext();
  }, [sqid, post]);

  // Navigate with View Transition API
  const navigateWithTransition = (url: string, direction: "left" | "right") => {
    if (typeof document === "undefined") {
      router.push(url);
      return;
    }

    // Use View Transitions API if available
    if ("startViewTransition" in document) {
      // Inject dynamic CSS for the transition direction
      const styleId = "swipe-transition-style";
      let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = styleId;
        document.head.appendChild(styleEl);
      }

      // Set animations based on swipe direction (targeting main-content to keep header static)
      if (direction === "left") {
        // Swiping left = going to next post
        // Old page slides out to the left, new page slides in from right
        styleEl.textContent = `
          ::view-transition-old(main-content) {
            animation: swipe-slide-out-left 0.25s ease-out forwards;
          }
          ::view-transition-new(main-content) {
            animation: swipe-slide-in-from-right 0.25s ease-out forwards;
          }
        `;
      } else {
        // Swiping right = going to previous post
        // Old page slides out to the right, new page slides in from left
        styleEl.textContent = `
          ::view-transition-old(main-content) {
            animation: swipe-slide-out-right 0.25s ease-out forwards;
          }
          ::view-transition-new(main-content) {
            animation: swipe-slide-in-from-left 0.25s ease-out forwards;
          }
        `;
      }

      const transition = (document as any).startViewTransition(() => {
        router.push(url);
      });

      // Clean up style after transition
      transition.finished.finally(() => {
        if (styleEl) {
          styleEl.textContent = "";
        }
      });
    } else {
      // Fallback: regular navigation without animation
      router.push(url);
    }
  };

  // Extend context at boundaries
  const extendContextAtBoundary = async (
    direction: "forward" | "backward",
  ): Promise<NavigationContext | null> => {
    if (extendingRef.current || !navContext) return null;

    extendingRef.current = true;

    try {
      let url = "";
      if (direction === "forward") {
        if (!navContext.cursor) return null;
        url = buildApiUrl(navContext.source, navContext.cursor);
      } else {
        // For backward, we'd need prevCursor - simplified for now
        return null;
      }

      const response = await authenticatedFetch(url);
      if (!response.ok) return null;

      const data = await response.json();
      const newPosts: NavigationContextPost[] = data.items.map((p: any) => ({
        public_sqid: p.public_sqid,
        id: p.id,
        owner_id: p.owner_id,
      }));

      if (newPosts.length > 0) {
        extendContext(newPosts, direction, data.next_cursor);
        const updatedContext: NavigationContext = {
          ...navContext,
          posts:
            direction === "forward"
              ? [...navContext.posts, ...newPosts]
              : [...newPosts, ...navContext.posts],
          cursor:
            direction === "forward" ? data.next_cursor : navContext.cursor,
          timestamp: Date.now(),
        };
        setNavContext(updatedContext);
        return updatedContext;
      }

      return null;
    } catch (err) {
      console.error("Failed to extend context:", err);
      return null;
    } finally {
      extendingRef.current = false;
    }
  };

  // Build API URL based on source type
  const buildApiUrl = (
    source: NavigationContext["source"],
    cursor: string | null,
  ): string => {
    const base = `${API_BASE_URL}/api/post`;
    const params = new URLSearchParams();
    params.append("limit", "20");
    params.append("sort", "created_at");
    params.append("order", "desc");

    if (cursor) {
      params.append("cursor", cursor);
    }

    switch (source.type) {
      case "recent":
        // No additional params needed
        break;
      case "recommended":
        return `${API_BASE_URL}/api/feed/promoted?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      case "profile":
        if (source.id) {
          params.append("owner_id", source.id);
        }
        break;
      case "hashtag":
        if (source.id) {
          params.append("hashtag", source.id);
        }
        break;
    }

    return `${base}?${params.toString()}`;
  };

  // Swipe handlers
  const handleSwipeLeft = async () => {
    if (!navContext) return;

    const nextIndex = navContext.currentIndex + 1;

    // Check if we need to extend context
    if (nextIndex >= navContext.posts.length) {
      const updatedContext = await extendContextAtBoundary("forward");
      if (!updatedContext || nextIndex >= updatedContext.posts.length) {
        // Reached true end - ignore swipe
        return;
      }
      // Context was extended, navigate to next post
      const nextPost = updatedContext.posts[nextIndex];
      updateContextIndex(nextIndex);
      navigateWithTransition(`/p/${nextPost.public_sqid}`, "left");
      return;
    }

    // Navigate to next post
    const nextPost = navContext.posts[nextIndex];
    updateContextIndex(nextIndex);
    navigateWithTransition(`/p/${nextPost.public_sqid}`, "left");
  };

  const handleSwipeRight = async () => {
    if (!navContext) return;

    const prevIndex = navContext.currentIndex - 1;

    if (prevIndex < 0) {
      // Reached true beginning - ignore swipe
      return;
    }

    // Navigate to previous post
    const prevPost = navContext.posts[prevIndex];
    updateContextIndex(prevIndex);
    navigateWithTransition(`/p/${prevPost.public_sqid}`, "right");
  };

  // Enable swipe navigation on mobile
  useSwipeNavigation(
    {
      onSwipeLeft: handleSwipeLeft,
      onSwipeRight: handleSwipeRight,
    },
    isMobile && !!navContext,
  );

  // Arrow keys step through the grid this page was opened from
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || isEditing || isEditingModTags) return;
      if ((e.target as HTMLElement).closest?.("input, textarea, select, [role=dialog]")) return;
      if (e.key === "ArrowRight") void handleSwipeLeft();
      if (e.key === "ArrowLeft") void handleSwipeRight();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const [linkCopied, setLinkCopied] = useState(false);
  const handleCopyLink = async () => {
    if (!post) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/p/${post.public_sqid}`);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      // The address bar still has it
    }
  };

  // Reset image error when post changes
  useEffect(() => {
    setImageError(false);
  }, [post?.id]);

  // Fetch widget data (stats counts) once per post
  useEffect(() => {
    if (!post) return;
    const postId = post.id;
    let cancelled = false;
    (async () => {
      try {
        const url = `${API_BASE_URL}/api/post/${postId}/widget-data`;
        const response = await authenticatedFetch(url);
        if (cancelled) return;
        if (response.ok) {
          const data: WidgetData = await response.json();
          setWidgetData(data);
        }
      } catch (err) {
        console.error("Failed to load widget data:", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [post?.id, API_BASE_URL]);

  // Kebab submenu open/close helpers (mirror SPO behavior)
  const openSubMenu = (menu: string) => {
    if (subPanelCloseTimeoutRef.current) {
      window.clearTimeout(subPanelCloseTimeoutRef.current);
      subPanelCloseTimeoutRef.current = null;
    }
    setActiveSubMenu(menu);
    if (menu !== "download") setShowFormatSubPanel(false);
  };

  const closeSubMenuDelayed = (delay: number = 300) => {
    if (subPanelCloseTimeoutRef.current) {
      window.clearTimeout(subPanelCloseTimeoutRef.current);
    }
    subPanelCloseTimeoutRef.current = window.setTimeout(() => {
      setActiveSubMenu(null);
      setShowFormatSubPanel(false);
      subPanelCloseTimeoutRef.current = null;
    }, delay);
  };

  // Closes only the format sub-panel; leaves the parent Download submenu
  // open so the cursor can continue down to "Native format".
  const closeFormatSubPanelDelayed = (delay: number = 300) => {
    if (subPanelCloseTimeoutRef.current) {
      window.clearTimeout(subPanelCloseTimeoutRef.current);
    }
    subPanelCloseTimeoutRef.current = window.setTimeout(() => {
      setShowFormatSubPanel(false);
      subPanelCloseTimeoutRef.current = null;
    }, delay);
  };

  const openFormatSub = () => {
    if (subPanelCloseTimeoutRef.current) {
      window.clearTimeout(subPanelCloseTimeoutRef.current);
      subPanelCloseTimeoutRef.current = null;
    }
    setShowFormatSubPanel(true);
  };

  const closeMoreMenu = () => {
    if (subPanelCloseTimeoutRef.current) {
      window.clearTimeout(subPanelCloseTimeoutRef.current);
      subPanelCloseTimeoutRef.current = null;
    }
    setShowMoreMenu(false);
    setActiveSubMenu(null);
    setShowFormatSubPanel(false);
  };

  // Cleanup pending submenu timeout on unmount
  useEffect(() => {
    return () => {
      if (subPanelCloseTimeoutRef.current) {
        window.clearTimeout(subPanelCloseTimeoutRef.current);
      }
    };
  }, []);

  // Close kebab menu on outside click
  useEffect(() => {
    if (!showMoreMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        moreMenuRef.current &&
        !moreMenuRef.current.contains(target) &&
        moreButtonRef.current &&
        !moreButtonRef.current.contains(target)
      ) {
        closeMoreMenu();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showMoreMenu]);

  // Close kebab menu on Escape
  useEffect(() => {
    if (!showMoreMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMoreMenu();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showMoreMenu]);

  // Toggle the kebab menu (placement is handled by useAnchoredMenu)
  const handleMoreMenuToggle = () => {
    if (!showMoreMenu) setShowMoreMenu(true);
    else closeMoreMenu();
  };

  // Kebab action handlers (Share, Download — visible to all)
  const handleDownloadNative = async () => {
    if (!post) return;
    closeMoreMenu();
    try {
      const resp = await fetch(`${API_BASE_URL}/api/d/${post.public_sqid}`);
      if (!resp.ok) throw new Error("Download failed");
      const blob = await resp.blob();
      const nativeFile =
        post.files?.find((f) => f.is_native) || post.files?.[0];
      const ext = nativeFile?.format || "png";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${post.title || post.public_sqid}.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Download failed:", err);
    }
  };

  const handleDownloadUpscaled = async () => {
    if (!post) return;
    closeMoreMenu();
    try {
      const resp = await fetch(
        `${API_BASE_URL}/api/d/${post.public_sqid}/upscaled`,
      );
      if (!resp.ok) throw new Error("Download failed");
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${post.title || post.public_sqid}_upscaled.webp`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Download failed:", err);
    }
  };

  const handleDownloadFormat = async (format: string) => {
    if (!post) return;
    closeMoreMenu();
    try {
      const resp = await fetch(
        `${API_BASE_URL}/api/d/${post.public_sqid}.${format}`,
      );
      if (!resp.ok) throw new Error("Download failed");
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${post.title || post.public_sqid}.${format}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Download failed:", err);
    }
  };

  // --- .mkpx layers file (docs/mkpx-upload/) ---
  const handleDownloadMkpx = async () => {
    if (!post) return;
    closeMoreMenu();
    try {
      const blob = await downloadMkpx(post.public_sqid);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `makapix-${post.public_sqid}.mkpx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Layers file download failed:", err);
    }
  };

  const handleAttachMkpxClick = () => {
    mkpxFileInputRef.current?.click();
  };

  const handleMkpxFileSelected = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file later
    if (!file || !post) return;
    closeMoreMenu();
    try {
      const updated = await attachMkpx<Partial<Post>>(post.id, file);
      setPost((prev) => (prev ? { ...prev, ...updated } : prev));
    } catch (err) {
      console.error("Layers file attach failed:", err);
      alert("Could not attach the layers file. Please try again.");
    }
  };

  const handleDetachMkpx = async () => {
    if (!post) return;
    closeMoreMenu();
    if (!window.confirm("Remove the layers (.mkpx) file from this post?"))
      return;
    try {
      const updated = await detachMkpx<Partial<Post>>(post.id);
      setPost((prev) => (prev ? { ...prev, ...updated } : prev));
    } catch (err) {
      console.error("Layers file removal failed:", err);
      alert("Could not remove the layers file. Please try again.");
    }
  };

  const shareOrCopy = async (
    blob: Blob,
    filename: string,
    mimeType: string,
  ) => {
    if (!post) return;
    const file = new File([blob], filename, { type: mimeType });
    if (navigator.share && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: post.title });
      return;
    }
    const postUrl = `${window.location.origin}/p/${post.public_sqid}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(postUrl);
    } else {
      const ta = document.createElement("textarea");
      ta.value = postUrl;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    alert("Link copied to clipboard");
  };

  const handleShareUpscaled = async () => {
    if (!post) return;
    closeMoreMenu();
    try {
      const resp = await fetch(
        `${API_BASE_URL}/api/d/${post.public_sqid}/upscaled`,
      );
      if (!resp.ok) throw new Error("Fetch failed");
      const blob = await resp.blob();
      await shareOrCopy(
        blob,
        `${post.title || post.public_sqid}_upscaled.webp`,
        "image/webp",
      );
    } catch (err) {
      if ((err as Error).name !== "AbortError")
        console.error("Share failed:", err);
    }
  };

  const handleShareNative = async () => {
    if (!post) return;
    closeMoreMenu();
    try {
      const resp = await fetch(`${API_BASE_URL}/api/d/${post.public_sqid}`);
      if (!resp.ok) throw new Error("Fetch failed");
      const blob = await resp.blob();
      const nativeFile =
        post.files?.find((f) => f.is_native) || post.files?.[0];
      const ext = nativeFile?.format || "png";
      const mimeType =
        ext === "webp"
          ? "image/webp"
          : ext === "gif"
            ? "image/gif"
            : "image/png";
      await shareOrCopy(
        blob,
        `${post.title || post.public_sqid}.${ext}`,
        mimeType,
      );
    } catch (err) {
      if ((err as Error).name !== "AbortError")
        console.error("Share failed:", err);
    }
  };

  const handleDelete = async () => {
    if (!post) return;

    const confirmed = confirm(
      "Are you sure you want to delete this post?\n\n" +
        "This action cannot be undone.",
    );

    if (!confirmed) return;

    try {
      // Use the integer ID for API operations
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/${post.id}`,
        {
          method: "DELETE",
        },
      );

      if (response.status === 401) {
        clearTokens();
        router.push("/auth");
        return;
      }

      if (response.ok || response.status === 204) {
        router.push("/");
      } else {
        const errorData = await response
          .json()
          .catch(() => ({ detail: "Failed to delete post" }));
        alert(errorData.detail || "Failed to delete post.");
      }
    } catch (err) {
      console.error("Error deleting post:", err);
      alert("Failed to delete post.");
    }
  };

  const handleHide = async () => {
    if (!post) return;

    const isHidden = post.hidden_by_user;
    const action = isHidden ? "unhide" : "hide";

    try {
      const url = `${API_BASE_URL}/api/post/${post.id}/hide`;
      const method = isHidden ? "DELETE" : "POST";

      const response = await authenticatedFetch(url, {
        method: method,
        headers: {
          "Content-Type": "application/json",
        },
      });

      if (response.status === 401) {
        clearTokens();
        router.push("/auth");
        return;
      }

      if (response.ok || response.status === 201 || response.status === 204) {
        const refreshResponse = await authenticatedFetch(
          `${API_BASE_URL}/api/p/${post.public_sqid}`,
        );
        if (refreshResponse.ok) {
          const updatedPost = await refreshResponse.json();
          setPost(updatedPost);
        }
      } else {
        const errorData = await response
          .json()
          .catch(() => ({ detail: `Failed to ${action} post` }));
        alert(errorData.detail || `Failed to ${action} post.`);
      }
    } catch (err) {
      console.error(`Error ${action}ing post:`, err);
      alert(`Failed to ${action} post.`);
    }
  };

  // Lineage: ND licenses can never be Remixable (server enforces too)
  const ndLicense = post?.license
    ? post.license.identifier.includes("-ND-")
    : false;

  // Lineage: badge is public; opening the lists requires login (L8)
  const openLineagePanel = async (panel: "parents" | "children") => {
    if (!post) return;
    if (lineagePanel === panel) {
      setLineagePanel(null);
      return;
    }
    if (!localStorage.getItem("access_token")) {
      router.push(`/auth?redirect=/p/${post.public_sqid}`);
      return;
    }
    setLineagePanel(panel);
    setLineageLoading(true);
    try {
      if (panel === "parents") {
        const res = await authenticatedFetch(
          `${API_BASE_URL}/api/post/${post.id}/parents`,
        );
        if (res.ok) {
          const data = await res.json();
          setParentSlots(data.items ?? []);
        }
      } else {
        const res = await authenticatedFetch(
          `${API_BASE_URL}/api/post/${post.id}/children?limit=24`,
        );
        if (res.ok) {
          const data = await res.json();
          setChildrenItems(data.items ?? []);
          setChildrenCursor(data.next_cursor ?? null);
        }
      }
    } catch (err) {
      console.error("Failed to load lineage:", err);
    } finally {
      setLineageLoading(false);
    }
  };

  const loadMoreChildren = async () => {
    if (!post || !childrenCursor) return;
    try {
      const res = await authenticatedFetch(
        `${API_BASE_URL}/api/post/${post.id}/children?limit=24&cursor=${encodeURIComponent(childrenCursor)}`,
      );
      if (res.ok) {
        const data = await res.json();
        setChildrenItems([...(childrenItems ?? []), ...(data.items ?? [])]);
        setChildrenCursor(data.next_cursor ?? null);
      }
    } catch (err) {
      console.error("Failed to load more remixes:", err);
    }
  };

  // Owner: Edit title, description and hashtags
  const handleEditClick = () => {
    if (!post) return;
    setEditTitle(post.title || "");
    // Markup → `@handle` text + pre-seeded picks, so an unchanged save
    // round-trips the stored markup.
    const { text, picks } = composerStateOf(descriptionMentionSource(post));
    editDescription.reset(text, picks);
    setEditRemixable(ndLicense ? false : (post.remixable ?? true));
    // Only artist-controlled tags are editable; mod-owned tags are shown as
    // read-only chips and re-merged server-side (docs/mod-hashtags/ D10).
    const modTags = post.mod_hashtags ?? [];
    setEditHashtags(
      (post.hashtags ?? []).filter((t) => !modTags.includes(t)).join(", "),
    );
    setSaveError(null);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setSaveError(null);
  };

  const handleSaveEdit = async () => {
    if (!post) return;

    setIsSaving(true);
    setSaveError(null);

    const hashtagsArray = parseHashtags(editHashtags);

    try {
      const updatedPost = await authenticatedRequestJson<Post>(
        `/api/post/${post.id}`,
        {
          body: JSON.stringify({
            title: editTitle.trim(),
            description: editDescription.toMarkup(),
            hashtags: hashtagsArray,
            remixable: editRemixable,
          }),
        },
        "PATCH",
      );

      setPost(updatedPost);
      setIsEditing(false);
    } catch (err) {
      console.error("Error saving post:", err);
      if (err instanceof Error && err.message.includes("401")) {
        clearTokens();
        router.push("/auth");
        return;
      }
      setSaveError("Failed to save changes.");
    } finally {
      setIsSaving(false);
    }
  };

  // Moderator: edit moderator-owned hashtags (docs/mod-hashtags/)
  const handleEditModTagsClick = () => {
    if (!post) return;
    setEditModHashtags((post.mod_hashtags ?? []).join(", "));
    setModTagsError(null);
    setIsEditingModTags(true);
  };

  const toggleModTagChip = (tag: string) => {
    const tags = parseHashtags(editModHashtags);
    const next = tags.includes(tag)
      ? tags.filter((t) => t !== tag)
      : [...tags, tag];
    setEditModHashtags(next.join(", "));
  };

  const handleSaveModTags = async () => {
    if (!post) return;

    setIsSavingModTags(true);
    setModTagsError(null);

    const tags = parseHashtags(editModHashtags);

    try {
      const updatedPost = await authenticatedRequestJson<Post>(
        `/api/post/${post.id}/mod-hashtags`,
        { body: JSON.stringify({ hashtags: tags }) },
        "PUT",
      );
      setPost(updatedPost);
      setIsEditingModTags(false);
    } catch (err) {
      console.error("Error saving mod hashtags:", err);
      if (err instanceof Error && err.message.includes("401")) {
        clearTokens();
        router.push("/auth");
        return;
      }
      setModTagsError(
        err instanceof Error ? err.message : "Failed to save mod hashtags.",
      );
    } finally {
      setIsSavingModTags(false);
    }
  };

  // Moderator: Hide/Unhide as moderator
  const handleModHide = async () => {
    if (!post) return;

    const isHidden = post.hidden_by_mod;
    const action = isHidden ? "unhide" : "hide";

    try {
      const url = `${API_BASE_URL}/api/post/${post.id}/hide`;
      const method = isHidden ? "DELETE" : "POST";

      const response = await authenticatedFetch(url, {
        method: method,
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ by: "mod" }),
      });

      if (response.status === 401) {
        clearTokens();
        router.push("/auth");
        return;
      }

      if (response.ok || response.status === 201 || response.status === 204) {
        const refreshResponse = await authenticatedFetch(
          `${API_BASE_URL}/api/p/${post.public_sqid}`,
        );
        if (refreshResponse.ok) {
          setPost(await refreshResponse.json());
        }
      } else {
        const errorData = await response.json().catch(() => ({}));
        alert(errorData.detail || `Failed to ${action} post.`);
      }
    } catch (err) {
      console.error(`Error ${action}ing post:`, err);
    }
  };

  // Moderator: Promote/Demote
  const handlePromote = async () => {
    if (!post) return;

    const isPromoted = post.promoted;
    const action = isPromoted ? "demote" : "promote";

    try {
      const url = `${API_BASE_URL}/api/post/${post.id}/promote`;
      const method = isPromoted ? "DELETE" : "POST";

      const response = await authenticatedFetch(url, {
        method: method,
        headers: {
          "Content-Type": "application/json",
        },
        body: isPromoted
          ? undefined
          : JSON.stringify({ category: "frontpage" }),
      });

      if (response.status === 401) {
        clearTokens();
        router.push("/auth");
        return;
      }

      if (response.ok || response.status === 201 || response.status === 204) {
        const refreshResponse = await authenticatedFetch(
          `${API_BASE_URL}/api/p/${post.public_sqid}`,
        );
        if (refreshResponse.ok) {
          setPost(await refreshResponse.json());
        }
      } else {
        const errorData = await response.json().catch(() => ({}));
        alert(errorData.detail || `Failed to ${action} post.`);
      }
    } catch (err) {
      console.error(`Error ${action}ing post:`, err);
    }
  };

  // Moderator: decline public release (docs/mod-queue/). The post leaves the
  // approval queue and stays on the author's profile; the author is told.
  const handleDeclinePublicVisibility = async () => {
    if (!post || post.public_visibility) return;
    if (
      !confirm(
        "Decline public visibility? The artwork stays off Recent Artworks and search, remains on the author's profile, and the author is notified.",
      )
    )
      return;
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/${post.id}/decline-public`,
        { method: "POST" },
      );
      if (response.status === 401) {
        clearTokens();
        router.push("/auth");
        return;
      }
      if (!response.ok && response.status !== 409) {
        const errorData = await response.json().catch(() => ({}));
        alert(errorData.detail || "Failed to decline public visibility.");
        return;
      }
      const refreshResponse = await authenticatedFetch(
        `${API_BASE_URL}/api/p/${post.public_sqid}`,
      );
      if (refreshResponse.ok) setPost(await refreshResponse.json());
    } catch (err) {
      console.error("Error declining public visibility:", err);
      alert("Failed to decline public visibility.");
    }
  };

  // Moderator: Approve public visibility (one-time action, cannot be revoked)
  const handleApprovePublicVisibility = async () => {
    if (!post) return;

    // Only allow approving, not revoking
    if (post.public_visibility) return;

    const confirmed = confirm(
      "Approve public visibility? This artwork will appear in Recent Artworks and search results.\n\n" +
        'Note: This is a one-time action. To hide the artwork later, use the "Hide (Mod)" action instead.',
    );

    if (!confirmed) return;

    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/${post.id}/approve-public`,
        {
          method: "POST",
        },
      );

      if (response.status === 401) {
        clearTokens();
        router.push("/auth");
        return;
      }

      if (response.ok || response.status === 201) {
        const refreshResponse = await authenticatedFetch(
          `${API_BASE_URL}/api/p/${post.public_sqid}`,
        );
        if (refreshResponse.ok) {
          setPost(await refreshResponse.json());
        }
      } else {
        const errorData = await response.json().catch(() => ({}));
        alert(errorData.detail || "Failed to approve public visibility.");
      }
    } catch (err) {
      console.error("Error approving public visibility:", err);
    }
  };

  // Moderator: Permanent delete (only for hidden posts)
  const handlePermanentDelete = async () => {
    if (!post) return;

    // Only allow deletion of hidden posts
    if (!post.hidden_by_mod && !post.hidden_by_user) {
      alert("Post must be hidden before it can be permanently deleted.");
      return;
    }

    const confirmed = confirm(
      "PERMANENT DELETE\n\n" +
        "This will permanently delete this artwork and cannot be undone.\n\n" +
        "Are you absolutely sure you want to proceed?",
    );

    if (!confirmed) return;

    // Double confirmation for safety
    const doubleConfirmed = confirm(
      "This is your final warning.\n\n" +
        "Click OK to permanently delete this artwork.",
    );

    if (!doubleConfirmed) return;

    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/${post.id}/permanent`,
        {
          method: "DELETE",
        },
      );

      if (response.status === 401) {
        clearTokens();
        router.push("/auth");
        return;
      }

      if (response.ok || response.status === 204) {
        alert("Artwork has been permanently deleted.");
        // Redirect to home page
        window.location.href = "/";
      } else {
        const errorData = await response.json().catch(() => ({}));
        alert(errorData.detail || "Failed to delete artwork.");
      }
    } catch (err) {
      console.error("Error deleting artwork:", err);
      alert("Failed to delete artwork.");
    }
  };

  if (loading) {
    return (
      <Layout title="Loading...">
        <div className="loading-container">
          <div className="loading-spinner"></div>
        </div>
        <style jsx>{`
          .loading-container {
            display: flex;
            align-items: center;
            justify-content: center;
            min-height: calc(100vh - var(--header-offset));
          }
          .loading-spinner {
            width: 40px;
            height: 40px;
            border: 3px solid var(--bg-tertiary);
            border-top-color: var(--accent-cyan);
            border-radius: 50%;
            animation: spin 0.8s linear infinite;
          }
          @keyframes spin {
            to {
              transform: rotate(360deg);
            }
          }
        `}</style>
      </Layout>
    );
  }

  if (error || !post) {
    return (
      <Layout title="Not Found">
        <div className="error-container">
          <h1>{error || "Post not found"}</h1>
          <Link href="/" className="back-link">
            Back to the Club
          </Link>
        </div>
        <style jsx>{`
          .error-container {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            min-height: calc(100vh - var(--header-offset));
            padding: 2rem;
            text-align: center;
          }
          .error-icon {
            font-size: 4rem;
            margin-bottom: 1rem;
          }
          h1 {
            font-size: 1.5rem;
            color: var(--text-primary);
            margin-bottom: 1rem;
          }
          .back-link {
            color: var(--accent-cyan);
            font-size: 1rem;
          }
        `}</style>
      </Layout>
    );
  }

  return (
    <Layout title={post.title} description={post.description || post.title}>
      <div className="post-page">
        <div className="stage-box">
          {imageError ? (
            <div className="image-error-message">Image not available</div>
          ) : (
            <ArtStage
              art={post}
              maxHeight={(h) => Math.max(h - 200, 384)}
              onError={() => setImageError(true)}
            />
          )}
          {navContext && navContext.currentIndex > 0 && (
            <button
              type="button"
              className="mx-btn step previous"
              onClick={() => void handleSwipeRight()}
              aria-label="Previous artwork"
            >
              <IconChevronLeft size={28} />
            </button>
          )}
          {navContext &&
            (navContext.currentIndex < navContext.posts.length - 1 ||
              navContext.cursor) && (
              <button
                type="button"
                className="mx-btn step next"
                onClick={() => void handleSwipeLeft()}
                aria-label="Next artwork"
              >
                <IconChevronRight size={28} />
              </button>
            )}
        </div>

        <dl className="post-tech-info">
          <div>
            <dt>canvas</dt>
            <dd>
              {post.width} × {post.height}
            </dd>
          </div>
          <div>
            <dt>{(post.frame_count ?? 1) === 1 ? "frame" : "frames"}</dt>
            <dd
              className={
                (post.frame_count ?? 1) > 256 ? "frame-count-warn" : undefined
              }
            >
              {post.frame_count ?? 1}
            </dd>
          </div>
          {post.total_duration_ms != null && (
            <div>
              <dt>loop</dt>
              <dd>{formatDurationSeconds(post.total_duration_ms)}</dd>
            </div>
          )}
          {post.unique_colors != null && (
            <div>
              <dt>colors / frame</dt>
              <dd>≤ {post.unique_colors}</dd>
            </div>
          )}
          <div>
            <dt>
              {(
                post.files?.find((f) => f.is_native)?.format || "png"
              ).toUpperCase()}{" "}
              file
            </dt>
            <dd>
              {formatFileSizeCompact(
                post.files?.find((f) => f.is_native)?.file_bytes || 0,
              )}
            </dd>
          </div>
          <div>
            <dt>posted</dt>
            <dd>{formatDateTime(post.created_at)}</dd>
          </div>
          {wasArtworkReplaced(post) && post.artwork_modified_at && (
            <div>
              <dt>updated</dt>
              <dd>{formatDateTime(post.artwork_modified_at)}</dd>
            </div>
          )}
        </dl>

        <div className="post-container">
          <div className="post-main">
            {isOwner && isEditing ? (
              <div className="edit-field">
                <label htmlFor="edit-title">Title</label>
                <input
                  id="edit-title"
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  placeholder="Artwork title..."
                  maxLength={200}
                  disabled={isSaving}
                  className="edit-title-input"
                />
              </div>
            ) : (
              <h1 className="post-title">{post.title}</h1>
            )}

            <div className="post-info-header">
              {post.owner ? (
                <Link
                  href={`/u/${post.owner.public_sqid}`}
                  className="post-info-author"
                >
                  {post.owner.avatar_url ? (
                    <img
                      src={
                        post.owner.avatar_url.startsWith("http")
                          ? post.owner.avatar_url
                          : `${API_BASE_URL}${post.owner.avatar_url}`
                      }
                      alt={post.owner.handle || "Author"}
                      className="post-info-avatar"
                    />
                  ) : (
                    <div className="post-info-avatar post-info-avatar-placeholder">
                      <svg
                        width="20"
                        height="20"
                        viewBox="0 0 24 24"
                        fill="currentColor"
                      >
                        <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
                      </svg>
                    </div>
                  )}
                  <span className="post-info-name">
                    <span className="post-info-handle">
                      {post.owner.display_name || post.owner.handle}
                    </span>
                    {post.owner.tagline && (
                      <span className="post-info-tagline">
                        {post.owner.tagline}
                      </span>
                    )}
                  </span>
                </Link>
              ) : (
                <span className="post-info-author" />
              )}

              {post.owner?.public_sqid && currentUser && !isOwner && (
                <FollowArtist sqid={post.owner.public_sqid} apiBaseUrl={API_BASE_URL} />
              )}

              <div className="post-info-stats">
                <button
                  type="button"
                  className="stat-item stat-reactions"
                  onClick={() => setShowReactionUsersOverlay(true)}
                  title="See who reacted"
                  aria-label="See who reacted"
                >
                  <IconBolt />
                  <span className="stat-count">
                    {widgetData
                      ? Object.values(widgetData.reactions.totals).reduce(
                          (s, n) => s + n,
                          0,
                        )
                      : 0}
                  </span>
                </button>
                <div className="stat-item">
                  <IconBubble />
                  <span className="stat-count">
                    {widgetData?.comments.length ?? 0}
                  </span>
                </div>
                <div className="stat-item" title="Views">
                  <IconEye />
                  <span className="stat-count">
                    {widgetData?.views_count ?? 0}
                  </span>
                </div>
                <button
                  type="button"
                  className="stat-item stat-reactions"
                  onClick={() => setShowImpressionUsersOverlay(true)}
                  title="See where this was displayed"
                  aria-label="See where this was displayed"
                >
                  <IconTv />
                  <span className="stat-count">
                    {widgetData?.impressions_count ?? 0}
                  </span>
                </button>
              </div>
            </div>

            {post.description && (
              <div className="post-description">
                <MentionText source={descriptionMentionSource(post)} paragraphs />
              </div>
            )}

            {post.hashtags && post.hashtags.length > 0 && (
              <div className="hashtags">
                {post.hashtags.map((tag) => (
                  <Link
                    key={tag}
                    href={`/hashtags/${encodeURIComponent(tag)}`}
                    className="hashtag mx-pill"
                  >
                    #{tag}
                    {/* Mod-owned marker, visible to moderators and the artist only (D2) */}
                    {(isModerator || isOwner) &&
                      (post.mod_hashtags ?? []).includes(tag) && (
                        <span
                          className="mod-tag-marker"
                          title="Added by moderators"
                        >
                          {" "}
                          <IconShield size={13} />
                        </span>
                      )}
                  </Link>
                ))}
              </div>
            )}

            {/* Lineage (docs/artwork-provenance/): the Remix badge is public;
                tapping a pill opens the login-gated parents/children lists */}
            {((post.parent_count ?? 0) > 0 || (post.child_count ?? 0) > 0) && (
              <div className="lineage-section">
                {(post.parent_count ?? 0) > 0 && (
                  <button
                    type="button"
                    className={`lineage-pill ${lineagePanel === "parents" ? "active" : ""}`}
                    onClick={() => openLineagePanel("parents")}
                    title="This artwork is a remix — view its sources"
                  >
                    <IconRemix size={14} /> Remix of {post.parent_count}{" "}
                    {post.parent_count === 1 ? "artwork" : "artworks"}
                  </button>
                )}
                {(post.child_count ?? 0) > 0 && (
                  <button
                    type="button"
                    className={`lineage-pill ${lineagePanel === "children" ? "active" : ""}`}
                    onClick={() => openLineagePanel("children")}
                    title="View remixes of this artwork"
                  >
                    <IconRemix size={14} /> {post.child_count}{" "}
                    {post.child_count === 1 ? "remix" : "remixes"}
                  </button>
                )}
              </div>
            )}

            {lineagePanel && (
              <div className="lineage-panel">
                {lineageLoading ? (
                  <p className="lineage-muted">Loading…</p>
                ) : lineagePanel === "parents" ? (
                  <>
                    <h4 className="lineage-heading">Remixed from</h4>
                    {(parentSlots ?? []).map((slot) => (
                      <div key={slot.position} className="lineage-item">
                        {slot.state === "available" && slot.post ? (
                          <Link
                            href={`/p/${slot.post.public_sqid}`}
                            className="lineage-link"
                          >
                            <img
                              src={slot.post.art_url}
                              alt={slot.post.title}
                              className="lineage-thumb"
                            />
                            <span className="lineage-title">
                              {slot.post.title}
                            </span>
                            {slot.post.owner && (
                              <span className="lineage-author">
                                by @{slot.post.owner.handle}
                              </span>
                            )}
                          </Link>
                        ) : (
                          <span className="lineage-muted">
                            {slot.state === "deleted"
                              ? "Deleted artwork"
                              : "Unavailable artwork"}
                          </span>
                        )}
                      </div>
                    ))}
                  </>
                ) : (
                  <>
                    <h4 className="lineage-heading">Remixes of this artwork</h4>
                    {(childrenItems ?? []).length === 0 ? (
                      <p className="lineage-muted">No visible remixes.</p>
                    ) : (
                      (childrenItems ?? []).map((child) => (
                        <div key={child.id} className="lineage-item">
                          <Link
                            href={`/p/${child.public_sqid}`}
                            className="lineage-link"
                          >
                            <img
                              src={child.art_url}
                              alt={child.title}
                              className="lineage-thumb"
                            />
                            <span className="lineage-title">{child.title}</span>
                            {child.owner && (
                              <span className="lineage-author">
                                by @{child.owner.handle}
                              </span>
                            )}
                          </Link>
                        </div>
                      ))
                    )}
                    {childrenCursor && (
                      <button
                        type="button"
                        className="lineage-more"
                        onClick={loadMoreChildren}
                      >
                        Load more
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {(isModerator || isOwner) &&
              ((isModerator && (post.hidden_by_mod || post.promoted)) ||
                !post.public_visibility) && (
                <div className="mod-status-badges">
                  {isModerator && post.hidden_by_mod && (
                    <span className="status-badge hidden">Hidden by mod</span>
                  )}
                  {isModerator && post.promoted && (
                    <span className="status-badge promoted">Promoted</span>
                  )}
                  {!post.public_visibility && (
                    post.public_declined ? (
                    <span
                      className="status-badge pending"
                      title="A moderator reviewed this post and did not release it to the public feeds (Recent feed, search, hashtags). It stays visible on the profile and shareable by direct link."
                    >
                      Not approved for public feeds
                    </span>
                    ) : (
                    <span
                      className="status-badge pending"
                      title="This post is visible on your profile and shareable by direct link. A moderator will review it before it's released to the whole community (Recent feed, search, hashtags)."
                    >
                      Pending approval
                    </span>
                    )
                  )}
                </div>
              )}

            {isOwner && isEditing && (
              <div className="edit-section">
                <h3 className="edit-title">Edit Artwork</h3>

                <div className="edit-field">
                  <label htmlFor="edit-description">Description</label>
                  <MentionTextarea
                    {...editDescription.bind}
                    postId={post.id}
                    id="edit-description"
                    placeholder="Describe your artwork..."
                    rows={4}
                    maxLength={5000}
                    disabled={isSaving}
                  />
                </div>

                <div className="edit-field">
                  <label htmlFor="edit-hashtags">Hashtags</label>
                  <input
                    id="edit-hashtags"
                    type="text"
                    value={editHashtags}
                    onChange={(e) => setEditHashtags(e.target.value)}
                    placeholder="art, pixel, game"
                    disabled={isSaving}
                  />
                  <span className="field-hint">
                    With or without # — separate with commas or spaces
                  </span>
                  <HashtagPreview value={editHashtags} />
                  {(post.mod_hashtags ?? []).length > 0 && (
                    <div className="mod-tags-readonly">
                      {(post.mod_hashtags ?? []).map((tag) => (
                        <span key={tag} className="mod-tag-chip">
                          <IconShield size={13} /> #{tag}
                        </span>
                      ))}
                      <span className="field-hint">
                        Added by moderators — only moderators can change these.
                      </span>
                    </div>
                  )}
                </div>

                <div className="edit-field">
                  <label className="remixable-label">
                    <input
                      type="checkbox"
                      checked={editRemixable}
                      onChange={(e) => setEditRemixable(e.target.checked)}
                      disabled={isSaving || ndLicense}
                    />{" "}
                    Remixable — others may remix this artwork
                  </label>
                  <span className="field-hint">
                    {ndLicense
                      ? "NoDerivatives license — this work cannot be marked Remixable."
                      : "Turning this off stops new remixes; existing remixes remain."}
                  </span>
                </div>

                {saveError && <p className="save-error">{saveError}</p>}

                <div className="edit-actions">
                  <button
                    onClick={handleSaveEdit}
                    className="action-button save"
                    disabled={isSaving}
                  >
                    {isSaving ? "Saving..." : "Save changes"}
                  </button>
                  <button
                    onClick={handleCancelEdit}
                    className="action-button cancel"
                    disabled={isSaving}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {isModerator && isEditingModTags && (
              <div className="edit-section">
                <h3 className="edit-title">Edit Mod Hashtags</h3>

                <div className="edit-field">
                  <label htmlFor="edit-mod-hashtags">
                    Moderator hashtags
                  </label>
                  <input
                    id="edit-mod-hashtags"
                    type="text"
                    value={editModHashtags}
                    onChange={(e) => setEditModHashtags(e.target.value)}
                    placeholder="nsfw, politics"
                    disabled={isSavingModTags}
                  />
                  <HashtagPreview value={editModHashtags} max={null} />
                  <span className="field-hint">
                    Only moderators can change these tags. Monitored tags hide
                    the post from users who haven&apos;t opted in.
                  </span>
                  <div className="mod-tags-readonly">
                    {MONITORED_HASHTAGS.map((m) => {
                      const active = parseHashtags(
                        editModHashtags,
                      ).includes(m.tag);
                      return (
                        <button
                          key={m.tag}
                          type="button"
                          className={`mod-tag-chip clickable${active ? " active" : ""}`}
                          title={m.description}
                          onClick={() => toggleModTagChip(m.tag)}
                          disabled={isSavingModTags}
                        >
                          {active ? "✓ " : "+ "}
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {modTagsError && <p className="save-error">{modTagsError}</p>}

                <div className="edit-actions">
                  <button
                    onClick={handleSaveModTags}
                    className="action-button save"
                    disabled={isSavingModTags}
                  >
                    {isSavingModTags ? "Saving..." : "Save mod hashtags"}
                  </button>
                  <button
                    onClick={() => {
                      setIsEditingModTags(false);
                      setModTagsError(null);
                    }}
                    className="action-button cancel"
                    disabled={isSavingModTags}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="post-discussion">
              <CommentsAndReactions
                contentType="artwork"
                contentId={post.id}
                API_BASE_URL={API_BASE_URL}
                currentUserId={currentUser?.id || null}
                isModerator={isModerator}
                liveSqid={post.public_sqid}
                onWidgetData={setWidgetData}
              />
            </div>
          </div>

          <aside className="post-side">
            <div className="post-actions">
              <button type="button" className="mx-btn" onClick={() => void handleCopyLink()}>
                <IconLink /> {linkCopied ? "Link copied" : "Copy link"}
              </button>
              <button type="button" className="mx-btn" onClick={handleMoreMenuToggle} ref={moreButtonRef} aria-label="More options">
                <IconMoreVertical /> More
              </button>
            </div>
            <div>
              <h2 className="side-title">License</h2>
              {post.license ? (
                <a
                  href={post.license.canonical_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="license-link"
                  title={post.license.title}
                >
                  <img
                    src={post.license.badge_path}
                    alt={post.license.identifier}
                    className="license-badge"
                  />
                </a>
              ) : (
                <span className="license-text">All rights reserved</span>
              )}
            </div>
          </aside>
        </div>

        {post.owner && (
          <MoreByArtist
            key={post.owner.public_sqid}
            artist={post.owner}
            exceptId={post.id}
            apiBaseUrl={API_BASE_URL}
          />
        )}
      </div>
      <SiteFooter />

      <BannerDialog
        open={showBannerDialog}
        onClose={() => setShowBannerDialog(false)}
        initial={{
          postSqid: post.public_sqid,
          artUrl: ensureCompatibleArtUrl(post.art_url, post.frame_count),
        }}
      />

      {/* Kebab three-dot menu */}
      {showMoreMenu && (
        <div className="more-menu-backdrop" onClick={closeMoreMenu}>
          <div
            ref={moreMenuRef}
            className="more-menu"
            style={moreMenuStyle}
            onClick={(e) => e.stopPropagation()}
          >
            <button className="menu-item disabled" disabled>
              Use as profile photo
            </button>
            {/* Use as profile banner (docs/profile-banner/) — any signed-in viewer */}
            {currentUser ? (
              <button
                className="menu-item"
                onClick={() => {
                  closeMoreMenu();
                  setShowBannerDialog(true);
                }}
              >
                Use as profile banner
              </button>
            ) : (
              <button className="menu-item disabled" disabled>
                Use as profile banner
              </button>
            )}
            <button className="menu-item disabled" disabled>
              Add to my favorites
            </button>

            <div className="menu-divider" />

            {/* Share submenu */}
            <div
              onMouseEnter={() => openSubMenu("share")}
              onMouseLeave={() => closeSubMenuDelayed()}
            >
              <button
                className="menu-item submenu-trigger"
                onClick={() =>
                  activeSubMenu === "share"
                    ? setActiveSubMenu(null)
                    : openSubMenu("share")
                }
              >
                <span>Share</span>
                <span className="submenu-arrow">
                  {activeSubMenu === "share" ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                </span>
              </button>
              {activeSubMenu === "share" && (
                <div className="submenu">
                  <button className="menu-item" onClick={handleShareUpscaled}>
                    Upscaled
                  </button>
                  <button className="menu-item" onClick={handleShareNative}>
                    Native size
                  </button>
                </div>
              )}
            </div>

            {/* Download submenu */}
            <div
              onMouseEnter={() => openSubMenu("download")}
              onMouseLeave={() => closeSubMenuDelayed()}
            >
              <button
                className="menu-item submenu-trigger"
                onClick={() =>
                  activeSubMenu === "download"
                    ? setActiveSubMenu(null)
                    : openSubMenu("download")
                }
              >
                <span>Download</span>
                <span className="submenu-arrow">
                  {activeSubMenu === "download" ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                </span>
              </button>
              {activeSubMenu === "download" && (
                <div className="submenu">
                  <button
                    className="menu-item"
                    onClick={handleDownloadUpscaled}
                  >
                    Upscaled
                  </button>
                  <button className="menu-item" onClick={handleDownloadNative}>
                    Native format
                  </button>
                  <div
                    onMouseEnter={openFormatSub}
                    onMouseLeave={() => closeFormatSubPanelDelayed()}
                  >
                    <button
                      className="menu-item submenu-trigger"
                      onClick={() =>
                        showFormatSubPanel
                          ? setShowFormatSubPanel(false)
                          : openFormatSub()
                      }
                    >
                      <span>Alternative format</span>
                      <span className="submenu-arrow">
                        {showFormatSubPanel ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                      </span>
                    </button>
                    {showFormatSubPanel &&
                      (() => {
                        const alternativeFormats = (post.files || [])
                          .filter((f) => !f.is_native)
                          .map((f) => f.format);
                        return (
                          <div className="submenu">
                            {alternativeFormats.length > 0 ? (
                              alternativeFormats.map((format) => (
                                <button
                                  key={format}
                                  className="menu-item"
                                  onClick={() => handleDownloadFormat(format)}
                                >
                                  {format.toUpperCase()}
                                </button>
                              ))
                            ) : (
                              <div className="menu-item disabled-text">
                                No alternatives
                              </div>
                            )}
                          </div>
                        );
                      })()}
                  </div>
                  {mkpxEnabled && post.has_mkpx && !!currentUser && (
                    <button className="menu-item" onClick={handleDownloadMkpx}>
                      Layers file (.mkpx)
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Owner-only actions */}
            {isOwner && (
              <>
                <div className="menu-divider" />
                <button
                  className="menu-item"
                  onClick={() => {
                    closeMoreMenu();
                    handleEditClick();
                  }}
                >
                  <IconPencil /> Edit details
                </button>
                {mkpxEnabled && (
                  <button className="menu-item" onClick={handleAttachMkpxClick}>
                    <IconLink />{" "}
                    {post.has_mkpx
                      ? "Replace layers file…"
                      : "Attach layers file…"}
                  </button>
                )}
                {mkpxEnabled && post.has_mkpx && (
                  <button
                    className="menu-item"
                    onClick={() => void handleDetachMkpx()}
                  >
                    <IconLink /> Remove layers file
                  </button>
                )}
                <button
                  className="menu-item"
                  onClick={() => {
                    closeMoreMenu();
                    setShowStats(true);
                  }}
                >
                  <IconChart /> Statistics
                </button>
                <button
                  className="menu-item"
                  onClick={() => {
                    closeMoreMenu();
                    void handleHide();
                  }}
                >
                  <IconEye /> {post.hidden_by_user ? "Unhide" : "Hide"}
                </button>
                <button
                  className="menu-item danger"
                  onClick={() => {
                    closeMoreMenu();
                    void handleDelete();
                  }}
                >
                  <IconTrash /> Delete
                </button>
              </>
            )}

            {/* Moderator-only actions */}
            {isModerator && (
              <>
                <div className="menu-divider" />
                {!isOwner && (
                  <button
                    className="menu-item"
                    onClick={() => {
                      closeMoreMenu();
                      setShowStats(true);
                    }}
                  >
                    <IconChart /> Statistics
                  </button>
                )}
                <button
                  className="menu-item"
                  onClick={() => {
                    closeMoreMenu();
                    void handleModHide();
                  }}
                >
                  <IconEye /> {post.hidden_by_mod ? "Unhide (Mod)" : "Hide (Mod)"}
                </button>
                <button
                  className="menu-item"
                  onClick={() => {
                    closeMoreMenu();
                    void handlePromote();
                  }}
                >
                  <IconStar /> {post.promoted ? "Demote" : "Promote"}
                </button>
                <button
                  className="menu-item"
                  onClick={() => {
                    closeMoreMenu();
                    handleEditModTagsClick();
                  }}
                >
                  <IconShield /> Edit mod hashtags
                </button>
                {!post.public_visibility && (
                  <button
                    className="menu-item"
                    onClick={() => {
                      closeMoreMenu();
                      void handleApprovePublicVisibility();
                    }}
                  >
                    <IconCheck /> Approve public visibility
                  </button>
                )}
                {!post.public_visibility && !post.public_declined && (
                  <button
                    className="menu-item"
                    onClick={() => {
                      closeMoreMenu();
                      void handleDeclinePublicVisibility();
                    }}
                  >
                    <IconX /> Decline public visibility
                  </button>
                )}
                {(post.hidden_by_mod || post.hidden_by_user) && (
                  <button
                    className="menu-item danger"
                    onClick={() => {
                      closeMoreMenu();
                      void handlePermanentDelete();
                    }}
                  >
                    <IconTrash /> Delete permanently
                  </button>
                )}
              </>
            )}

            {/* Report (docs/ugc-safety/) — anyone but the post owner */}
            {moderationEnabled && !isOwner && (
              <>
                <div className="menu-divider" />
                <button
                  className="menu-item"
                  onClick={() => {
                    closeMoreMenu();
                    setShowReportDialog(true);
                  }}
                >
                  <IconFlag /> Report
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {post && (
        <ReportDialog
          targetType="post"
          targetId={String(post.id)}
          open={showReportDialog}
          onClose={() => setShowReportDialog(false)}
        />
      )}

      {/* Hidden picker for attaching/replacing a layers file */}
      <input
        ref={mkpxFileInputRef}
        type="file"
        accept=".mkpx"
        style={{ display: "none" }}
        onChange={handleMkpxFileSelected}
      />

      {/* Reaction users overlay (opened by ⚡ stat) */}
      <SPOReactionUsersOverlay
        postId={post.id}
        isOpen={showReactionUsersOverlay}
        onClose={() => setShowReactionUsersOverlay(false)}
      />

      {/* "Displayed on" overlay (opened by 📺 stat) */}
      <SPOImpressionUsersOverlay
        postId={post.id}
        isOpen={showImpressionUsersOverlay}
        onClose={() => setShowImpressionUsersOverlay(false)}
      />

      {/* Stats Panel Modal */}
      <StatsPanel
        postId={post.id}
        isOpen={showStats}
        onClose={() => setShowStats(false)}
      />

      <style jsx>{`
        .stage-box {
          position: relative;
          background: #000;
        }
        .stage-box :global(.step) {
          position: absolute;
          top: 50%;
          width: 52px;
          height: 52px;
          margin-top: -26px;
          padding: 0;
          border-radius: 50%;
        }
        .stage-box :global(.step.previous) {
          left: 16px;
        }
        .stage-box :global(.step.next) {
          right: 16px;
        }
        .image-error-message {
          padding: 96px 24px;
          color: var(--text-secondary);
          text-align: center;
        }

        .post-tech-info {
          display: flex;
          flex-wrap: wrap;
          justify-content: center;
          padding: 0 8px;
          border-bottom: 1px solid #2c2e3a;
          font-variant-numeric: tabular-nums;
        }
        .post-tech-info div {
          display: flex;
          flex-direction: column-reverse;
          padding: 11px 18px;
          line-height: 1.35;
        }
        .post-tech-info dt {
          color: var(--text-muted);
          font-size: 13px;
        }
        .post-tech-info dd {
          margin: 0;
          font-size: 15px;
          font-weight: 700;
          white-space: nowrap;
        }

        .post-container {
          display: grid;
          grid-template-columns: minmax(0, 1fr) 280px;
          gap: 32px 64px;
          max-width: 1104px;
          margin: 0 auto;
          padding: 34px var(--page-pad) 56px;
        }
        .post-side {
          display: flex;
          flex-direction: column;
          gap: 26px;
        }
        .post-actions {
          display: grid;
          gap: 8px;
        }
        .post-actions :global(.mx-btn) {
          justify-content: flex-start;
        }
        .side-title {
          margin-bottom: 10px;
          color: var(--text-secondary);
          font-family: inherit;
          font-stretch: 100%;
          font-size: 15px;
          font-weight: 700;
          letter-spacing: 0;
        }

        .post-title {
          margin-bottom: 18px;
          font-size: clamp(28px, 3.6vw, 46px);
          color: var(--text-primary);
          overflow-wrap: anywhere;
        }

        .post-info-header {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 12px 18px;
          margin-bottom: 20px;
        }

        .post-info-header :global(.post-info-author) {
          display: flex;
          align-items: center;
          gap: 10px;
          color: var(--text-primary);
          min-width: 0;
          flex-shrink: 1;
        }

        .post-info-header :global(.post-info-author:hover) .post-info-handle {
          text-decoration: underline;
        }

        .post-info-avatar {
          width: 32px;
          height: 32px;
          border-radius: 50%;
          object-fit: cover;
          image-rendering: pixelated;
          flex-shrink: 0;
        }

        .post-info-avatar-placeholder {
          background: var(--bg-tertiary);
          display: flex;
          align-items: center;
          justify-content: center;
          color: var(--text-muted);
        }

        .post-info-name {
          display: flex;
          flex-direction: column;
          min-width: 0;
          line-height: 1.3;
        }

        .post-info-tagline {
          overflow: hidden;
          color: var(--text-secondary);
          font-size: 0.85rem;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .post-info-handle {
          font-size: 1rem;
          font-weight: 600;
          color: var(--text-primary);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          transition: color var(--transition-fast);
        }

        .post-info-stats {
          display: flex;
          align-items: center;
          gap: 14px;
          flex-shrink: 0;
          margin-left: auto;
          color: var(--text-primary);
          font-weight: 600;
        }

        .stat-item {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          font-size: 0.95rem;
          background: transparent;
          border: none;
          color: inherit;
          padding: 4px 2px;
          font-family: inherit;
          font-weight: 600;
        }

        .stat-reactions {
          cursor: pointer;
          border-radius: 4px;
          transition: background var(--transition-fast);
        }

        .stat-reactions:hover {
          background: rgba(255, 255, 255, 0.08);
        }


        .stat-count {
          font-variant-numeric: tabular-nums;
        }





        .frame-count-warn {
          color: #ff8080;
        }

        .post-description {
          color: var(--text-secondary);
          line-height: 1.6;
          margin-bottom: 16px;
        }

        .post-description p {
          margin-bottom: 0.5rem;
        }

        .post-description p:last-child {
          margin-bottom: 0;
        }

        .hashtags {
          display: flex;
          flex-wrap: wrap;
          margin: -4px;
        }

        .hashtags > :global(*) {
          margin: 4px;
        }


        .mod-tag-marker {
          font-size: 0.75rem;
        }

        .mod-tags-readonly {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 6px;
          margin-top: 8px;
        }

        .mod-tag-chip {
          background: rgba(0, 212, 255, 0.15);
          border: 1px solid rgba(0, 212, 255, 0.35);
          color: var(--accent-cyan);
          padding: 4px 10px;
          border-radius: 16px;
          font-size: 0.8rem;
          font-weight: 500;
        }

        .mod-tag-chip.clickable {
          cursor: pointer;
          transition: all var(--transition-fast);
        }

        .mod-tag-chip.clickable:hover {
          background: rgba(0, 212, 255, 0.3);
        }

        .mod-tag-chip.active {
          background: rgba(0, 212, 255, 0.4);
          border-color: var(--accent-cyan);
        }



        .license-link {
          display: inline-block;
        }

        .license-badge {
          max-width: 180px;
          height: auto;
          opacity: 0.85;
          transition: opacity var(--transition-fast);
        }

        .license-badge:hover {
          opacity: 1;
        }

        .license-text {
          font-size: 0.85rem;
          color: var(--text-muted);
          font-style: italic;
        }

        .lineage-section {
          margin-top: 12px;
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }

        .lineage-pill {
          font-size: 0.8rem;
          padding: 4px 12px;
          border-radius: 12px;
          border: 1px solid #2c2e3a;
          background: transparent;
          color: var(--text-secondary, #cbd5e1);
          cursor: pointer;
          transition: all var(--transition-fast);
        }

        .lineage-pill:hover,
        .lineage-pill.active {
          background: var(--bg-tertiary);
          color: #fff;
        }

        .lineage-panel {
          margin-top: 10px;
          padding: 12px;
          border-radius: 8px;
          background: rgba(255, 255, 255, 0.03);
          border: 1px solid rgba(255, 255, 255, 0.06);
        }

        .lineage-heading {
          margin: 0 0 8px;
          font-size: 0.8rem;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          color: var(--text-muted);
        }

        .lineage-item {
          padding: 4px 0;
        }

        .lineage-item :global(.lineage-link) {
          display: flex;
          align-items: center;
          gap: 10px;
          color: inherit;
          text-decoration: none;
        }

        .lineage-item :global(.lineage-link:hover .lineage-title) {
          text-decoration: underline;
        }

        .lineage-item :global(.lineage-thumb) {
          width: 40px;
          height: 40px;
          object-fit: contain;
          image-rendering: pixelated;
          border-radius: 4px;
          background: rgba(0, 0, 0, 0.3);
        }

        .lineage-item :global(.lineage-title) {
          font-size: 0.9rem;
        }

        .lineage-item :global(.lineage-author) {
          font-size: 0.8rem;
          color: var(--text-muted);
        }

        .lineage-muted {
          font-size: 0.85rem;
          color: var(--text-muted);
          font-style: italic;
          margin: 0;
        }

        .lineage-more {
          margin-top: 8px;
          font-size: 0.8rem;
          padding: 4px 12px;
          border-radius: 12px;
          border: 1px solid rgba(255, 255, 255, 0.15);
          background: transparent;
          color: var(--text-muted);
          cursor: pointer;
        }

        .remixable-label {
          font-size: 0.9rem;
          cursor: pointer;
          user-select: none;
        }

        .action-button {
          padding: 10px 20px;
          border-radius: 8px;
          font-size: 0.9rem;
          font-weight: 600;
          transition: all var(--transition-fast);
          cursor: pointer;
          border: none;
        }

        .action-button:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        .action-button.save {
          background: var(--accent-cyan);
          color: white;
        }

        .action-button.save:hover:not(:disabled) {
        }

        .action-button.cancel {
          background: var(--bg-tertiary);
          color: var(--text-secondary);
        }

        .action-button.cancel:hover:not(:disabled) {
          background: var(--bg-primary);
        }

        /* Edit Section Styles */
        .edit-section {
          margin-top: 24px;
          padding-top: 24px;
          border-top: 1px solid rgba(255, 255, 255, 0.05);
        }

        .edit-title {
          font-size: 1.1rem;
          font-weight: 600;
          color: var(--text-primary);
          margin-bottom: 16px;
        }

        .edit-field {
          margin-bottom: 16px;
        }

        .edit-field label {
          display: block;
          font-size: 0.9rem;
          font-weight: 500;
          color: var(--text-secondary);
          margin-bottom: 8px;
        }

        .edit-field :global(textarea),
        .edit-field input {
          width: 100%;
          padding: 12px;
          border-radius: 8px;
          border: 2px solid var(--bg-tertiary);
          background: var(--bg-primary);
          color: var(--text-primary);
          font-size: 0.95rem;
          font-family: inherit;
          transition: border-color var(--transition-fast);
        }

        .edit-title-input {
          font-size: 1.75rem;
          font-weight: 700;
          padding: 12px;
        }

        .edit-field :global(textarea:focus),
        .edit-field input:focus {
          outline: none;
          border-color: var(--accent-cyan);
        }

        .edit-field :global(textarea:disabled),
        .edit-field input:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        .edit-field :global(textarea) {
          min-height: 100px;
          resize: vertical;
        }

        .field-hint {
          display: block;
          font-size: 0.8rem;
          color: var(--text-muted);
          margin-top: 6px;
        }

        .save-error {
          color: #ef4444;
          font-size: 0.9rem;
          margin-bottom: 12px;
        }

        .edit-actions {
          display: flex;
          margin-top: 16px;
        }

        .edit-actions > :global(* + *) {
          margin-left: 12px;
        }

        .mod-status-badges {
          display: flex;
          flex-wrap: wrap;
          margin: 16px -4px -4px;
        }

        .mod-status-badges > :global(*) {
          margin: 4px;
        }

        .status-badge {
          font-size: 0.75rem;
          font-weight: 600;
          padding: 4px 10px;
          border-radius: 12px;
          text-transform: uppercase;
          letter-spacing: 0.5px;
        }

        .status-badge.hidden {
          background: rgba(239, 68, 68, 0.2);
          color: #ef4444;
        }

        .status-badge.promoted {
          background: rgba(245, 158, 11, 0.2);
          color: #f59e0b;
        }

        .status-badge.pending {
          background: rgba(59, 130, 246, 0.2);
          color: #3b82f6;
        }

        .post-discussion {
          margin-top: 16px;
          padding-top: 16px;
          border-top: 1px solid rgba(255, 255, 255, 0.05);
        }


        @media (max-width: 820px) {
          .post-container {
            grid-template-columns: minmax(0, 1fr);
            padding-top: 22px;
          }
          .post-tech-info {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
          }
          .post-tech-info div {
            padding: 9px 8px;
          }
          .post-tech-info dd {
            font-size: 14px;
            white-space: normal;
          }
          /* Swiping does this there */
          .stage-box :global(.step) {
            display: none;
          }
        }
      `}</style>
      <style jsx global>{`
        .more-menu-backdrop {
          position: fixed;
          inset: 0;
          z-index: 20000;
        }

        .more-menu {
          position: fixed;
          background: #08090c;
          border: 2px solid #2c2e3a;
          border-radius: 14px;
          box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
          min-width: 200px;
          padding: 4px 0;
          z-index: 20001;
        }

        .more-menu .menu-item {
          display: flex;
          width: 100%;
          padding: 10px 16px;
          font-size: 14px;
          color: #e8e8f0;
          background: transparent;
          border: none;
          text-align: left;
          cursor: pointer;
          font-family: inherit;
          align-items: center;
          justify-content: flex-start;
          gap: 8px;
        }

        .more-menu .menu-item.submenu-trigger {
          justify-content: space-between;
        }

        .more-menu .menu-item:hover:not(:disabled):not(.disabled-text) {
          background: rgba(255, 255, 255, 0.08);
        }

        .more-menu .menu-item.disabled,
        .more-menu .menu-item.disabled-text {
          color: #6a6a80;
          cursor: not-allowed;
        }

        .more-menu .menu-item.disabled-text {
          cursor: default;
        }

        .more-menu .menu-item.danger {
          color: #ef4444;
        }

        .more-menu .menu-item.danger:hover {
          background: rgba(239, 68, 68, 0.15);
        }

        .more-menu .menu-divider {
          height: 1px;
          background: rgba(255, 255, 255, 0.1);
          margin: 4px 0;
        }

        .more-menu .submenu {
          padding-left: 12px;
        }

        .more-menu .submenu-arrow {
          margin-left: 8px;
          font-size: 0.7rem;
          opacity: 0.7;
        }
      `}</style>
      <PlayerBar />
    </Layout>
  );
}
