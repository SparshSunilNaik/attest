/** The Attest mark: a seal ring with a point of evidence at its centre. */
export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="13" fill="none" stroke="var(--color-signal)" strokeWidth="2.2" />
      <circle cx="16" cy="16" r="8" fill="none" stroke="var(--color-signal)" strokeOpacity=".45" strokeWidth="1.2" strokeDasharray="2.4 2" />
      <circle cx="16" cy="16" r="3.4" fill="var(--color-signal)" />
    </svg>
  );
}
