import { useEffect, useState } from 'react';

const STORES = [
  {
    key: 'ios',
    href: 'https://apps.apple.com/us/app/makapix-club/id6788845118',
    badge: '/app/appstore-badge.svg',
    alt: 'Download on the App Store',
    qr: '/app/appstore-qr.svg',
    qrAlt: 'QR code for the App Store',
  },
  {
    key: 'android',
    href: 'https://play.google.com/store/apps/details?id=club.makapix.app',
    badge: '/app/play-badge.svg',
    alt: 'Get it on Google Play',
    qr: '/app/play-qr.svg',
    qrAlt: 'QR code for Google Play',
  },
];

/** On a phone, its own store. Elsewhere both, with codes to scan. */
export default function StoreBadges() {
  const [platform, setPlatform] = useState<string | null>(null);

  useEffect(() => {
    const agent = navigator.userAgent || '';
    // iPadOS reports itself as a Mac with a touch screen
    if (/iPad|iPhone|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
      setPlatform('ios');
    } else if (/Android/i.test(agent)) {
      setPlatform('android');
    }
  }, []);

  return (
    <div className="stores">
      {STORES.filter((store) => !platform || store.key === platform).map((store) => (
        <div key={store.key}>
          {!platform && <img className="qr" src={store.qr} alt={store.qrAlt} width={104} height={104} />}
          <a href={store.href} target="_blank" rel="noopener noreferrer">
            <img className="badge" src={store.badge} alt={store.alt} height={52} />
          </a>
        </div>
      ))}
      <style jsx>{`
        .stores {
          display: flex;
          flex-wrap: wrap;
          align-items: flex-end;
          gap: 16px 24px;
        }
        .qr {
          display: block;
          margin-bottom: 10px;
          padding: 6px;
          border-radius: var(--radius);
          background: #fff;
        }
        .badge {
          display: block;
          width: auto;
          height: 52px;
        }
        @media (max-width: 820px) {
          .qr {
            display: none;
          }
        }
      `}</style>
    </div>
  );
}
