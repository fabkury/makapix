import { useCallback, useEffect, useRef, useState } from "react";
import { useAnchoredMenu } from "../hooks/useAnchoredMenu";
import { createPortal } from "react-dom";
import {
  motion,
  useAnimationControls,
  useReducedMotion,
  AnimatePresence,
} from "framer-motion";
import { useRouter } from "next/router";
import {
  attachMkpx,
  authenticatedFetch,
  detachMkpx,
  downloadMkpx,
  getAccessToken,
  getMkpxConfig,
  getModerationConfig,
} from "../lib/api";
import { PLAYER_BAR_HEIGHT } from "./PlayerBarDynamic";
import MentionText from "./MentionText";
import { descriptionMentionSource, type MentionRef } from "../lib/mentions";
import ReportDialog from "./ReportDialog";
import UseAsAvatarDialog from "./UseAsAvatarDialog";
import BannerDialog from "./profile/BannerDialog";
import SPOCommentsOverlay from "./SPOCommentsOverlay";
import SPOReactionUsersOverlay from "./SPOReactionUsersOverlay";
import SPOImpressionUsersOverlay from "./SPOImpressionUsersOverlay";
import { EMOJI_OPTIONS } from "./CommentsAndReactions";
import { ensureCompatibleArtUrl } from "../utils/imageCompat";
import { formatDurationSeconds } from "../utils/formatDuration";
import {
  IconBolt,
  IconBubble,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconExpand,
  IconEye,
  IconMoreVertical,
  IconTv,
  IconX,
} from "./kit/icons";

type Rect = { left: number; top: number; width: number; height: number };

export interface SelectedPostOverlayPost {
  id: number;
  public_sqid: string;
  title: string;
  description?: string;
  // Mentions (docs/mentions/); absent on servers that predate them
  description_markup?: string | null;
  mentions?: MentionRef[];
  art_url: string;
  owner_id?: number;
  owner?: {
    handle: string;
    avatar_url?: string | null;
    public_sqid?: string;
  };
  created_at: string;
  frame_count: number;
  width: number;
  height: number;
  total_duration_ms?: number | null; // clamped loop length; null for static
  unique_colors?: number | null; // most distinct colors in any one frame
  files: Array<{ format: string; file_bytes: number; is_native: boolean }>;
  has_mkpx?: boolean;
}

export interface SelectedPostOverlayProps {
  posts: SelectedPostOverlayPost[];
  selectedIndex: number;
  setSelectedIndex: (idx: number) => void;
  onClose: () => void; // parent should set selectedIndex = null
  onNavigateToPost: (idx: number) => void; // parent should set nav context + router.push
  getOriginRectForIndex: (idx: number) => Rect | null;
  currentUserId?: string | null;
  isModerator?: boolean;
}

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
  hidden_by_mod: boolean;
  deleted_by_owner: boolean;
  deleted_by_mod: boolean;
  created_at: string;
  updated_at: string | null;
  author_handle?: string;
  author_display_name?: string;
  like_count?: number;
  liked_by_me?: boolean;
}

interface WidgetData {
  reactions: ReactionTotals;
  comments: Comment[];
  views_count: number;
  /** Lifetime Impressions (playback exposure, 📺). Optional: older cached payloads lack it. */
  impressions_count?: number;
}

function getVisualViewportBox(): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  if (typeof window === "undefined") return { x: 0, y: 0, width: 0, height: 0 };
  const vv = window.visualViewport;
  if (!vv)
    return { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
  return {
    x: vv.offsetLeft ?? 0,
    y: vv.offsetTop ?? 0,
    width: vv.width ?? window.innerWidth,
    height: vv.height ?? window.innerHeight,
  };
}

const POST_HEADER_HEIGHT = 44;
/** Title, facts and reactions; a description scrolls. */
const META_MIN_HEIGHT = 136;
/** From this width on there is room for arrows beside the artwork. */
const WIDE = 821;
/** The artwork's square: three times 128, six times 64. */
const ARTWORK_SIZE = 384;

function computeSelectedTargetRect(): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const vv = getVisualViewportBox();
  const bar = document.querySelector(".player-bar") ? PLAYER_BAR_HEIGHT : 0;
  const room = vv.height - bar;
  const wide = vv.width >= WIDE;
  // A phone's own width is close enough to that to use all of it
  const size = wide ? ARTWORK_SIZE : Math.min(vv.width, 480);
  // Pinned to the top of the viewport on phones, a little lower where there is room
  const top = wide
    ? Math.max(
        0,
        Math.min(48, (room - size - POST_HEADER_HEIGHT - META_MIN_HEIGHT) / 2),
      )
    : 0;
  return {
    x: vv.x + (vv.width - size) / 2,
    y: top + POST_HEADER_HEIGHT,
    width: size,
    height: size,
  };
}

function computeMetaAreaPosition(): { x: number; y: number } {
  const target = computeSelectedTargetRect();
  return { x: target.x, y: target.y + target.height };
}

/** The artwork inside its square, as a share of it: the largest whole multiple
 *  of the canvas, or simply the largest where pixels are too small to tell or a
 *  whole multiple would leave a third of the square empty. */
function artworkShare(
  post: { width: number; height: number },
  size: number,
): React.CSSProperties {
  const density = window.devicePixelRatio || 1;
  const fit = (size * density) / Math.max(post.width, post.height);
  const whole = Math.floor(fit);
  const scale = fit >= 1 && whole / fit >= (density >= 2 ? 0.93 : 0.7) ? whole : fit;
  const share = (side: number) =>
    `${Math.min(100, (100 * side * scale) / (size * density))}%`;
  return { width: share(post.width), height: share(post.height) };
}

async function fetchWidgetData(postId: number): Promise<WidgetData | null> {
  const url = `/api/post/${postId}/widget-data`;
  const hasToken = !!getAccessToken();
  try {
    const resp = hasToken
      ? await authenticatedFetch(
          url.startsWith("http") ? url : `${window.location.origin}${url}`,
        )
      : await fetch(url, { credentials: "include" });
    if (!resp.ok) return null;
    const data = await resp.json();
    return data;
  } catch {
    return null;
  }
}

async function toggleReaction(
  postId: number,
  emoji: string,
  shouldAdd: boolean,
): Promise<void> {
  const encoded = encodeURIComponent(emoji);
  const url = `/api/post/${postId}/reactions/${encoded}`;
  const method = shouldAdd ? "PUT" : "DELETE";
  const hasToken = !!getAccessToken();
  const resp = hasToken
    ? await authenticatedFetch(
        url.startsWith("http") ? url : `${window.location.origin}${url}`,
        { method },
      )
    : await fetch(url, { method, credentials: "include" });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => "");
    throw new Error(
      `Failed to ${shouldAdd ? "add" : "remove"} reaction: ${resp.status} ${txt}`.trim(),
    );
  }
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

function formatDateTime(isoString: string): string {
  const date = new Date(isoString);
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours().toString().padStart(2, "0");
  const minutes = date.getMinutes().toString().padStart(2, "0");
  return `${year}/${month}/${day} ${hours}:${minutes}`;
}

// Inline styles to ensure they work inside the portal
// NOTE: overlayStyles is used as a base; bottom is dynamically adjusted to exclude PlayerBar
const overlayStyles: React.CSSProperties = {
  position: "fixed",
  top: 0,
  left: 0,
  right: 0,
  bottom: 0, // Dynamically adjusted in JSX when PlayerBar is present
  // Must sit above the site top-header and any other fixed UI.
  zIndex: 20000,
  pointerEvents: "auto",
  // Prevent touch gestures from causing page scroll when dragging inside the overlay
  touchAction: "none",
};

const backdropStyles: React.CSSProperties = {
  position: "fixed",
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  background: "rgba(6, 7, 10, 0.9)",
  backdropFilter: "blur(16px)",
  WebkitBackdropFilter: "blur(16px)",
};

const artworkShellStyles: React.CSSProperties = {
  position: "fixed",
  // CRITICAL: Must set left/top to 0 so Framer Motion's x/y transforms
  // become actual viewport coordinates. Without this, x/y offset from
  // an unpredictable "static" position in the document flow.
  left: 0,
  top: 0,
  overflow: "visible",
  touchAction: "none",
  willChange: "transform, width, height",
  background: "#000",
  cursor: "pointer",
};

