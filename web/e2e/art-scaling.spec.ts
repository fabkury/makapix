import { test, expect, type Page } from '@playwright/test';

/**
 * The Club's scaling rule (src/lib/artScaling.ts): a member's picture shown at
 * 95% of its native size or smaller is smoothed, a larger one stays crisp.
 * Pictures are generated here, so the result does not depend on the dev feed.
 */

// [native size, how the page must draw it in a 128 px tile at density 1]
const CASES: [number, string][] = [
  [16, 'pixelated'], // 800%
  [64, 'pixelated'], // 200%
  [128, 'pixelated'], // 100%
  [132, 'pixelated'], // 97%: inside the tolerance
  [136, 'auto'], // 94%
  [256, 'auto'], // 50%
];

async function stubFeed(page: Page, sizes: number[]) {
  const items = sizes.map((size, i) => ({
    id: 900000 + i,
    public_sqid: `scale${size}`,
    title: `Scale ${size}`,
    art_url: `https://vault-dev.makapix.club/scale/${size}.svg`,
    width: size,
    height: size,
    frame_count: 1,
    owner_id: 1,
    owner: { id: 1, handle: 'e2e', public_sqid: 'e2e' },
    created_at: '2026-12-16T00:00:00Z',
    files: [],
  }));
  await page.route(/\/api\/feed\/promoted/, (route) =>
    route.fulfill({ json: { items, next_cursor: null } }),
  );
  await page.route(/vault-dev\.makapix\.club\/scale\/(\d+)\.svg/, (route) => {
    const size = route.request().url().match(/(\d+)\.svg/)![1];
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="50%" height="50%" fill="#f0f"/></svg>`,
    });
  });
}

const tile = (page: Page, size: number) =>
  page.locator(`a.artwork-card:not(.super-post) img[src$="/scale/${size}.svg"]`);

// One tile is picked at random as a double-size "super post"; keep it out of
// the way by making the pick the first item.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Math.random = () => 0;
  });
});

test.describe('scaling rule', () => {
  test('grid tiles are smoothed at 95% or less and crisp above', async ({ page }) => {
    await stubFeed(page, [32, ...CASES.map(([size]) => size)]);
    await page.goto('/recommended');
    for (const [size, rendering] of CASES) {
      await expect(tile(page, size), `${size}px`).toHaveCSS('image-rendering', rendering);
    }
  });

  test('the overlay enlarges a smoothed tile and turns crisp', async ({ page }) => {
    await stubFeed(page, [32, 256]);
    await page.goto('/recommended');
    await expect(tile(page, 256)).toHaveCSS('image-rendering', 'auto');
    await tile(page, 256).click();
    // 384 px: 150% of native
    const shown = page.locator('a[href="/p/scale256"][draggable="false"] img');
    await expect(shown).toHaveCSS('image-rendering', 'pixelated');
    await expect.poll(async () => (await shown.boundingBox())?.width).toBeGreaterThan(380);
    await expect(shown).toHaveCSS('image-rendering', 'pixelated');
  });

  test("the site's own assets are left alone", async ({ page }) => {
    await page.goto('/players');
    // A 512 px logo at 112 px, drawn crisp on purpose
    await page.evaluate(() => {
      const img = document.createElement('img');
      img.id = 'own-asset';
      img.src = '/brand/logo-512p.webp';
      img.style.cssText = 'width:112px;height:112px;image-rendering:pixelated';
      document.querySelector('main')!.append(img);
    });
    await page.waitForFunction(() => (document.getElementById('own-asset') as HTMLImageElement).naturalWidth > 0);
    await page.waitForTimeout(300);
    await expect(page.locator('#own-asset')).toHaveCSS('image-rendering', 'pixelated');
  });
});

test.describe('scaling rule on a dense screen', () => {
  test.use({ deviceScaleFactor: 2 });

  test('the scale is measured in device pixels', async ({ page }) => {
    await stubFeed(page, [32, 256]);
    await page.goto('/recommended');
    await expect(tile(page, 256)).toBeVisible();
    // 128 CSS px = 256 device px = 100%
    await page.waitForFunction(() =>
      Array.from(document.images).some((i) => i.src.endsWith('/scale/256.svg') && i.complete),
    );
    await page.waitForTimeout(300);
    await expect(tile(page, 256)).toHaveCSS('image-rendering', 'pixelated');
  });
});
