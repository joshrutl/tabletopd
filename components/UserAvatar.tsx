"use client";

import { useEffect, useState } from "react";
import { safeAvatarUrl } from "@/lib/avatar";

interface Props {
  /** profiles.avatar_url; null/undefined (or a photo that fails to load) shows the initial instead */
  url?: string | null;
  /** Username (or email name): its first letter is the fallback */
  name: string;
  /** Pixel size of the circle */
  size?: number;
  className?: string;
}

/** A round profile picture that falls back to the user's colored initial. */
export default function UserAvatar({ url, name, size = 36, className = "" }: Props) {
  const src = safeAvatarUrl(url);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);

  const box = { width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.42)) };
  if (src && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        style={box}
        className={`flex-none rounded-full border border-line bg-surface object-cover ${className}`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      style={box}
      className={`flex flex-none items-center justify-center rounded-full bg-emerald font-bold uppercase text-bg ${className}`}
    >
      {name.trim()[0] ?? "?"}
    </span>
  );
}
