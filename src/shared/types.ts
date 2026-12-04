// Types shared by the main process and the screens (renderer).

export type VideoFormat = "short" | "long";

export interface VideoItem {
  format: VideoFormat;
  id: string;
  title: string;
  thumb: string;
  publishedAt: string;
  views: number;
  privacy: string;
}

export interface VideoDetail {
  durationSec: number;
  format: VideoFormat;
  /** true: YouTube said so. false: a guess from the length. */
  formatSure: boolean;
  id: string;
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  publishedAt: string;
  views: number;
  likes: number;
  comments: number;
  thumb: string;
  privacy: string;
}

export interface Competitor {
  id: string;
  title: string;
  channel: string;
  channelId: string;
  /** Subscribers of the channel. null: hidden or not known. */
  channelSubs: number | null;
  views: number;
  publishedAt: string;
  tags: string[];
  hashtags: string[];
  thumb: string;
}

/**
 * A rough guess: can this channel rank for the researched phrase?
 * Based on how big the channels of the top videos are, compared with this channel.
 */
export interface Competition {
  yourSubs: number;
  /** Channels up to this size count as "small, like you". */
  smallLimit: number;
  /** Top videos from small channels (known size only). */
  smallChannels: number;
  /** Top videos with few views or from the last 90 days. */
  weakOrNew: number;
  /** Top videos with a known channel size. */
  known: number;
  total: number;
  medianSubs: number | null;
  medianViews: number;
  level: "good" | "hard" | "very hard";
}

export interface Keyword {
  phrase: string;
  /** 0-100. Rough guess from YouTube autocomplete. Not real search volume. */
  demand: number;
  /** How many of the top videos use this phrase in title or tags. */
  inCompetitors: number;
}

export interface SearchTerm {
  term: string;
  views: number;
}

export interface Research {
  seed: string;
  keywords: Keyword[];
  competitors: Competitor[];
  topTags: { tag: string; count: number }[];
  /** Hashtags in the top videos: how many use it, and their total views. */
  topHashtags: { tag: string; count: number; views: number }[];
  format: VideoFormat;
  searchTerms: SearchTerm[];
  searchTermsNote?: string;
  /** Can this channel rank for the seed? Missing if the channel size could not be read. */
  competition?: Competition;
}

export interface Suggestions {
  /** The best main search phrase for this video, picked by the AI from the research data. */
  mainKeyword: string;
  /** true: the video already does well, so the first title is the current title, unchanged. */
  keptTitle?: boolean;
  titles: { text: string; why: string }[];
  description: string;
  tags: string[];
  /** 3-10 hashtags with "#", best first. Shorts always include #shorts. */
  hashtags: string[];
  thumbnailTexts: string[];
  notes: string;
  /** billing "subscription": paid by the Claude plan, costUsd is only the list-price value. */
  usage: { inputTokens: number; outputTokens: number; costUsd: number; model: string; billing: "subscription" | "api" };
}

export interface ChannelInfo {
  id: string;
  title: string;
  thumb: string;
  subscribers: number;
  videoCount: number;
}

export type AiProvider = "claude-code" | "api";

export interface SettingsView {
  aiProvider: AiProvider;
  hasGoogleClient: boolean;
  hasAnthropicKey: boolean;
  model: string;
  secureStorage: boolean;
  channels: { id: string; title: string; thumb: string }[];
  activeChannelId?: string;
}

export interface SettingsInput {
  googleClientId?: string;
  googleClientSecret?: string;
  anthropicKey?: string;
  model?: string;
  aiProvider?: AiProvider;
}

export interface MetaChange {
  title: string;
  description: string;
  tags: string[];
}

/** One traffic source, for example YouTube search or the Shorts feed. */
export interface TrafficRow {
  source: string;
  label: string;
  views: number;
  /** 0-1 */
  share: number;
}

/** Where views come from (YouTube Analytics). */
export interface Traffic {
  days: number;
  total: number;
  rows: TrafficRow[];
  /** 0-1: share of views from YouTube search. */
  searchShare: number;
  /** 0-1: share of views from the Shorts feed. */
  shortsFeedShare: number;
}

/** Views per day before and after the last change of one video, and of the whole channel in the same days. */
export interface ChangeResult {
  videoId: string;
  title: string;
  changedAt: string;
  beforeDays: number;
  afterDays: number;
  beforePerDay: number;
  afterPerDay: number;
  channelBeforePerDay: number;
  channelAfterPerDay: number;
}

