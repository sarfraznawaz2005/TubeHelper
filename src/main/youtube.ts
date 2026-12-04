// YouTube Data API v3 + YouTube Analytics API calls.
// Quota cost (of 10,000 free units per day): list = 1, search = 100, update = 50, thumbnail = 50.
import { gfetch } from "./google";
import type { ChannelInfo, Competitor, MetaChange, SearchTerm, VideoDetail, VideoFormat, VideoItem } from "../shared/types";

const API = "https://www.googleapis.com/youtube/v3";

interface Thumbs {
  default?: { url: string };
  medium?: { url: string };
  high?: { url: string };
  maxres?: { url: string };
}
interface ApiVideo {
  id: string;
  snippet: {
    title: string;
    description: string;
    tags?: string[];
    categoryId: string;
    publishedAt: string;
    channelId: string;
    channelTitle: string;
    thumbnails: Thumbs;
    defaultLanguage?: string;
    defaultAudioLanguage?: string;
  };
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
  contentDetails?: { duration?: string };
  status?: { privacyStatus?: string };
}

const num = (s?: string) => (s ? Number(s) || 0 : 0);
const thumb = (t: Thumbs) => t.medium?.url || t.high?.url || t.default?.url || "";

export function assertVideoId(id: unknown): asserts id is string {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error("Bad video id.");
}

let uploadsCache: { channelId: string; playlist: string } | null = null;

export async function getChannel(): Promise<ChannelInfo> {
  const r = await gfetch<{
    items?: {
      id: string;
      snippet: { title: string; thumbnails: Thumbs };
      contentDetails: { relatedPlaylists: { uploads: string } };
      statistics: { subscriberCount?: string; videoCount?: string };
    }[];
  }>(`${API}/channels?part=snippet,contentDetails,statistics&mine=true`);
  const c = r.items?.[0];
  if (!c) throw new Error("No YouTube channel found for this login.");
  uploadsCache = { channelId: c.id, playlist: c.contentDetails.relatedPlaylists.uploads };
  return {
    id: c.id,
    title: c.snippet.title,
    thumb: c.snippet.thumbnails.default?.url ?? "",
    subscribers: num(c.statistics.subscriberCount),
    videoCount: num(c.statistics.videoCount),
  };
}

export function resetChannelCache() {
  uploadsCache = null;
}

/** Title and upload date of up to 50 videos in one call (1 quota unit). */
export async function videoBasics(ids: string[]): Promise<Map<string, { title: string; publishedAt: string; channelId: string }>> {
  const vids = (await getVideos(ids.filter((id) => /^[\w-]{11}$/.test(id)))).map(withRecentWrite);
  return new Map(vids.map((v) => [v.id, { title: v.snippet.title, publishedAt: v.snippet.publishedAt, channelId: v.snippet.channelId }]));
}

/** The id of the channel that is active now. */
export async function myChannelId(): Promise<string> {
  if (!uploadsCache) await getChannel();
  return uploadsCache!.channelId;
}

async function getVideos(ids: string[]): Promise<ApiVideo[]> {
  if (!ids.length) return [];
  const r = await gfetch<{ items?: ApiVideo[] }>(
    `${API}/videos?part=snippet,statistics,status,contentDetails&id=${ids.slice(0, 50).map(encodeURIComponent).join(",")}`,
  );
  return r.items ?? [];
}

/** ISO 8601 duration ("PT1M5S") to seconds. */
function durationSec(iso?: string): number {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso ?? "");
  if (!m) return 0;
  return (+(m[1] ?? 0)) * 86400 + (+(m[2] ?? 0)) * 3600 + (+(m[3] ?? 0)) * 60 + (+(m[4] ?? 0));
}

/** Hashtags in a text, lower case, with "#". */
export function hashtagsIn(text: string): string[] {
  return [...new Set((text.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((h) => h.toLowerCase()))];
}

/**
 * Short or long video. Videos over 3 minutes are never Shorts.
 * For shorter ones we ask YouTube: /shorts/<id> answers 200 for a Short and redirects (303) for a normal video.
 * This check is not official. If it fails, we guess from the length.
 */
const formatCache = new Map<string, { format: VideoFormat; sure: boolean }>();

async function detectFormat(id: string, seconds: number): Promise<{ format: VideoFormat; sure: boolean }> {
  if (seconds > 180) return { format: "long", sure: true };
  const hit = formatCache.get(id);
  if (hit) return hit;
  let out: { format: VideoFormat; sure: boolean } = { format: seconds > 0 && seconds <= 180 ? "short" : "long", sure: false };
  try {
    const res = await fetch(`https://www.youtube.com/shorts/${id}`, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(6000),
    });
    const loc = res.headers.get("location") ?? "";
    if (res.status === 200) out = { format: "short", sure: true };
    else if (res.status >= 300 && res.status < 400 && loc.includes("/watch")) out = { format: "long", sure: true };
  } catch {
    /* keep the guess */
  }
  formatCache.set(id, out);
  return out;
}

