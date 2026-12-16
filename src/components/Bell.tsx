/** The reminder bell, from the wireframes: on blocks that remind you and beside "Remind me". */
export default function Bell({ size = 16, color = "currentColor", title }: { size?: number; color?: string; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      style={{ flex: "none" }}
    >
      {title && <title>{title}</title>}
      <path d="M8 1.8c-2.4 0-4 1.8-4 4.2v2.6L2.6 11h10.8L12 8.6V6c0-2.4-1.6-4.2-4-4.2z" fill={color} />
      <path d="M6.3 12.3a1.7 1.7 0 0 0 3.4 0z" fill={color} />
    </svg>
  );
}
