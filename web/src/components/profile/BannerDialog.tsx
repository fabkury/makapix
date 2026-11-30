import { useCallback, useEffect, useRef, useState } from "react";
import Button from "../kit/Button";
import { Slider } from "../kit/Slider";
import {
  authenticatedFetch,
  removeProfileBanner,
  setProfileBanner,
} from "../../lib/api";
import { ensureCompatibleArtUrl } from "../../utils/imageCompat";
import type { ProfileBanner } from "../../types/profile";

interface Candidate {
  postSqid: string;
  artUrl: string;
}

interface PickerSource {
  /** The member's user_key (feeds the "My artworks" and "Reacted" lists). */
  userKey: string;
  highlights: Candidate[];
}

interface BannerDialogProps {
  open: boolean;
  onClose: () => void;
  /** The artwork to start with: the one being viewed, or the current banner. */
  initial: (Candidate & { position?: number }) | null;
  /** The member has a banner now, so removing it is offered. */
  hasBanner?: boolean;
  /** Offer the artwork picker (profile edit). */
  picker?: PickerSource;
  onSaved?: (banner: ProfileBanner | null) => void;
}

type PickerTab = "mine" | "reacted" | "highlights";

interface FeedPost {
  public_sqid: string;
  art_url: string;
  frame_count?: number;
  owner_id: string;
  public_visibility?: boolean;
}

interface FeedState {
  items: Candidate[];
  cursor: string | null;
  loaded: boolean;
  loading: boolean;
  failed: boolean;
}

const EMPTY_FEED: FeedState = {
  items: [],
  cursor: null,
  loaded: false,
  loading: false,
  failed: false,
};

const TAB_LABELS: Record<PickerTab, string> = {
  mine: "My artworks",
  reacted: "Reacted",
  highlights: "Highlights",
};

/**
 * Choose, reposition or remove the profile banner (docs/profile-banner/).
 *
 * The banner is any community artwork, shown cover-cropped across the profile
 * header; the member sets the vertical focus by dragging the preview or with
 * the slider. Opened from an artwork's menu ("Use as profile banner") with
 * that artwork, or from profile edit with the picker.
 */