export async function listMyVideos(pageToken?: string): Promise<{ items: VideoItem[]; nextPageToken?: string }> {
  if (!uploadsCache) await getChannel();
  const q = new URLSearchParams({ part: "contentDetails", playlistId: uploadsCache!.playlist, maxResults: "24" });
  if (pageToken) q.set("pageToken", pageToken.slice(0, 200));
  const r = await gfetch<{ items?: { contentDetails: { videoId: string } }[]; nextPageToken?: string }>(
    `${API}/playlistItems?${q}`,
  );
  const ids = (r.items ?? []).map((i) => i.contentDetails.videoId);
  const vids = (await getVideos(ids)).map(withRecentWrite);
  const byId = new Map(vids.map((v) => [v.id, v]));
  const found = ids.map((id) => byId.get(id)).filter((v): v is ApiVideo => Boolean(v));
  const formats = await Promise.all(found.map((v) => detectFormat(v.id, durationSec(v.contentDetails?.duration))));
  const items: VideoItem[] = found.map((v, i) => ({
    id: v.id,
    title: v.snippet.title,
    thumb: thumb(v.snippet.thumbnails),
    publishedAt: v.snippet.publishedAt,
    views: num(v.statistics?.viewCount),
    privacy: v.status?.privacyStatus ?? "",
    format: formats[i].format,
  }));
  return { items, nextPageToken: r.nextPageToken };
}

/**
 * YouTube can return the OLD title/description/tags for some minutes after an update.
 * We keep what we saved, and use it for reads in that time.
 */
const recentWrites = new Map<string, { snippet: ApiVideo["snippet"]; time: number }>();
const FRESH_MS = 10 * 60_000;

function withRecentWrite(v: ApiVideo): ApiVideo {
  const w = recentWrites.get(v.id);
  if (!w) return v;
  if (Date.now() - w.time > FRESH_MS) {
    recentWrites.delete(v.id);
    return v;
  }
  return { ...v, snippet: { ...v.snippet, ...w.snippet, thumbnails: v.snippet.thumbnails } };
}

async function rawVideo(id: string): Promise<ApiVideo> {
  const v = (await getVideos([id]))[0];
  if (!v) throw new Error("Video not found.");
  return withRecentWrite(v);
}

function toDetail(v: ApiVideo, f: { format: VideoFormat; sure: boolean }): VideoDetail {
  return {
    durationSec: durationSec(v.contentDetails?.duration),
    format: f.format,
    formatSure: f.sure,
    id: v.id,
    title: v.snippet.title,
    description: v.snippet.description,
    tags: v.snippet.tags ?? [],
    categoryId: v.snippet.categoryId,
    publishedAt: v.snippet.publishedAt,
    views: num(v.statistics?.viewCount),
    likes: num(v.statistics?.likeCount),
    comments: num(v.statistics?.commentCount),
    thumb: v.snippet.thumbnails.maxres?.url || v.snippet.thumbnails.high?.url || thumb(v.snippet.thumbnails),
    privacy: v.status?.privacyStatus ?? "",
  };
}

export async function getVideo(id: string): Promise<VideoDetail> {
  assertVideoId(id);
  const v = await rawVideo(id);
  return toDetail(v, await detectFormat(id, durationSec(v.contentDetails?.duration)));
}

/** Subscriber count for each channel id. null = the channel hides it. Costs 1 quota unit for up to 50 channels. */
async function channelSubscribers(ids: string[]): Promise<Map<string, number | null>> {
  const unique = [...new Set(ids.filter(Boolean))].slice(0, 50);
  const out = new Map<string, number | null>();
  if (!unique.length) return out;
  const r = await gfetch<{
    items?: { id: string; statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean } }[];
  }>(`${API}/channels?part=statistics&id=${unique.map(encodeURIComponent).join(",")}`);
  for (const c of r.items ?? []) {
    const s = c.statistics;
    out.set(c.id, !s || s.hiddenSubscriberCount || s.subscriberCount === undefined ? null : num(s.subscriberCount));
  }
  return out;
}

/** Top videos on YouTube for a search phrase, with their channel sizes. For Shorts, only short videos. Costs 102 quota units. */
export async function searchCompetitors(q: string, format: VideoFormat): Promise<Competitor[]> {
  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    q: q.slice(0, 200),
    maxResults: "15",
    order: "relevance",
  });
  if (format === "short") params.set("videoDuration", "short");
  const r = await gfetch<{ items?: { id: { videoId: string } }[] }>(`${API}/search?${params}`);
  const vids = await getVideos((r.items ?? []).map((i) => i.id.videoId));
  const subs = await channelSubscribers(vids.map((v) => v.snippet.channelId)).catch(() => new Map<string, number | null>());
  return vids.map((v) => ({
    id: v.id,
    title: v.snippet.title,
    channel: v.snippet.channelTitle,
    channelId: v.snippet.channelId,
    channelSubs: subs.get(v.snippet.channelId) ?? null,
    views: num(v.statistics?.viewCount),
    publishedAt: v.snippet.publishedAt,
    tags: v.snippet.tags ?? [],
    hashtags: hashtagsIn(v.snippet.title + " " + v.snippet.description),
    thumb: thumb(v.snippet.thumbnails),
  }));
}

