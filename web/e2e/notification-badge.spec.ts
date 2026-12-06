import { test, expect, type Page, type Route } from '@playwright/test';
import { seedAuthToken } from './helpers/auth';

/**
 * Social-notification badge over the SSE stream.
 *
 * Spec (a) stubs the API (fake token + page.route) and exercises the client
 * plumbing deterministically: `connected` greeting seeds the badge, a live
 * `notification` frame increments it, and a duplicate id is ignored.
 *
 * Spec (b) is a real-login smoke (gated on E2E_USER_* creds, like
 * menu.spec.ts) proving a real bearer authenticates the stream end to end.
 *
 * Note the SSE stub must be STATEFUL: route.fulfill delivers a complete body,
 * so the hook sees the stream end and reconnects with backoff. Reconnects get
 * `connected` with the post-increment count — replaying the original count
 * would legitimately reset the badge and flake the test.
 */

const E2E_USER_EMAIL = process.env.E2E_USER_EMAIL;
const E2E_USER_PASSWORD = process.env.E2E_USER_PASSWORD;
const HAS_AUTH_CREDS = Boolean(E2E_USER_EMAIL && E2E_USER_PASSWORD);

const NOTIFICATION_ITEM = {
  id: '11111111-2222-3333-4444-555555555555',
  user_id: 1,
  notification_type: 'reaction',
  post_id: 5,
  actor_handle: 'fan',
  actor_avatar_url: null,
  actor_public_sqid: 'fan1',
  emoji: '❤️',
  comment_preview: null,
  content_title: 'Art',
  content_sqid: 'abc',
  content_art_url: null,
  is_read: false,
  created_at: new Date().toISOString(),
};

test.describe('notification badge (stubbed SSE)', () => {
  test('greeting seeds, live frame increments, duplicate id ignored', async ({
    page,
  }) => {
    // All routes and the auth seed must be registered BEFORE page.goto.
    await seedAuthToken(page);

    // Without this stub, Layout's /api/auth/me probe 401s on the fake token,
    // clears localStorage, and unmounts the badge mid-test.
    await page.route('**/api/auth/me', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 1, public_sqid: 'e2e-viewer', handle: 'e2e' },
          roles: [],
        }),
      }),
    );

    await page.route('**/api/v1/social-notifications/unread-count', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ unread_count: 3 }),
      }),
    );

    let sseRequests = 0;
    await page.route('**/api/v1/realtime/notifications*', async (route: Route) => {
      sseRequests += 1;
      const first = sseRequests === 1;
      const body = first
        ? `event: connected\ndata: {"unread_count": 3}\n\n` +
          `: keepalive\n\n` +
          `event: notification\ndata: ${JSON.stringify(NOTIFICATION_ITEM)}\n\n` +
          // Same id again — the dedupe probe. Must NOT double-count.
          `event: notification\ndata: ${JSON.stringify(NOTIFICATION_ITEM)}\n\n`
        : `event: connected\ndata: {"unread_count": 4}\n\n`;
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body,
      });
    });

    await page.goto('/about');

    const bell = page.locator('a[href="/notifications"]');
    const badge = bell.locator('.badge');

    // 3 (greeting) + 1 (notification) and NOT +2 (duplicate ignored).
    await expect(badge).toHaveText('4');
    await expect(bell).toHaveAttribute('aria-label', 'Notifications (4 unread)');

    // Survive at least one stream-end/reconnect cycle without corrupting state.
    await page.waitForTimeout(1500);
    await expect(badge).toHaveText('4');
    expect(sseRequests).toBeGreaterThanOrEqual(1);
  });
});