export default function BannerDialog({
  open,
  onClose,
  initial,
  hasBanner = false,
  picker,
  onSaved,
}: BannerDialogProps) {
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [position, setPosition] = useState(50);
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [tab, setTab] = useState<PickerTab>("mine");
  const [feeds, setFeeds] = useState<Record<"mine" | "reacted", FeedState>>({
    mine: EMPTY_FEED,
    reacted: EMPTY_FEED,
  });

  const frameRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<{ y: number; position: number } | null>(null);

  const initialSqid = initial?.postSqid ?? null;
  const initialUrl = initial?.artUrl ?? null;
  const initialPosition = initial?.position ?? 50;

  // Start fresh each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setCandidate(
      initialSqid && initialUrl
        ? { postSqid: initialSqid, artUrl: initialUrl }
        : null,
    );
    setPosition(initialPosition);
    setBusy(null);
    setError(null);
    setDone(false);
    setTab("mine");
    setFeeds({ mine: EMPTY_FEED, reacted: EMPTY_FEED });
  }, [open, initialSqid, initialUrl, initialPosition]);

  const userKey = picker?.userKey;

  const loadFeed = useCallback(
    async (which: "mine" | "reacted", cursor: string | null) => {
      if (!userKey) return;
      setFeeds((f) => ({
        ...f,
        [which]: { ...f[which], loading: true, failed: false },
      }));
      try {
        const params = new URLSearchParams({ limit: "48", order: "desc" });
        if (which === "mine") {
          params.set("owner_id", userKey);
          params.set("sort", "created_at");
        } else {
          params.set("reacted_by", userKey);
          params.set("sort", "reacted_at");
        }
        if (cursor) params.set("cursor", cursor);
        const base = process.env.NEXT_PUBLIC_API_BASE_URL || "";
        const resp = await authenticatedFetch(`${base}/api/post?${params}`);
        if (!resp.ok) throw new Error("load failed");
        const data = (await resp.json()) as {
          items: FeedPost[];
          next_cursor: string | null;
        };
        const items = data.items
          // Someone else's artwork must be approved for public release.
          .filter(
            (p) => p.owner_id === userKey || p.public_visibility !== false,
          )
          .map((p) => ({
            postSqid: p.public_sqid,
            artUrl: ensureCompatibleArtUrl(p.art_url, p.frame_count),
          }));
        setFeeds((f) => ({
          ...f,
          [which]: {
            items: cursor ? [...f[which].items, ...items] : items,
            cursor: data.next_cursor,
            loaded: true,
            loading: false,
            failed: false,
          },
        }));
      } catch {
        setFeeds((f) => ({
          ...f,
          [which]: { ...f[which], loaded: true, loading: false, failed: true },
        }));
      }
    },
    [userKey],
  );

  // Fetch a list the first time its tab is shown.
  useEffect(() => {
    if (!open || !userKey || tab === "highlights") return;
    const feed = feeds[tab];
    if (!feed.loaded && !feed.loading) void loadFeed(tab, null);
  }, [open, userKey, tab, feeds, loadFeed]);

  if (!open) return null;

  const working = busy !== null;

  // Dragging the preview moves the artwork under the frame, so the focus
  // moves the opposite way; the travel is the part of the artwork cropped off.
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (working) return;
    dragRef.current = { y: e.clientY, position };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const frame = frameRef.current;
    const img = imgRef.current;
    if (!drag || !frame || !img || !img.naturalWidth) return;
    const shown = Math.max(
      frame.clientHeight,
      (frame.clientWidth * img.naturalHeight) / img.naturalWidth,
    );
    const travel = shown - frame.clientHeight;
    if (travel <= 0) return;
    const next = drag.position - ((e.clientY - drag.y) / travel) * 100;
    setPosition(Math.round(Math.min(100, Math.max(0, next))));
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };

  const save = async () => {
    if (!candidate || working) return;
    setBusy("save");
    setError(null);
    try {
      const banner = await setProfileBanner(candidate.postSqid, position);
      onSaved?.(banner);
      if (picker) onClose();
      else setDone(true);
    } catch (e) {
      const err = e as Error & { status?: number; code?: string };
      if (err.status === 429) {
        setError("You're changing your banner too fast. Try again later.");
      } else if (err.code === "banner_post_not_eligible") {
        setError(
          "This artwork can't be a banner. Another member's artwork must be approved for public release first.",
        );
      } else {
        setError(err.message || "Could not set your banner. Please try again.");
      }
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (working) return;
    setBusy("remove");
    setError(null);
    try {
      await removeProfileBanner();
      onSaved?.(null);
      onClose();
    } catch (e) {
      setError(
        (e as Error).message || "Could not remove your banner. Please try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  const tabItems: Candidate[] =
    tab === "highlights" ? (picker?.highlights ?? []) : feeds[tab].items;
  const feed = tab === "highlights" ? null : feeds[tab];

  return (
    <div className="banner-overlay" onClick={working ? undefined : onClose}>
      <div
        className="banner-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Profile banner"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="banner-title">
          {done ? "Profile banner updated" : "Profile banner"}
        </h2>

        {done ? (
          <>
            <p className="banner-hint">
              This artwork is now the banner on your profile.
            </p>
            <div className="banner-actions">
              <Button variant="primary" onClick={onClose}>
                Done
              </Button>
            </div>
          </>
        ) : (
          <>
            <div
              ref={frameRef}
              className={`banner-frame ${candidate ? "has-art" : ""}`}
              onPointerDown={candidate ? onPointerDown : undefined}
              onPointerMove={candidate ? onPointerMove : undefined}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            >
              {candidate ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  ref={imgRef}
                  src={candidate.artUrl}
                  alt=""
                  draggable={false}
                  style={{ objectPosition: `50% ${position}%` }}
                />
              ) : (
                <span className="banner-empty">Pick an artwork below</span>
              )}
            </div>

            {candidate && (
              <>
                <div className="banner-slider">
                  <span className="banner-slider-label">Top</span>
                  <Slider
                    min={0}
                    max={100}
                    value={[position]}
                    onValueChange={(v) => setPosition(v[0])}
                    disabled={working}
                  />
                  <span className="banner-slider-label">Bottom</span>
                </div>
                <p className="banner-hint">
                  Drag the preview or use the slider to choose which part
                  shows. The exact crop follows the visitor&apos;s screen width.
                </p>
              </>
            )}

            {picker && (
              <div className="banner-picker">
                <div className="banner-tabs" role="tablist">
                  {(Object.keys(TAB_LABELS) as PickerTab[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      role="tab"
                      aria-selected={tab === t}
                      className={`banner-tab ${tab === t ? "active" : ""}`}
                      onClick={() => setTab(t)}
                    >
                      {TAB_LABELS[t]}
                    </button>
                  ))}
                </div>
                <div className="banner-grid-scroll">
                  {tabItems.length > 0 && (
                    <div className="banner-grid">
                      {tabItems.map((item) => (
                        <button
                          key={item.postSqid}
                          type="button"
                          className={`banner-thumb ${candidate?.postSqid === item.postSqid ? "selected" : ""}`}
                          onClick={() => {
                            if (candidate?.postSqid !== item.postSqid) {
                              setCandidate(item);
                              setPosition(50);
                              setError(null);
                            }
                          }}
                          aria-label="Use this artwork"
                          aria-pressed={candidate?.postSqid === item.postSqid}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={item.artUrl} alt="" loading="lazy" />
                        </button>
                      ))}
                    </div>
                  )}
                  {feed?.loading && <p className="banner-note">Loading…</p>}
                  {feed?.failed && (
                    <p className="banner-note">Could not load artworks.</p>
                  )}
                  {tabItems.length === 0 &&
                    (feed ? feed.loaded && !feed.loading && !feed.failed : true) && (
                      <p className="banner-note">Nothing here yet.</p>
                    )}
                  {feed && feed.cursor && !feed.loading && (
                    <div className="banner-more">
                      <Button
                        variant="ghost"
                        onClick={() =>
                          void loadFeed(tab as "mine" | "reacted", feed.cursor)
                        }
                      >
                        Load more
                      </Button>
                    </div>
                  )}
                </div>
                <p className="banner-hint">
                  Any artwork can be your banner: open it and choose &ldquo;Use
                  as profile banner&rdquo; from its menu.
                </p>
              </div>
            )}

            {error && <div className="banner-error">{error}</div>}

            <div className="banner-actions">
              {hasBanner && picker && (
                <span className="banner-remove">
                  <Button variant="danger" onClick={remove} disabled={working}>
                    {busy === "remove" ? "Removing…" : "Remove banner"}
                  </Button>
                </span>
              )}
              <Button variant="secondary" onClick={onClose} disabled={working}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={save}
                disabled={working || !candidate}
              >
                {busy === "save" ? "Saving…" : "Set banner"}
              </Button>
            </div>
          </>
        )}
      </div>

      <style jsx>{`
        .banner-overlay {
          position: fixed;
          top: 0;
          right: 0;
          bottom: 0;
          left: 0;
          background: rgba(0, 0, 0, 0.7);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 21000;
          padding: 16px;
        }
        .banner-dialog {
          background: var(--bg-primary);
          border: 1px solid var(--bg-tertiary);
          border-radius: 12px;
          padding: 24px;
          width: 100%;
          max-width: 560px;
          max-height: 92vh;
          overflow-y: auto;
          box-shadow: 0 12px 32px rgba(0, 0, 0, 0.4);
        }
        .banner-title {
          font-size: 1.25rem;
          font-weight: 600;
          color: var(--text-primary);
          margin: 0 0 16px;
        }
        .banner-frame {
          width: 100%;
          aspect-ratio: 4 / 1;
          background: var(--bg-secondary);
          border: 1px solid var(--bg-tertiary);
          overflow: hidden;
          display: flex;
          align-items: center;
          justify-content: center;
          touch-action: none;
          user-select: none;
        }
        .banner-frame.has-art {
          cursor: ns-resize;
        }
        .banner-frame img {
          width: 100%;
          height: 100%;
          object-fit: cover;
          image-rendering: pixelated;
          pointer-events: none;
        }
        .banner-empty {
          color: var(--text-muted);
          font-size: 0.9rem;
        }
        .banner-slider {
          display: flex;
          align-items: center;
          margin-top: 16px;
        }
        .banner-slider-label {
          color: var(--text-secondary);
          font-size: 0.8rem;
          flex-shrink: 0;
        }
        .banner-slider-label:first-child {
          margin-right: 12px;
        }
        .banner-slider-label:last-child {
          margin-left: 12px;
        }
        .banner-hint {
          color: var(--text-secondary);
          font-size: 0.8rem;
          line-height: 1.5;
          margin: 8px 0 0;
        }
        .banner-picker {
          margin-top: 20px;
        }
        .banner-tabs {
          display: flex;
          border-bottom: 1px solid var(--bg-tertiary);
        }
        .banner-tab {
          background: none;
          border: none;
          border-bottom: 2px solid transparent;
          color: var(--text-secondary);
          font-size: 0.9rem;
          padding: 8px 12px;
          cursor: pointer;
        }
        .banner-tab.active {
          color: var(--accent-cyan);
          border-bottom-color: var(--accent-cyan);
        }
        .banner-grid-scroll {
          max-height: 220px;
          overflow-y: auto;
          padding: 12px 0 4px;
        }
        .banner-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
          gap: 8px;
        }
        .banner-thumb {
          aspect-ratio: 1 / 1;
          padding: 0;
          background: var(--bg-secondary);
          border: 2px solid transparent;
          cursor: pointer;
          overflow: hidden;
        }
        .banner-thumb.selected {
          border-color: var(--accent-cyan);
        }
        .banner-thumb img {
          width: 100%;
          height: 100%;
          object-fit: contain;
          image-rendering: pixelated;
          display: block;
        }
        .banner-note {
          color: var(--text-muted);
          font-size: 0.85rem;
          text-align: center;
          margin: 12px 0;
        }
        .banner-more {
          display: flex;
          justify-content: center;
          margin-top: 8px;
        }
        .banner-error {
          background: rgba(239, 68, 68, 0.1);
          color: var(--danger, #ef4444);
          padding: 12px;
          border-radius: 6px;
          font-size: 0.9rem;
          margin-top: 16px;
        }
        .banner-actions {
          display: flex;
          flex-wrap: wrap;
          justify-content: flex-end;
          gap: 12px;
          margin-top: 24px;
        }
        .banner-remove {
          margin-right: auto;
        }
      `}</style>
    </div>
  );
}
