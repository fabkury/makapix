import { test, expect, type Page } from '@playwright/test';

/**
 * A banner only shows whole art pixels (docs/profile-banner/ B10). The artwork
 * here gives each of its pixels another color than its neighbors, so the length
 * of every run of one color in a screenshot is the size of one art pixel.
 */

const SQID = 'bannr';

function artwork(width: number, height: number): string {
  const color = (x: number, y: number) => `rgb(${(x % 2) * 120 + (y % 2) * 60 + 40},${(y * 37) % 200},${(x * 53) % 200})`;
  const cells = Array.from({ length: width * height }, (_, i) => {
    const x = i % width;
    const y = Math.floor(i / width);
    return `<rect x="${x}" y="${y}" width="1" height="1" fill="${color(x, y)}"/>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" shape-rendering="crispEdges">${cells}</svg>`;
}

/** The artwork as a PNG, so the browser scales pixels and not vectors. */
async function png(page: Page, width: number, height: number): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ([svg, w, h]) => {
      const img = new Image();
      img.src = `data:image/svg+xml;base64,${btoa(svg as string)}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = w as number;
      canvas.height = h as number;
      canvas.getContext('2d')!.drawImage(img, 0, 0);
      return canvas.toDataURL('image/png').split(',')[1];
    },
    [artwork(width, height), width, height],
  );
  return Buffer.from(base64, 'base64');
}

async function stubProfile(page: Page, width: number, height: number, position: number) {
  const body = await png(page, width, height);
  await page.route(/\/banner-art\.png/, (route) => route.fulfill({ contentType: 'image/png', body }));
  await page.route(new RegExp(`/api/user/u/${SQID}/profile`), (route) =>
    route.fulfill({
      json: {
        id: 1,
        user_key: '00000000-0000-0000-0000-000000000001',
        public_sqid: SQID,
        handle: 'banner-tester',
        bio: 'A bio',
        tagline: 'A tagline',
        website: null,
        avatar_url: 'https://example.com/banner-art.png',
        badges: [],
        tag_badges: [],
        reputation: 0,
        highlights: [],
        is_following: false,
        is_own_profile: false,
        stats: {
          total_posts: 0,
          total_reactions_received: 0,
          total_views: 0,
          total_impressions: 0,
          follower_count: 0,
        },
        banner: {
          post_sqid: 'x',
          art_url: 'https://example.com/banner-art.png',
          width,
          height,
          frame_count: 1,
          title: 'Grid',
          position,
          owner_handle: 'banner-tester',
          owner_public_sqid: SQID,
        },
      },
    }),
  );
}

/** Lengths of the runs of one color along the banner's middle column and row. */
async function runs(page: Page) {
  await expect(page.locator('.banner-art img')).toHaveCSS('visibility', 'visible');
  await page.waitForFunction(() => (document.querySelector('.banner-art img') as HTMLImageElement).complete);
  const box = (await page.locator('.banner-art .frame').boundingBox())!;
  const shot = await page.screenshot();
  return page.evaluate(async ([base64, left, top, width, height]) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
    const canvas = document.createElement('canvas');
    // Cropped here, to the exact screen pixel: layout rounds to 1/64 px
    const scale = bitmap.width / window.innerWidth;
    const at = (n: number) => Math.round(n * scale);
    canvas.width = at(left + width) - at(left);
    canvas.height = at(top + height) - at(top);
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, -at(left), -at(top));
    const lengths = (x: number, y: number, w: number, h: number) => {
      const data = context.getImageData(x, y, w, h).data;
      const out: number[] = [];
      const colors: number[][] = [];
      let last = [-99, -99, -99];
      for (let i = 0; i < data.length; i += 4) {
        const color = [data[i], data[i + 1], data[i + 2]];
        // Edges fall up to 1/64 px off the screen grid and are blended by that
        // much, 5% at density 3. Neighboring art pixels differ far more.
        if (color.every((c, n) => Math.abs(c - last[n]) <= 14)) out[out.length - 1] += 1;
        else {
          out.push(1);
          colors.push(color);
          last = color;
        }
      }
      // With the browser zoomed out, the banner may end between two screen pixels:
      // that line is its last row fading into the dark page, not another row
      const [before, end] = colors.slice(-2);
      const fade = before && before.map((c, n) => (c > 30 ? end[n] / c : 1));
      if (out[out.length - 1] === 1 && fade && fade.every((f) => f > 0.02 && f <= 1.02)) out.pop();
      return out;
    };
    return {
      rows: lengths(Math.floor(canvas.width / 2), 0, 1, canvas.height),
      columns: lengths(0, Math.floor(canvas.height / 2), canvas.width, 1),
    };
  }, [shot.toString('base64'), box.x, box.y, box.width, box.height] as [string, number, number, number, number]);
}

const WINDOWS = [
  { width: 1440, height: 900, density: 1 },
  { width: 1366, height: 700, density: 1 },
  { width: 1013, height: 700, density: 1 },
  // A browser zoomed out to 90%
  { width: 1500, height: 800, density: 0.9 },
  { width: 1280, height: 720, density: 2 },
  { width: 390, height: 844, density: 3 },
];
const ARTS = [
  { width: 64, height: 64, position: 38 },
  { width: 16, height: 16, position: 100 },
  { width: 128, height: 128, position: 0 },
  { width: 32, height: 8, position: 50 },
];

for (const { density, ...viewport } of WINDOWS) {
  test.describe(`${viewport.width} px, density ${density}`, () => {
    test.use({ viewport, deviceScaleFactor: density });

    for (const art of ARTS) {
      test(`a ${art.width} x ${art.height} banner shows whole pixels`, async ({ page }) => {
        await page.goto('/about');
        await stubProfile(page, art.width, art.height, art.position);
        await page.goto(`/u/${SQID}`);
        const { rows, columns } = await runs(page);
        await expect(page.locator('.banner-art img')).toHaveCSS('image-rendering', 'pixelated');
        // Sizes may differ by one screen pixel, where one art pixel is not a
        // whole number of them (two, zoomed out). A cut one would be shorter.
        for (const lengths of [rows, columns]) {
          expect(Math.max(...lengths) - Math.min(...lengths), lengths.join(' ')).toBeLessThanOrEqual(density % 1 ? 2 : 1);
        }
        const height = rows.reduce((a, b) => a + b, 0) / density;
        const wished = viewport.width <= 768 ? 160 : 256;
        expect(Math.abs(height - wished)).toBeLessThanOrEqual(Math.max(...rows) / density / 2 + 1);
      });
    }
  });
}

test('the profile keeps the bio and leaves the tagline to other pages', async ({ page }) => {
  await page.goto('/about');
  await stubProfile(page, 64, 64, 50);
  await page.goto(`/u/${SQID}`);
  await expect(page.getByText('A bio')).toBeVisible();
  await expect(page.getByText('A tagline')).toHaveCount(0);
  // The bio's band runs from side to side
  const band = (await page.locator('.bio-section-wrapper').boundingBox())!;
  expect(band.width).toBeGreaterThanOrEqual(page.viewportSize()!.width);
  await expect(page.locator('img.avatar')).toHaveCSS('border-radius', '50%');
});
