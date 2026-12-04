// Facts from YouTube Analytics (no Data API units):
// - where views come from (traffic sources),
// - did the changes made with this app help (views per day before and after, against the whole channel),
// - does a video already do much better than the channel's usual video.
import { gfetch } from "./google";
import * as history from "./history";
import { getVideo, listMyVideos, myChannelId, videoBasics } from "./youtube";
import type { ChangeResult, ResultsSummary, Standing, Traffic, TrafficRow } from "../shared/types";

const REPORTS = "https://youtubeanalytics.googleapis.com/v2/reports";
const DAY = 86_400_000;
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Names for the traffic source codes. Unknown codes get a readable form of the code. */
const LABELS: Record<string, string> = {
  YT_SEARCH: "YouTube search",
  SHORTS: "Shorts feed",
  SUBSCRIBER: "Home page and subscriptions",
  RELATED_VIDEO: "Suggested videos",
  YT_CHANNEL: "Your channel page",
  YT_OTHER_PAGE: "Other YouTube pages",
  YT_PLAYLIST_PAGE: "Playlist pages",
  PLAYLIST: "Playlists",
  NOTIFICATION: "Notifications",
  EXT_URL: "Other websites",
  NO_LINK_OTHER: "Direct or unknown",
  NO_LINK_EMBEDDED: "Embedded players",
  END_SCREEN: "End screens",
  HASHTAGS: "Hashtag pages",
  SOUND_PAGE: "Sound pages",
  ADVERTISING: "Ads",
  PROMOTED: "Promoted",
  ANNOTATION: "Cards and annotations",
  CAMPAIGN_CARD: "Campaign cards",
  SHORTS_CONTENT_LINKS: "Links in Shorts",
  VIDEO_REMIXES: "Remixes",
  LIVE_REDIRECT: "Live redirects",
  PRODUCT_PAGE: "Product pages",
};
const label = (code: string) =>
  LABELS[code] ?? code.toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

async function report(params: Record<string, string>): Promise<unknown[][]> {
  const q = new URLSearchParams({ ids: "channel==MINE", ...params });
  const r = await gfetch<{ rows?: unknown[][] }>(`${REPORTS}?${q}`);
  return r.rows ?? [];
}

/** Where views come from in the last `days` days. With a video id: that video only. */
export async function traffic(videoId?: string, days = 90): Promise<Traffic> {
  const now = Date.now();
  const rows = await report({
    startDate: day(now - days * DAY),
    endDate: day(now),
    metrics: "views",
    dimensions: "insightTrafficSourceType",
    sort: "-views",
    ...(videoId ? { filters: `video==${videoId}` } : {}),
  });
  const total = rows.reduce((a, r) => a + Number(r[1] ?? 0), 0);
  const list: TrafficRow[] = rows.map((r) => {
    const views = Number(r[1] ?? 0);
    return { source: String(r[0]), label: label(String(r[0])), views, share: total ? views / total : 0 };
  });
  const share = (code: string) => list.find((r) => r.source === code)?.share ?? 0;
  return { days, total, rows: list, searchShare: share("YT_SEARCH"), shortsFeedShare: share("SHORTS") };
}

/** Views for each day, as a map "YYYY-MM-DD" -> views. Days with no row count as 0. */
async function dailyViews(start: number, end: number, videoId?: string): Promise<Map<string, number>> {
  const rows = await report({
    startDate: day(start),
    endDate: day(end),
    metrics: "views",
    dimensions: "day",
    sort: "day",
    ...(videoId ? { filters: `video==${videoId}` } : {}),
  });
  return new Map(rows.map((r) => [String(r[0]), Number(r[1] ?? 0)]));
}

const perDay = (m: Map<string, number>, from: number, days: number) => {
  let sum = 0;
  for (let i = 0; i < days; i++) sum += m.get(day(from + i * DAY)) ?? 0;
  return days ? sum / days : 0;
};

// Analytics numbers come some days late, so the "after" window stops 3 days before today.
const LAG_DAYS = 3;
const WINDOW = 14;
const MIN_AFTER = 5;
// A young video still loses views after its launch, and the channel control does not fix that.
// So only videos at least 28 days old at the change get a before/after result.
const MIN_AGE_AT_CHANGE = 28;

// Caches are per channel, so a channel switch never shows the other channel's numbers.
let resultsCache: { time: number; channel: string; data: ResultsSummary } | null = null;

/**
 * Before/after for the last change of each video changed with this app.
 * Before: up to 14 days before the change. After: up to 14 days after it (not the change day).
 * The whole channel in the same days is the control: young videos lose views on their own.
 */
