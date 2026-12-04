// Tag rank: where a video shows in YouTube search for each phrase.
// Reads the normal YouTube search page (first page only). No API units. Not official: YouTube can change the page.
// Results differ by country, language and time, so a rank is a rough guide.
import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import type { RankRow, RankSnapshot } from "../shared/types";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

/** Video ids in the order they show on the page: normal videos and Shorts. Playlists and channels are skipped. */
export function idsFromSearchPage(html: string): string[] {
  const m = /var ytInitialData = (\{.*?\});<\/script>/s.exec(html);
  if (!m) return [];
  let data: unknown;
  try {
    data = JSON.parse(m[1]);
  } catch {
    return [];
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (id: unknown) => {
    if (typeof id === "string" && /^[\w-]{11}$/.test(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  };
  const firstVideoId = (o: unknown): string | undefined => /"videoId":"([\w-]{11})"/.exec(JSON.stringify(o))?.[1];
  const walk = (o: unknown) => {
    if (!o || typeof o !== "object") return;
    if (Array.isArray(o)) {
      o.forEach(walk);
      return;
    }
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (k === "videoRenderer" || k === "reelItemRenderer") add((v as { videoId?: string })?.videoId);
      else if (k === "shortsLockupViewModel") add(firstVideoId(v));
      else walk(v);
    }
  };
  walk(data);
  return out;
}

async function searchPage(q: string): Promise<string[]> {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&ucbcb=1`;
  const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`YouTube search page: HTTP ${res.status}`);
  const ids = idsFromSearchPage(await res.text());
  if (!ids.length) throw new Error("Could not read the YouTube search page.");
  return ids;
}

/** Checks each phrase, 2 at a time. One failed phrase does not stop the others. */
export async function checkRanks(videoId: string, phrases: string[]): Promise<RankSnapshot> {
  const list = [...new Set(phrases.map((p) => p.toLowerCase().replace(/\s+/g, " ").trim()).filter(Boolean))].slice(0, 12);
  const rows: RankRow[] = new Array(list.length);
  let i = 0;
  const worker = async () => {
    while (i < list.length) {
      const n = i++;
      try {
        // One retry after a short pause: a single slow or broken page load is common.
        const ids = await searchPage(list[n]).catch(() => new Promise<string[]>((ok, no) => setTimeout(() => searchPage(list[n]).then(ok, no), 1500)));
        const pos = ids.indexOf(videoId);
        rows[n] = { phrase: list[n], rank: pos >= 0 ? pos + 1 : null, of: ids.length };
      } catch {
        rows[n] = { phrase: list[n], rank: null, of: 0, failed: true };
      }
    }
  };
  await Promise.all([worker(), worker()]);
  if (rows.length && rows.every((r) => r.failed)) throw new Error("Could not read the YouTube search page. Try again later.");
  const snap: RankSnapshot = { videoId, time: new Date().toISOString(), rows };
  save(snap);
  return snap;
}

// Saved in their own file, so rank data never pushes out the undo backups in history.json.
const file = () => path.join(app.getPath("userData"), "ranks.json");

function readAll(): RankSnapshot[] {
  try {
    const data = JSON.parse(fs.readFileSync(file(), "utf8"));
    return Array.isArray(data) ? (data as RankSnapshot[]) : [];
  } catch {
    return [];
  }
}

function save(snap: RankSnapshot) {
  // Keep the last 20 checks for each video.
  const all = [...readAll(), snap];
  const count = new Map<string, number>();
  const kept: RankSnapshot[] = [];
  for (let k = all.length - 1; k >= 0; k--) {
    const n = (count.get(all[k].videoId) ?? 0) + 1;
    count.set(all[k].videoId, n);
    if (n <= 20) kept.unshift(all[k]);
  }
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = file() + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(kept), "utf8");
  fs.renameSync(tmp, file());
}

/** All saved checks for a video, newest first. */
export function forVideo(videoId: string): RankSnapshot[] {
  return readAll()
    .filter((s) => s.videoId === videoId)
    .reverse();
}
