import Link from 'next/link';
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
      <>
        <p>
          A player is anything that asks the Club for art and shows it: an LED matrix, a small touch screen, an old
          tablet. You can have up to 128 of them.
        </p>
        <div className="table">
          <table>
            <tbody>
              <tr>
                <th>You have</th>
                <th>Do this</th>
              </tr>
              <tr>
                <td>A browser</td>
                <td>
                  Open <Link href="/recommended">Recommended</Link> and press <b>Play all</b>. That is the Web Player.
                </td>
              </tr>
              <tr>
                <td>A weekend and a board</td>
                <td>
                  <a href="#projects">Build a finished project</a>. No code to write.
                </td>
              </tr>
              <tr>
                <td>Your own idea</td>
                <td>
                  <a href="#laptop">Try it on your laptop</a> first, then move it to your device.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </>
    ),
  },
  {
    id: 'projects',
    title: 'Build a finished project',
    body: (
      <>
        <p>All are open source and run on ESP32 boards. Each page lists the parts and the steps.</p>
        <div className="table">
          <table>
            <tbody>
              <tr>
                <th>Project</th>
                <th>Display</th>
                <th>To build it</th>
              </tr>
              <tr>
                <td>
                  <Out href="https://github.com/fabkury/p3a">p3a</Out>
                </td>
                <td>720 × 720 touch screen</td>
                <td>One board and a microSD card</td>
              </tr>
              <tr>
                <td>
                  <Out href="https://github.com/fabkury/p64">p64</Out>
                </td>
                <td>64 × 64 LEDs</td>
                <td>Order the parts and a printed shell; no soldering</td>
              </tr>
              <tr>
                <td>
                  <Out href="https://github.com/billydavis/pixel-jukebox">Pixel Jukebox</Out>
                </td>
                <td>64 × 64 LEDs, sound visualizer</td>
                <td>The board plugs into the LED panel</td>
              </tr>
              <tr>
                <td>
                  <Out href="https://github.com/billydavis/orbit-station">Orbit Station</Out>
                </td>
                <td>Five round screens</td>
                <td>Wiring on a breadboard</td>
              </tr>
              <tr>
                <td>
                  <Out href="https://github.com/BlueAndi/Pixelix">Pixelix</Out>
                </td>
                <td>LED matrices of many sizes</td>
                <td>Firmware for many boards, some ready-made</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          p3a, p64 and Pixelix install from your browser, over a USB cable. To join the Club, a player shows a
          six-character code: enter it under <b>Manage Players</b>, in the menu on your profile.
        </p>
      </>
    ),
  },
  {
    id: 'laptop',
    title: 'Try it on your laptop',
    body: (
      <>
        <p>
          One Python file does what a player does: it registers, asks for art and downloads it. No packages to install.
        </p>
        <pre>{`curl -O https://raw.githubusercontent.com/fabkury/makapix/main/scripts/test_https_player_api.py
python3 test_https_player_api.py --channel promoted --download 5`}</pre>
        <p>
          It prints a code. Enter it under <b>Manage Players</b>, and art lands in a folder named{' '}
          <code>mpx_downloads</code>.
        </p>
        <p>
          The next run needs no code. Try <code>--channel hashtag --hashtag landscape</code>, then read the file: it is
          made to be copied into your own player.
        </p>
      </>
    ),
  },
  {
    id: 'register',
    title: 'Register',
    body: (
      <>
        <p>
          This ties a device to its owner&rsquo;s account, once. The device asks for a code, the owner enters it, and
          the device collects its credentials.
        </p>
        <pre>{`POST https://makapix.club/api/player/provision

{ "device_model": "my-player-v1", "firmware_version": "1.0.0" }`}</pre>
        <p>
          You get a <code>player_key</code> and a <code>registration_code</code>. Store the first and show the second.
          The owner has 15 minutes to enter it. Ask for credentials every five seconds; 404 means not yet.
        </p>
        <pre>GET https://makapix.club/api/player/{'{player_key}'}/credentials</pre>
        <p>
          Keep the <code>api_token</code>. It is sent once. If the device loses it, this makes a new one:
        </p>
        <pre>POST https://makapix.club/api/player/{'{player_key}'}/token/rotate</pre>
        <p>
          <b>Keep the player_key secret.</b> Whoever has it can collect the credentials.
        </p>
      </>
    ),
  },
  {
    id: 'connection',
    title: 'Pick a connection',
    body: (
      <>
        <p>
          Start with HTTPS: it is simpler, and works on any network that can open a website. Add MQTT when you want to
          control the player from the website. Both offer the same art, and registering gives you the credentials for
          both.
        </p>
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
                <td>Port</td>
                <td>443</td>
                <td>8883</td>
              </tr>
              <tr>
                <td>Owner can send art</td>
                <td>No</td>
                <td>Yes, live</td>
              </tr>
            </tbody>
          </table>
        </div>
      </>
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
  "criteria": [{ "field": "width", "op": "lte", "value": 64 },
               { "field": "height", "op": "lte", "value": 64 }],
  "include_fields": ["width", "height", "frame_count"] }`}</pre>
        <p>
          You get a list of <code>posts</code>. Download each one&rsquo;s <code>art_url</code>: a PNG, GIF, WebP or BMP
          file of at most 5 MiB.
        </p>
        <div className="table">
          <table>
            <tbody>
              <tr>
                <th>Channel</th>
                <th>Plays</th>
              </tr>
              <tr>
                <td>
                  <code>promoted</code>
                </td>
                <td>Recommended</td>
              </tr>
              <tr>
                <td>
                  <code>all</code>
                </td>
                <td>Recent</td>
              </tr>
              <tr>
                <td>
                  <code>user</code>
                </td>
                <td>The owner&rsquo;s own art</td>
              </tr>
              <tr>
                <td>
                  <code>by_user</code>
                </td>
                <td>
                  One artist; add <code>user_handle</code>
                </td>
              </tr>
              <tr>
                <td>
                  <code>hashtag</code>
                </td>
                <td>
                  One hashtag; add <code>hashtag</code>, without the #
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <ul>
          <li>
            <b>Filter</b> with <code>criteria</code>, as above, so you only get what your display can show.
          </li>
          <li>
            <b>More?</b> Send <code>next_cursor</code> back as <code>cursor</code>. A page has at most 50 artworks.
          </li>
          <li>
            <b>Limit:</b> 60 requests a minute.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: 'show',
    title: 'Show it properly',
    body: (
      <ul>
        <li>
          <b>Larger?</b> Nearest neighbor, whole numbers. On a 720-pixel screen, 64 × 64 art is shown 11 times larger,
          with a thin border.
        </li>
        <li>
          <b>Smaller?</b> Smooth it at 95% of its size or less.
        </li>
        <li>
          <b>Don&rsquo;t crop or stretch.</b> Not all art is square: center it and leave the rest black.
        </li>
        <li>
          <b>Keep each frame&rsquo;s timing.</b> It is in the file, and frames differ.
        </li>
        <li>
          <b>Transparent?</b> Put it on black.
        </li>
        <li>
          <b>Next one?</b> After 30 seconds, or once the animation has played in full.
        </li>
      </ul>
    ),
  },
  {
    id: 'tell',
    title: 'Tell the artist',
    body: (
      <>
        <p>Report each artwork you show, so artists see their plays. At most one report every 5 seconds.</p>
        <pre>{`POST https://makapix.club/api/player/events/view
Authorization: Bearer mpx_live_…

{ "post_id": 12345, "timestamp": "2026-12-16T14:00:00Z", "timezone": "",
  "intent": "channel", "play_order": 0, "channel": "promoted" }`}</pre>
        <ul>
          <li>
            <code>intent</code> is <code>channel</code> when the player chose the artwork, and <code>artwork</code> when
            a person did.
          </li>
          <li>
            <b>No clock?</b> Send <code>1970-01-01T00:00:00Z</code> and we use our own.
          </li>
          <li>Your own art on your own player is not counted.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'show-us',
    title: 'Show us',
    body: (
      <>
        <p>
          Post a photo on <Out href="https://discord.gg/xk9umcujXV">Discord</Out>. It is also the place to ask when you
          are stuck. Working projects join the <Link href="/players">players page</Link>.
        </p>
        <p>
          Full reference: <Out href={`${DOCS}/player/README.md`}>player guide</Out>,{' '}
          <Out href={`${DOCS}/http-api/README.md`}>HTTP API</Out>,{' '}
          <Out href={`${DOCS}/mqtt-api/README.md`}>MQTT API</Out>.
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
