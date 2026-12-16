/**
 * The Club's scaling rule for member-submitted pictures (artworks, avatars,
 * banners), wherever they appear on the site:
 *
 *   shown at 95% of its native size or smaller  ->  smooth interpolation
 *   shown larger than 95%                       ->  nearest neighbor, crisp
 *
 * The cut-off is 95% rather than 100% so that a layout rounding glitch never
 * blurs a picture meant to be shown at its native size. The scale is measured
 * in device pixels, because those are what the browser resamples: 128 CSS
 * pixels on a 2x screen are 256 real ones.
 *
 * CSS cannot compare a picture with its own native size, so this runs once for
 * the whole site (pages/_app.tsx). The contract for components stays plain CSS:
 * give a member's picture `className="pixel-art"` (or any other
 * `image-rendering: pixelated`) and the rule takes it from there. Pictures that
 * do not ask for crisp rendering, and the site's own same-origin assets (logos,
 * badges, buttons), are left alone. Transforms are not seen here: a picture
 * enlarged by one says by how much in `data-enlarged`.
 */

export const SMOOTH_AT_OR_BELOW = 0.95;

/** Device pixels per native pixel, or 0 while it cannot be known yet. */
export function displayScale(img: HTMLImageElement): number {
  const { naturalWidth: nw, naturalHeight: nh, clientWidth: w, clientHeight: h } = img;
  if (!nw || !nh || !w || !h) return 0;
  const fit = getComputedStyle(img).objectFit;
  const contain = Math.min(w / nw, h / nh);
  const scale =
    fit === 'contain'
      ? contain
      : fit === 'scale-down'
        ? Math.min(1, contain)
        : fit === 'none'
          ? 1
          : Math.max(w / nw, h / nh); // cover; fill keeps its larger axis crisp
  return scale * (Number(img.dataset.enlarged) || 1) * (window.devicePixelRatio || 1);
}

function isSiteAsset(img: HTMLImageElement): boolean {
  const src = img.currentSrc || img.src;
  // blob: and data: are upload previews, so they are member pictures
  return /^https?:/.test(src) && new URL(src).origin === window.location.origin;
}

function asksForCrisp(img: HTMLImageElement): boolean {
  return /pixelated|crisp-edges|optimize-contrast/.test(getComputedStyle(img).imageRendering);
}

/** Starts applying the rule to the document; returns a function that stops it. */
export function installArtScaling(): () => void {
  if (typeof ResizeObserver === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => {};
  }

  // Pictures found to ask for crisp rendering. Remembered, because once one is
  // smoothed its computed style no longer says so.
  const members = new WeakSet<HTMLImageElement>();
  const smoothed = new WeakSet<HTMLImageElement>();

  const apply = (img: HTMLImageElement) => {
    const scale = displayScale(img);
    if (!scale || isSiteAsset(img)) return;
    if (!members.has(img)) {
      if (!asksForCrisp(img)) return;
      members.add(img);
    }
    const smooth = scale <= SMOOTH_AT_OR_BELOW;
    if (smooth === smoothed.has(img)) return;
    // Inline and important: the crisp default is `!important` in several places
    img.style.setProperty('image-rendering', smooth ? 'auto' : 'pixelated', 'important');
    if (smooth) smoothed.add(img);
    else smoothed.delete(img);
  };

  const resizes = new ResizeObserver((entries) => {
    for (const entry of entries) apply(entry.target as HTMLImageElement);
  });

  const imagesIn = (node: Node): HTMLImageElement[] => {
    if (node instanceof HTMLImageElement) return [node];
    return node instanceof Element ? Array.from(node.querySelectorAll('img')) : [];
  };

  const mutations = new MutationObserver((records) => {
    for (const record of records) {
      record.removedNodes.forEach((node) =>
        imagesIn(node).forEach((img) => {
          if (!img.isConnected) resizes.unobserve(img);
        }),
      );
      record.addedNodes.forEach((node) =>
        imagesIn(node).forEach((img) => {
          if (img.isConnected) resizes.observe(img);
        }),
      );
    }
  });

  // `load` does not bubble, hence the capture phase. It also covers a picture
  // whose src changed in place (artwork overlay, Web Player).
  const onLoad = (event: Event) => {
    if (event.target instanceof HTMLImageElement) apply(event.target);
  };

  // Zoom, or a window moved to a screen of another density: same CSS size,
  // different scale, so no ResizeObserver entry
  const onWindowResize = () => Array.from(document.images).forEach(apply);

  mutations.observe(document.body, { childList: true, subtree: true });
  document.addEventListener('load', onLoad, true);
  window.addEventListener('resize', onWindowResize);
  Array.from(document.images).forEach((img) => resizes.observe(img));

  return () => {
    mutations.disconnect();
    resizes.disconnect();
    document.removeEventListener('load', onLoad, true);
    window.removeEventListener('resize', onWindowResize);
  };
}
