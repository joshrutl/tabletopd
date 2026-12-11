/**
 * Helpers for the generated link-preview images (the opengraph-image files under app/).
 */

export const OG_SIZE = { width: 1200, height: 630 } as const;

/**
 * The font bundled with ImageResponse has a single (regular) weight, so "bold" text is built up
 * with a ring of hairline text-shadows in the text color instead of relying on a heavier font file.
 */
export function fauxBold(color: string, radius = 2.2): string {
  const points: string[] = [];
  for (const r of [radius, radius / 2]) {
    for (let angle = 0; angle < 360; angle += 30) {
      const x = (Math.cos((angle * Math.PI) / 180) * r).toFixed(2);
      const y = (Math.sin((angle * Math.PI) / 180) * r).toFixed(2);
      points.push(`${x}px ${y}px 0 ${color}`);
    }
  }
  return points.join(", ");
}