/** Words people typed in YouTube search before they watched this video. Owner/manager only. */
export async function searchTerms(id: string, publishedAt: string): Promise<SearchTerm[]> {
  assertVideoId(id);
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const params = new URLSearchParams({
    ids: "channel==MINE",
    startDate: day(new Date(publishedAt)),
    endDate: day(new Date()),
    metrics: "views",
    dimensions: "insightTrafficSourceDetail",
    filters: `video==${id};insightTrafficSourceType==YT_SEARCH`,
    sort: "-views",
    maxResults: "25",
  });
  const r = await gfetch<{ rows?: [string, number][] }>(`https://youtubeanalytics.googleapis.com/v2/reports?${params}`);
  return (r.rows ?? []).map(([term, views]) => ({ term, views }));
}

/** YouTube rules: title 1-100 chars, description up to 5000 bytes, tags up to 500 chars, no < or >. */
export function cleanChange(c: MetaChange): MetaChange {
  if (!c || typeof c.title !== "string" || typeof c.description !== "string" || !Array.isArray(c.tags)) {
    throw new Error("Bad change data.");
  }
  const strip = (s: string) => s.replace(/[<>]/g, "");
  const title = strip(c.title).replace(/\s+/g, " ").trim();
  if (!title) throw new Error("Title cannot be empty.");
  if ([...title].length > 100) throw new Error("Title is longer than 100 characters.");
  const description = strip(c.description);
  if (Buffer.byteLength(description, "utf8") > 5000) throw new Error("Description is longer than 5000 bytes.");
  const tags = [...new Set(c.tags.filter((t) => typeof t === "string").map((t) => strip(t).replace(/,/g, " ").trim()))]
    .filter(Boolean);
  if (tagChars(tags) > 500) throw new Error("Tags are longer than 500 characters in total.");
  return { title, description, tags };
}

/** How YouTube counts tag length: commas between tags, and quotes around tags with spaces. */
export function tagChars(tags: string[]): number {
  if (!tags.length) return 0;
  return tags.reduce((n, t) => n + [...t].length + (t.includes(" ") ? 2 : 0), 0) + (tags.length - 1);
}

/** Updates title, description and tags. Keeps the other snippet fields as they are. */
export async function updateMetadata(id: string, change: MetaChange): Promise<VideoDetail> {
  assertVideoId(id);
  const c = cleanChange(change);
  const v = await rawVideo(id);
  const snippet: Record<string, unknown> = {
    title: c.title,
    description: c.description,
    tags: c.tags,
    categoryId: v.snippet.categoryId,
  };
  if (v.snippet.defaultLanguage) snippet.defaultLanguage = v.snippet.defaultLanguage;
  if (v.snippet.defaultAudioLanguage) snippet.defaultAudioLanguage = v.snippet.defaultAudioLanguage;
  // The answer from the update has the saved snippet. Use it, not a new read (which can be old).
  const saved = await gfetch<ApiVideo>(`${API}/videos?part=snippet`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, snippet }),
  });
  const savedSnippet = { ...v.snippet, ...(saved?.snippet ?? {}), title: c.title, description: c.description, tags: c.tags };
  recentWrites.set(id, { snippet: savedSnippet, time: Date.now() });
  return toDetail({ ...v, snippet: savedSnippet }, await detectFormat(id, durationSec(v.contentDetails?.duration)));
}

export async function uploadThumbnail(id: string, jpeg: Uint8Array): Promise<void> {
  assertVideoId(id);
  if (!(jpeg instanceof Uint8Array) || jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
    throw new Error("Thumbnail must be a JPEG image.");
  }
  if (jpeg.length > 2 * 1024 * 1024) throw new Error("Thumbnail is bigger than 2 MB.");
  await gfetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${id}&uploadType=media`, {
    method: "POST",
    headers: { "Content-Type": "image/jpeg" },
    body: Buffer.from(jpeg),
  });
}

/** Gets the current thumbnail as a data URL, so the editor canvas can use it. */
export async function currentThumbnail(id: string): Promise<string> {
  assertVideoId(id);
  for (const name of ["maxresdefault", "sddefault", "hqdefault"]) {
    const res = await fetch(`https://i.ytimg.com/vi/${id}/${name}.jpg`);
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      // YouTube returns a small grey picture when a size does not exist.
      if (buf.length > 3000) return `data:image/jpeg;base64,${buf.toString("base64")}`;
    }
  }
  throw new Error("Could not load the current thumbnail.");
}
