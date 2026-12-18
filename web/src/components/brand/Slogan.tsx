/**
 * "We make pixels." drawn in the logo's own letters: MAKA sits on a five-row
 * pixel grid, PIX is built from solid shapes, and W, E, L, S are drawn to match.
 * The period is a square; pages color it with `--period`.
 */
import { useMemo } from 'react';

// 'X' = a filled cell
const GRID: Record<string, string[]> = {
  M: ['X...X', 'XX.XX', 'X.X.X', 'X...X', 'X...X'],
  A: ['..X..', '.X.X.', '.X.X.', 'XXXXX', 'X...X'],
  K: ['X..X', 'X.X.', 'XX..', 'X.X.', 'X..X'],
  E: ['XXXX', 'X...', 'XXX.', 'X...', 'XXXX'],
  W: ['X...X', 'X...X', 'X.X.X', 'XX.XX', 'X...X'],
};

// Width and outline, 100 units tall
const SOLID: Record<string, [number, string]> = {
  P: [88.5, 'M0 0H48A40.5 40.5 0 0 1 48 81V100H0Z'],
  I: [52, 'M0 0H52V100H0Z'],
  X: [104, 'M0 0H104L77 50L104 100H0L27 50Z'],
  E: [64, 'M0 0H64V30H36V37H60V63H36V70H64V100H0Z'],
  L: [62, 'M0 0H46V68H62V100H0Z'],
  S: [76, 'M27 0H74V30H42V37H49A31.5 31.5 0 0 1 49 100H0V70H35V63H27A31.5 31.5 0 0 1 27 0Z'],
};

function gridWord(text: string, unit: number): { d: string; width: number } {
  let d = '';
  let x = 0;
  for (const letter of text) {
    const rows = GRID[letter];
    if (!rows) {
      x += unit * 2;
      continue;
    }
    rows.forEach((row, j) => {
      for (const run of Array.from(row.matchAll(/X+/g))) {
        const w = (run[0].length * unit).toFixed(2);
        // A hair taller than the cell, so no seam shows between rows
        d += `M${(x + run.index! * unit).toFixed(2)} ${(j * unit).toFixed(2)}h${w}v${(unit + 0.15).toFixed(2)}h-${w}z`;
      }
    });
    x += (rows[0].length + 0.45) * unit;
  }
  return { d, width: x - 0.45 * unit };
}

function solidWord(text: string, x0: number, y: number) {
  let x = x0;
  const shapes = Array.from(text).map((letter, i) => {
    const [width, d] = SOLID[letter];
    const shape = <path key={i} transform={`translate(${x} ${y})`} d={d} />;
    x += width + 3;
    return shape;
  });
  return { shapes, end: x - 3 };
}

/** One line where there is width for it, two lines on phones. */
export default function Slogan() {
  const { one, two } = useMemo(() => {
    const top = gridWord('WE MAKE', 20);
    const right = solidWord('PIXELS', top.width + 52, 0);
    const below = solidWord('PIXELS', 0, 0);
    const width = below.end + 35;
    const unit = width / gridWord('WE MAKE', 1).width;
    const y = 5 * unit + 5;
    const bottom = solidWord('PIXELS', 0, y);
    return {
      one: (
        <svg className="slogan-wide" viewBox={`0 0 ${(right.end + 35).toFixed(1)} 100`} aria-hidden="true">
          <path d={top.d} />
          {right.shapes}
          <rect className="slogan-period" x={right.end + 7} y="72" width="28" height="28" />
        </svg>
      ),
      two: (
        <svg className="slogan-tall" viewBox={`0 0 ${width.toFixed(1)} ${(y + 100).toFixed(1)}`} aria-hidden="true">
          <path d={gridWord('WE MAKE', unit).d} />
          {bottom.shapes}
          <rect className="slogan-period" x={bottom.end + 7} y={y + 72} width="28" height="28" />
        </svg>
      ),
    };
  }, []);

  return (
    <span className="slogan">
      {one}
      {two}
      <style jsx>{`
        .slogan {
          display: block;
        }
        .slogan :global(svg) {
          display: block;
          width: 100%;
          height: auto;
          fill: currentColor;
        }
        .slogan :global(.slogan-tall) {
          display: none;
        }
        .slogan :global(.slogan-period) {
          fill: var(--period, currentColor);
          transition: fill 0.35s;
        }
        @media (max-width: 820px) {
          .slogan :global(.slogan-wide) {
            display: none;
          }
          .slogan :global(.slogan-tall) {
            display: block;
          }
        }
      `}</style>
    </span>
  );
}
