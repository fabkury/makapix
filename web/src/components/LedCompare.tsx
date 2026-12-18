import { useEffect, useState } from 'react';
import { ensureCompatibleArtUrl } from '../utils/imageCompat';
import type { StageArt } from './ArtStage';

/**
 * One artwork twice: as drawn, and as an LED matrix would light it. Drag to
 * compare. The lit side is built from layers of the same animated image, so it
 * plays in step: light spilling over the board, a halo around each lamp, the
 * lamp, and its hot center, over the unlit lamps.
 */
export default function LedCompare({ art }: { art: StageArt }) {
  const [lamp, setLamp] = useState(9);
  const [split, setSplit] = useState(50);
  const size = Math.max(art.width, art.height);

  useEffect(() => {
    const measure = () => {
      const width = document.documentElement.clientWidth;
      const room = width > 1100 ? 576 : Math.min(width - 32, 576);
      setLamp(Math.max(2, Math.floor(room / size)));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [size]);

  const src = ensureCompatibleArtUrl(art.art_url, art.frame_count);
  const layer = (name: string) => <img key={name} src={src} alt="" className={`pixel-art ${name}`} />;

  return (
    <div>
      <div
        className="compare"
        style={
          {
            width: art.width * lamp,
            height: art.height * lamp,
            '--lamp': `${lamp}px`,
            '--split': `${split}%`,
          } as React.CSSProperties
        }
      >
        <img src={src} alt={art.title} className="pixel-art drawn" />
        <div className="lit">{['spill', 'halo', 'lamp', 'core'].map(layer)}</div>
        <input
          type="range"
          min={0}
          max={100}
          value={split}
          onChange={(e) => setSplit(Number(e.target.value))}
          aria-label="Compare drawn pixels with LED pixels"
        />
        <div className="handle" />
      </div>
      <div className="labels" style={{ width: art.width * lamp }}>
        <span>Drawn</span>
        <span>Lit (simulated)</span>
      </div>
      <style jsx>{`
        .compare {
          position: relative;
          overflow: hidden;
          max-width: 100%;
          border-radius: var(--radius-lg);
          background: #000;
          touch-action: pan-y;
        }
        .compare :global(img) {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
        }
        /* A little dimmer, so the lit side stands out */
        .compare :global(.drawn) {
          filter: brightness(0.9);
        }
        .lit {
          position: absolute;
          inset: 0;
          clip-path: inset(0 0 0 var(--split));
          background: radial-gradient(
                circle closest-side at center,
                #23242c 0 42%,
                #121318 64%,
                transparent 74%
              )
              0 0 / var(--lamp) var(--lamp),
            #050507;
        }
        .lit :global(img) {
          mix-blend-mode: screen;
        }
        .lit :global(.spill) {
          filter: blur(calc(var(--lamp) * 1.5)) saturate(1.5) brightness(1.05);
          opacity: 0.34;
        }
        .lit :global(.halo) {
          --dot: radial-gradient(circle closest-side at center, #000 30%, #0007 72%, #0002 100%) 0 0 / var(--lamp)
            var(--lamp);
          -webkit-mask: var(--dot);
          mask: var(--dot);
          /* Lighter than the color of the lamp: the same hue, at a higher HSV value */
          filter: blur(calc(var(--lamp) * 0.22)) brightness(1.25);
        }
        .lit :global(.lamp) {
          --dot: radial-gradient(circle closest-side at center, #000 54%, transparent 72%) 0 0 / var(--lamp)
            var(--lamp);
          -webkit-mask: var(--dot);
          mask: var(--dot);
          filter: saturate(1.35) brightness(1.1);
        }
        .lit :global(.core) {
          --dot: radial-gradient(circle closest-side at 46% 44%, #000, transparent 44%) 0 0 / var(--lamp) var(--lamp);
          -webkit-mask: var(--dot);
          mask: var(--dot);
          filter: brightness(1.7);
          opacity: 0.55;
        }
        input {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          margin: 0;
          padding: 0;
          opacity: 0;
          cursor: ew-resize;
        }
        .handle {
          position: absolute;
          top: 0;
          bottom: 0;
          left: var(--split);
          width: 4px;
          margin-left: -2px;
          background: #fff;
          pointer-events: none;
        }
        .handle::after {
          content: '';
          position: absolute;
          top: 50%;
          left: 50%;
          width: 28px;
          height: 28px;
          margin: -14px;
          border-radius: 50%;
          background: #fff;
          box-shadow: 0 0 0 3px #000, 0 2px 12px #000;
        }
        input:focus-visible ~ .handle::after {
          box-shadow: 0 0 0 4px var(--accent-cyan);
        }
        .labels {
          display: flex;
          justify-content: space-between;
          max-width: 100%;
          margin-top: 10px;
          color: var(--text-secondary);
          font-size: 14px;
        }
      `}</style>
    </div>
  );
}