const artworkClipStyles: React.CSSProperties = {
  width: "100%",
  height: "100%",
  position: "relative",
  overflow: "hidden",
};

const artworkImageStyles: React.CSSProperties = {
  position: "absolute",
  inset: 0,
  margin: "auto",
  display: "block",
  objectFit: "contain",
  objectPosition: "center",
  userSelect: "none",
  WebkitUserSelect: "none",
  imageRendering: "pixelated",
};

const likeBurstStyles: React.CSSProperties = {
  position: "absolute",
  left: "50%",
  top: "50%",
  marginLeft: "-28px",
  marginTop: "-28px",
  fontSize: "56px",
  textShadow: "0 10px 24px rgba(0, 0, 0, 0.45)",
  pointerEvents: "none",
};

function computePostHeaderPosition(): { x: number; y: number } {
  const target = computeSelectedTargetRect();
  return { x: target.x, y: target.y - POST_HEADER_HEIGHT };
}

const postHeaderLeftStyles: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "8px",
  flex: "0 1 auto",
  minWidth: 0,
};

const postHeaderRightStyles: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "12px",
};

const postAuthorAvatarStyles: React.CSSProperties = {
  width: 32,
  height: 32,
  borderRadius: "50%",
  objectFit: "cover",
  imageRendering: "pixelated",
};

const postAuthorHandleStyles: React.CSSProperties = {
  fontFamily:
    "'Noto Sans', 'Open Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  fontSize: "14px",
  fontWeight: 500,
  color: "#e8e8f0",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const postReactionCountStyles: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "4px",
  fontFamily:
    "'Noto Sans', 'Open Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  fontSize: "14px",
  fontWeight: 500,
  color: "#e8e8f0",
};

const postCommentCountStyles: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "4px",
  fontFamily:
    "'Noto Sans', 'Open Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  fontSize: "14px",
  fontWeight: 500,
  color: "#e8e8f0",
};

const postViewCountStyles: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "4px",
  fontFamily:
    "'Noto Sans', 'Open Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  fontSize: "14px",
  fontWeight: 500,
  color: "#e8e8f0",
};

const metaAreaStyles: React.CSSProperties = {
  position: "fixed",
  left: 0,
  top: 0,
  overflowY: "auto",
  scrollbarWidth: "thin",
  touchAction: "pan-y",
  overscrollBehavior: "contain",
  fontFamily:
    "'Noto Sans', 'Open Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  pointerEvents: "auto",
  zIndex: 20001,
};

const openButtonStyles: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flex: "none",
  width: 36,
  height: 36,
  margin: "-6px 0",
  borderRadius: "50%",
  color: "#e8e8f0",
  background: "rgba(255, 255, 255, 0.08)",
  cursor: "pointer",
};

const titleRowStyles: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  fontSize: 22,
  lineHeight: 1.15,
  color: "#e8e8f0",
  overflowWrap: "anywhere",
};

const reactionsRowStyles: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 6,
  margin: "14px 0",
};

const reactionButtonStyles: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 7,
  minWidth: 42,
  minHeight: 38,
  padding: "0 10px",
  borderRadius: 999,
  color: "#e8e8f0",
  background: "rgba(255, 255, 255, 0.08)",
  fontSize: 17,
  lineHeight: 1,
  cursor: "pointer",
};

const reactionCountStyles: React.CSSProperties = {
  fontSize: 14,
  fontWeight: 700,
};

const arrowStyles: React.CSSProperties = {
  position: "fixed",
  zIndex: 20001,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: 52,
  height: 52,
  minHeight: 0,
  padding: 0,
  borderRadius: "50%",
  color: "#fff",
  pointerEvents: "auto",
};

const descriptionAreaStyles: React.CSSProperties = {
  fontSize: 15,
  lineHeight: 1.5,
  color: "#c9c9d8",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
};

const technicalInfoRowStyles: React.CSSProperties = {
  marginTop: 4,
  fontSize: 14,
  color: "#a0a0b8",
  fontVariantNumeric: "tabular-nums",
};

const techSeparatorStyles: React.CSSProperties = {
  margin: "0 8px",
  opacity: 0.5,
};

const moreButtonStyles: React.CSSProperties = {
  background: "transparent",
  border: "none",
  color: "#e8e8f0",
  fontSize: "18px",
  cursor: "pointer",
  padding: "4px 0 4px 4px",
  borderRadius: "4px",
  lineHeight: 1,
};

const moreMenuOverlayStyles: React.CSSProperties = {
  position: "fixed",
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  zIndex: 20002,
};

const moreMenuStyles: React.CSSProperties = {
  position: "absolute",
  background: "#08090c",
  border: "2px solid #2c2e3a",
  borderRadius: "14px",
  boxShadow: "0 8px 32px rgba(0, 0, 0, 0.5)",
  minWidth: "200px",
};

const menuItemStyles: React.CSSProperties = {
  display: "block",
  width: "100%",
  padding: "10px 16px",
  fontSize: "14px",
  color: "#e8e8f0",
  background: "transparent",
  border: "none",
  textAlign: "left",
  cursor: "pointer",
  fontFamily:
    "'Noto Sans', 'Open Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
};

const menuItemDisabledStyles: React.CSSProperties = {
  ...menuItemStyles,
  color: "#6a6a80",
  cursor: "not-allowed",
};

const subPanelStyles: React.CSSProperties = {
  paddingLeft: "12px",
};

type AnimationPhase =
  | "mounting"
  | "flying-in"
  | "selected"
  | "flying-out"
  | "swiping";

