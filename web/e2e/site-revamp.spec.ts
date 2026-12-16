import { test, expect, type Page } from '@playwright/test';
import { seedAuthToken } from './helpers/auth';

/** The rules of the 2026-12 revamp (docs/site-revamp/README.md). */

const SVG = (size: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="50%" height="50%" fill="#f0f"/></svg>`;

function post(id: number, size = 64, extra = {}) {
  return {
    id,
    public_sqid: `rv${id}`,
    title: `Work ${id}`,
    art_url: `https://vault-dev.makapix.club/rv/${size}.svg?${id}`,
    width: size,
    height: size,
    frame_count: 8,
    owner_id: 1,
    owner: { id: 1, handle: 'e2e', public_sqid: 'e2e', user_key: 'k' },
    created_at: '2026-12-16T00:00:00Z',
    files: [],
    reaction_count: 0,
    ...extra,
  };
}

async function stub(page: Page) {
  await page.route(/vault-dev\.makapix\.club\/rv\/(\d+)\.svg/, (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: SVG(Number(route.request().url().match(/rv\/(\d+)\.svg/)![1])),
    }),
  );
  await page.route(/\/api\/feed\/promoted/, (route) =>
    route.fulfill({ json: { items: Array.from({ length: 40 }, (_, i) => post(i + 1)), next_cursor: null } }),
  );
  await page.route(/\/api\/feed\/front-page/, (route) =>
    route.fulfill({
      json: {
        heroes: [1, 2].map((id) => ({
          post: post(id),
          colors: { ground: '#101840', ink: '#ffe060', accents: ['#ff0000', '#00ff00'], steady_sides: true },
        })),
        changes_at: new Date(Date.now() + 3_600_000).toISOString(),
        strip: Array.from({ length: 12 }, (_, i) => post(100 + i)),
        wall: [post(200, 128), post(201, 64), post(202, 16)],
        recommended_plays: 1234,
      },
    }),
  );
  await page.route(/\/api\/p\/rv\d+/, (route) => route.fulfill({ json: post(1) }));
}

test.beforeEach(async ({ page }) => stub(page));

test('member header follows the order of the app', async ({ page }) => {
  await seedAuthToken(page);
  // Keep the made-up session: a 401 here would log it out
  await page.route(/\/api\/auth\/me/, (route) => route.fulfill({ status: 500, json: {} }));
  await page.goto('/recommended');
  const labels = page.locator('header a, header button');
  await expect(page.locator('header .nav-item')).toHaveCount(5);
  const order = await labels.evaluateAll((all) =>
    all
      .map((el) => ({ label: el.getAttribute('aria-label') ?? '', x: el.getBoundingClientRect().left }))
      .sort((a, b) => a.x - b.x)
      .map((el) => el.label),
  );
  expect(order).toEqual([
    'Open menu',
    'My Profile',
    'Notifications',
    'Contribute',
    'Recommended',
    'Recent',
    'Pulse',
    'Search',
  ]);
});

