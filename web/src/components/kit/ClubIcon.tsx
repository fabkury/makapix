/**
 * The drawn buttons of Makapix Club, by Monster (public/button/). They stand
 * for the Club's main places and actions, wherever those appear:
 *
 *   recent = the Eye, recommended = the Diamond, contribute = the palette, ...
 *
 * The interface is smooth on purpose: only the artworks are pixelated. Small
 * utility icons are the plain line icons in `icons.tsx`.
 */
const ASSETS = {
  contribute: 'contribute/btn004-contribute',
  follow: 'follow-user/btn007-follow-user',
  logo: 'makapix-club/mpx-logo',
  notifications: 'social-notification/btn001-social-notification-enabled',
  'notifications-off': 'social-notification/btn001-social-notification-disabled',
  player: 'send-to-player/btn005-send-to-player',
  recent: 'new-artworks/btn006-new-artworks-v2',
  recommended: 'promoted/btn002-promoted',
  search: 'search/btn003-search',
} as const;

// File suffix by pixel width; the browser picks by rendered size and density
const WIDTHS: [number, string][] = [
  [32, '1x'],
  [40, '1_25x'],
  [48, '1_5x'],
  [56, '1_75x'],
  [64, '2x'],
  [72, '2_25x'],
  [80, '2_5x'],
  [88, '2_75x'],
  [96, '3x'],
  [104, '3_25x'],
  [112, '3_5x'],
  [128, '4x'],
];

export type ClubIconName = keyof typeof ASSETS | 'pulse';

// Empty space beside each drawing, left and right, in its 128 px file
const SIDES: Partial<Record<ClubIconName, [number, number]>> = {
  contribute: [9, 12],
  logo: [17, 17],
  notifications: [13, 13],
  'notifications-off': [13, 13],
  // An emoji, so this depends on the device
  pulse: [20, 18],
  recommended: [3, 3],
  search: [9, 13],
};

interface ClubIconProps {
  name: ClubIconName;
  size?: number;
  className?: string;
  /** Take the empty space beside the drawing away, to set icons evenly in a row. */
  trim?: boolean;
}

export default function ClubIcon({ name, size = 32, className = '', trim = false }: ClubIconProps) {
  const [left, right] = (trim && SIDES[name]) || [0, 0];
  const margins = trim
    ? {
        marginLeft: `calc(var(--icon-size, ${size}px) * ${-left / 128})`,
        marginRight: `calc(var(--icon-size, ${size}px) * ${-right / 128})`,
      }
    : undefined;
  if (name === 'pulse') {
    // No drawn button yet
    return (
      <span
        className={`club-icon ${className}`}
        aria-hidden="true"
        style={{ fontSize: size * 0.75, width: size, height: size, lineHeight: `${size}px`, textAlign: 'center', ...margins }}
      >
        🔥
      </span>
    );
  }
  const file = (width: number, suffix: string) => `/button/${ASSETS[name]}-${width}px-${suffix}.png`;
  return (
    <img
      className={`club-icon ${className}`}
      src={file(64, '2x')}
      srcSet={WIDTHS.map(([w, s]) => `${file(w, s)} ${w}w`).join(', ')}
      sizes={`${size}px`}
      width={size}
      height={size}
      style={margins}
      alt=""
      aria-hidden="true"
    />
  );
}