export interface ResultsSummary {
  /** Changes old enough to measure. */
  measured: ChangeResult[];
  /** Changes too new to measure yet, with the day results are ready. */
  pending: { videoId: string; title: string; changedAt: string; readyOn: string }[];
  /** Changed when the video was under 28 days old: launch views make a fair test impossible. */
  tooNew: { videoId: string; title: string; changedAt: string }[];
  /** All measured videos together: views per day before and after. */
  changedBefore: number;
  changedAfter: number;
  /** The whole channel in the same days. */
  channelBefore: number;
  channelAfter: number;
}

/** Does this video already do much better than the channel's usual video? */
export interface Standing {
  views: number;
  perDay: number;
  channelMedianPerDay: number;
  /** perDay / channelMedianPerDay */
  ratio: number;
  doingWell: boolean;
}

/** Where the video shows in YouTube search for one phrase. rank null: not on the first page (or failed). */
export interface RankRow {
  phrase: string;
  rank: number | null;
  /** How many videos were on the page. */
  of: number;
  failed?: boolean;
}

export interface RankSnapshot {
  videoId: string;
  time: string;
  rows: RankRow[];
}

/** When this app last changed a video. ISO times. */
export interface OptimizedInfo {
  text?: string;
  thumb?: string;
}

export interface HistoryEntry {
  time: string;
  videoId: string;
  kind: "metadata" | "thumbnail";
  before?: MetaChange;
  after?: MetaChange;
}

export const MODELS: { id: string; label: string; inPerM: number; outPerM: number }[] = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5 (best)", inPerM: 4, outPerM: 20 },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (good, cheaper)", inPerM: 2, outPerM: 10 },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (cheapest)", inPerM: 0.1, outPerM: 0.5 },
];

export const DEFAULT_MODEL = "claude-opus-5-5";

export interface Api {
  getVersion(): Promise<string>;
  getSettings(): Promise<SettingsView>;
  testClaudeCode(): Promise<{ path: string; version: string }>;
  saveSettings(input: SettingsInput): Promise<SettingsView>;
  addChannel(): Promise<SettingsView>;
  removeChannel(id: string): Promise<SettingsView>;
  switchChannel(id: string): Promise<SettingsView>;
  cancelLogin(): Promise<void>;
  getChannel(): Promise<ChannelInfo>;
  listVideos(pageToken?: string): Promise<{ items: VideoItem[]; nextPageToken?: string }>;
  getVideo(id: string): Promise<VideoDetail>;
  research(videoId: string, seed: string, format: VideoFormat): Promise<Research>;
  /** AI pick of a short search phrase for the video. */
  guessSeed(videoId: string): Promise<string>;
  /** keepPhrase: the AI must keep the researched phrase as the main keyword (round 2). */
  suggest(videoId: string, research: Research, notes: string, format: VideoFormat, keepPhrase?: boolean): Promise<Suggestions>;
  applyMetadata(videoId: string, change: MetaChange): Promise<VideoDetail>;
  undoLast(videoId: string): Promise<VideoDetail>;
  history(videoId: string): Promise<HistoryEntry[]>;
  /** Where views come from, last 90 days. With a video id: that video only. */
  traffic(videoId?: string): Promise<Traffic>;
  /** Before/after results of the changes made with this app. */
  results(): Promise<ResultsSummary>;
  /** How this video does compared with the channel's usual video. */
  standing(videoId: string): Promise<Standing>;
  /** Search words that brought viewers to this video. No API units (Analytics). */
  searchTerms(videoId: string): Promise<SearchTerm[]>;
  /** Saved rank checks for a video, newest first. */
  ranks(videoId: string): Promise<RankSnapshot[]>;
  /** Checks where the video ranks in YouTube search for these phrases, and saves the result. */
  checkRanks(videoId: string, phrases: string[]): Promise<RankSnapshot>;
  /** Videos changed with this app, by video id. */
  optimized(): Promise<Record<string, OptimizedInfo>>;
  currentThumbnail(videoId: string): Promise<string>;
  uploadThumbnail(videoId: string, jpeg: Uint8Array): Promise<void>;
  saveJpeg(jpeg: Uint8Array, name: string): Promise<boolean>;
  openExternal(url: string): Promise<void>;
}