test.describe('live hints (stubbed SSE)', () => {
  test('a pulse hint makes Pulse look; the control shows only for a real change', async ({
    page,
  }) => {
    // The look waits out a one-minute floor after the page's own load.
    test.setTimeout(240_000);
    await seedAuthToken(page);
    await page.route('**/api/auth/me', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 1, public_sqid: 'e2e-viewer', handle: 'e2e' },
          roles: [],
        }),
      }),
    );
    await page.route('**/api/v1/social-notifications/unread-count', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ unread_count: 0 }),
      }),
    );

    let pulseRequests = 0;
    await page.route('**/api/v1/pulse*', (route: Route) => {
      pulseRequests += 1;
      // Requests 1 (page load) and 2 (first look) agree: nothing new. From
      // the third on there is a card.
      const items =
        pulseRequests <= 2
          ? []
          : [
              {
                id: 'c1',
                kind: 'from.the.future',
                actor: { public_sqid: 'a', handle: 'a', avatar_url: null },
                started_at: '2026-12-06T00:00:00Z',
                updated_at: '2026-12-06T00:00:00Z',
                count: 1,
              },
            ];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items, next_cursor: null }),
      });
    });

    let sseUrl = '';
    let sseRequests = 0;
    await page.route('**/api/v1/realtime/notifications*', async (route: Route) => {
      sseRequests += 1;
      sseUrl = route.request().url();
      // Hints for other topics and unknown ones must be ignored by Pulse.
      const body =
        sseRequests === 1
          ? `event: connected\ndata: {"unread_count": 0}\n\n` +
            `event: hint\ndata: {"topic": "post.reactions", "post": "abc"}\n\n` +
            `event: hint\ndata: {"topic": "from.the.future"}\n\n`
          : `event: connected\ndata: {"unread_count": 0}\n\n` +
            `event: hint\ndata: {"topic": "pulse"}\n\n`;
      await route.fulfill({ status: 200, contentType: 'text/event-stream', body });
    });

    await page.goto('/pulse');
    const pill = page.getByRole('button', { name: 'New activity' });

    // First stream: no pulse hint yet, and a reconnect alone is not news.
    await expect.poll(() => sseRequests).toBeGreaterThanOrEqual(1);
    expect(sseUrl).toContain('hints=1');
    await expect(pill).toHaveCount(0);

    // Later streams each carry a pulse hint. The first look (one minute
    // after the load) finds the same page: no control.
    await expect.poll(() => pulseRequests, { timeout: 90_000 }).toBe(2);
    await page.waitForTimeout(1_000);
    await expect(pill).toHaveCount(0);

    // The next look, a minute later, finds a card: the control shows, and
    // further hints ask nothing while it is up.
    await expect(pill).toBeVisible({ timeout: 90_000 });
    expect(pulseRequests).toBe(3);
    await page.waitForTimeout(5_000);
    expect(pulseRequests).toBe(3);
    const before = pulseRequests;
    await pill.click();
    await expect(pill).toHaveCount(0);
    await expect.poll(() => pulseRequests).toBeGreaterThan(before);
  });
});

test.describe('notification SSE (real login)', () => {
  test.skip(
    !HAS_AUTH_CREDS,
    'Set E2E_USER_EMAIL / E2E_USER_PASSWORD in web/.env.e2e.local to run',
  );

  async function loginViaApi(
    page: Page,
  ): Promise<{ token: string; userId: number; handle: string }> {
    const res = await page.request.post('/api/auth/login', {
      data: { email: E2E_USER_EMAIL!, password: E2E_USER_PASSWORD! },
    });
    if (!res.ok()) {
      throw new Error(`Login failed: ${res.status()} ${await res.text()}`);
    }
    const body = await res.json();
    return { token: body.token, userId: body.user_id, handle: body.user_handle };
  }

  test('real bearer opens the stream', async ({ page }) => {
    const auth = await loginViaApi(page);
    await page.addInitScript((a) => {
      localStorage.setItem('access_token', a.token);
      localStorage.setItem('user_id', String(a.userId));
      localStorage.setItem('user_handle', a.handle);
    }, auth);

    const ssePromise = page.waitForResponse(
      (r) =>
        r.url().includes('/api/v1/realtime/notifications') && r.status() === 200,
    );

    await page.goto('/');

    const sseResponse = await ssePromise;
    expect(sseResponse.headers()['content-type']).toContain('text/event-stream');
    // The bell renders for a logged-in user; a badge count is data-dependent,
    // so only assert presence of the link.
    await expect(page.locator('a[href="/notifications"]')).toBeVisible();
  });
});
