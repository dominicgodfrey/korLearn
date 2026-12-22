/**
 * A line icon: one path in a 24 by 24 box, in the color of the text around it.
 * Drawn rather than typed, because not every font has the signs. It is always
 * decoration: the button it sits in carries the name.
 */
export function Icon({ d, size = 20, className = "" }: { d: string; size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={`shrink-0 ${className}`}
    >
      <path d={d} />
    </svg>
  );
}

/** The one sign for "play this". */
export const PLAY = "M7.5 4.5v15l12-7.5z";
