/** The canvas sizes the Club takes, at their true proportions (see /size_rules). */
const SMALL = [
  [8, 8],
  [8, 16],
  [8, 32],
  [16, 16],
  [16, 32],
  [32, 32],
  [32, 64],
  [64, 64],
  [64, 128],
];

export default function CanvasSizes() {
  return (
    <div className="sizes">
      {SMALL.map(([w, h]) => (
        <div key={`${w}x${h}`}>
          <span style={{ width: w, height: h }} />
          {w}×{h}
        </div>
      ))}
      <div>
        <span className="free" style={{ width: 160, height: 200 }} />
        128 to 256, any
      </div>
      <style jsx>{`
        .sizes {
          display: flex;
          flex-wrap: wrap;
          align-items: flex-end;
          gap: 16px 20px;
          margin: 20px 0;
          font-size: 14px;
          font-weight: 600;
          line-height: 1;
        }
        span {
          display: block;
          margin-bottom: 7px;
          background: var(--text-primary);
        }
        .free {
          background: none;
          border: 2px dashed var(--text-primary);
        }
      `}</style>
    </div>
  );
}
