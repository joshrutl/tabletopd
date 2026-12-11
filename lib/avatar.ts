import { createClient } from "./supabase/client";

/**
 * Profile pictures: a 256x256 JPEG at avatars/{user id}/avatar.jpg in Supabase Storage, with its
 * public URL saved in profiles.avatar_url. The photo is center-cropped and shrunk in the browser
 * first, so a 6 MB phone photo uploads as roughly 30 KB.
 */

export const AVATAR_SIZE = 256;
const MAX_INPUT_BYTES = 15_000_000;
// No trailing slash: .env values often end in "/", which would never match a "/storage/..." prefix.
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/+$/, "");

/**
 * Only our own avatars bucket counts as an avatar address. Anything else (an old value, a typo, or
 * a hand-edited row) is ignored, so a profile can never make the app or a link-preview card
 * load an arbitrary URL.
 */
export function safeAvatarUrl(url: string | null | undefined): string | null {
  if (!url || !SUPABASE_URL) return null;
  try {
    const u = new URL(url);
    const ok = u.origin === new URL(SUPABASE_URL).origin && /^\/+storage\/v1\/object\/public\/avatars\//.test(u.pathname);
    return ok ? url : null;
  } catch {
    return null;
  }
}

async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; done: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      // "from-image" applies the photo's EXIF rotation, so phone photos aren't sideways.
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bmp, width: bmp.width, height: bmp.height, done: () => bmp.close() };
    } catch {
      /* fall back to an <img> below */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, done: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("That file couldn't be read as an image.");
  }
}

/** Center-crop to a square and scale to 256x256 on an offscreen canvas, as a JPEG (quality 0.85). */
export async function resizeToAvatar(file: File): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type) && !file.type.startsWith("image/")) {
    throw new Error("Please choose an image file.");
  }
  if (file.size > MAX_INPUT_BYTES) throw new Error("That photo is too large. Try one under 15 MB.");
  const { source, width, height, done } = await decode(file);
  try {
    const side = Math.min(width, height);
    if (!side) throw new Error("That file couldn't be read as an image.");
    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Your browser can't process images.");
    ctx.fillStyle = "#fff"; // JPEG has no transparency: PNGs with clear areas would turn black
    ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, (width - side) / 2, (height - side) / 2, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) throw new Error("Couldn't process that image.");
    return blob;
  } finally {
    done();
  }
}

/** Resize, upload (replacing any earlier photo) and return the new public URL. Throws a readable Error. */
export async function uploadAvatar(userId: string, file: File): Promise<string> {
  const sb = createClient();
  if (!sb) throw new Error("Accounts aren't set up.");
  const blob = await resizeToAvatar(file);
  const path = `${userId}/avatar.jpg`;
  const { error } = await sb.storage.from("avatars").upload(path, blob, {
    upsert: true,
    contentType: "image/jpeg",
    cacheControl: "3600",
  });
  if (error) throw new Error(error.message);
  const { data } = sb.storage.from("avatars").getPublicUrl(path);
  // The file name never changes, so a changing query string makes browsers and CDNs show the new photo.
  return `${data.publicUrl}?t=${Date.now()}`;
}

/** Best-effort delete of the stored photo (the profile column is what decides whether one shows). */
export async function deleteAvatarFile(userId: string): Promise<void> {
  await createClient()?.storage.from("avatars").remove([`${userId}/avatar.jpg`]);
}

/** avatar_url by user id for a set of people. Best effort: returns an empty map if the column isn't there yet. */
export async function fetchAvatars(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const sb = createClient();
  if (!sb || ids.length === 0) return out;
  const { data } = await sb.from("profiles").select("id, avatar_url").in("id", ids);
  for (const r of data ?? []) {
    const url = safeAvatarUrl(r.avatar_url as string | null);
    if (url) out.set(r.id as string, url);
  }
  return out;
}
