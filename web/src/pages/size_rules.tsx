import Link from 'next/link';
import Layout from '../components/Layout';
import { FreeSizes, SmallSizes, SquareSizes } from '../components/SizeFigures';

export default function SizeRulesPage() {
  return (
    <Layout title="Size Rules" description="Canvas and file size guidelines for Makapix Club">
      <div className="size-rules">
        <h1>Size rules</h1>

        <SquareSizes />

        <section>
          <h2>Under 128 pixels</h2>
          <p>Only these sizes.</p>
          <SmallSizes />
        </section>

        <section>
          <h2>128 to 256 pixels</h2>
          <div className="free">
            <FreeSizes />
            <p>
              Any size, square or not: the corner can land anywhere in the blue area. Both sides must be at least 128,
              and at most <strong>256</strong>.
            </p>
          </div>
        </section>

        <section>
          <h2>The file</h2>
          <p>
            At most <strong>5 MiB</strong>.
          </p>
          <table>
            <thead>
              <tr>
                <th />
                <th>Animation</th>
                <th>Transparency</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>WebP, GIF</th>
                <td>Yes</td>
                <td>Yes</td>
              </tr>
              <tr>
                <th>PNG</th>
                <td>No APNG</td>
                <td>Yes</td>
              </tr>
              <tr>
                <th>BMP</th>
                <td>No</td>
                <td>No</td>
              </tr>
            </tbody>
          </table>
        </section>

        <p className="back">
          <Link href="/contribute">Back to Contribute</Link>
        </p>
      </div>

      <style jsx>{`
        .size-rules {
          /* The squares (504 px), and room between them */
          --px: min(1px, calc((100vw - 2 * var(--page-pad) - 60px) / 504));
          max-width: calc(680px + 2 * var(--page-pad));
          margin: 0 auto;
          padding: 32px var(--page-pad) 64px;
        }
        h1 {
          margin-bottom: 32px;
          font-size: clamp(30px, 4vw, 44px);
        }
        section {
          margin-top: 48px;
          padding-top: 32px;
          border-top: 1px solid #2c2e3a;
        }
        h2 {
          margin-bottom: 10px;
          font-size: 24px;
        }
        p {
          margin-bottom: 24px;
          color: var(--text-secondary);
          line-height: 1.5;
        }
        strong {
          color: var(--text-primary);
        }
        .free {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 20px 32px;
          margin-top: 20px;
        }
        .free p {
          flex: 1 1 240px;
          margin: 0;
        }
        table {
          width: 100%;
          border-collapse: collapse;
          font-size: 15px;
          text-align: left;
        }
        th,
        td {
          padding: 10px 12px 10px 0;
          border-bottom: 1px solid #2c2e3a;
        }
        td,
        thead th {
          color: var(--text-secondary);
          font-weight: 400;
        }
        .back {
          margin: 40px 0 0;
        }
        .back :global(a) {
          color: var(--accent-cyan);
        }
      `}</style>
    </Layout>
  );
}