export default function SelectedPostOverlay({
  posts,
  selectedIndex,
  setSelectedIndex,
  onClose,
  onNavigateToPost,
  getOriginRectForIndex,
  currentUserId,
  isModerator = false,
}: SelectedPostOverlayProps) {
  const reduceMotion = useReducedMotion();
  const router = useRouter();
  const controls = useAnimationControls();
  const outgoingControls = useAnimationControls();
  const incomingControls = useAnimationControls();
  const backdropControls = useAnimationControls();
  const headerControls = useAnimationControls();
  const metaAreaControls = useAnimationControls();
  const [portalEl, setPortalEl] = useState<HTMLElement | null>(null);
  const [phase, setPhase] = useState<AnimationPhase>("mounting");
  const [hasPlayerBar, setHasPlayerBar] = useState(false);
  const [pressing, setPressing] = useState(false);
  const [likeBurstKey, setLikeBurstKey] = useState(0);

  // Reset like burst after 3 seconds
  useEffect(() => {
    if (likeBurstKey === 0) return;
    const timer = setTimeout(() => {
      setLikeBurstKey(0);
    }, 3000);
    return () => clearTimeout(timer);
  }, [likeBurstKey]);

  const [targetRect, setTargetRect] = useState(() =>
    computeSelectedTargetRect(),
  );
  const [headerPosition, setHeaderPosition] = useState(() =>
    computePostHeaderPosition(),
  );
  const [metaAreaPosition, setMetaAreaPosition] = useState(() =>
    computeMetaAreaPosition(),
  );
  const [headerContentKey, setHeaderContentKey] = useState(0);
  const [metaContentKey, setMetaContentKey] = useState(0);
  const [showCommentsOverlay, setShowCommentsOverlay] = useState(false);
  const [showReactionUsersOverlay, setShowReactionUsersOverlay] =
    useState(false);
  const [showImpressionUsersOverlay, setShowImpressionUsersOverlay] =
    useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [activeSubMenu, setActiveSubMenu] = useState<string | null>(null);
  const [showFormatSubPanel, setShowFormatSubPanel] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const moreMenuPlacement = useAnchoredMenu(
    showMoreMenu,
    moreButtonRef,
    moreMenuRef,
  );
  const subPanelCloseTimeoutRef = useRef<number | null>(null);

  const openSubMenu = useCallback((menu: string) => {
    if (subPanelCloseTimeoutRef.current) {
      window.clearTimeout(subPanelCloseTimeoutRef.current);
      subPanelCloseTimeoutRef.current = null;
    }
    setActiveSubMenu(menu);
    if (menu !== "download") setShowFormatSubPanel(false);
  }, []);

  const closeSubMenuDelayed = useCallback((delay: number = 300) => {
    if (subPanelCloseTimeoutRef.current) {
      window.clearTimeout(subPanelCloseTimeoutRef.current);
    }
    subPanelCloseTimeoutRef.current = window.setTimeout(() => {
      setActiveSubMenu(null);
      setShowFormatSubPanel(false);
      subPanelCloseTimeoutRef.current = null;
    }, delay);
  }, []);

  // Closes only the format sub-panel; leaves the parent Download submenu
  // open so the cursor can continue down to "Native format".
  const closeFormatSubPanelDelayed = useCallback((delay: number = 300) => {
    if (subPanelCloseTimeoutRef.current) {
      window.clearTimeout(subPanelCloseTimeoutRef.current);
    }
    subPanelCloseTimeoutRef.current = window.setTimeout(() => {
      setShowFormatSubPanel(false);
      subPanelCloseTimeoutRef.current = null;
    }, delay);
  }, []);

  const openFormatSub = useCallback(() => {
    if (subPanelCloseTimeoutRef.current) {
      window.clearTimeout(subPanelCloseTimeoutRef.current);
      subPanelCloseTimeoutRef.current = null;
    }
    setShowFormatSubPanel(true);
  }, []);

  // Helper to immediately close all submenus (for when parent closes)
  const closeSubPanelImmediate = useCallback(() => {
    if (subPanelCloseTimeoutRef.current) {
      window.clearTimeout(subPanelCloseTimeoutRef.current);
      subPanelCloseTimeoutRef.current = null;
    }
    setActiveSubMenu(null);
    setShowFormatSubPanel(false);
  }, []);

  // Widget data (reactions + comments)
  const [widgetData, setWidgetData] = useState<WidgetData | null>(null);
  const [loadingWidget, setLoadingWidget] = useState(false);
  const widgetCacheRef = useRef<Map<number, WidgetData>>(new Map());

  // Track which posts have been viewed in this SPO session (to avoid duplicate view calls)
  const viewedPostsRef = useRef<Set<number>>(new Set());

  // Store the initial origin rect SYNCHRONOUSLY on first render to avoid timing issues
  // Using a ref to capture it immediately, then a state for re-renders
  const initialOriginRectRef = useRef<Rect | null>(null);
  if (initialOriginRectRef.current === null) {
    initialOriginRectRef.current = getOriginRectForIndex(selectedIndex);
  }
  const [initialOriginRect] = useState<Rect | null>(
    () => initialOriginRectRef.current,
  );

  // Track outgoing artwork during swipe transitions
  const [outgoingPost, setOutgoingPost] = useState<{
    post: SelectedPostOverlayPost;
    rect: Rect;
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
  } | null>(null);

  // Track incoming artwork during swipe transitions (separate from main to avoid React re-render issues)
  const [incomingPost, setIncomingPost] = useState<{
    post: SelectedPostOverlayPost;
    rect: Rect;
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
  } | null>(null);

  const pressTimerRef = useRef<number | null>(null);
  const pressStartRef = useRef<{ x: number; y: number; time: number } | null>(
    null,
  );
  const reactionInFlightRef = useRef(false);

  const dismissToOriginAndCloseRef = useRef<() => Promise<void>>(() =>
    Promise.resolve(),
  );

  const post = posts[selectedIndex];

  // Get current origin rect fresh from DOM (can change when scrolling/resizing)
  const getCurrentOriginRect = useCallback(
    () => getOriginRectForIndex(selectedIndex),
    [getOriginRectForIndex, selectedIndex],
  );

  const clearPressTimer = useCallback(() => {
    if (pressTimerRef.current) window.clearTimeout(pressTimerRef.current);
    pressTimerRef.current = null;
    pressStartRef.current = null;
    setPressing(false);
  }, []);

  // Cleanup subpanel close timeout on unmount
  useEffect(() => {
    return () => {
      if (subPanelCloseTimeoutRef.current) {
        window.clearTimeout(subPanelCloseTimeoutRef.current);
      }
    };
  }, []);

  // Create portal root
  useEffect(() => {
    if (typeof document === "undefined") return;
    const el = document.createElement("div");
    el.setAttribute("data-selected-post-overlay", "true");
    document.body.appendChild(el);
    setPortalEl(el);

    return () => {
      el.remove();
    };
  }, []);

  // The selection overlay should NOT darken the PlayerBar. We enforce this by
  // cutting the backdrop short by PLAYER_BAR_HEIGHT when the PlayerBar exists.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const check = () =>
      setHasPlayerBar(!!document.querySelector(".player-bar"));
    check();
    const obs = new MutationObserver(check);
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, []);

  // Keep target position aligned to the visual viewport (browser bar show/hide)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const vv = window.visualViewport;
    const handler = () => {
      const next = computeSelectedTargetRect();
      const nextHeaderPos = computePostHeaderPosition();
      const nextMetaPos = computeMetaAreaPosition();
      setTargetRect(next);
      setHeaderPosition(nextHeaderPos);
      setMetaAreaPosition(nextMetaPos);
      if (phase !== "selected") return;
      controls.start({
        x: next.x,
        y: next.y,
        width: next.width,
        height: next.height,
        transition: reduceMotion
          ? { duration: 0 }
          : { type: "spring", stiffness: 520, damping: 44 },
      });
      headerControls.start({ x: nextHeaderPos.x, y: nextHeaderPos.y });
      metaAreaControls.start({
        x: nextMetaPos.x,
        y: nextMetaPos.y,
        transition: reduceMotion
          ? { duration: 0 }
          : { type: "spring", stiffness: 520, damping: 44 },
      });
    };

    handler();

    if (vv) {
      vv.addEventListener("resize", handler);
      vv.addEventListener("scroll", handler);
      return () => {
        vv.removeEventListener("resize", handler);
        vv.removeEventListener("scroll", handler);
      };
    }

    window.addEventListener("resize", handler);
    return () => window.removeEventListener("resize", handler);
  }, [controls, headerControls, metaAreaControls, phase, reduceMotion, hasPlayerBar]);

  // Fetch widget data (reactions + comments)
  useEffect(() => {
    const postId = post?.id;
    if (!postId) return;
    let cancelled = false;
    (async () => {
      try {
        const cached = widgetCacheRef.current.get(postId);
        if (cached) {
          setWidgetData(cached);
          return;
        }

        setLoadingWidget(true);
        const data = await fetchWidgetData(postId);
        if (cancelled) return;
        if (data) {
          widgetCacheRef.current.set(postId, data);
          setWidgetData(data);
        }
      } catch {
        // ignore
      } finally {
        if (!cancelled) setLoadingWidget(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [post?.id]);

  // Register intentional view with debounce
  useEffect(() => {
    const postId = post?.id;
    if (!postId) return;

    // Skip if already viewed in this SPO session
    if (viewedPostsRef.current.has(postId)) return;

    // Skip self-views
    const ownerSqid = post?.owner?.public_sqid;
    if (currentUserId && ownerSqid && currentUserId === ownerSqid) return;

    // Debounce: only register if displayed for 500 ms (was 2 s until 2026-11-08; see docs/artwork-views/DECISIONS.md D2)
    const timer = setTimeout(async () => {
      viewedPostsRef.current.add(postId);
      const url = `/api/post/${postId}/view`;
      const hasToken = !!getAccessToken();
      try {
        const res = hasToken
          ? await authenticatedFetch(url, { method: "POST" })
          : await fetch(url, { method: "POST", credentials: "include" });
        // 201 = the server counted a View; 204 = accepted but not counted
        // (per-day dedup / self-view). Only increment when it counted.
        if (res.status === 201) {
          setWidgetData((prev) =>
            prev ? { ...prev, views_count: prev.views_count + 1 } : prev,
          );
          // Also update the cache so swiping away and back shows the updated count
          const cached = widgetCacheRef.current.get(postId);
          if (cached) {
            widgetCacheRef.current.set(postId, {
              ...cached,
              views_count: cached.views_count + 1,
            });
          }
        }
      } catch {
        // Ignore fetch errors - view registration is best-effort
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [post?.id, post?.owner?.public_sqid, currentUserId]);

  // Animate in: wait for portal, then animate from grid position to center
  useEffect(() => {
    if (!portalEl || !post || phase !== "mounting") return;

    // Use a small delay to ensure the initial position is rendered
    const timer = requestAnimationFrame(() => {
      setPhase("flying-in");

      // Fade backdrop in concurrently with fly-in
      void backdropControls.start({
        opacity: 1,
        transition: reduceMotion
          ? { duration: 0 }
          : { duration: 0.38, ease: [0.22, 1, 0.36, 1] },
      });

      // Animate header sliding in from top
      const headerPos = computePostHeaderPosition();
      headerControls.set({
        x: headerPos.x,
        y: headerPos.y - POST_HEADER_HEIGHT,
        opacity: 0,
      });
      void headerControls.start({
        x: headerPos.x,
        y: headerPos.y,
        opacity: 1,
        transition: reduceMotion
          ? { duration: 0 }
          : { duration: 0.3, ease: [0.42, 0, 0.58, 1] },
      });

      // Animate meta area fading in
      const metaPos = computeMetaAreaPosition();
      metaAreaControls.set({
        x: metaPos.x,
        y: metaPos.y,
        opacity: 0,
      });
      void metaAreaControls.start({
        x: metaPos.x,
        y: metaPos.y,
        opacity: 1,
        transition: reduceMotion
          ? { duration: 0 }
          : { duration: 0.3, ease: [0.22, 1, 0.36, 1] },
      });

      const origin = initialOriginRect;
      if (!origin) {
        // Fallback: appear directly in selected position
        controls.set({
          x: targetRect.x,
          y: targetRect.y,
          width: targetRect.width,
          height: targetRect.height,
          scale: 1,
        });
        setPhase("selected");
        return;
      }

      // Explicitly set starting position at the origin (grid card position)
      // This ensures the animation starts from exactly where the card is
      controls.set({
        x: origin.left,
        y: origin.top,
        width: origin.width,
        height: origin.height,
        scale: 1,
      });

      // Animate from origin to target
      controls
        .start({
          x: targetRect.x,
          y: targetRect.y,
          width: targetRect.width,
          height: targetRect.height,
          transition: reduceMotion
            ? { duration: 0 }
            : { type: "spring", stiffness: 400, damping: 35, mass: 0.8 },
        })
        .then(() => setPhase("selected"));
    });

    return () => cancelAnimationFrame(timer);
  }, [
    backdropControls,
    controls,
    headerControls,
    metaAreaControls,
    portalEl,
    post,
    phase,
    initialOriginRect,
    reduceMotion,
    targetRect,
  ]);

  const handleReactionClick = useCallback(
    async (emoji: string) => {
      if (!post || reactionInFlightRef.current) return;
      reactionInFlightRef.current = true;
      try {
        const isActive = widgetData?.reactions.mine.includes(emoji) || false;
        const next = !isActive;

        // Optimistic update
        if (widgetData) {
          const newMine = next
            ? [...widgetData.reactions.mine, emoji]
            : widgetData.reactions.mine.filter((e) => e !== emoji);
          const newTotals = { ...widgetData.reactions.totals };
          newTotals[emoji] = Math.max(
            0,
            (newTotals[emoji] || 0) + (next ? 1 : -1),
          );

          const updated: WidgetData = {
            ...widgetData,
            reactions: {
              ...widgetData.reactions,
              mine: newMine,
              totals: newTotals,
            },
          };
          setWidgetData(updated);
          widgetCacheRef.current.set(post.id, updated);
        }

        await toggleReaction(post.id, emoji, next);

        // Re-fetch to sync
        const data = await fetchWidgetData(post.id);
        if (data) {
          setWidgetData(data);
          widgetCacheRef.current.set(post.id, data);
        }
      } catch (err) {
        console.error("Failed to toggle reaction:", err);
        // Revert on error
        const data = await fetchWidgetData(post.id);
        if (data) {
          setWidgetData(data);
          widgetCacheRef.current.set(post.id, data);
        }
      } finally {
        reactionInFlightRef.current = false;
      }
    },
    [post, widgetData],
  );

  // --- .mkpx layers file (docs/mkpx-upload/) ---
  // All mkpx UI is gated on the server's config advertisement; attach/detach
  // results are tracked in a per-post override map because the posts array
  // belongs to the parent grid.
  const [mkpxEnabled, setMkpxEnabled] = useState(false);
  const [mkpxOverrides, setMkpxOverrides] = useState<Record<number, boolean>>(
    {},
  );
  const mkpxFileInputRef = useRef<HTMLInputElement | null>(null);

  // UGC-safety: report affordance, gated on the moderation config key.
  const [moderationEnabled, setModerationEnabled] = useState(false);
  const [showReportDialog, setShowReportDialog] = useState(false);
  const [showAvatarDialog, setShowAvatarDialog] = useState(false);
  const [showBannerDialog, setShowBannerDialog] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getModerationConfig().then((cfg) => {
      if (!cancelled) setModerationEnabled(!!cfg);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    getMkpxConfig().then((cfg) => {
      if (!cancelled) setMkpxEnabled(!!cfg);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const postHasMkpx = post
    ? (mkpxOverrides[post.id] ?? !!post.has_mkpx)
    : false;
  const isPostOwner =
    !!post &&
    !!currentUserId &&
    post.owner_id != null &&
    String(post.owner_id) === String(currentUserId);

  const handleDownloadMkpx = useCallback(async () => {
    if (!post) return;
    setShowMoreMenu(false);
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
  }, [post]);

  const handleAttachMkpxClick = useCallback(() => {
    mkpxFileInputRef.current?.click();
  }, []);

  const handleMkpxFileSelected = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = ""; // allow re-selecting the same file later
      if (!file || !post) return;
      setShowMoreMenu(false);
      try {
        await attachMkpx(post.id, file);
        setMkpxOverrides((prev) => ({ ...prev, [post.id]: true }));
      } catch (err) {
        console.error("Layers file attach failed:", err);
        alert("Could not attach the layers file. Please try again.");
      }
    },
    [post],
  );

  const handleDetachMkpx = useCallback(async () => {
    if (!post) return;
    setShowMoreMenu(false);
    if (!window.confirm("Remove the layers (.mkpx) file from this post?"))
      return;
    try {
      await detachMkpx(post.id);
      setMkpxOverrides((prev) => ({ ...prev, [post.id]: false }));
    } catch (err) {
      console.error("Layers file removal failed:", err);
      alert("Could not remove the layers file. Please try again.");
    }
  }, [post]);

  const handleDownloadNative = useCallback(async () => {
    if (!post) return;
    setShowMoreMenu(false);
    try {
      const resp = await fetch(`/api/d/${post.public_sqid}`);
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
  }, [post]);

  const handleDownloadUpscaled = useCallback(async () => {
    if (!post) return;
    setShowMoreMenu(false);
    try {
      const resp = await fetch(`/api/d/${post.public_sqid}/upscaled`);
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
  }, [post]);

  const handleDownloadFormat = useCallback(
    async (format: string) => {
      if (!post) return;
      setShowMoreMenu(false);
      setShowFormatSubPanel(false);
      try {
        const resp = await fetch(`/api/d/${post.public_sqid}.${format}`);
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
    },
    [post],
  );

  const handleShareUpscaled = useCallback(async () => {
    if (!post) return;
    setShowMoreMenu(false);
    try {
      const resp = await fetch(`/api/d/${post.public_sqid}/upscaled`);
      if (!resp.ok) throw new Error("Fetch failed");
      const blob = await resp.blob();
      const file = new File(
        [blob],
        `${post.title || post.public_sqid}_upscaled.webp`,
        { type: "image/webp" },
      );

      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: post.title,
        });
      } else {
        // Fallback: copy post URL to clipboard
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
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        console.error("Share failed:", err);
      }
    }
  }, [post]);

  const handleShareNative = useCallback(async () => {
    if (!post) return;
    setShowMoreMenu(false);
    try {
      const resp = await fetch(`/api/d/${post.public_sqid}`);
      if (!resp.ok) throw new Error("Fetch failed");
      const blob = await resp.blob();
      const nativeFile2 =
        post.files?.find((f) => f.is_native) || post.files?.[0];
      const ext = nativeFile2?.format || "png";
      const mimeType =
        ext === "webp"
          ? "image/webp"
          : ext === "gif"
            ? "image/gif"
            : "image/png";
      const file = new File(
        [blob],
        `${post.title || post.public_sqid}.${ext}`,
        { type: mimeType },
      );

      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: post.title,
        });
      } else {
        // Fallback: copy post URL to clipboard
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
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        console.error("Share failed:", err);
      }
    }
  }, [post]);

  const dismissToOriginAndClose = useCallback(async () => {
    // Get fresh origin rect from DOM to ensure precision after any scroll/resize
    const origin = getCurrentOriginRect() ?? initialOriginRect;
    if (!origin) {
      // Still fade the backdrop out to avoid a hard cut
      const headerPos = computePostHeaderPosition();
      await Promise.all([
        backdropControls.start({
          opacity: 0,
          transition: reduceMotion
            ? { duration: 0 }
            : { duration: 0.32, ease: [0.4, 0, 1, 1] },
        }),
        headerControls.start({
          y: headerPos.y - POST_HEADER_HEIGHT,
          opacity: 0,
          transition: reduceMotion
            ? { duration: 0 }
            : { duration: 0.3, ease: [0.42, 0, 0.58, 1] },
        }),
        metaAreaControls.start({
          opacity: 0,
          transition: reduceMotion
            ? { duration: 0 }
            : { duration: 0.32, ease: [0.4, 0, 1, 1] },
        }),
      ]);
      onClose();
      return;
    }
    setPhase("flying-out");
    clearPressTimer();
    const headerPos = computePostHeaderPosition();
    const flyBack = controls.start({
      x: origin.left,
      y: origin.top,
      width: origin.width,
      height: origin.height,
      transition: reduceMotion
        ? { duration: 0 }
        : { type: "spring", stiffness: 500, damping: 40, mass: 0.8 },
    });
    const fadeOut = backdropControls.start({
      opacity: 0,
      transition: reduceMotion
        ? { duration: 0 }
        : { duration: 0.32, ease: [0.4, 0, 1, 1] },
    });
    const headerFadeOut = headerControls.start({
      y: headerPos.y - POST_HEADER_HEIGHT,
      opacity: 0,
      transition: reduceMotion
        ? { duration: 0 }
        : { duration: 0.3, ease: [0.42, 0, 0.58, 1] },
    });
    const metaFadeOut = metaAreaControls.start({
      opacity: 0,
      transition: reduceMotion
        ? { duration: 0 }
        : { duration: 0.32, ease: [0.4, 0, 1, 1] },
    });
    await Promise.all([flyBack, fadeOut, headerFadeOut, metaFadeOut]);
    onClose();
  }, [
    backdropControls,
    clearPressTimer,
    controls,
    headerControls,
    metaAreaControls,
    getCurrentOriginRect,
    initialOriginRect,
    onClose,
    reduceMotion,
  ]);

  // Keep ref updated with latest dismissToOriginAndClose
  useEffect(() => {
    dismissToOriginAndCloseRef.current = dismissToOriginAndClose;
  }, [dismissToOriginAndClose]);

  const snapBackToTarget = useCallback(async () => {
    setPhase("flying-in");
    clearPressTimer();
    await controls.start({
      x: targetRect.x,
      y: targetRect.y,
      width: targetRect.width,
      height: targetRect.height,
      scale: 1,
      transition: reduceMotion
        ? { duration: 0 }
        : { type: "spring", stiffness: 650, damping: 48, mass: 0.7 },
    });
    setPhase("selected");
  }, [clearPressTimer, controls, reduceMotion, targetRect]);

  const bounceX = useCallback(
    async (dir: "left" | "right") => {
      setPhase("swiping");
      clearPressTimer();
      const dx = dir === "left" ? -24 : 24;
      await controls.start({
        x: targetRect.x + dx,
        transition: reduceMotion
          ? { duration: 0 }
          : { type: "spring", stiffness: 700, damping: 24, mass: 0.35 },
      });
      await controls.start({
        x: targetRect.x,
        transition: reduceMotion
          ? { duration: 0 }
          : { type: "spring", stiffness: 650, damping: 36, mass: 0.45 },
      });
      setPhase("selected");
    },
    [clearPressTimer, controls, reduceMotion, targetRect.x],
  );

  const swipeToIndex = useCallback(
    async (nextIndex: number) => {
      if (nextIndex < 0 || nextIndex >= posts.length) return;
      // Get fresh origin rects from DOM
      const outRect = getCurrentOriginRect() ?? initialOriginRect;
      const inRect = getOriginRectForIndex(nextIndex);
      if (!outRect || !inRect) {
        // Fallback: just swap and snap
        setSelectedIndex(nextIndex);
        await snapBackToTarget();
        return;
      }

      setPhase("swiping");
      clearPressTimer();

      // Capture both posts for the transition
      const currentPost = posts[selectedIndex];
      const nextPost = posts[nextIndex];

      // Set up the OUTGOING element at center (where it currently is)
      setOutgoingPost({
        post: currentPost,
        rect: outRect,
        startX: targetRect.x,
        startY: targetRect.y,
        startWidth: targetRect.width,
        startHeight: targetRect.height,
      });
      outgoingControls.set({
        x: targetRect.x,
        y: targetRect.y,
        width: targetRect.width,
        height: targetRect.height,
        scale: 1,
        opacity: 1,
      });

      // Set up the INCOMING element at its grid card position
      setIncomingPost({
        post: nextPost,
        rect: inRect,
        startX: inRect.left,
        startY: inRect.top,
        startWidth: inRect.width,
        startHeight: inRect.height,
      });
      incomingControls.set({
        x: inRect.left,
        y: inRect.top,
        width: inRect.width,
        height: inRect.height,
        scale: 1,
        opacity: 1,
      });

      // Run BOTH animations simultaneously:
      // - Outgoing flies from center back to its grid position
      // - Incoming flies from its grid position to center
      await Promise.all([
        outgoingControls.start({
          x: outRect.left,
          y: outRect.top,
          width: outRect.width,
          height: outRect.height,
          transition: reduceMotion
            ? { duration: 0 }
            : { type: "spring", stiffness: 450, damping: 38, mass: 0.7 },
        }),
        incomingControls.start({
          x: targetRect.x,
          y: targetRect.y,
          width: targetRect.width,
          height: targetRect.height,
          transition: reduceMotion
            ? { duration: 0 }
            : { type: "spring", stiffness: 450, damping: 38, mass: 0.7 },
        }),
      ]);

      // Animation complete - now update state and position main element at center
      setSelectedIndex(nextIndex);
      controls.set({
        x: targetRect.x,
        y: targetRect.y,
        width: targetRect.width,
        height: targetRect.height,
        scale: 1,
      });

      // Trigger content crossfade by updating keys
      setHeaderContentKey((k) => k + 1);
      setMetaContentKey((k) => k + 1);

      // Clear transition elements
      setOutgoingPost(null);
      setIncomingPost(null);
      setPhase("selected");
    },
    [
      clearPressTimer,
      controls,
      outgoingControls,
      incomingControls,
      getCurrentOriginRect,
      getOriginRectForIndex,
      initialOriginRect,
      posts,
      selectedIndex,
      reduceMotion,
      setSelectedIndex,
      snapBackToTarget,
      targetRect,
    ],
  );

  // ESC to close, arrow keys to navigate
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showMoreMenu) {
          setShowMoreMenu(false);
          closeSubPanelImmediate();
        } else if (!showCommentsOverlay &&
          !showReactionUsersOverlay &&
          !showImpressionUsersOverlay
        ) {
          void dismissToOriginAndClose();
        }
      }

      // Arrow key navigation (only when interactive and no overlays open)
      if (
        phase === "selected" &&
        !showMoreMenu &&
        !showCommentsOverlay &&
        !showReactionUsersOverlay &&
        !showImpressionUsersOverlay
      ) {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          if (selectedIndex < posts.length - 1) {
            void swipeToIndex(selectedIndex + 1);
          } else {
            void bounceX("left");
          }
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          if (selectedIndex > 0) {
            void swipeToIndex(selectedIndex - 1);
          } else {
            void bounceX("right");
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    closeSubPanelImmediate,
    dismissToOriginAndClose,
    showCommentsOverlay,
    showReactionUsersOverlay,
    showImpressionUsersOverlay,
    showMoreMenu,
    phase,
    selectedIndex,
    posts.length,
    swipeToIndex,
    bounceX,
  ]);

  // Close menu when clicking outside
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
        setShowMoreMenu(false);
        closeSubPanelImmediate();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [closeSubPanelImmediate, showMoreMenu]);

  if (!portalEl || !post) return null;

  // Compute initial position for the motion.div
  const origin = initialOriginRect;
  const initialX = origin?.left ?? targetRect.x;
  const initialY = origin?.top ?? targetRect.y;
  const initialW = origin?.width ?? targetRect.width;
  const initialH = origin?.height ?? targetRect.height;

  const isInteractive = phase === "selected";
  const totalReactions = widgetData
    ? Object.values(widgetData.reactions.totals).reduce(
        (sum, count) => sum + count,
        0,
      )
    : 0;
  const totalComments = widgetData?.comments.length || 0;

  return createPortal(
    <div
      style={{ ...overlayStyles, bottom: hasPlayerBar ? PLAYER_BAR_HEIGHT : 0 }}
      role="dialog"
      aria-modal="true"
    >
      <motion.div
        style={{
          ...backdropStyles,
          bottom: hasPlayerBar ? PLAYER_BAR_HEIGHT : 0,
        }}
        initial={{ opacity: 0 }}
        animate={backdropControls}
        onMouseDown={(e) => {
          if (!isInteractive) return;
          e.preventDefault();
          void dismissToOriginAndClose();
        }}
        onTouchStart={(e) => {
          if (!isInteractive) return;
          e.preventDefault();
          void dismissToOriginAndClose();
        }}
      />

      {/* Post Header */}
      <motion.div
        aria-label="post-header"
        role="banner"
        style={{
          position: "fixed",
          left: 0,
          top: 0,
          width: targetRect.width,
          height: POST_HEADER_HEIGHT,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          padding: targetRect.x > 0 ? 0 : "0 12px",
          zIndex: 20001,
          pointerEvents: "auto",
        }}
        initial={{
          x: headerPosition.x,
          y: headerPosition.y - POST_HEADER_HEIGHT,
          opacity: 0,
        }}
        animate={headerControls}
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={headerContentKey}
            style={{ ...postHeaderLeftStyles, pointerEvents: "auto" }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.2 }}
          >
            {post.owner?.public_sqid ? (
              <div
                role="button"
                tabIndex={0}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  minWidth: 0,
                  cursor: "pointer",
                  pointerEvents: "auto",
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  if (post.owner?.public_sqid) {
                    router.push(`/u/${post.owner.public_sqid}`);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.stopPropagation();
                    e.preventDefault();
                    if (post.owner?.public_sqid) {
                      router.push(`/u/${post.owner.public_sqid}`);
                    }
                  }
                }}
              >
                {post.owner?.avatar_url ? (
                  <img
                    src={
                      post.owner.avatar_url.startsWith("http")
                        ? post.owner.avatar_url
                        : `${typeof window !== "undefined" ? process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin : ""}${post.owner.avatar_url}`
                    }
                    alt={post.owner.handle || "Author"}
                    style={postAuthorAvatarStyles}
                  />
                ) : (
                  <div
                    style={{
                      ...postAuthorAvatarStyles,
                      background: "#1a1a24",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      style={{ color: "#6a6a80" }}
                    >
                      <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
                    </svg>
                  </div>
                )}
                {post.owner?.handle && (
                  <span style={postAuthorHandleStyles}>
                    {post.owner.handle}
                  </span>
                )}
              </div>
            ) : (
              <>
                {post.owner?.avatar_url ? (
                  <img
                    src={
                      post.owner.avatar_url.startsWith("http")
                        ? post.owner.avatar_url
                        : `${typeof window !== "undefined" ? process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin : ""}${post.owner.avatar_url}`
                    }
                    alt={post.owner.handle || "Author"}
                    style={postAuthorAvatarStyles}
                  />
                ) : (
                  <div
                    style={{
                      ...postAuthorAvatarStyles,
                      background: "#1a1a24",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      style={{ color: "#6a6a80" }}
                    >
                      <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
                    </svg>
                  </div>
                )}
                {post.owner?.handle && (
                  <span style={postAuthorHandleStyles}>
                    {post.owner.handle}
                  </span>
                )}
              </>
            )}
          </motion.div>
        </AnimatePresence>
        <AnimatePresence mode="wait">
          <motion.div
            key={headerContentKey}
            style={postHeaderRightStyles}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.2 }}
          >
            {!loadingWidget && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: reduceMotion ? 0 : 0.2 }}
                style={{ display: "flex", alignItems: "center", gap: "9px" }}
              >
                <div
                  style={{ ...postReactionCountStyles, cursor: "pointer" }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowReactionUsersOverlay(true);
                  }}
                >
                  <IconBolt size={16} />
                  <span>{totalReactions}</span>
                </div>
                <div
                  style={{ ...postCommentCountStyles, cursor: "pointer" }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowCommentsOverlay(true);
                  }}
                >
                  <IconBubble size={16} />
                  <span>{totalComments}</span>
                </div>
                <div style={postViewCountStyles} title="Views">
                  <IconEye size={16} />
                  <span>{widgetData?.views_count ?? 0}</span>
                </div>
                <div
                  style={{ ...postViewCountStyles, cursor: "pointer" }}
                  title="See where this was displayed"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowImpressionUsersOverlay(true);
                  }}
                >
                  <IconTv size={16} />
                  <span>{widgetData?.impressions_count ?? 0}</span>
                </div>
                <button
                  ref={moreButtonRef}
                  style={moreButtonStyles}
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowMoreMenu(!showMoreMenu);
                  }}
                  aria-label="More options"
                >
                  <IconMoreVertical />
                </button>
              </motion.div>
            )}
          </motion.div>
        </AnimatePresence>
      </motion.div>

      {/* More Menu Overlay */}
      {showMoreMenu && (
        <div
          style={moreMenuOverlayStyles}
          onClick={(e) => {
            e.stopPropagation();
            setShowMoreMenu(false);
            closeSubPanelImmediate();
          }}
        >
          <div
            ref={moreMenuRef}
            style={{
              ...moreMenuStyles,
              ...moreMenuPlacement,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Use as profile photo (docs/avatar-from-post/) — any signed-in viewer */}
            {currentUserId ? (
              <button
                style={menuItemStyles}
                onClick={() => {
                  setShowMoreMenu(false);
                  closeSubPanelImmediate();
                  setShowAvatarDialog(true);
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = "rgba(255,255,255,0.08)")
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = "transparent")
                }
              >
                Use as profile photo
              </button>
            ) : (
              <button style={menuItemDisabledStyles} disabled>
                Use as profile photo
              </button>
            )}
            {/* Use as profile banner (docs/profile-banner/) — any signed-in viewer */}
            {currentUserId ? (
              <button
                style={menuItemStyles}
                onClick={() => {
                  setShowMoreMenu(false);
                  closeSubPanelImmediate();
                  setShowBannerDialog(true);
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = "rgba(255,255,255,0.08)")
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = "transparent")
                }
              >
                Use as profile banner
              </button>
            ) : (
              <button style={menuItemDisabledStyles} disabled>
                Use as profile banner
              </button>
            )}
            <div
              style={{
                height: 1,
                background: "rgba(255,255,255,0.1)",
                margin: "4px 0",
              }}
            />

            {/* Share submenu */}
            <div
              onMouseEnter={() => openSubMenu("share")}
              onMouseLeave={() => closeSubMenuDelayed()}
            >
              <button
                style={{
                  ...menuItemStyles,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  activeSubMenu === "share"
                    ? setActiveSubMenu(null)
                    : openSubMenu("share");
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = "rgba(255,255,255,0.08)")
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = "transparent")
                }
              >
                <span>Share</span>
                <span style={{ marginLeft: "8px" }}>
                  {activeSubMenu === "share" ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                </span>
              </button>
              {activeSubMenu === "share" && (
                <div style={subPanelStyles}>
                  <button
                    style={menuItemStyles}
                    onClick={handleShareUpscaled}
                    onMouseEnter={(e) =>
                      (e.currentTarget.style.background =
                        "rgba(255,255,255,0.08)")
                    }
                    onMouseLeave={(e) =>
                      (e.currentTarget.style.background = "transparent")
                    }
                  >
                    Upscaled
                  </button>
                  <button
                    style={menuItemStyles}
                    onClick={handleShareNative}
                    onMouseEnter={(e) =>
                      (e.currentTarget.style.background =
                        "rgba(255,255,255,0.08)")
                    }
                    onMouseLeave={(e) =>
                      (e.currentTarget.style.background = "transparent")
                    }
                  >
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
                style={{
                  ...menuItemStyles,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  activeSubMenu === "download"
                    ? setActiveSubMenu(null)
                    : openSubMenu("download");
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = "rgba(255,255,255,0.08)")
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = "transparent")
                }
              >
                <span>Download</span>
                <span style={{ marginLeft: "8px" }}>
                  {activeSubMenu === "download" ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                </span>
              </button>
              {activeSubMenu === "download" && (
                <div style={subPanelStyles}>
                  <button
                    style={menuItemStyles}
                    onClick={handleDownloadUpscaled}
                    onMouseEnter={(e) =>
                      (e.currentTarget.style.background =
                        "rgba(255,255,255,0.08)")
                    }
                    onMouseLeave={(e) =>
                      (e.currentTarget.style.background = "transparent")
                    }
                  >
                    Upscaled
                  </button>
                  <button
                    style={menuItemStyles}
                    onClick={handleDownloadNative}
                    onMouseEnter={(e) =>
                      (e.currentTarget.style.background =
                        "rgba(255,255,255,0.08)")
                    }
                    onMouseLeave={(e) =>
                      (e.currentTarget.style.background = "transparent")
                    }
                  >
                    Native format
                  </button>
                  {/* Alternative format sub-sub-menu */}
                  <div
                    onMouseEnter={openFormatSub}
                    onMouseLeave={() => closeFormatSubPanelDelayed()}
                  >
                    <button
                      style={{
                        ...menuItemStyles,
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        showFormatSubPanel
                          ? setShowFormatSubPanel(false)
                          : openFormatSub();
                      }}
                      onMouseEnter={(e) =>
                        (e.currentTarget.style.background =
                          "rgba(255,255,255,0.08)")
                      }
                      onMouseLeave={(e) =>
                        (e.currentTarget.style.background = "transparent")
                      }
                    >
                      <span>Alternative format</span>
                      <span style={{ marginLeft: "8px" }}>
                        {showFormatSubPanel ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                      </span>
                    </button>
                    {showFormatSubPanel &&
                      (() => {
                        const alternativeFormats = (post.files || [])
                          .filter((f) => !f.is_native)
                          .map((f) => f.format);
                        return (
                          <div style={subPanelStyles}>
                            {alternativeFormats.length > 0 ? (
                              alternativeFormats.map((format) => (
                                <button
                                  key={format}
                                  style={menuItemStyles}
                                  onClick={() => handleDownloadFormat(format)}
                                  onMouseEnter={(e) =>
                                    (e.currentTarget.style.background =
                                      "rgba(255,255,255,0.08)")
                                  }
                                  onMouseLeave={(e) =>
                                    (e.currentTarget.style.background =
                                      "transparent")
                                  }
                                >
                                  {format.toUpperCase()}
                                </button>
                              ))
                            ) : (
                              <div
                                style={{
                                  ...menuItemStyles,
                                  color: "#6a6a80",
                                  cursor: "default",
                                }}
                              >
                                No alternatives
                              </div>
                            )}
                          </div>
                        );
                      })()}
                  </div>
                  {mkpxEnabled && postHasMkpx && !!currentUserId && (
                    <button
                      style={menuItemStyles}
                      onClick={handleDownloadMkpx}
                      onMouseEnter={(e) =>
                        (e.currentTarget.style.background =
                          "rgba(255,255,255,0.08)")
                      }
                      onMouseLeave={(e) =>
                        (e.currentTarget.style.background = "transparent")
                      }
                    >
                      Layers file (.mkpx)
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Owner-only: layers file management (docs/mkpx-upload/) */}
            {mkpxEnabled && isPostOwner && (
              <>
                <div
                  style={{
                    height: 1,
                    background: "rgba(255,255,255,0.1)",
                    margin: "4px 0",
                  }}
                />
                <button
                  style={menuItemStyles}
                  onClick={handleAttachMkpxClick}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.background =
                      "rgba(255,255,255,0.08)")
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.background = "transparent")
                  }
                >
                  {postHasMkpx ? "Replace layers file…" : "Attach layers file…"}
                </button>
                {postHasMkpx && (
                  <button
                    style={menuItemStyles}
                    onClick={handleDetachMkpx}
                    onMouseEnter={(e) =>
                      (e.currentTarget.style.background =
                        "rgba(255,255,255,0.08)")
                    }
                    onMouseLeave={(e) =>
                      (e.currentTarget.style.background = "transparent")
                    }
                  >
                    Remove layers file
                  </button>
                )}
              </>
            )}

            {/* Report (docs/ugc-safety/) — anyone but the post owner */}
            {moderationEnabled && !isPostOwner && (
              <>
                <div
                  style={{
                    height: 1,
                    background: "rgba(255,255,255,0.1)",
                    margin: "4px 0",
                  }}
                />
                <button
                  style={menuItemStyles}
                  onClick={() => {
                    setShowMoreMenu(false);
                    closeSubPanelImmediate();
                    setShowReportDialog(true);
                  }}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.background =
                      "rgba(255,255,255,0.08)")
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.background = "transparent")
                  }
                >
                  Report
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

      {post && (
        <UseAsAvatarDialog
          postSqid={post.public_sqid}
          artUrl={ensureCompatibleArtUrl(post.art_url, post.frame_count)}
          open={showAvatarDialog}
          onClose={() => setShowAvatarDialog(false)}
        />
      )}

      {post && (
        <BannerDialog
          open={showBannerDialog}
          onClose={() => setShowBannerDialog(false)}
          initial={{
            postSqid: post.public_sqid,
            artUrl: ensureCompatibleArtUrl(post.art_url, post.frame_count),
          }}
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

      {/* Outgoing artwork during swipe transition (flies back to grid) */}
      {outgoingPost && (
        <motion.div
          style={{
            ...artworkShellStyles,
            boxShadow: "0 18px 48px rgba(0,0,0,0.35)",
            pointerEvents: "none",
          }}
          initial={{
            x: outgoingPost.startX,
            y: outgoingPost.startY,
            width: outgoingPost.startWidth,
            height: outgoingPost.startHeight,
            scale: 1,
            opacity: 1,
          }}
          animate={outgoingControls}
        >
          <div style={artworkClipStyles}>
            <img
              src={ensureCompatibleArtUrl(
                outgoingPost.post.art_url,
                outgoingPost.post.frame_count,
              )}
              alt={outgoingPost.post.title}
              draggable={false}
              style={{
                ...artworkImageStyles,
                ...artworkShare(outgoingPost.post, targetRect.width),
              }}
            />
          </div>
        </motion.div>
      )}

      {/* Incoming artwork during swipe transition (flies from grid to center) */}
      {incomingPost && (
        <motion.div
          style={{
            ...artworkShellStyles,
            boxShadow: "0 18px 48px rgba(0,0,0,0.35)",
            pointerEvents: "none",
          }}
          initial={{
            x: incomingPost.startX,
            y: incomingPost.startY,
            width: incomingPost.startWidth,
            height: incomingPost.startHeight,
            scale: 1,
            opacity: 1,
          }}
          animate={incomingControls}
        >
          <div style={artworkClipStyles}>
            <img
              src={ensureCompatibleArtUrl(
                incomingPost.post.art_url,
                incomingPost.post.frame_count,
              )}
              alt={incomingPost.post.title}
              draggable={false}
              style={{
                ...artworkImageStyles,
                ...artworkShare(incomingPost.post, targetRect.width),
              }}
            />
          </div>
        </motion.div>
      )}

      {/* Main artwork (current selection) - hidden during swipe transitions */}
      <motion.div
        style={{
          ...artworkShellStyles,
          scale: pressing ? 0.985 : 1,
          boxShadow: "0 18px 48px rgba(0,0,0,0.35)",
          // Hide during swipe transitions when outgoing/incoming are visible
          opacity: outgoingPost || incomingPost ? 0 : 1,
          pointerEvents: outgoingPost || incomingPost ? "none" : "auto",
        }}
        initial={{
          x: initialX,
          y: initialY,
          width: initialW,
          height: initialH,
          scale: 1,
        }}
        animate={controls}
        drag={isInteractive}
        dragMomentum={false}
        dragElastic={0.12}
        onPointerDown={(e) => {
          if (!isInteractive) return;
          pressStartRef.current = {
            x: e.clientX,
            y: e.clientY,
            time: Date.now(),
          };
          setPressing(true);
          pressTimerRef.current = window.setTimeout(() => {
            pressTimerRef.current = null;
            setLikeBurstKey((k) => k + 1);
            if (navigator?.vibrate) navigator.vibrate(18);
            // Long press on artwork shows like animation
            void handleReactionClick("👍");
          }, 420);
        }}
        onPointerMove={(e) => {
          const start = pressStartRef.current;
          if (!start) return;
          const dx = e.clientX - start.x;
          const dy = e.clientY - start.y;
          if (Math.hypot(dx, dy) > 10) clearPressTimer();
        }}
        onPointerUp={() => {
          clearPressTimer();
        }}
        onPointerCancel={() => {
          clearPressTimer();
        }}
        onDragStart={() => {
          clearPressTimer();
        }}
        onDragEnd={async (_e, info) => {
          if (!isInteractive) return;
          // Capture press start time before clearing (clearPressTimer nulls it)
          const pressStart = pressStartRef.current;
          clearPressTimer();
          const dx = info.offset.x;
          const dy = info.offset.y;
          const vx = info.velocity.x;
          const vy = info.velocity.y;

          const absX = Math.abs(dx);
          const absY = Math.abs(dy);

          // Detect tap: minimal movement and short duration
          const duration = pressStart ? Date.now() - pressStart.time : Infinity;
          const isTap = absX < 10 && absY < 10 && duration < 300;
          if (isTap) {
            onNavigateToPost(selectedIndex);
            return;
          }

          const isHorizontal = absX > absY * 1.25 && absX > 70;
          const isUp = dy < -90 || (vy < -650 && dy < -35);
          const isDown = dy > 90 || (vy > 650 && dy > 35);

          if (isHorizontal) {
            if (dx < 0) {
              if (selectedIndex >= posts.length - 1) {
                await bounceX("left");
              } else {
                await swipeToIndex(selectedIndex + 1);
              }
              return;
            }
            if (selectedIndex <= 0) {
              await bounceX("right");
            } else {
              await swipeToIndex(selectedIndex - 1);
            }
            return;
          }

          if (isUp || isDown) {
            await dismissToOriginAndClose();
            return;
          }

          await snapBackToTarget();
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (!isInteractive) return;
          onNavigateToPost(selectedIndex);
        }}
      >
        <div style={artworkClipStyles}>
          <a
            href={`/p/${post.public_sqid}`}
            draggable={false}
            onClick={(e) => e.preventDefault()}
            style={{ display: "block", width: "100%", height: "100%" }}
          >
            <img
              src={ensureCompatibleArtUrl(post.art_url, post.frame_count)}
              alt={post.title}
              draggable={false}
              style={{
                ...artworkImageStyles,
                ...artworkShare(post, targetRect.width),
              }}
            />
          </a>

          {likeBurstKey > 0 && (
            <motion.div
              key={likeBurstKey}
              style={likeBurstStyles}
              initial={{ opacity: 0, scale: 0.6, y: 16 }}
              animate={{
                opacity: 1,
                scale: 1,
                y: 0,
                transition: reduceMotion
                  ? { duration: 0 }
                  : { type: "spring", stiffness: 640, damping: 32, mass: 0.35 },
              }}
              exit={{ opacity: 0 }}
            >
              👍
            </motion.div>
          )}
        </div>
      </motion.div>

      {/* Artwork Meta Area */}
      <motion.div
        style={{
          ...metaAreaStyles,
          width: targetRect.width,
          maxHeight: `calc(100dvh - ${targetRect.y + targetRect.height + (hasPlayerBar ? PLAYER_BAR_HEIGHT : 0)}px)`,
          padding: targetRect.x > 0 ? "14px 0" : "14px 12px",
        }}
        initial={{ x: metaAreaPosition.x, y: metaAreaPosition.y, opacity: 0 }}
        animate={metaAreaControls}
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={metaContentKey}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.2 }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
              <h2 style={titleRowStyles}>{post.title}</h2>
              <button
                type="button"
                style={openButtonStyles}
                aria-label="Open artwork"
                title="Open artwork"
                onClick={(e) => {
                  e.stopPropagation();
                  onNavigateToPost(selectedIndex);
                }}
              >
                <IconExpand />
              </button>
            </div>

            <div style={technicalInfoRowStyles}>
              {formatDateTime(post.created_at)}
              <span style={techSeparatorStyles}>&bull;</span>
              <span
                style={
                  post.frame_count > 256 ? { color: "#ff8080" } : undefined
                }
              >
                {post.frame_count}
              </span>
              &times;({post.width}&times;{post.height})
              {post.total_duration_ms != null && (
                <>
                  <span style={techSeparatorStyles}>&bull;</span>
                  {formatDurationSeconds(post.total_duration_ms)}
                </>
              )}
              {post.unique_colors != null && (
                <>
                  <span style={techSeparatorStyles}>&bull;</span>
                  {`≤ ${post.unique_colors} colors / frame`}
                </>
              )}
              <span style={techSeparatorStyles}>&bull;</span>
              {formatFileSizeCompact(
                post.files?.find((f) => f.is_native)?.file_bytes || 0,
              )}{" "}
              {(
                post.files?.find((f) => f.is_native)?.format || "png"
              ).toUpperCase()}
            </div>

            <div style={reactionsRowStyles}>
              {EMOJI_OPTIONS.map((emoji) => {
                const count = widgetData?.reactions.totals[emoji] || 0;
                const isActive =
                  widgetData?.reactions.mine.includes(emoji) || false;
                return (
                  <button
                    key={emoji}
                    type="button"
                    style={{
                      ...reactionButtonStyles,
                      ...(isActive
                        ? {
                            background: "rgba(0, 212, 255, 0.18)",
                            boxShadow: "inset 0 0 0 2px #00d4ff",
                          }
                        : {}),
                    }}
                    aria-label={`${isActive ? "Remove" : "Add"} ${emoji} reaction`}
                    aria-pressed={isActive}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleReactionClick(emoji);
                    }}
                    disabled={loadingWidget}
                  >
                    {emoji}
                    {count > 0 && (
                      <span style={reactionCountStyles}>{count}</span>
                    )}
                  </button>
                );
              })}
              <button
                type="button"
                style={reactionButtonStyles}
                aria-label="Comments"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowCommentsOverlay(true);
                }}
              >
                <IconBubble />
                {totalComments > 0 && (
                  <span style={reactionCountStyles}>{totalComments}</span>
                )}
              </button>
            </div>

            {post.description && (
              <div style={descriptionAreaStyles}>
                <MentionText source={descriptionMentionSource(post)} />
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </motion.div>

      {/* Beside the artwork, where there is room for them */}
      {targetRect.x >= 72 && (
        <>
          {selectedIndex > 0 && (
            <button
              type="button"
              className="mx-btn"
              style={{
                ...arrowStyles,
                left: targetRect.x - 68,
                top: targetRect.y + targetRect.height / 2 - 26,
              }}
              aria-label="Previous artwork"
              onClick={() => isInteractive && void swipeToIndex(selectedIndex - 1)}
            >
              <IconChevronLeft size={28} />
            </button>
          )}
          {selectedIndex < posts.length - 1 && (
            <button
              type="button"
              className="mx-btn"
              style={{
                ...arrowStyles,
                left: targetRect.x + targetRect.width + 16,
                top: targetRect.y + targetRect.height / 2 - 26,
              }}
              aria-label="Next artwork"
              onClick={() => isInteractive && void swipeToIndex(selectedIndex + 1)}
            >
              <IconChevronRight size={28} />
            </button>
          )}
          <button
            type="button"
            className="mx-btn"
            style={{ ...arrowStyles, right: 12, top: 8, width: 44, height: 44 }}
            aria-label="Close"
            onClick={() => isInteractive && void dismissToOriginAndClose()}
          >
            <IconX size={22} />
          </button>
        </>
      )}

      {/* Comments Overlay */}
      <SPOCommentsOverlay
        postId={post.id}
        isOpen={showCommentsOverlay}
        onClose={() => setShowCommentsOverlay(false)}
        currentUserId={currentUserId}
        isModerator={isModerator}
        initialComments={widgetData?.comments || []}
      />

      {/* Reaction Users Overlay */}
      <SPOReactionUsersOverlay
        postId={post.id}
        isOpen={showReactionUsersOverlay}
        onClose={() => setShowReactionUsersOverlay(false)}
      />

      {/* "Displayed on" overlay (opened by 📺) */}
      <SPOImpressionUsersOverlay
        postId={post.id}
        isOpen={showImpressionUsersOverlay}
        onClose={() => setShowImpressionUsersOverlay(false)}
      />
    </div>,
    portalEl,
  );
}
