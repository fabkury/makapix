import Link from 'next/link';
import StoreBadges from './StoreBadges';

/** Makapix Editor, in the yellow of its own store pages. */
export default function EditorBand({ heading: Heading = 'h2' }: { heading?: 'h1' | 'h2' }) {
  return (
    <section className="band on-color">
      <div className="inner">
        <div className="text">
          <Heading>Draw yours in Makapix Editor.</Heading>
          <p>An animation studio and the whole Club, in one free app. Works offline.</p>
          <ul>
            <li>
              <b>34</b> tools
            </li>
            <li>
              <b>1,024</b> frames
            </li>
            <li>
              <b>128</b> layers
            </li>
          </ul>
          <StoreBadges />
          <p className="divoom">
            <b>On Divoom?</b> <Link href="/divoom-import">Import your art</Link> here on the website.
          </p>
        </div>
        <div className="phone" role="img" aria-label="Makapix Editor on a phone" />
      </div>
      <style jsx>{`
        .band {
          --ground: var(--yellow);
          --ink: #16151c;
          overflow: hidden;
        }
        .inner {
          display: grid;
          grid-template-columns: minmax(0, 6fr) minmax(0, 5fr);
          gap: 56px;
          max-width: 1328px;
          margin: 0 auto;
          padding: 0 var(--page-pad);
        }
        .text {
          padding-block: clamp(48px, 6.4vw, 100px);
        }
        .text > :global(h1),
        .text > :global(h2) {
          font-size: clamp(30px, 4.6vw, 62px);
          letter-spacing: -0.04em;
          line-height: 1.02;
        }
        p {
          max-width: 32em;
          margin-top: 20px;
          font-size: 19px;
          line-height: 1.5;
        }
        ul {
          display: flex;
          flex-wrap: wrap;
          gap: 12px;
          margin: 28px 0;
          padding: 0;
          list-style: none;
        }
        li {
          min-width: 110px;
          padding: 12px 18px 10px;
          border-radius: var(--radius-lg);
          background: var(--ink);
          color: #fff;
          font-size: 14px;
          font-weight: 600;
        }
        li b {
          display: block;
          font-family: var(--font-display);
          font-stretch: 125%;
          font-size: 32px;
          font-weight: 850;
          letter-spacing: -0.03em;
          line-height: 1;
        }
        .divoom {
          font-size: 17px;
        }
        .divoom :global(a) {
          color: inherit;
          text-decoration: underline;
          text-underline-offset: 0.2em;
        }
        .phone {
          min-height: 420px;
          margin-right: calc(var(--page-pad) * -1);
          background: url(/app/editor.webp) top center / cover no-repeat;
        }
        @media (max-width: 1100px) {
          .inner {
            grid-template-columns: minmax(0, 1fr);
            gap: 0;
          }
          .text {
            padding-bottom: 32px;
          }
          .phone {
            min-height: 110vw;
            margin-left: calc(var(--page-pad) * -1);
          }
        }
      `}</style>
    </section>
  );
}
