import { ReactNode, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Layout from './Layout';
import SiteFooter from './SiteFooter';

export interface Chapter {
  id: string;
  title: string;
  body: ReactNode;
}

const GUIDES = [
  { href: '/guide/artists', label: 'For artists' },
  { href: '/guide/makers', label: 'For makers' },
];

interface GuidePageProps {
  title: string;
  description: string;
  cover: ReactNode;
  chapters: Chapter[];
  after?: ReactNode;
}

/** A guide: a cover, chapters beside a table of contents, one page. */
export default function GuidePage({ title, description, cover, chapters, after }: GuidePageProps) {
  const { pathname } = useRouter();
  const [current, setCurrent] = useState(0);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mark = () => {
      const sections = Array.from(body.current?.querySelectorAll('section') ?? []);
      let n = 0;
      sections.forEach((section, i) => {
        if (section.getBoundingClientRect().top < window.innerHeight * 0.35) n = i;
      });
      setCurrent(n);
    };
    mark();
    window.addEventListener('scroll', mark, { passive: true });
    return () => window.removeEventListener('scroll', mark);
  }, []);

  return (
    <Layout title={title} description={description}>
      {cover}
      <div className="guide">
        <div className="side">
          <nav className="switch" aria-label="Guides">
            {GUIDES.map(({ href, label }) => (
              <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}>
                {label}
              </Link>
            ))}
          </nav>
          <nav className="contents" aria-label="Chapters">
            <ol>
              {chapters.map((chapter, i) => (
                <li key={chapter.id}>
                  <a href={`#${chapter.id}`} className={i === current ? 'on' : undefined}>
                    <i>{i + 1}</i>
                    {chapter.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        </div>
        <div className="chapters" ref={body}>
          {chapters.map((chapter) => (
            <section key={chapter.id} id={chapter.id}>
              <h2>{chapter.title}</h2>
              {chapter.body}
            </section>
          ))}
          {after}
        </div>
      </div>
      <SiteFooter />
      <style jsx>{`
        .guide {
          display: grid;
          grid-template-columns: 260px minmax(0, 1fr);
          gap: clamp(32px, 6vw, 96px);
          max-width: 1328px;
          margin: 0 auto;
          padding: 48px var(--page-pad) 80px;
        }
        .side {
          position: sticky;
          top: 76px;
          align-self: start;
        }
        ol {
          padding: 0;
          list-style: none;
          border-top: 1px solid #2c2e3a;
        }
        .switch {
          display: flex;
          gap: 4px;
          margin-bottom: 20px;
          padding: 4px;
          border-radius: var(--radius);
          background: var(--bg-secondary);
        }
        .switch :global(a) {
          flex: 1;
          padding: 9px 8px;
          border-radius: 7px;
          color: var(--text-secondary);
          font-size: 15px;
          font-weight: 600;
          text-align: center;
          text-decoration: none;
        }
        .switch :global(a:hover) {
          color: var(--text-primary);
        }
        .switch :global(a[aria-current]) {
          background: var(--text-primary);
          color: var(--bg-primary);
        }
        .contents a {
          display: flex;
          gap: 12px;
          padding: 10px 0;
          border-bottom: 1px solid #2c2e3a;
          color: var(--text-secondary);
          font-weight: 600;
          line-height: 1.3;
          text-decoration: none;
        }
        .contents i {
          width: 1.5em;
          border-radius: 6px;
          font-style: normal;
          font-weight: 800;
          text-align: center;
        }
        .contents a:hover,
        .contents a.on {
          color: var(--text-primary);
        }
        .contents a.on i {
          background: var(--text-primary);
          color: var(--bg-primary);
        }
        .chapters section {
          max-width: 800px;
          padding-bottom: 52px;
          scroll-margin-top: 76px;
        }
        .chapters h2 {
          margin-bottom: 18px;
          font-size: clamp(26px, 3.1vw, 42px);
        }
        .chapters :global(p),
        .chapters :global(ul),
        .chapters :global(section ol) {
          max-width: 42em;
          margin-bottom: 16px;
          line-height: 1.6;
        }
        .chapters :global(ul),
        .chapters :global(section ol) {
          padding-left: 1.2em;
        }
        .chapters :global(li) {
          margin-bottom: 8px;
        }
        .chapters :global(.quiet) {
          color: var(--text-secondary);
        }
        .chapters :global(.yellow-box) {
          max-width: 700px;
          margin: 20px 0;
          padding: 20px 24px;
          border-radius: var(--radius-lg);
          background: var(--yellow);
          color: #16151c;
        }
        .chapters :global(.yellow-box p) {
          margin: 0;
        }
        .chapters :global(.table) {
          margin: 16px 0;
          overflow-x: auto;
        }
        .chapters :global(table) {
          width: 100%;
          border-collapse: collapse;
          font-size: 15px;
        }
        .chapters :global(th),
        .chapters :global(td) {
          padding: 11px 16px 11px 0;
          border-bottom: 1px solid #2c2e3a;
          text-align: left;
          vertical-align: top;
        }
        .chapters :global(th) {
          border-bottom: 2px solid var(--text-primary);
        }
        .chapters :global(td:first-child) {
          font-weight: 700;
        }
        .chapters :global(pre) {
          margin: 18px 0;
          padding: 18px 20px;
          overflow-x: auto;
          border-radius: var(--radius);
          background: #17181f;
          font:
            14px/1.6 ui-monospace,
            'SF Mono',
            Menlo,
            Consolas,
            monospace;
        }
        .chapters :global(code) {
          font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
          font-size: 0.92em;
        }
        @media (max-width: 1100px) {
          .guide {
            grid-template-columns: minmax(0, 1fr);
          }
          .side {
            position: static;
          }
        }
      `}</style>
      <style jsx global>{`
        .guide-cover h1 {
          font-size: clamp(36px, 6vw, 84px);
          letter-spacing: -0.045em;
          line-height: 0.98;
        }
        .guide-cover .inner {
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          align-items: center;
          gap: 48px;
          max-width: 1328px;
          margin: 0 auto;
          padding: clamp(28px, 4vw, 56px) var(--page-pad);
        }
        .guide-cover .lead {
          max-width: 32em;
          margin-top: 18px;
          font-size: 19px;
        }
      `}</style>
    </Layout>
  );
}
