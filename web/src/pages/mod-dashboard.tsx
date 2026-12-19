import { IconChart, IconChevronDown, IconEye, IconStar, IconTrash } from '../components/kit/icons';
import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/router";
import Link from "next/link";
import Layout from "../components/Layout";
import StatsPanel from "../components/StatsPanel";
import SiteMetricsPanel from "../components/SiteMetricsPanel";
import DownloadStatsPanel from "../components/DownloadStatsPanel";
import { authenticatedFetch, clearTokens } from "../lib/api";
import { reportReasonLabel } from "../lib/reportReasons";
import { ensureCompatibleArtUrl } from "../utils/imageCompat";

// A moderation tool must never make a failed action look like a success. These
// handlers reload the list after the request, so without an explicit ok-check a
// 403/409/429 silently reads as "done" (dangerous for permanent-delete/purge).
async function assertOk(response: Response, action: string): Promise<boolean> {
  if (response.ok) return true;
  let detail = "";
  try {
    const body = await response.json();
    detail = body?.detail || body?.message || "";
  } catch {
    /* non-JSON body */
  }
  alert(
    `Failed to ${action} (HTTP ${response.status})${detail ? `: ${detail}` : ""}`,
  );
  return false;
}

interface PostOwner {
  id: string;
  handle: string;
  public_sqid?: string;
  avatar_url?: string | null;
  created_at?: string;
}

// Who the author of a queued artwork is (docs/mod-dashboard/); only on
// items of the approval queue.
interface AuthorContext {
  posts_public: number;
  posts_pending: number;
  posts_declined: number;
  posts_hidden_by_mod: number;
  open_reports: number;
  banned_until: string | null;
  requeued: boolean;
}

// Internal provenance object on mod/admin post items
// (docs/artwork-provenance/ §5.6 — never in the public Post schema)
interface LineageParentRef {
  link_id: number;
  sqid: string;
}

interface PostProvenance {
  upload_channel?: string | null;
  creation_method?: string | null;
  source_details?: Record<string, unknown> | null;
  parents?: LineageParentRef[];
}

interface Post {
  id: number;
  public_sqid: string;
  title: string;
  description?: string;
  owner_id: string;
  owner?: PostOwner | null;
  art_url?: string;
  created_at: string;
  promoted?: boolean;
  hidden_by_mod?: boolean;
  hidden_by_user?: boolean;
  deleted_by_user?: boolean;
  deleted_by_user_date?: string | null;
  visible?: boolean;
  public_visibility?: boolean;
  remixable?: boolean;
  provenance?: PostProvenance | null;
  author_context?: AuthorContext | null;
}

// An account this young is worth a closer look.
const NEW_ACCOUNT_DAYS = 7;
const isNewAccount = (createdAt?: string | null, at?: string): boolean => {
  if (!createdAt) return false;
  const reference = at ? new Date(at).getTime() : Date.now();
  const age = reference - new Date(createdAt).getTime();
  return age < NEW_ACCOUNT_DAYS * 24 * 60 * 60 * 1000;
};

const plural = (n: number, word: string): string =>
  `${n} ${word}${n === 1 ? "" : "s"}`;

// Compact provenance label, e.g. "✏️ Editor (hand-drawn) · app"
function formatProvenance(p: PostProvenance): string {
  const labels: Record<string, string> = {
    editor_hand_drawn: "✏️ Editor (hand-drawn)",
    editor_import: "📥 Editor (import)",
    editor: "🎨 Editor",
    external_file: "📁 Direct upload",
  };
  const label = labels[p.creation_method ?? ""] ?? "— Unknown source";
  return p.upload_channel ? `${label} · ${p.upload_channel}` : label;
}

// Resolved target of a report (docs/report-artwork/): post_* for post and
// comment targets (a comment's parent post), user_* for user targets.
interface ReportTarget {
  post_public_sqid: string | null;
  post_title: string | null;
  post_art_url: string | null;
  post_owner_handle: string | null;
  post_owner_public_sqid: string | null;
  comment_body: string | null;
  user_handle: string | null;
  user_public_sqid: string | null;
  user_avatar_url: string | null;
}

interface Report {
  id: string;
  target_type: "user" | "post" | "comment";
  target_id: string;
  reason_code: string;
  notes?: string;
  status: "open" | "triaged" | "resolved";
  action_taken?: string;
  created_at: string;
  reporter_handle?: string | null;
  mod_notes?: string | null;
  target?: ReportTarget | null; // null when the target no longer exists
}

// Link to a report target where a page exists (post/comment -> the post,
// user -> the profile); falls back to the legacy /post/{id} redirect when
// the target could not be resolved.
const reportTargetHref = (r: Report): string | null => {
  if (r.target?.post_public_sqid) return `/p/${r.target.post_public_sqid}`;
  if (r.target?.user_public_sqid) return `/u/${r.target.user_public_sqid}`;
  if (r.target_type === "post") return `/post/${r.target_id}`;
  if (r.target_type === "user") return `/u/${r.target_id}`;
  return null;
};

const REPORT_TARGET_NOUN: Record<Report["target_type"], string> = {
  post: "Artwork",
  comment: "Comment",
  user: "User",
};

interface AuditLogEntry {
  id: string;
  actor_id: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  reason_code: string | null;
  note: string | null;
  created_at: string;
}

interface AdminNote {
  id: string;
  note: string;
  created_by: string;
  created_at: string;
}

type PulseType =
  | "post"
  | "comment"
  | "post_reaction"
  | "comment_like"
  | "player"
  | "profile";

const PULSE_TYPES: PulseType[] = [
  "post",
  "comment",
  "post_reaction",
  "comment_like",
  "player",
  "profile",
];

// "follow" appears only in the reserved-accounts feed.
type PulseItemType = PulseType | "follow";

interface PulseItem {
  type: PulseItemType;
  id: string;
  created_at: string;
  actor_handle: string | null;
  actor_public_sqid: string | null;
  actor_avatar_url: string | null;
  actor_created_at?: string | null;
  anonymous_id: string | null;
  post_id: number | null;
  post_public_sqid: string | null;
  post_title: string | null;
  post_art_url: string | null;
  emoji: string | null;
  comment_preview: string | null;
  is_reply: boolean;
  player_name: string | null;
  player_model: string | null;
  target_handle?: string | null;
  target_public_sqid?: string | null;
  flags: string[];
  has_original_body: boolean;
  // Provenance at a glance (docs/artwork-provenance/ §5.6)
  upload_channel?: string | null;
  creation_method?: string | null;
}

const PULSE_TYPE_META: Record<PulseItemType, { icon: string; label: string }> =
  {
    post: { icon: "🖼️", label: "Posts" },
    comment: { icon: "💬", label: "Comments" },
    post_reaction: { icon: "😊", label: "Reactions" },
    comment_like: { icon: "👍", label: "Comment likes" },
    player: { icon: "📺", label: "Players" },
    profile: { icon: "🧑", label: "New Profiles" },
    follow: { icon: "➕", label: "Follows" },
  };