for (const width of [1440, 1000, 390, 320]) {
  test(`header buttons are evenly spaced at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await seedAuthToken(page);
    await page.route(/\/api\/auth\/me/, (route) => route.fulfill({ status: 500, json: {} }));
    await page.goto('/recommended');
    await expect(page.locator('header .nav-item')).toHaveCount(5);
    const { left, right } = await page.evaluate(() => {
      // From the margin box of one icon to the next: drawings have empty sides
      const box = (el: Element) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return { from: r.left - parseFloat(s.marginLeft), to: r.right + parseFloat(s.marginRight) };
      };
      const gaps = (boxes: { from: number; to: number }[]) => boxes.slice(1).map((b, i) => b.from - boxes[i].to);
      const all = (selector: string) => Array.from(document.querySelectorAll(selector));
      return {
        left: gaps(all('header .logo, header .user-profile-link, header .notification-icon .club-icon').map(box)),
        right: gaps(
          all('header .nav-item').map((item) => {
            const label = item.querySelector('.nav-label')!;
            const icon = box(item.querySelector('.club-icon')!);
            return { from: icon.from, to: label.getClientRects().length ? label.getBoundingClientRect().right : icon.to };
          }),
        ),
      };
    });
    expect(left).toHaveLength(2);
    expect(right).toHaveLength(4);
    const gaps = [...left, ...right];
    expect(Math.max(...gaps) - Math.min(...gaps), gaps.join(' ')).toBeLessThan(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('a visitor is only offered pages that open', async ({ page }) => {
  await page.goto('/recommended');
  await expect(page.locator('header .nav-item')).toHaveText(['Recommended', 'Players', 'Guides']);
  await expect(page.locator('header').getByRole('link', { name: 'Join free' })).toBeVisible();
});

test('a card grid never has more than 8 columns, and is centered', async ({ page }) => {
  await page.setViewportSize({ width: 2200, height: 900 });
  await page.goto('/recommended');
  const tiles = page.locator('a.artwork-card');
  await expect(tiles.first()).toBeVisible();
  const { left, right, width } = await tiles.evaluateAll((all) => {
    const boxes = all.map((el) => el.getBoundingClientRect());
    return {
      left: Math.min(...boxes.map((b) => b.left)),
      right: Math.max(...boxes.map((b) => b.right)),
      width: document.documentElement.clientWidth,
    };
  });
  expect(right - left).toBe(8 * 128);
  expect(Math.abs(left - (width - right))).toBeLessThanOrEqual(1);
});

test('the welcome page is built from its hero', async ({ page }) => {
  await page.goto('/welcome');
  await expect(page.getByRole('heading', { level: 1, name: 'We make pixels.' })).toBeVisible();
  await expect(page.locator('.go .mx-btn')).toHaveText(['Join free', 'See art', 'Get the app']);
  await expect(page.locator('.hero')).toHaveCSS('background-color', 'rgb(16, 24, 64)');
  await expect(page.locator('.art-sides')).toHaveCount(1);
  // Whole multiples only: 64 px art on a density-1 screen
  const width = (await page.locator('.hero .art-stage img').boundingBox())!.width;
  expect(width % 64).toBe(0);
});

test('only the welcome page stretches the sides of an artwork', async ({ page }) => {
  await page.goto('/p/rv1');
  await expect(page.locator('.art-stage img')).toBeVisible();
  await expect(page.locator('.art-sides')).toHaveCount(0);
  await page.goto('/guide/artists');
  await expect(page.locator('.guide-cover img')).toBeVisible();
  await expect(page.locator('.art-sides')).toHaveCount(0);
});

test('the artist guide shows another work than the welcome page', async ({ page }) => {
  await page.goto('/guide/artists');
  await expect(page.locator('.guide-cover .credit')).toContainText('Work 2');
});

test('both guides are one click from the welcome page', async ({ page }) => {
  await page.goto('/welcome');
  await page.getByRole('link', { name: /I want to build/ }).click();
  await expect(page).toHaveURL(/\/guide\/makers$/);
});

test('"Guides" leads to both guides, and each guide to the other', async ({ page }) => {
  await page.goto('/about');
  await page.locator('header .nav-item', { hasText: 'Guides' }).click();
  await expect(page).toHaveURL(/\/guide$/);
  await expect(page.locator('header .nav-item-active')).toHaveText('Guides');
  await expect(page.getByRole('link', { name: /I want to draw/ })).toHaveAttribute('href', '/guide/artists');
  await page.getByRole('link', { name: /I want to build/ }).click();
  await expect(page).toHaveURL(/\/guide\/makers$/);
  await page.getByRole('link', { name: 'For artists' }).click();
  await expect(page).toHaveURL(/\/guide\/artists$/);
  await expect(page.getByRole('link', { name: 'For artists' })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('link', { name: 'For makers' }).click();
  await expect(page).toHaveURL(/\/guide\/makers$/);
});

test('Join free opens the form for new members', async ({ page }) => {
  await page.goto('/auth?mode=register');
  await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
});

for (const width of [1280, 320]) {
  test(`size rules compare the canvases at one scale, ${width} px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/size_rules');
    const squares = page.locator('figure .size > a img, figure .size > .box');
    await expect(squares).toHaveCount(6);
    const { sides, labels } = await page.evaluate(() => ({
      sides: Array.from(document.querySelectorAll('figure .size > a img, figure .size > .box')).map((el) => {
        const r = el.getBoundingClientRect();
        return { width: r.width, height: r.height, left: r.left, right: r.right };
      }),
      labels: Array.from(document.querySelectorAll('figure .label')).map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right };
      }),
    }));
    const scale = sides[5].width / 256;
    [8, 16, 32, 64, 128, 256].forEach((n, i) => {
      expect(sides[i].width).toBeCloseTo(n * scale, 0);
      expect(sides[i].height).toBeCloseTo(n * scale, 0);
    });
    for (const row of [sides, labels]) {
      row.slice(1).forEach((b, i) => expect(b.left).toBeGreaterThan(row[i].right));
    }
    expect(sides[5].right).toBeLessThanOrEqual(width - 15);
    // Every small size, rotations included (api/app/vault.py)
    await expect(page.locator('.groups li')).toHaveCount(14);
  });
}