export async function results(): Promise<ResultsSummary> {
  const me = await myChannelId();
  if (resultsCache && resultsCache.channel === me && Date.now() - resultsCache.time < 3 * 3_600_000) return resultsCache.data;
  const now = Date.now();
  const lastDay = now - LAG_DAYS * DAY;
  const all = Object.entries(history.summary())
    .filter(([, i]) => i.text)
    .map(([videoId, i]) => ({ videoId, changedAt: i.text! }))
    .sort((a, b) => Date.parse(b.changedAt) - Date.parse(a.changedAt))
    .slice(0, 50);

  const out: ResultsSummary = {
    measured: [],
    pending: [],
    tooNew: [],
    changedBefore: 0,
    changedAfter: 0,
    channelBefore: 0,
    channelAfter: 0,
  };
  if (!all.length) return out;

  // Titles, upload dates and channels of all changed videos in one call (1 Data API unit).
  // history.json holds all channels: keep only videos of the active channel.
  const basics = await videoBasics(all.map((c) => c.videoId));
  const changed = all.filter((c) => basics.get(c.videoId)?.channelId === me);
  const titles = new Map([...basics].map(([id, b]) => [id, b.title]));
  const ageAtChange = (c: { videoId: string; changedAt: string }) =>
    (Date.parse(c.changedAt) - Date.parse(basics.get(c.videoId)!.publishedAt)) / DAY;
  for (const c of changed.filter((c) => ageAtChange(c) < MIN_AGE_AT_CHANGE)) {
    out.tooNew.push({ ...c, title: titles.get(c.videoId) ?? "" });
  }
  const fair = changed.filter((c) => ageAtChange(c) >= MIN_AGE_AT_CHANGE);
  const ready = fair.filter((c) => day(lastDay) >= day(Date.parse(c.changedAt) + MIN_AFTER * DAY));
  for (const c of fair) {
    if (ready.includes(c)) continue;
    const t = Date.parse(c.changedAt);
    out.pending.push({ ...c, title: "", readyOn: day(t + (MIN_AFTER + LAG_DAYS + 1) * DAY) });
  }

  if (ready.length) {
    const earliest = Math.min(...ready.map((c) => Date.parse(c.changedAt))) - WINDOW * DAY;
    const channel = await dailyViews(earliest, lastDay);
    let i = 0;
    const worker = async () => {
      while (i < ready.length) {
        const c = ready[i++];
        try {
          const v = basics.get(c.videoId);
          if (!v) continue; // deleted or private
          const t = Date.parse(day(Date.parse(c.changedAt))); // start of the change day (UTC)
          const published = Date.parse(day(Date.parse(v.publishedAt)));
          const beforeStart = Math.max(t - WINDOW * DAY, published);
          const beforeDays = Math.round((t - beforeStart) / DAY);
          if (beforeDays < 7) continue; // not enough days before the change
          const afterStart = t + DAY;
          const afterDays = Math.min(WINDOW, Math.floor((lastDay - afterStart) / DAY) + 1);
          if (afterDays < MIN_AFTER) continue;
          const views = await dailyViews(beforeStart, afterStart + (afterDays - 1) * DAY, c.videoId);
          const r: ChangeResult = {
            videoId: c.videoId,
            title: v.title,
            changedAt: c.changedAt,
            beforeDays,
            afterDays,
            beforePerDay: perDay(views, beforeStart, beforeDays),
            afterPerDay: perDay(views, afterStart, afterDays),
            channelBeforePerDay: perDay(channel, beforeStart, beforeDays),
            channelAfterPerDay: perDay(channel, afterStart, afterDays),
          };
          out.measured.push(r);
        } catch {
          /* skip this video (deleted, private, or no data) */
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }

  for (const p of out.pending) p.title = titles.get(p.videoId) ?? "";
  for (const r of out.measured) {
    out.changedBefore += r.beforePerDay;
    out.changedAfter += r.afterPerDay;
    out.channelBefore += r.channelBeforePerDay;
    out.channelAfter += r.channelAfterPerDay;
  }
  out.measured.sort((a, b) => Date.parse(b.changedAt) - Date.parse(a.changedAt));
  resultsCache = { time: Date.now(), channel: me, data: out };
  return out;
}

// Videos younger than this are not compared: their launch days give them high views per day.
const MIN_AGE_STANDING = 14;

type Base = { id: string; perDay: number; format: "short" | "long" };

let baselineCache: { time: number; channel: string; perDay: Base[] } | null = null;

/** Views per day of the latest uploads (about 2 Data API units, cached for 1 hour). */
async function baseline(): Promise<Base[]> {
  const me = await myChannelId();
  if (baselineCache && baselineCache.channel === me && Date.now() - baselineCache.time < 3_600_000) return baselineCache.perDay;
  const { items } = await listMyVideos();
  const now = Date.now();
  const list = items
    .filter((v) => v.privacy === "public" && now - Date.parse(v.publishedAt) > MIN_AGE_STANDING * DAY)
    .map((v) => ({ id: v.id, format: v.format, perDay: v.views / Math.max(1, (now - Date.parse(v.publishedAt)) / DAY) }));
  baselineCache = { time: now, channel: me, perDay: list };
  return list;
}

/**
 * Does this video do much better than the channel's usual video?
 * Compares views per day since upload with the median of the latest uploads.
 * "Doing well": 3x the usual or more, with at least 200 views (so luck on tiny numbers does not count).
 */
export async function standing(videoId: string): Promise<Standing> {
  const [v, base] = await Promise.all([getVideo(videoId), baseline()]);
  // Shorts and long videos get very different views: compare only with the same kind.
  // Under 5 of the same kind: no fair comparison, so median 0 (the screen hides it, never "doing well").
  const others = base.filter((b) => b.id !== videoId && b.format === v.format).map((b) => b.perDay).sort((a, b) => a - b);
  const median = others.length >= 5 ? others[Math.floor(others.length / 2)] : 0;
  const ageDays = (Date.now() - Date.parse(v.publishedAt)) / DAY;
  const pd = v.views / Math.max(1, ageDays);
  const ratio = median > 0 ? pd / median : 0;
  return {
    views: v.views,
    perDay: pd,
    channelMedianPerDay: median,
    ratio,
    doingWell: ageDays >= MIN_AGE_STANDING && others.length >= 5 && ratio >= 3 && v.views >= 200,
  };
}
