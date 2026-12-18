import { CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ensureCompatibleArtUrl } from '../utils/imageCompat';

export interface StageArt {
  title: string;
  art_url: string;
  width: number;
  height: number;
  frame_count?: number;
}

interface ArtStageProps {
  art: StageArt;
  /** Most height the artwork may take, in CSS pixels. Phones go by width. */
  maxHeight: (viewportHeight: number) => number;
  /** Plain color behind the artwork. */
  ground?: string;
  /**
   * Repeat the artwork's outermost columns of pixels across the window. For the
   * welcome page only, and never for art whose edges flicker.
   */
  stretchSides?: boolean;
  onError?: () => void;
}

/** Phones below this width give the artwork the whole width. */
export const STAGE_WIDE = 821;

/**
 * The largest size at which the artwork fits. Whole multiples of the canvas, so
 * every pixel is equally large, except on dense screens, where a fraction of a
 * pixel cannot be seen, and where that would waste a third of the room.
 */
export function fitArt(width: number, height: number, maxWidth: number, maxHeight: number) {
  const density = window.devicePixelRatio || 1;
  const fit = Math.min(maxWidth / width, maxHeight / height) * density;
  const whole = Math.floor(fit + 0.001);
  const scale = fit >= 1 && whole / fit >= (density >= 2 ? 0.93 : 0.7) ? whole : fit;
  return { width: (width * scale) / density, height: (height * scale) / density };
}

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** One artwork, as large as the window allows, centered on a plain ground. */
export default function ArtStage({ art, maxHeight, ground = '#000', stretchSides = false, onError }: ArtStageProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number; side: number } | null>(null);
  const maxHeightRef = useRef(maxHeight);
  maxHeightRef.current = maxHeight;

  useIsomorphicLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let lastWidth = 0;
    const measure = () => {
      const room = el.clientWidth;
      const wide = room >= STAGE_WIDE;
      // A phone's browser bars come and go while scrolling: only width matters there
      if (!wide && room === lastWidth) return;
      lastWidth = room;
      const fit = fitArt(art.width, art.height, room, wide ? maxHeightRef.current(window.innerHeight) : room);
      setSize({ ...fit, side: Math.max(0, (room - fit.width) / 2) });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [art.width, art.height]);

  const src = ensureCompatibleArtUrl(art.art_url, art.frame_count);
  const sides: CSSProperties | null =
    stretchSides && size && size.side >= 1
      ? {
          borderStyle: 'solid',
          borderWidth: `0 ${size.side}px`,
          // Slice one column off each side and let it fill the gap
          borderImage: `url("${src}") 0 1 / 0 ${size.side}px stretch`,
        }
      : null;

  return (
    <div className="art-stage" ref={ref} style={{ background: ground }}>
      {sides && <div className="art-sides" style={sides} aria-hidden="true" />}
      <img
        src={src}
        alt={art.title}
        className="pixel-art"
        onError={onError}
        style={size ? { width: size.width, height: size.height } : { width: '100%', maxWidth: 512, visibility: 'hidden' }}
      />
      <style jsx>{`
        .art-stage {
          position: relative;
          display: flex;
          justify-content: center;
          overflow: hidden;
        }
        .art-stage img {
          position: relative;
          display: block;
        }
        .art-sides {
          position: absolute;
          inset: 0;
          image-rendering: pixelated;
          pointer-events: none;
        }
      `}</style>
    </div>
  );
}
