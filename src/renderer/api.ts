import type { Api } from "../shared/types";
import { withWait } from "./wait";

declare global {
  interface Window {
    api: Api;
  }
}

// The text in the "Please wait" box for each call. null: no box (fast calls, or calls with their own window).
const WAIT_TEXT: Record<keyof Api, string | null> = {
  getVersion: null,
  getSettings: null,
  cancelLogin: null,
  openExternal: null,
  saveJpeg: null,
  testClaudeCode: "Checking Claude Code...",
  saveSettings: "Saving settings...",
  addChannel: "Waiting for Google login in your browser...",
  removeChannel: "Removing the channel...",
  switchChannel: "Switching the channel...",
  getChannel: "Loading the channel...",
  listVideos: "Loading videos...",
  getVideo: "Loading the video...",
  research: "Researching keywords on YouTube...",
  guessSeed: "AI is picking a search phrase...",
  suggest: "AI is writing the title, description and tags...",
  applyMetadata: "Updating the video on YouTube...",
  undoLast: "Undoing the last change on YouTube...",
  history: "Loading the change history...",
  optimized: null,
  // Rank checks run in the background, so they do not block the screen.
  ranks: null,
  // Analytics facts load in the background too.
  traffic: null,
  results: null,
  standing: null,
  searchTerms: null,
  checkRanks: null,
  currentThumbnail: "Loading the thumbnail...",
  uploadThumbnail: "Uploading the thumbnail to YouTube...",
};

/** The same api, but every slow call shows the "Please wait" box. */
export const api: Api = Object.fromEntries(
  (Object.keys(WAIT_TEXT) as (keyof Api)[]).map((name) => {
    const fn = window.api[name] as (...a: unknown[]) => Promise<unknown>;
    const text = WAIT_TEXT[name];
    const cancel = name === "addChannel" ? () => void window.api.cancelLogin() : undefined;
    return [name, text === null ? fn : (...a: unknown[]) => withWait(text, () => fn(...a), cancel)];
  }),
) as unknown as Api;

export const fmt = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n);

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
