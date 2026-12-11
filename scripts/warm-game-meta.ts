/**
 * Pre-loads the Supabase `game_meta` table (weight, mechanics, categories, best-at player counts...)
 * for the most popular games, so Discover's filters work right away.
 *
 *   npm run warm:meta                     top 1,500 games by number of ratings
 *   npm run warm:meta -- --limit 3000     a different number of games
 *   npm run warm:meta -- --dry-run        show the plan, call nothing
 *
 * It is polite to BGG's API on purpose: 20 games per request, one request at a time, 2.5 seconds
 * between requests (1,500 games = 75 requests, about 4 minutes), a longer wait on 202 / 429 / 5xx,
 * and it stops early if BGG keeps refusing. Games already in game_meta are skipped, so you can
 * stop it any time and run it again to continue.
 *
 * Needs, in .env.local: BGG_API_TOKEN, NEXT_PUBLIC_SUPABASE_URL and a Supabase key
 * (SUPABASE_SERVICE_ROLE_KEY is best; the anon key can only add rows that don't exist yet).
 * Requires Node 22.6+ (it runs this TypeScript file directly).
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import Papa from "papaparse";
import { XMLParser } from "fast-xml-parser";
import { parseThingMeta, type MetaRow } from "../lib/bggMeta.ts";

const BGG = "https://boardgamegeek.com/xmlapi2";
const BATCH = 20; // BGG's hard maximum for /thing
const DELAY_MS = 2500; // pause between requests
const RETRY_202_MS = 4000;
const BACKOFF_MS = 30_000; // after a 429 / 5xx, doubled each time
const MAX_FAILED_IN_A_ROW = 3;
const TIMEOUT_MS = 20_000;

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : (process.argv[i + 1] ?? "");
};
const flag = (name: string) => process.argv.includes(`--${name}`);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function loadEnv() {
  const file = resolve(process.cwd(), ".env.local");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

/** Ids of the most-rated base games (expansions skipped), best known first. */
function popularIds(limit: number): number[] {
  const file = resolve(process.cwd(), "data", "boardgames_ranks.csv");
  if (!existsSync(file)) throw new Error("data/boardgames_ranks.csv not found (run this from the project folder).");
  const parsed = Papa.parse<Record<string, string>>(readFileSync(file, "utf8"), { header: true, skipEmptyLines: true });
  return parsed.data
    .filter((r) => r.id && r.is_expansion !== "1")
    .map((r) => ({ id: Number(r.id), rated: Number(r.usersrated) || 0 }))
    .filter((r) => Number.isInteger(r.id) && r.id > 0)
    .sort((a, b) => b.rated - a.rated)
    .slice(0, limit)
    .map((r) => r.id);
}

async function main() {
  loadEnv();
  const limit = Math.max(1, Math.min(10_000, Number(arg("limit")) || 1500));
  const dry = flag("dry-run");
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const key = serviceKey || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const token = process.env.BGG_API_TOKEN;

  const ids = popularIds(limit);
  console.log(`Plan: ${ids.length} most-rated games from the local ranking file.`);

  if (!supabaseUrl || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and a Supabase key are required in .env.local.");
  const rest = `${supabaseUrl}/rest/v1/game_meta`;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };

  // Resume: skip games we already have.
  const have = new Set<number>();
  for (let from = 0; ; from += 1000) {
    const res = await fetch(`${rest}?select=bgg_id&order=bgg_id&limit=1000&offset=${from}`, { headers });
    if (!res.ok) {
      const msg = `Couldn't read game_meta (${res.status}). Did you run the SQL from supabase/schema.sql?`;
      if (dry) {
        console.warn(`(${msg} Assuming nothing is stored yet.)`);
        break;
      }
      throw new Error(msg);
    }
    const rows = (await res.json()) as Array<{ bgg_id: number }>;
    rows.forEach((r) => have.add(r.bgg_id));
    if (rows.length < 1000) break;
  }
  const todo = ids.filter((id) => !have.has(id));
  const batches: number[][] = [];
  for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
  const minutes = Math.ceil((batches.length * (DELAY_MS + 1500)) / 60_000);
  console.log(`Already stored: ${ids.length - todo.length}. To fetch: ${todo.length} games in ${batches.length} requests (about ${minutes} min).`);
  console.log(serviceKey ? "Writing with the service-role key (full upsert)." : "No service-role key: new rows only.");
  if (dry) return console.log("Dry run: nothing was requested or written.");
  if (!token) throw new Error("BGG_API_TOKEN is required in .env.local.");

  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" });
  let stored = 0;
  let failedInARow = 0;

  for (let b = 0; b < batches.length; b++) {
    const batch = batches[b];
    let rows: MetaRow[] | null = null;

    for (let attempt = 0; attempt < 4 && !rows; attempt++) {
      try {
        const res = await fetch(`${BGG}/thing?id=${batch.join(",")}&stats=1`, {
          headers: { Accept: "application/xml", Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.status === 202) {
          await sleep(RETRY_202_MS); // BGG is still preparing the answer
        } else if (res.status === 429 || res.status >= 500) {
          const wait = BACKOFF_MS * 2 ** attempt;
          console.warn(`  BGG answered ${res.status}; waiting ${wait / 1000}s`);
          await sleep(wait);
        } else if (!res.ok) {
          console.warn(`  BGG answered ${res.status}; skipping this batch`);
          break;
        } else {
          const data = parser.parse(await res.text()) as { items?: { item?: unknown } };
          const items = data.items?.item === undefined ? [] : Array.isArray(data.items.item) ? data.items.item : [data.items.item];
          rows = (items as Record<string, any>[]).map((i) => parseThingMeta(i)).filter((m): m is MetaRow => m !== null);
        }
      } catch (e) {
        console.warn(`  request failed (${e instanceof Error ? e.message : e}); retrying`);
        await sleep(BACKOFF_MS);
      }
    }

    if (!rows) {
      failedInARow++;
      console.warn(`Batch ${b + 1}/${batches.length} failed (${failedInARow} in a row).`);
      if (failedInARow >= MAX_FAILED_IN_A_ROW) {
        console.error("BGG keeps refusing requests. Stopping; run the script again later to continue where it left off.");
        process.exitCode = 1;
        return;
      }
    } else {
      failedInARow = 0;
      if (rows.length > 0) {
        const res = await fetch(`${rest}?on_conflict=bgg_id`, {
          method: "POST",
          headers: { ...headers, Prefer: `resolution=${serviceKey ? "merge" : "ignore"}-duplicates,return=minimal` },
          body: JSON.stringify(rows),
        });
        if (!res.ok) {
          console.error(`Supabase rejected the batch (${res.status}): ${(await res.text()).slice(0, 300)}`);
          process.exitCode = 1;
          return;
        }
        stored += rows.length;
      }
      console.log(`Batch ${b + 1}/${batches.length}: stored ${rows.length}. Total this run: ${stored}.`);
    }
    if (b < batches.length - 1) await sleep(DELAY_MS);
  }
  console.log(`Done. ${stored} games added to game_meta.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
