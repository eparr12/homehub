interface HeartProps {
  readonly isFilled: boolean;
}

/** A favorite's heart, filled or in outline, as large and in the color of the text around it. */
export function Heart({ isFilled }: HeartProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill={isFilled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinejoin="round"
      className="size-[1em]"
    >
      <path d="M12 20.5C6 16 3 12.6 3 8.9a4.7 4.7 0 0 1 9-1.9 4.7 4.7 0 0 1 9 1.9c0 3.7-3 7.1-9 11.6Z" />
    </svg>
  );
}
