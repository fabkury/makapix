/**
 * Live preview under a hashtag text field: shows the hashtags exactly as they
 * will be registered, however the user typed them (docs/hashtag-input/).
 */
import { MAX_HASHTAGS_PER_POST, parseHashtags } from '../lib/hashtags';

interface HashtagPreviewProps {
  /** The raw text of the hashtag field. */
  value: string;
  /** Maximum number of hashtags kept; pass null for no limit. */
  max?: number | null;
}

export default function HashtagPreview({ value, max = MAX_HASHTAGS_PER_POST }: HashtagPreviewProps) {
  const all = parseHashtags(value);
  if (all.length === 0) return null;
  const tags = max === null ? all : all.slice(0, max);
  const dropped = all.length - tags.length;
  return (
    <div className="hashtag-preview" aria-live="polite" aria-label="Hashtags that will be saved">
      {tags.map((tag) => (
        <span key={tag} className="hashtag-preview-chip">
          #{tag}
        </span>
      ))}
      {dropped > 0 && (
        <span className="hashtag-preview-note">
          Only the first {max} hashtags are kept.
        </span>
      )}
      <style jsx>{`
        .hashtag-preview {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 6px;
          margin-top: 8px;
        }
        .hashtag-preview-chip {
          background: rgba(0, 212, 255, 0.15);
          border: 1px solid rgba(0, 212, 255, 0.35);
          color: var(--accent-cyan);
          padding: 3px 10px;
          border-radius: 16px;
          font-size: 0.8rem;
          font-weight: 500;
          overflow-wrap: anywhere;
        }
        .hashtag-preview-note {
          font-size: 0.8rem;
          color: var(--text-muted);
        }
      `}</style>
    </div>
  );
}
