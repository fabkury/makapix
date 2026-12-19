interface KpiCardProps {
  label: string;
  value: string;
  /** Fine print explaining how the number is computed; also shown on hover. */
  hint?: string;
  /** The same number for the period before; shows the change when given. */
  previous?: number | null;
  /** The number behind `value`, needed to compute the change. */
  current?: number | null;
}

// "+12%" / "−5%" against the period before. Neutral wording and color on
// purpose: up is good for members and bad for errors.
function changeText(current?: number | null, previous?: number | null): string | null {
  if (current == null || previous == null) return null;
  if (previous === 0) return current === 0 ? 'no change' : 'none before';
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return 'no change';
  return `${pct > 0 ? '+' : '−'}${Math.abs(pct).toLocaleString()}%`;
}

export default function KpiCard({ label, value, hint, previous, current }: KpiCardProps) {
  const change = changeText(current, previous);
  return (
    <div className="kpi-card" title={hint}>
      <div className={hint ? 'kpi-label kpi-label-hinted' : 'kpi-label'}>{label}</div>
      <div className="kpi-value">{value}</div>
      {change && (
        <div className="kpi-change" title={`Period before: ${(previous ?? 0).toLocaleString()}`}>
          {change} <span>vs before</span>
        </div>
      )}
      <style jsx>{`
        .kpi-card {
          background: var(--bg-card, #16161f);
          border: 1px solid rgba(255, 255, 255, 0.06);
          border-radius: 12px;
          padding: 14px 16px;
          min-width: 0;
        }

        .kpi-label {
          font-size: 0.7rem;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          color: var(--text-muted, #6a6a80);
          margin-bottom: 6px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .kpi-label-hinted {
          text-decoration: underline dotted rgba(255, 255, 255, 0.3);
          text-underline-offset: 3px;
          cursor: help;
        }

        .kpi-change {
          margin-top: 4px;
          font-size: 0.75rem;
          color: var(--text-secondary, #a0a0b8);
          white-space: nowrap;
        }

        .kpi-change span {
          color: var(--text-muted, #6a6a80);
        }

        .kpi-value {
          font-size: 1.5rem;
          font-weight: 700;
          color: var(--text-primary, #e8e8f0);
          line-height: 1.2;
        }
      `}</style>
    </div>
  );
}
