import GuideDoors from '../../components/GuideDoors';
import Layout from '../../components/Layout';
import SiteFooter from '../../components/SiteFooter';

/** Where "Guides" leads: there are two of them. */
export default function GuidesPage() {
  return (
    <Layout title="Guides" description="Two guides to Makapix Club: one for artists, one for makers of displays.">
      <h1>Guides</h1>
      <GuideDoors />
      <SiteFooter />
      <style jsx>{`
        h1 {
          padding: clamp(28px, 4vw, 56px) var(--page-pad);
          font-size: clamp(36px, 6vw, 84px);
          letter-spacing: -0.045em;
        }
      `}</style>
    </Layout>
  );
}
