import OpenGraphImage from "./opengraph-image";

/** The same card for X/Twitter's large-image preview (it reads twitter:image, not og:image). */
export const alt = "Tabletopd: track, rate & share your board games";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function TwitterImage() {
  return OpenGraphImage();
}
