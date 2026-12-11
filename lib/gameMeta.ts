import type { MetaRow } from "./bggMeta";
import { createAdminClient, createAnonClient } from "./supabase/admin";

/**
 * Writes to the Supabase `game_meta` table (weight, mechanics, categories, player-count poll...).
 * Best effort and never throws: a failed write must not break the BGG lookup that triggered it.
 *
 * With SUPABASE_SERVICE_ROLE_KEY this is a full upsert (rows get refreshed). Without it, it falls
 * back to the anon key, which the table's RLS only allows to INSERT new rows (existing rows are
 * left alone).
 */
const WRITE_TIMEOUT_MS = 6000;

export async function saveMeta(rows: MetaRow[]): Promise<void> {
  const unique = [...new Map(rows.map((r) => [r.bgg_id, r])).values()];
  if (unique.length === 0) return;
  const signal = AbortSignal.timeout(WRITE_TIMEOUT_MS);
  try {
    const admin = createAdminClient();
    const result = admin
      ? await admin.from("game_meta").upsert(unique, { onConflict: "bgg_id" }).abortSignal(signal)
      : await createAnonClient()
          ?.from("game_meta")
          .upsert(unique, { onConflict: "bgg_id", ignoreDuplicates: true })
          .abortSignal(signal);
    if (result?.error) console.error(`[game_meta] couldn't save ${unique.length} rows: ${result.error.message}`);
  } catch (e) {
    console.error("[game_meta] save failed:", e instanceof Error ? e.message : e);
  }
}