const pulseVerb = (item: PulseItem): string => {
  switch (item.type) {
    case "post":
      return "published a new post";
    case "comment":
      return item.is_reply ? "replied to a comment on" : "commented on";
    case "post_reaction":
      return "reacted to";
    case "comment_like":
      return "liked a comment on";
    case "player":
      return "registered a player";
    case "profile":
      return "created a profile";
    case "follow":
      return "followed";
  }
};

const PULSE_FLAG_LABELS: Record<string, string> = {
  hidden_by_mod: "hidden by mod",
  hidden_by_user: "hidden by user",
  deleted_by_user: "deleted by user",
  deleted_by_owner: "deleted by author",
  deleted_by_mod: "deleted by moderator",
  non_conformant: "non-conformant",
  deactivated: "deactivated",
  banned: "banned",
};

interface PageResponse<T> {
  items: T[];
  next_cursor: string | null;
}

type Tab =
  | "pending"
  | "reports"
  | "posts"
  | "pulse"
  | "reserved"
  | "audit"
  | "notes"
  | "metrics"
  | "downloads";

const TABS: Tab[] = [
  "pending",
  "reports",
  "posts",
  "pulse",
  "reserved",
  "audit",
  "notes",
  "metrics",
  "downloads",
];

export default function ModDashboardPage() {
  const router = useRouter();
  const [isModerator, setIsModerator] = useState(false);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<Tab>("pending");

  const [pendingPosts, setPendingPosts] = useState<Post[]>([]);
  const [pendingCursor, setPendingCursor] = useState<string | null>(null);
  const [pendingLoading, setPendingLoading] = useState(false);

  const [reports, setReports] = useState<Report[]>([]);
  const [reportsCursor, setReportsCursor] = useState<string | null>(null);
  const [reportsLoading, setReportsLoading] = useState(false);

  const [posts, setPosts] = useState<Post[]>([]);
  const [postsCursor, setPostsCursor] = useState<string | null>(null);
  const [postsLoading, setPostsLoading] = useState(false);

  const [auditLog, setAuditLog] = useState<AuditLogEntry[]>([]);
  const [auditCursor, setAuditCursor] = useState<string | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);

  const [pulseItems, setPulseItems] = useState<PulseItem[]>([]);
  const [pulseCursor, setPulseCursor] = useState<string | null>(null);
  const [pulseLoading, setPulseLoading] = useState(false);
  const [includeAnonPulse, setIncludeAnonPulse] = useState(true);
  const [flaggedPulse, setFlaggedPulse] = useState(false);
  // "Everything this member did": set by the filter button on a row.
  const [pulseActor, setPulseActor] = useState<{
    sqid: string;
    handle: string;
  } | null>(null);
  const [pulseTypes, setPulseTypes] = useState<Record<PulseType, boolean>>({
    post: true,
    comment: true,
    post_reaction: true,
    comment_like: true,
    player: true,
    profile: true,
  });

  // Activity of reserved accounts: hidden from the community, shown here only.
  const [reservedItems, setReservedItems] = useState<PulseItem[]>([]);
  const [reservedCursor, setReservedCursor] = useState<string | null>(null);
  const [reservedLoading, setReservedLoading] = useState(false);

  const [selectedPostId, setSelectedPostId] = useState<string | null>(null);
  const [adminNotes, setAdminNotes] = useState<AdminNote[]>([]);
  const [noteText, setNoteText] = useState("");
  const [addingNote, setAddingNote] = useState(false);

  // Stats panel state
  const [statsPostId, setStatsPostId] = useState<number | null>(null);
  const [showStats, setShowStats] = useState(false);

  const API_BASE_URL =
    typeof window !== "undefined"
      ? process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin
      : "";

  const checkModeratorStatus = useCallback(async () => {
    try {
      const response = await authenticatedFetch(`${API_BASE_URL}/api/auth/me`);

      if (response.status === 401) {
        clearTokens();
        router.push("/");
        return;
      }

      if (!response.ok) {
        router.push("/");
        return;
      }

      const data = await response.json();
      const roles = data.roles || [];

      if (roles.includes("moderator") || roles.includes("owner")) {
        setIsModerator(true);
      } else {
        router.push("/");
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error("Error checking moderator status:", error);
      router.push("/");
    } finally {
      setLoading(false);
    }
  }, [API_BASE_URL, router]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      checkModeratorStatus();
    }
  }, [checkModeratorStatus]);

  // Deep link (?tab=reports, used by new_report notifications); read once
  // the router has the query so the initial data load targets the right tab.
  useEffect(() => {
    if (!router.isReady) return;
    const requested = router.query.tab;
    if (
      typeof requested === "string" &&
      (TABS as string[]).includes(requested)
    ) {
      setActiveTab(requested as Tab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router.isReady]);

  useEffect(() => {
    if (isModerator && router.isReady) {
      loadTabData(activeTab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isModerator, activeTab, router.isReady]);

  useEffect(() => {
    if (selectedPostId && activeTab === "notes") {
      loadAdminNotes(selectedPostId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPostId, activeTab]);

  const loadTabData = async (tab: Tab, reset = true) => {
    switch (tab) {
      case "pending":
        await loadPendingApproval(reset);
        break;
      case "reports":
        await loadReports(reset);
        break;
      case "posts":
        await loadRecentPosts(reset);
        break;
      case "pulse":
        await loadPulse(reset);
        break;
      case "reserved":
        await loadReserved(reset);
        break;
      case "audit":
        await loadAuditLog(reset);
        break;
    }
  };

  const loadPendingApproval = async (reset = false) => {
    if (pendingLoading) return;
    setPendingLoading(true);
    try {
      const cursor = reset ? null : pendingCursor;
      const url = `${API_BASE_URL}/api/admin/pending-approval?limit=50${cursor ? `&cursor=${cursor}` : ""}`;
      const response = await authenticatedFetch(url);
      if (response.ok) {
        const data: PageResponse<Post> = await response.json();
        if (reset) {
          setPendingPosts(data.items);
        } else {
          setPendingPosts((prev) => [...prev, ...data.items]);
        }
        setPendingCursor(data.next_cursor);
      }
    } catch (error) {
      console.error("Error loading pending approvals:", error);
    } finally {
      setPendingLoading(false);
    }
  };

  const approvePublicVisibility = async (postId: number) => {
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/${postId}/approve-public`,
        {
          method: "POST",
        },
      );
      if (!(await assertOk(response, "approve post"))) return;
      // Remove from pending list
      setPendingPosts(pendingPosts.filter((p) => p.id !== postId));
    } catch (error) {
      console.error("Error approving post:", error);
      alert("Error approving post. Please try again.");
    }
  };

  // Decline (docs/mod-queue/): the post leaves the queue and stays off the
  // public feeds; it remains on the author's profile, and the author is told.
  const declinePublicVisibility = async (postId: number) => {
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/${postId}/decline-public`,
        {
          method: "POST",
        },
      );
      // 409 = another moderator approved it meanwhile; either way it is handled.
      if (response.status !== 409 && !(await assertOk(response, "decline post")))
        return;
      setPendingPosts(pendingPosts.filter((p) => p.id !== postId));
    } catch (error) {
      console.error("Error declining post:", error);
      alert("Error declining post. Please try again.");
    }
  };

  const loadReports = async (reset = false) => {
    if (reportsLoading) return;
    setReportsLoading(true);
    try {
      const cursor = reset ? null : reportsCursor;
      const url = `${API_BASE_URL}/api/report?status=open&limit=50${cursor ? `&cursor=${cursor}` : ""}`;
      const response = await authenticatedFetch(url);
      if (response.ok) {
        const data: PageResponse<Report> = await response.json();
        if (reset) {
          setReports(data.items);
        } else {
          setReports((prev) => [...prev, ...data.items]);
        }
        setReportsCursor(data.next_cursor);
      }
    } catch (error) {
      console.error("Error loading reports:", error);
    } finally {
      setReportsLoading(false);
    }
  };

  const loadRecentPosts = async (reset = false) => {
    if (postsLoading) return;
    setPostsLoading(true);
    try {
      const cursor = reset ? null : postsCursor;
      const url = `${API_BASE_URL}/api/admin/recent-posts?limit=50${cursor ? `&cursor=${cursor}` : ""}`;
      const response = await authenticatedFetch(url);
      if (response.ok) {
        const data: PageResponse<Post> = await response.json();
        if (reset) {
          setPosts(data.items);
          setPostsCursor(data.next_cursor);
        } else {
          setPosts((prev) => [...prev, ...data.items]);
          setPostsCursor(data.next_cursor);
        }
      }
    } catch (error) {
      console.error("Error loading posts:", error);
    } finally {
      setPostsLoading(false);
    }
  };

  // Sever a Lineage Link (docs/artwork-provenance/ Q2 tooling): the only way
  // a link is removed besides child hard-delete. Audited server-side.
  const severLineageLink = async (linkId: number, sqid: string) => {
    if (
      !confirm(
        `Sever the lineage link to ${sqid}? The remix claim disappears from both posts. The remixer can re-declare it via replace-artwork if it was legitimate.`,
      )
    )
      return;
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/admin/lineage/${linkId}`,
        { method: "DELETE" },
      );
      if (response.ok) {
        loadRecentPosts(true);
      } else {
        alert("Failed to sever lineage link");
      }
    } catch (error) {
      console.error("Error severing lineage link:", error);
      alert("Failed to sever lineage link");
    }
  };

  const loadPulse = async (
    reset = false,
    opts: {
      includeAnon?: boolean;
      types?: Record<PulseType, boolean>;
      flagged?: boolean;
      actor?: { sqid: string; handle: string } | null;
    } = {},
  ) => {
    if (pulseLoading) return;
    const includeAnon = opts.includeAnon ?? includeAnonPulse;
    const flagged = opts.flagged ?? flaggedPulse;
    const actor = opts.actor === undefined ? pulseActor : opts.actor;
    const types = opts.types ?? pulseTypes;
    const enabled = PULSE_TYPES.filter((t) => types[t]);
    if (enabled.length === 0) {
      setPulseItems([]);
      setPulseCursor(null);
      return;
    }
    setPulseLoading(true);
    try {
      const cursor = reset ? null : pulseCursor;
      const typesParam =
        enabled.length === PULSE_TYPES.length
          ? ""
          : `&types=${enabled.join(",")}`;
      const filterParams = `${flagged ? "&flagged=true" : ""}${actor ? `&actor=${encodeURIComponent(actor.sqid)}` : ""}`;
      const url = `${API_BASE_URL}/api/admin/pulse?limit=50&include_anonymous=${includeAnon}${typesParam}${filterParams}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const response = await authenticatedFetch(url);
      if (response.ok) {
        const data: PageResponse<PulseItem> = await response.json();
        if (reset) {
          setPulseItems(data.items);
          setPulseCursor(data.next_cursor);
        } else {
          setPulseItems((prev) => [...prev, ...data.items]);
          setPulseCursor(data.next_cursor);
        }
      }
    } catch (error) {
      console.error("Error loading pulse:", error);
    } finally {
      setPulseLoading(false);
    }
  };

  const loadReserved = async (reset = false) => {
    if (reservedLoading) return;
    setReservedLoading(true);
    try {
      const cursor = reset ? null : reservedCursor;
      const url = `${API_BASE_URL}/api/admin/pulse?reserved=true&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const response = await authenticatedFetch(url);
      if (response.ok) {
        const data: PageResponse<PulseItem> = await response.json();
        setReservedItems((prev) =>
          reset ? data.items : [...prev, ...data.items],
        );
        setReservedCursor(data.next_cursor);
      }
    } catch (error) {
      console.error("Error loading reserved activity:", error);
    } finally {
      setReservedLoading(false);
    }
  };

  const loadAuditLog = async (reset = false) => {
    if (auditLoading) return;
    setAuditLoading(true);
    try {
      const cursor = reset ? null : auditCursor;
      const url = `${API_BASE_URL}/api/admin/audit-log?limit=50${cursor ? `&cursor=${cursor}` : ""}`;
      const response = await authenticatedFetch(url);
      if (response.ok) {
        const data: PageResponse<AuditLogEntry> = await response.json();
        if (reset) {
          setAuditLog(data.items);
        } else {
          setAuditLog((prev) => [...prev, ...data.items]);
        }
        setAuditCursor(data.next_cursor);
      }
    } catch (error) {
      console.error("Error loading audit log:", error);
    } finally {
      setAuditLoading(false);
    }
  };

  const loadAdminNotes = async (postId: string) => {
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/${postId}/admin-notes`,
      );
      if (response.ok) {
        const data = await response.json();
        setAdminNotes(data.items || []);
      }
    } catch (error) {
      console.error("Error loading admin notes:", error);
    }
  };

  const resolveReport = async (reportId: string, action: string) => {
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/report/${reportId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: "resolved",
            action_taken: action,
            notes: `Action: ${action}`,
          }),
        },
      );
      if (!(await assertOk(response, "resolve report"))) return;
      setReports(reports.filter((r) => r.id !== reportId));
    } catch (error) {
      console.error("Error resolving report:", error);
      alert("Error resolving report. Please try again.");
    }
  };

  const promotePost = async (postId: number) => {
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/${postId}/promote`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ category: "frontpage" }),
        },
      );
      if (!(await assertOk(response, "promote post"))) return;
      await loadRecentPosts(true);
    } catch (error) {
      console.error("Error promoting post:", error);
      alert("Error promoting post. Please try again.");
    }
  };

  const hidePost = async (postId: number) => {
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/${postId}/hide`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ by: "mod" }),
        },
      );
      if (!(await assertOk(response, "hide post"))) return;
      await loadRecentPosts(true);
    } catch (error) {
      console.error("Error hiding post:", error);
      alert("Error hiding post. Please try again.");
    }
  };

  const unhidePost = async (postId: number) => {
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/${postId}/unhide`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ by: "mod" }),
        },
      );
      if (!(await assertOk(response, "unhide post"))) return;
      await loadRecentPosts(true);
    } catch (error) {
      console.error("Error unhiding post:", error);
      alert("Error unhiding post. Please try again.");
    }
  };

  const purgeCommentBody = async (commentId: string) => {
    if (
      !confirm(
        "Permanently discard this deleted comment's preserved original text? This cannot be undone.",
      )
    )
      return;
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/comments/${commentId}/purge-original`,
        {
          method: "POST",
        },
      );
      if (!(await assertOk(response, "purge comment text"))) return;
      await loadPulse(true);
    } catch (error) {
      console.error("Error purging comment body:", error);
      alert("Error purging comment text. Please try again.");
    }
  };

  const demotePost = async (postId: number) => {
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/${postId}/demote`,
        {
          method: "POST",
        },
      );
      if (!(await assertOk(response, "demote post"))) return;
      await loadRecentPosts(true);
    } catch (error) {
      console.error("Error demoting post:", error);
      alert("Error demoting post. Please try again.");
    }
  };

  const deletePostPermanently = async (postId: number) => {
    if (
      !confirm(
        "Are you sure you want to permanently delete this post? This action cannot be undone.",
      )
    ) {
      return;
    }
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/${postId}/permanent`,
        {
          method: "DELETE",
        },
      );
      if (!(await assertOk(response, "permanently delete post"))) return;
      await loadRecentPosts(true);
    } catch (error) {
      console.error("Error deleting post:", error);
      alert("Error deleting post. Please try again.");
    }
  };

  const addAdminNote = async () => {
    if (!selectedPostId || !noteText.trim()) return;
    setAddingNote(true);
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/post/${selectedPostId}/admin-notes`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ note: noteText }),
        },
      );
      if (response.ok) {
        setNoteText("");
        await loadAdminNotes(selectedPostId);
      }
    } catch (error) {
      console.error("Error adding admin note:", error);
    } finally {
      setAddingNote(false);
    }
  };

  if (loading) {
    return (
      <Layout title="Moderator Dashboard">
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

  if (!isModerator) return null;

  // The Pulse and Reserved tabs share one activity list (the cards must sit
  // inside the returned tree, or the page's scoped styles miss them). A
  // reserved account has no profile page for anyone else, so its name is not
  // a link, and its comments cannot be reached by the purge action.
  const reserved = activeTab === "reserved";
  const feedItems = reserved ? reservedItems : pulseItems;
  const feedCursor = reserved ? reservedCursor : pulseCursor;
  const feedLoading = reserved ? reservedLoading : pulseLoading;
  const loadMoreFeed = () =>
    reserved ? loadReserved(false) : loadPulse(false);

  const tabs = TABS;
  const tabLabels: Record<Tab, string> = {
    pending: "Pending Approval",
    reports: "Reports",
    posts: "Posts",
    pulse: "Pulse",
    reserved: "Reserved",
    audit: "Audit",
    notes: "Notes",
    metrics: "Metrics",
    downloads: "Downloads",
  };

  return (
    <Layout title="Moderator Dashboard">
      <div className="dashboard">
        <h1>Moderator Dashboard</h1>

        <div className="tabs">
          {tabs.map((tab) => (
            <button
              key={tab}
              onClick={() => {
                setActiveTab(tab);
                // Reset data when switching tabs - loadTabData will reload fresh
                if (tab === "pending") {
                  setPendingPosts([]);
                  setPendingCursor(null);
                } else if (tab === "reports") {
                  setReports([]);
                  setReportsCursor(null);
                } else if (tab === "posts") {
                  setPosts([]);
                  setPostsCursor(null);
                } else if (tab === "pulse") {
                  setPulseItems([]);
                  setPulseCursor(null);
                } else if (tab === "reserved") {
                  setReservedItems([]);
                  setReservedCursor(null);
                } else if (tab === "audit") {
                  setAuditLog([]);
                  setAuditCursor(null);
                }
              }}
              className={`tab ${activeTab === tab ? "active" : ""}`}
            >
              {tabLabels[tab]}
            </button>
          ))}
        </div>

        <div className="tab-content">
          {activeTab === "pending" && (
            <div className="section">
              <h2>Pending Public Visibility Approval</h2>
              <p className="section-description">
                These artworks are waiting for moderator approval before
                appearing in Recent Artworks and search results.
              </p>
              {pendingPosts.length === 0 && !pendingLoading ? (
                <p className="empty">No pending approvals</p>
              ) : (
                <>
                  {pendingPosts.map((post) => (
                    <div key={post.id} className="item-card pending-card">
                      {post.art_url && (
                        <div className="pending-thumbnail">
                          <img
                            src={ensureCompatibleArtUrl(post.art_url)}
                            alt={post.title}
                            className="pixel-art"
                          />
                        </div>
                      )}
                      <div className="item-info">
                        <h3>
                          <a
                            href={`/p/${post.public_sqid}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {post.title}
                          </a>
                        </h3>
                        {post.description && (
                          <p className="item-notes">{post.description}</p>
                        )}
                        <p className="item-date">
                          {new Date(post.created_at).toLocaleString()}
                        </p>
                        {post.owner && (
                          <p className="author-context">
                            <span>
                              by{" "}
                              <a
                                href={`/u/${post.owner.public_sqid}`}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                {post.owner.handle}
                              </a>
                              {post.owner.created_at &&
                                `, joined ${new Date(post.owner.created_at).toLocaleDateString()}`}
                            </span>
                            {isNewAccount(post.owner.created_at) && (
                              <span className="badge badge-new">
                                new account
                              </span>
                            )}
                            {post.author_context && (
                              <>
                                <span>
                                  {post.author_context.posts_public} public
                                  {" · "}
                                  {post.author_context.posts_pending} pending
                                  {" · "}
                                  {post.author_context.posts_declined} declined
                                </span>
                                {post.author_context.requeued && (
                                  <span
                                    className="badge"
                                    title="This artwork was approved before and is back in the queue: the author replaced it, or a moderator revoked the approval."
                                  >
                                    back in queue
                                  </span>
                                )}
                                {post.author_context.posts_hidden_by_mod >
                                  0 && (
                                  <span className="badge badge-flag">
                                    {post.author_context.posts_hidden_by_mod}{" "}
                                    hidden by mod
                                  </span>
                                )}
                                {post.author_context.open_reports > 0 && (
                                  <span className="badge badge-flag">
                                    {plural(
                                      post.author_context.open_reports,
                                      "open report",
                                    )}
                                  </span>
                                )}
                                {post.author_context.banned_until && (
                                  <span className="badge badge-flag">
                                    banned
                                  </span>
                                )}
                              </>
                            )}
                          </p>
                        )}
                      </div>
                      <div className="item-actions">
                        <button
                          onClick={() => {
                            setStatsPostId(post.id);
                            setShowStats(true);
                          }}
                          className="action-btn stats"
                          title="View Statistics"
                        >
                          <IconChart />
                        </button>
                        <button
                          onClick={() => approvePublicVisibility(post.id)}
                          className="action-btn success"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() => declinePublicVisibility(post.id)}
                          className="action-btn danger"
                          title="Keep off the public feeds. Stays on the author's profile; the author is notified."
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  ))}
                  {pendingCursor && (
                    <button
                      onClick={() => loadPendingApproval(false)}
                      disabled={pendingLoading}
                      className="load-more"
                    >
                      {pendingLoading ? "Loading..." : "Load More"}
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {activeTab === "reports" && (
            <div className="section">
              <h2>Reports Queue</h2>
              {reports.length === 0 && !reportsLoading ? (
                <p className="empty">No open reports</p>
              ) : (
                <>
                  {reports.map((report) => {
                    const target = report.target;
                    const href = reportTargetHref(report);
                    const thumbUrl = target?.post_art_url
                      ? ensureCompatibleArtUrl(target.post_art_url)
                      : target?.user_avatar_url || null;
                    return (
                      <div key={report.id} className="item-card pending-card">
                        {thumbUrl && href && (
                          <Link href={href} className="pending-thumbnail">
                            <img
                              src={thumbUrl}
                              alt={
                                target?.post_title || target?.user_handle || ""
                              }
                              className="pixel-art"
                              style={{ width: "64px", height: "64px" }}
                            />
                          </Link>
                        )}
                        <div className="item-info">
                          <strong>
                            {REPORT_TARGET_NOUN[report.target_type]}
                          </strong>{" "}
                          reported for {reportReasonLabel(report.reason_code)}
                          <p className="item-notes">
                            {target?.post_public_sqid ? (
                              <>
                                <Link href={`/p/${target.post_public_sqid}`}>
                                  {target.post_title || target.post_public_sqid}
                                </Link>
                                {target.post_owner_handle && (
                                  <>
                                    {" by "}
                                    {target.post_owner_public_sqid ? (
                                      <Link
                                        href={`/u/${target.post_owner_public_sqid}`}
                                      >
                                        {target.post_owner_handle}
                                      </Link>
                                    ) : (
                                      target.post_owner_handle
                                    )}
                                  </>
                                )}
                              </>
                            ) : target?.user_public_sqid ? (
                              <Link href={`/u/${target.user_public_sqid}`}>
                                {target.user_handle || target.user_public_sqid}
                              </Link>
                            ) : href ? (
                              <Link href={href}>
                                {report.target_type} {report.target_id}
                              </Link>
                            ) : (
                              <span>
                                {report.target_type} {report.target_id}
                                {target === null && " (no longer exists)"}
                              </span>
                            )}
                            {" · reported by "}
                            {report.reporter_handle || "anonymous"}
                          </p>
                          {target?.comment_body && (
                            <p className="item-notes">
                              Comment: &ldquo;{target.comment_body}&rdquo;
                            </p>
                          )}
                          {report.notes && (
                            <p className="item-notes">
                              Reporter notes: {report.notes}
                            </p>
                          )}
                          {report.mod_notes && (
                            <p className="item-notes">
                              Mod notes: {report.mod_notes}
                            </p>
                          )}
                          <p className="item-date">
                            {new Date(report.created_at).toLocaleString()}
                          </p>
                        </div>
                        <div className="item-actions">
                          <button
                            onClick={() => resolveReport(report.id, "hide")}
                            className="action-btn"
                          >
                            Hide
                          </button>
                          {report.target_type === "user" ? (
                            <button
                              onClick={() => resolveReport(report.id, "ban")}
                              className="action-btn danger"
                              title="Block sign-in for 7 days"
                            >
                              Ban 7 days
                            </button>
                          ) : (
                            <button
                              onClick={() =>
                                resolveReport(report.id, "take_down")
                              }
                              className="action-btn danger"
                              title="Remove from feeds (reversible; does not delete the post)"
                            >
                              Take down
                            </button>
                          )}
                          <button
                            onClick={() => resolveReport(report.id, "none")}
                            className="action-btn secondary"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {reportsCursor && (
                    <button
                      onClick={() => loadReports(false)}
                      disabled={reportsLoading}
                      className="load-more"
                    >
                      {reportsLoading ? "Loading..." : "Load More"}
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {activeTab === "posts" && (
            <div className="section">
              <h2>Recent Posts</h2>
              {posts.length === 0 && !postsLoading ? (
                <p className="empty">No posts found</p>
              ) : (
                <>
                  {posts.map((post) => (
                    <div key={post.id} className="item-card pending-card">
                      {post.art_url && (
                        <Link
                          href={`/p/${post.public_sqid}`}
                          className="pending-thumbnail"
                        >
                          <img
                            src={ensureCompatibleArtUrl(post.art_url)}
                            alt={post.title}
                            className="pixel-art"
                            style={{
                              width: "64px",
                              height: "64px",
                              maxWidth: "64px",
                              maxHeight: "64px",
                              objectFit: "contain",
                            }}
                          />
                        </Link>
                      )}
                      <div className="item-info">
                        {post.owner && (
                          <div className="post-author">
                            {post.owner.avatar_url && (
                              <img
                                src={post.owner.avatar_url}
                                alt={post.owner.handle}
                                className="author-avatar-small"
                              />
                            )}
                            <Link
                              href={`/u/${post.owner.public_sqid}`}
                              className="author-link"
                            >
                              {post.owner.handle}
                            </Link>
                          </div>
                        )}
                        <h3>
                          <Link
                            href={`/p/${post.public_sqid}`}
                            className="post-title-link"
                          >
                            {post.title}
                          </Link>
                          {post.deleted_by_user && (
                            <span
                              className="badge badge-flag"
                              title={
                                post.deleted_by_user_date
                                  ? `Deleted by user on ${new Date(post.deleted_by_user_date).toLocaleString()}`
                                  : "Deleted by user"
                              }
                            >
                              deleted by user
                            </span>
                          )}
                        </h3>
                        {post.description && (
                          <p className="item-notes description-single-line">
                            {post.description}
                          </p>
                        )}
                        {post.provenance && (
                          <p
                            className="provenance-line"
                            title={
                              post.provenance.source_details
                                ? JSON.stringify(
                                    post.provenance.source_details,
                                    null,
                                    2,
                                  )
                                : undefined
                            }
                          >
                            {formatProvenance(post.provenance)}
                            {post.remixable === false && " · 🚫 not remixable"}
                            {(post.provenance.parents ?? []).map((ref) => (
                              <span key={ref.link_id} className="lineage-ref">
                                {" "}
                                ↻ remix of{" "}
                                <Link href={`/p/${ref.sqid}`}>{ref.sqid}</Link>
                                <button
                                  type="button"
                                  className="sever-btn"
                                  title="Sever this lineage link (audited)"
                                  onClick={() =>
                                    severLineageLink(ref.link_id, ref.sqid)
                                  }
                                >
                                  ✂
                                </button>
                              </span>
                            ))}
                          </p>
                        )}
                        <p className="item-date">
                          {new Date(post.created_at).toLocaleString()}
                        </p>
                      </div>
                      <div className="item-actions item-actions-vertical">
                        <button
                          onClick={() => {
                            setStatsPostId(post.id);
                            setShowStats(true);
                          }}
                          className="action-btn stats"
                          title="View Statistics"
                        >
                          <IconChart />
                        </button>
                        {!post.promoted && (
                          <button
                            onClick={() => promotePost(post.id)}
                            className="action-btn success"
                            title="Promote"
                          >
                            <IconStar />
                          </button>
                        )}
                        {post.promoted && (
                          <button
                            onClick={() => demotePost(post.id)}
                            className="action-btn"
                            title="Demote"
                          >
                            <IconChevronDown />
                          </button>
                        )}
                        {!post.hidden_by_mod && (
                          <button
                            onClick={() => hidePost(post.id)}
                            className="action-btn"
                            title="Hide"
                          >
                            <IconEye />
                          </button>
                        )}
                        {post.hidden_by_mod && (
                          <button
                            onClick={() => unhidePost(post.id)}
                            className="action-btn success"
                            title="Unhide"
                          >
                            <IconEye />
                          </button>
                        )}
                        <button
                          onClick={() => deletePostPermanently(post.id)}
                          className="action-btn danger"
                          title="Delete"
                        >
                          <IconTrash />
                        </button>
                      </div>
                    </div>
                  ))}
                  {postsCursor && (
                    <button
                      onClick={() => loadRecentPosts(false)}
                      disabled={postsLoading}
                      className="load-more"
                    >
                      {postsLoading ? "Loading..." : "Load More"}
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {(activeTab === "pulse" || activeTab === "reserved") && (
            <div className="section">
              {reserved ? (
                <>
                  <div className="pulse-header">
                    <h2>Reserved</h2>
                    <button
                      onClick={() => {
                        setReservedItems([]);
                        setReservedCursor(null);
                        loadReserved(true);
                      }}
                      disabled={reservedLoading}
                      className="action-btn"
                    >
                      {reservedLoading ? "Refreshing…" : "🔄 Refresh"}
                    </button>
                  </div>
                  <p className="section-description">
                    Activity of reserved accounts, such as the login given to
                    app-store reviewers. Nobody else sees or counts any of it;
                    it is listed here only.
                  </p>
                </>
              ) : (
                <>
                  <div className="pulse-header">
                    <h2>Pulse</h2>
                    <button
                      onClick={() => {
                        setPulseItems([]);
                        setPulseCursor(null);
                        loadPulse(true);
                      }}
                      disabled={pulseLoading}
                      className="action-btn"
                    >
                      {pulseLoading ? "Refreshing…" : "🔄 Refresh"}
                    </button>
                  </div>
                  <p className="section-description">
                    Chronological firehose of the latest community activity.
                  </p>
                  <div className="pulse-chips">
                    {PULSE_TYPES.map((t) => (
                      <button
                        key={t}
                        className={`pulse-chip ${pulseTypes[t] ? "active" : ""}`}
                        onClick={() => {
                          const next = { ...pulseTypes, [t]: !pulseTypes[t] };
                          setPulseTypes(next);
                          setPulseItems([]);
                          setPulseCursor(null);
                          loadPulse(true, { types: next });
                        }}
                      >
                        {PULSE_TYPE_META[t].icon} {PULSE_TYPE_META[t].label}
                      </button>
                    ))}
                  </div>
                  <label className="anon-toggle">
                    <input
                      type="checkbox"
                      checked={includeAnonPulse}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setIncludeAnonPulse(next);
                        setPulseItems([]);
                        setPulseCursor(null);
                        loadPulse(true, { includeAnon: next });
                      }}
                    />
                    <span>Include anonymous activity</span>
                  </label>
                  <label className="anon-toggle">
                    <input
                      type="checkbox"
                      checked={flaggedPulse}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setFlaggedPulse(next);
                        setPulseItems([]);
                        setPulseCursor(null);
                        loadPulse(true, { flagged: next });
                      }}
                    />
                    <span>
                      Flagged only (hidden, deleted, banned or deactivated)
                    </span>
                  </label>
                  {pulseActor && (
                    <p className="actor-filter">
                      Only what{" "}
                      <Link
                        href={`/u/${pulseActor.sqid}`}
                        className="author-link"
                      >
                        {pulseActor.handle}
                      </Link>{" "}
                      did
                      <button
                        className="actor-filter-clear"
                        onClick={() => {
                          setPulseActor(null);
                          setPulseItems([]);
                          setPulseCursor(null);
                          loadPulse(true, { actor: null });
                        }}
                      >
                        Show everyone
                      </button>
                    </p>
                  )}
                </>
              )}
              {feedItems.length === 0 && !feedLoading ? (
                <p className="empty">No activity found</p>
              ) : (
                <>
                  {feedItems.map((item) => (
                    <div
                      key={`${item.type}-${item.id}`}
                      className="item-card pending-card"
                    >
                      <span
                        className="reaction-emoji"
                        title={PULSE_TYPE_META[item.type].label}
                      >
                        {item.type === "post_reaction" && item.emoji
                          ? item.emoji
                          : PULSE_TYPE_META[item.type].icon}
                      </span>
                      {item.post_art_url && item.post_public_sqid && (
                        <Link
                          href={`/p/${item.post_public_sqid}`}
                          className="pending-thumbnail"
                        >
                          <img
                            src={ensureCompatibleArtUrl(item.post_art_url)}
                            alt={item.post_title ?? ""}
                            className="pixel-art"
                            style={{
                              width: "64px",
                              height: "64px",
                              maxWidth: "64px",
                              maxHeight: "64px",
                              objectFit: "contain",
                            }}
                          />
                        </Link>
                      )}
                      <div className="item-info">
                        <div className="post-author pulse-line">
                          {item.actor_handle ? (
                            <>
                              {item.actor_avatar_url && (
                                <img
                                  src={item.actor_avatar_url}
                                  alt={item.actor_handle}
                                  className="author-avatar-small"
                                />
                              )}
                              {reserved ? (
                                <span className="author-link">
                                  {item.actor_handle}
                                </span>
                              ) : (
                                <Link
                                  href={`/u/${item.actor_public_sqid}`}
                                  className="author-link"
                                >
                                  {item.actor_handle}
                                </Link>
                              )}
                            </>
                          ) : (
                            <span
                              className="anon-reactor"
                              title="Anonymous visitor (truncated IP)"
                            >
                              👤 {item.anonymous_id ?? "anonymous"}
                            </span>
                          )}
                          <span className="pulse-verb">{pulseVerb(item)}</span>
                          {item.type === "follow" &&
                            item.target_public_sqid && (
                              <Link
                                href={`/u/${item.target_public_sqid}`}
                                className="author-link"
                              >
                                {item.target_handle}
                              </Link>
                            )}
                          {isNewAccount(
                            item.actor_created_at,
                            item.created_at,
                          ) && (
                            <span
                              className="badge badge-new"
                              title={`The account was less than ${NEW_ACCOUNT_DAYS} days old when this happened`}
                            >
                              new account
                            </span>
                          )}
                          {!reserved &&
                            !pulseActor &&
                            item.actor_handle &&
                            item.actor_public_sqid && (
                              <button
                                className="actor-filter-set"
                                title={`Show only what ${item.actor_handle} did`}
                                onClick={() => {
                                  const next = {
                                    sqid: item.actor_public_sqid as string,
                                    handle: item.actor_handle as string,
                                  };
                                  setPulseActor(next);
                                  setPulseItems([]);
                                  setPulseCursor(null);
                                  loadPulse(true, { actor: next });
                                }}
                              >
                                only this member
                              </button>
                            )}
                          {item.flags.map((flag) => (
                            <span key={flag} className="badge badge-flag">
                              {PULSE_FLAG_LABELS[flag] ?? flag}
                            </span>
                          ))}
                        </div>
                        {item.type === "player" ? (
                          <h3>
                            {item.actor_public_sqid && !reserved ? (
                              <Link
                                href={`/u/${item.actor_public_sqid}`}
                                className="post-title-link"
                              >
                                {item.player_name || "Unnamed player"}
                              </Link>
                            ) : (
                              item.player_name || "Unnamed player"
                            )}
                            {item.player_model && (
                              <span className="pulse-verb">
                                {" "}
                                ({item.player_model})
                              </span>
                            )}
                          </h3>
                        ) : (
                          item.post_public_sqid && (
                            <h3>
                              <Link
                                href={`/p/${item.post_public_sqid}`}
                                className="post-title-link"
                              >
                                {item.post_title}
                              </Link>
                            </h3>
                          )
                        )}
                        {item.comment_preview && (
                          <p className="item-notes description-single-line">
                            “{item.comment_preview}”
                            {item.type === "comment" &&
                              !reserved &&
                              item.has_original_body && (
                                <button
                                  onClick={() => purgeCommentBody(item.id)}
                                  className="action-btn"
                                  title="Purge the preserved original text of this deleted comment (permanent — for PII etc.)"
                                >
                                  🧹
                                </button>
                              )}
                          </p>
                        )}
                        {item.type === "post" &&
                          (item.upload_channel || item.creation_method) && (
                            <p className="provenance-line">
                              {formatProvenance({
                                upload_channel: item.upload_channel,
                                creation_method: item.creation_method,
                              })}
                            </p>
                          )}
                        <p className="item-date">
                          {new Date(item.created_at).toLocaleString()}
                        </p>
                      </div>
                    </div>
                  ))}
                  {feedCursor && (
                    <button
                      onClick={loadMoreFeed}
                      disabled={feedLoading}
                      className="load-more"
                    >
                      {feedLoading ? "Loading..." : "Load More"}
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {activeTab === "audit" && (
            <div className="section">
              <h2>Audit Log</h2>
              {auditLog.length === 0 && !auditLoading ? (
                <p className="empty">No audit log entries</p>
              ) : (
                <>
                  {auditLog.map((entry) => (
                    <div key={entry.id} className="item-card">
                      <div className="item-info">
                        <strong>{entry.action}</strong> -{" "}
                        {entry.target_type || "N/A"}
                        {entry.reason_code && (
                          <span className="badge">{entry.reason_code}</span>
                        )}
                        {entry.note && (
                          <p className="item-notes">{entry.note}</p>
                        )}
                        <p className="item-date">
                          {new Date(entry.created_at).toLocaleString()}
                        </p>
                      </div>
                    </div>
                  ))}
                  {auditCursor && (
                    <button
                      onClick={() => loadAuditLog(false)}
                      disabled={auditLoading}
                      className="load-more"
                    >
                      {auditLoading ? "Loading..." : "Load More"}
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {activeTab === "notes" && (
            <div className="section">
              <h2>Admin Notes</h2>
              <div className="notes-search">
                <input
                  type="text"
                  placeholder="Enter post ID"
                  value={selectedPostId || ""}
                  onChange={(e) => setSelectedPostId(e.target.value)}
                />
                <button
                  onClick={() =>
                    selectedPostId && loadAdminNotes(selectedPostId)
                  }
                  className="action-btn"
                >
                  Load Notes
                </button>
              </div>
              {selectedPostId && (
                <>
                  <div className="note-form">
                    <textarea
                      value={noteText}
                      onChange={(e) => setNoteText(e.target.value)}
                      placeholder="Add admin note..."
                    />
                    <button
                      onClick={addAdminNote}
                      disabled={addingNote || !noteText.trim()}
                      className="action-btn success"
                    >
                      {addingNote ? "Adding..." : "Add Note"}
                    </button>
                  </div>
                  <div className="notes-list">
                    <h3>Notes for Post {selectedPostId}</h3>
                    {adminNotes.length === 0 ? (
                      <p className="empty">No notes yet</p>
                    ) : (
                      adminNotes.map((note) => (
                        <div key={note.id} className="item-card">
                          <p>{note.note}</p>
                          <p className="item-date">
                            {new Date(note.created_at).toLocaleString()}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {activeTab === "metrics" && <SiteMetricsPanel />}

          {activeTab === "downloads" && <DownloadStatsPanel />}
        </div>
      </div>

      {/* Stats Panel Modal */}
      {statsPostId && (
        <StatsPanel
          postId={statsPostId}
          isOpen={showStats}
          onClose={() => {
            setShowStats(false);
            setStatsPostId(null);
          }}
        />
      )}

      <style jsx>{`
        .dashboard {
          max-width: 1200px;
          margin: 0 auto;
          padding: 24px;
        }

        h1 {
          font-size: 1.75rem;
          color: var(--text-primary);
          margin-bottom: 24px;
        }

        .tabs {
          display: flex;
          border-bottom: 1px solid rgba(255, 255, 255, 0.1);
          margin-bottom: 24px;
          padding-bottom: 12px;
          flex-wrap: wrap;
          margin-top: -4px;
          margin-left: -4px;
        }
        .tabs > :global(*) {
          margin-top: 4px;
          margin-left: 4px;
        }

        .tab {
          padding: 10px 20px;
          background: transparent;
          color: var(--text-muted);
          border-radius: 8px;
          text-transform: capitalize;
          transition: all var(--transition-fast);
        }

        .tab:hover {
          background: var(--bg-tertiary);
          color: var(--text-secondary);
        }

        .tab.active {
          background: var(--accent-cyan);
          color: var(--bg-primary);
        }

        .section h2 {
          font-size: 1.25rem;
          color: var(--text-primary);
          margin-bottom: 16px;
        }

        .section h3 {
          font-size: 1rem;
          color: var(--text-primary);
          margin: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .post-title-link {
          color: var(--text-primary);
          text-decoration: none;
          transition: color var(--transition-fast);
          display: block;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          width: 100%;
        }

        .post-title-link:hover {
          color: var(--accent-cyan);
        }

        .empty {
          color: var(--text-muted);
          text-align: center;
          padding: 32px;
        }

        .item-card {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          background: var(--bg-secondary);
          border-radius: 12px;
          padding: 16px;
          margin-bottom: 12px;
          width: 100%;
          box-sizing: border-box;
        }
        .item-card > :global(* + *) {
          margin-left: 16px;
        }

        .pending-card {
          align-items: center;
        }

        .pending-thumbnail {
          width: 64px;
          height: 64px;
          border-radius: 8px;
          overflow: hidden;
          background: var(--bg-tertiary);
          flex-shrink: 0;
          display: block;
          cursor: pointer;
          transition: opacity var(--transition-fast);
        }

        .pending-thumbnail:hover {
          opacity: 0.8;
        }

        .pending-thumbnail img {
          width: 100%;
          height: 100%;
          object-fit: contain;
          image-rendering: pixelated;
          image-rendering: -moz-crisp-edges;
          image-rendering: crisp-edges;
        }

        .section-description {
          color: var(--text-muted);
          font-size: 0.9rem;
          margin-bottom: 20px;
        }

        .section h3 a {
          color: var(--text-primary);
          text-decoration: none;
          transition: color var(--transition-fast);
        }

        .section h3 a:hover {
          color: var(--accent-cyan);
        }

        .item-info {
          flex: 1;
          min-width: 0;
          overflow: hidden;
        }

        .item-notes {
          color: var(--text-secondary);
          font-size: 0.9rem;
          margin: 8px 0;
        }

        .description-single-line {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          width: 100%;
          display: block;
        }

        .post-author {
          display: flex;
          align-items: center;
          margin-bottom: 6px;
          min-width: 0;
          overflow: hidden;
        }
        .post-author > :global(* + *) {
          margin-left: 6px;
        }

        .author-avatar-small {
          width: 20px;
          height: 20px;
          border-radius: 50%;
          object-fit: cover;
          flex-shrink: 0;
        }

        .author-link {
          color: var(--text-secondary);
          text-decoration: none;
          font-size: 0.85rem;
          transition: color var(--transition-fast);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          flex: 1;
          min-width: 0;
        }

        .author-link:hover {
          color: var(--accent-cyan);
        }

        .anon-reactor {
          color: var(--text-muted);
          font-family: monospace;
          font-size: 0.85rem;
        }

        .reaction-emoji {
          font-size: 1.8rem;
          flex-shrink: 0;
          align-self: center;
          margin-right: 8px;
        }

        .anon-toggle {
          display: flex;
          align-items: center;
          gap: 8px;
          margin-bottom: 12px;
          color: var(--text-secondary);
          font-size: 0.85rem;
          cursor: pointer;
        }

        .pulse-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
        }

        .pulse-chips {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-bottom: 12px;
        }

        .pulse-chip {
          padding: 6px 12px;
          border-radius: 16px;
          background: var(--bg-tertiary);
          color: var(--text-muted);
          font-size: 0.85rem;
          transition: all var(--transition-fast);
        }

        .pulse-chip.active {
          background: var(--accent-cyan);
          color: var(--bg-primary);
        }

        .pulse-line .author-link {
          flex: 0 1 auto;
        }

        .pulse-verb {
          color: var(--text-muted);
          font-size: 0.85rem;
          white-space: nowrap;
        }

        .badge.badge-flag {
          background: rgba(239, 68, 68, 0.15);
          color: #ef4444;
        }

        .badge.badge-new {
          background: rgba(255, 184, 78, 0.15);
          color: var(--warning, #ffb84e);
        }

        .author-context {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 4px 12px;
          margin: 6px 0 0 0;
          color: var(--text-secondary);
          font-size: 0.8rem;
        }

        .author-context a {
          color: var(--accent-cyan);
        }

        .author-context .badge {
          margin-left: 0;
        }

        .actor-filter {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 6px;
          margin: 0 0 12px 0;
          color: var(--text-secondary);
          font-size: 0.85rem;
        }

        .actor-filter-clear,
        .actor-filter-set {
          padding: 2px 8px;
          border-radius: 4px;
          background: var(--bg-tertiary);
          color: var(--text-muted);
          font-size: 0.75rem;
          cursor: pointer;
        }

        .actor-filter-clear {
          margin-left: 6px;
        }

        .actor-filter-set {
          margin-left: 8px;
          opacity: 0.7;
        }

        .actor-filter-set:hover,
        .actor-filter-clear:hover {
          opacity: 1;
          color: var(--text-primary);
        }

        .item-date {
          color: var(--text-muted);
          font-size: 0.8rem;
          margin: 4px 0 0 0;
        }

        .item-actions {
          display: flex;
          flex-wrap: wrap;
          margin: -4px;
        }
        .item-actions > :global(*) {
          margin: 4px;
        }

        .item-actions-vertical {
          flex-direction: column;
          flex-wrap: nowrap;
          align-items: stretch;
          margin: 0;
        }
        .item-actions-vertical > :global(*) {
          margin: 0;
        }
        .item-actions-vertical > :global(* + *) {
          margin-top: 8px;
        }

        .action-btn {
          padding: 8px 16px;
          background: var(--bg-tertiary);
          color: var(--text-secondary);
          border-radius: 6px;
          font-size: 0.85rem;
          transition: all var(--transition-fast);
        }

        .item-actions-vertical .action-btn {
          padding: 8px;
          text-align: center;
          min-width: 40px;
        }

        .action-btn:hover {
          background: var(--accent-cyan);
          color: var(--bg-primary);
        }

        .action-btn.danger:hover {
          background: #ef4444;
        }

        .action-btn.success:hover {
          background: #10b981;
        }

        .action-btn.secondary:hover {
          background: var(--text-muted);
        }

        .action-btn.stats {
          background: rgba(0, 212, 255, 0.2);
          color: #00d4ff;
        }

        .action-btn.stats:hover {
          background: rgba(0, 212, 255, 0.3);
        }

        .badge {
          margin-left: 8px;
          padding: 2px 8px;
          background: var(--bg-tertiary);
          border-radius: 4px;
          font-size: 0.8rem;
          color: var(--text-muted);
        }

        .provenance-line {
          font-size: 0.78rem;
          color: var(--text-muted);
          margin: 2px 0 0;
        }

        .provenance-line :global(a) {
          color: rgba(168, 85, 247, 0.9);
          text-decoration: none;
        }

        .provenance-line :global(a:hover) {
          text-decoration: underline;
        }

        .sever-btn {
          margin-left: 4px;
          padding: 0 4px;
          background: transparent;
          border: none;
          cursor: pointer;
          font-size: 0.78rem;
          opacity: 0.6;
        }

        .sever-btn:hover {
          opacity: 1;
        }

        .load-more {
          display: block;
          width: 100%;
          padding: 12px;
          background: var(--bg-secondary);
          color: var(--accent-cyan);
          border-radius: 8px;
          margin-top: 16px;
          transition: all var(--transition-fast);
        }

        .load-more:hover:not(:disabled) {
          background: var(--bg-tertiary);
        }

        .load-more:disabled {
          opacity: 0.5;
        }

        .notes-search {
          display: flex;
          margin-bottom: 20px;
        }
        .notes-search > :global(* + *) {
          margin-left: 12px;
        }

        .notes-search input {
          flex: 1;
          padding: 12px 16px;
        }

        .note-form {
          margin-bottom: 24px;
        }

        .note-form textarea {
          width: 100%;
          min-height: 100px;
          padding: 12px;
          margin-bottom: 12px;
          resize: vertical;
        }

        .notes-list h3 {
          margin-bottom: 12px;
        }
      `}</style>
    </Layout>
  );
}
