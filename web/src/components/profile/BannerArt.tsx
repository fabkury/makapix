import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface BannerCrop {
  /** Rows of art pixels shown, and the first of them. */
  rows: number;
  top: number;
  /** Rows left out, above and below together. */
  hiddenRows: number;
  /** Columns shown, and the first of them. */
  columns: number;
  left: number;
  /** CSS pixels per art pixel. */
  scale: number;
}

/**
 * Which part of an artwork a banner shows, in whole art pixels: none is ever cut
 * in the middle (owner's rule, docs/profile-banner/ B10).
 *
 * The width is given, so a whole number of columns is stretched over it: all of
 * them, unless the artwork is so flat that it would not reach the height. The
 * height is not given, only wished for: it becomes the nearest whole number of
 * rows. `position` runs from the top rows (0) to the bottom ones (100).
 */
export function cropToWholePixels(
  art: { width: number; height: number },
  width: number,
  wishedHeight: number,
  position: number,
): BannerCrop {
  const columns = Math.min(art.width, Math.max(1, Math.floor((width * art.height) / wishedHeight)));
  const scale = width / columns;
  const rows = Math.min(art.height, Math.max(1, Math.round(wishedHeight / scale)));
  return {
    rows,
    top: Math.round((position / 100) * (art.height - rows)),
    hiddenRows: art.height - rows,
    columns,
    left: Math.floor((art.width - columns) / 2),
    scale,
  };
}

interface BannerArtProps {
  src: string;
  /** The canvas, when it is known before the image has loaded. */
  width?: number;
  height?: number;
  /** 0 = top rows, 100 = bottom rows. */
  position: number;
  wishedHeight: number;
  onCrop?: (crop: BannerCrop) => void;
}

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** An artwork as a full-width banner made of whole art pixels. */
export default function BannerArt({ src, width, height, position, wishedHeight, onCrop }: BannerArtProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const [loaded, setLoaded] = useState<{ src: string; width: number; height: number } | null>(null);

  useIsomorphicLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setRoom(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const art = width && height ? { width, height } : loaded?.src === src ? loaded : null;
  const crop = art && room ? cropToWholePixels(art, room, wishedHeight, position) : null;

  useEffect(() => {
    if (crop) onCrop?.(crop);
  });

  let frame: React.CSSProperties = { height: wishedHeight };
  let image: React.CSSProperties = { visibility: 'hidden' };
  if (art && crop) {
    // The rows shown are stretched onto a whole number of pixels, a fraction of a
    // percent away from square. So every edge of the banner is also the edge of an
    // art pixel, on any screen, and no browser has anything to round.
    const height = Math.round(crop.rows * crop.scale);
    frame = { height };
    image = {
      width: art.width,
      height: art.height,
      // Cut on the artwork's own grid: where a zoomed browser puts the frame's edge
      // between two screen pixels, the next row still cannot show
      clipPath: `inset(${crop.top}px ${art.width - crop.left - crop.columns}px ${art.height - crop.top - crop.rows}px ${crop.left}px)`,
      transform: `scale(${crop.scale}, ${height / crop.rows}) translate(${-crop.left}px, ${-crop.top}px)`,
    };
  }

  return (
    <div ref={ref} className="banner-art">
      <div className="frame" style={frame}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt=""
          className="pixel-art"
          draggable={false}
          style={image}
          data-enlarged={crop?.scale}
          onLoad={(e) =>
            setLoaded({ src, width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })
          }
        />
      </div>
      <style jsx>{`
        .banner-art {
          width: 100%;
          background: #000;
        }
        .frame {
          position: relative;
          overflow: hidden;
        }
        img {
          position: absolute;
          top: 0;
          left: 0;
          display: block;
          max-width: none;
          transform-origin: 0 0;
        }
      `}</style>
    </div>
  );
}
