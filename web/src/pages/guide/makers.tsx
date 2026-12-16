import GuidePage, { type Chapter } from '../../components/GuidePage';
import { BuildSymbol } from '../../components/brand/Symbols';

const DOCS = 'https://github.com/fabkury/makapix/blob/main/docs';

const Out = ({ href, children }: { href: string; children: string }) => (
  <a href={href} target="_blank" rel="noopener noreferrer">
    {children}
  </a>
);

function Cover() {
  return (
    <div className="guide-cover maker-cover">
      <div className="inner">
        <div>
          <h1>Build a home for pixels.</h1>
          <p className="lead">
            For makers. If it has a network connection and can decode an image, it can play the Club.
          </p>
        </div>
        <div className="symbol">
          <BuildSymbol />
        </div>
      </div>
      <style jsx>{`
        .maker-cover {
          border-bottom: 1px solid #2c2e3a;
        }
        .lead {
          color: var(--text-secondary);
        }
        .symbol {
          width: 300px;
        }
        @media (max-width: 820px) {
          .symbol {
            display: none;
          }
        }
      `}</style>
    </div>
  );
}

const CHAPTERS: Chapter[] = [
  {
    id: 'way-in',
    title: 'Choose your way in',
    body: (
      <div className="table">
        <table>
          <tbody>
            <tr>
              <th>You have</th>
              <th>Do this</th>
            </tr>
            <tr>
              <td>A browser</td>
              <td>Open the Web Player</td>
            </tr>
            <tr>
              <td>A weekend and a board</td>
              <td>Build a finished project</td>
            </tr>
            <tr>
              <td>Your own idea</td>
              <td>Try it on your laptop first</td>
            </tr>
          </tbody>
        </table>
      </div>
    ),
  },
  {
    id: 'projects',
    title: 'Build a finished project',
    body: (
      <>
        <p>All open source, with parts lists.</p>
        <div className="table">
          <table>
            <tbody>
              <tr>
                <th>Project</th>
                <th>Display</th>
              </tr>
              <tr>
                <td>
                  <Out href="https://github.com/fabkury/p3a">p3a</Out>
                </td>
                <td>720 × 720 touch screen, one board</td>
              </tr>
              <tr>
                <td>
                  <Out href="https://github.com/fabkury/p64">p64</Out>
                </td>
                <td>64 × 64 LEDs, no soldering</td>
              </tr>
              <tr>
                <td>
                  <Out href="https://github.com/billydavis/pixel-jukebox">Pixel Jukebox</Out>
                </td>
                <td>64 × 64 LEDs, sound visualizer</td>
              </tr>
              <tr>
                <td>
                  <Out href="https://github.com/billydavis/orbit-station">Orbit Station</Out>
                </td>
                <td>Five round screens</td>
              </tr>
              <tr>
                <td>
                  <Out href="https://github.com/BlueAndi/Pixelix">Pixelix</Out>
                </td>
                <td>LED matrix firmware</td>
              </tr>
            </tbody>
          </table>
        </div>
      </>
    ),
  },
  {
    id: 'laptop',
    title: 'Try it on your laptop',
    body: (
      <>
        <p>One Python file does everything a player does. No packages.</p>
        <pre>{`curl -O https://raw.githubusercontent.com/fabkury/makapix/main/scripts/test_https_player_api.py
python3 test_https_player_api.py --channel promoted --download 5`}</pre>
        <p>
          It prints a code. Enter it under <b>Manage Players</b>, and art lands in a folder.
        </p>
      </>
    ),
  },
  {
    id: 'register',
    title: 'Register',
    body: (
      <>
        <pre>{`POST https://makapix.club/api/player/provision

{ "device_model": "my-player-v1", "firmware_version": "1.0.0" }`}</pre>
        <p>
          Show the <code>registration_code</code>. The owner has 15 minutes to enter it. Ask for credentials every five
          seconds; 404 means not yet.
        </p>
        <pre>GET https://makapix.club/api/player/{'{player_key}'}/credentials</pre>
        <p>
          Keep the <code>api_token</code>. It is sent once.
        </p>
      </>
    ),
  },
  {
    id: 'connection',
    title: 'Pick a connection',
    body: (
      <div className="table">
        <table>
          <tbody>
            <tr>
              <th />
              <th>HTTPS</th>
              <th>MQTT</th>
            </tr>
            <tr>
              <td>Works by</td>
              <td>Asking</td>
              <td>Staying connected</td>
            </tr>
            <tr>
              <td>Signs in with</td>
              <td>A bearer token</td>
              <td>A client certificate</td>
            </tr>
            <tr>
              <td>Owner can send art</td>
              <td>No</td>
              <td>Yes, live</td>
            </tr>
          </tbody>
        </table>
      </div>
    ),
  },
  {
    id: 'ask',
    title: 'Ask for art',
    body: (
      <>
        <pre>{`POST https://makapix.club/api/player/rpc
Authorization: Bearer mpx_live_…

{ "request_type": "query_posts",
  "channel": "promoted",
  "sort": "random",
  "limit": 10,
  "include_fields": ["width", "height", "frame_count"] }`}</pre>
        <p>
          Channels: <code>all</code>, <code>promoted</code>, <code>user</code>, <code>by_user</code>,{' '}
          <code>hashtag</code>.
        </p>
      </>
    ),
  },
  {
    id: 'show',
    title: 'Show it properly',
    body: (
      <ul>
        <li>
          <b>Larger?</b> Nearest neighbor, whole numbers.
        </li>
        <li>
          <b>Smaller?</b> Smooth it at 95% of its size or less.
        </li>
        <li>
          <b>Don&rsquo;t crop.</b>
        </li>
        <li>
          <b>Keep each frame&rsquo;s timing.</b>
        </li>
      </ul>
    ),
  },
  {
    id: 'tell',
    title: 'Tell the artist',
    body: (
      <>
        <p>Report each artwork you show, so artists see their plays. At most one every 5 seconds.</p>
        <pre>{`POST https://makapix.club/api/player/events/view

{ "post_id": 12345, "timestamp": "2026-12-16T14:00:00Z", "timezone": "",
  "intent": "channel", "play_order": 0, "channel": "promoted" }`}</pre>
      </>
    ),
  },
  {
    id: 'show-us',
    title: 'Show us',
    body: (
      <>
        <p>
          Post a photo on <Out href="https://discord.gg/xk9umcujXV">Discord</Out>. Working projects join the players
          page.
        </p>
        <p>
          Full reference: <Out href={`${DOCS}/player/README.md`}>player guide</Out>,{' '}
          <Out href={`${DOCS}/http-api/README.md`}>HTTP API</Out>, <Out href={`${DOCS}/mqtt-api/README.md`}>MQTT API</Out>
          .
        </p>
      </>
    ),
  },
];

export default function MakerGuide() {
  return (
    <GuidePage
      title="Maker guide"
      description="Build a display that plays pixel art from Makapix Club, from a finished project to your own firmware."
      cover={<Cover />}
      chapters={CHAPTERS}
    />
  );
}
