import Head from "next/head";
import Layout from "../components/Layout";
import EditorBand from "../components/EditorBand";
import SiteFooter from "../components/SiteFooter";

const OG_IMAGE_URL = "https://makapix.club/app/og-app.jpg";

const SCREENSHOTS = [
  { src: "/app/shot-feed.webp", alt: "The Club's feed in the app", caption: "The whole Club" },
  { src: "/app/shot-artwork.webp", alt: "An artwork with reactions and comments", caption: "React, comment, send to players" },
  { src: "/app/shot-editor.webp", alt: "Makapix Editor", caption: "Draw frame by frame" },
  { src: "/app/shot-contribute.webp", alt: "Posting pixel art from the app", caption: "Post it" },
];

export default function AppPage() {
  return (
    <Layout
      title="Get the app"
      description="Makapix Editor and the whole Club in one free app, for iPhone, iPad and Android."
    >
      <Head>
        <meta
          property="og:title"
          content="Makapix Club — now on iOS & Android"
          key="og:title"
        />
        <meta
          property="og:description"
          content="The full animated pixel-art editor and the whole Club, in one app. Download free on the App Store or Google Play."
          key="og:description"
        />
        <meta property="og:image" content={OG_IMAGE_URL} key="og:image" />
        <meta
          property="og:url"
          content="https://makapix.club/app"
          key="og:url"
        />
        <meta
          name="twitter:card"
          content="summary_large_image"
          key="twitter:card"
        />
        <meta name="twitter:image" content={OG_IMAGE_URL} key="twitter:image" />
      </Head>

      <EditorBand heading="h1" />
      <section className="shots">
        {SCREENSHOTS.map((shot) => (
          <figure key={shot.src}>
            <img src={shot.src} alt={shot.alt} loading="lazy" />
            <figcaption>{shot.caption}</figcaption>
          </figure>
        ))}
      </section>
      <SiteFooter />
      <style jsx>{`
        .shots {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 24px;
          max-width: 1104px;
          margin: 0 auto;
          padding: clamp(48px, 6vw, 88px) var(--page-pad);
        }
        img {
          display: block;
          width: 100%;
          border-radius: var(--radius-lg);
        }
        figcaption {
          margin-top: 12px;
          color: var(--text-secondary);
          font-size: 15px;
        }
        @media (max-width: 820px) {
          .shots {
            grid-template-columns: 1fr 1fr;
            gap: 20px 14px;
          }
        }
      `}</style>
    </Layout>
  );
}
