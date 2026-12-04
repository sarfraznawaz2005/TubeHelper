// The only bridge between the screens and the main process. Exposes a small, fixed API.
import { contextBridge, ipcRenderer } from "electron";
import type { Api } from "../shared/types";

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const r = (await ipcRenderer.invoke(channel, ...args)) as { ok: boolean; data?: T; error?: string };
  if (!r.ok) throw new Error(r.error || "Unknown error");
  return r.data as T;
}

const api: Api = {
  getVersion: () => call("app:version"),
  getSettings: () => call("settings:get"),
  testClaudeCode: () => call("claude:test"),
  saveSettings: (input) => call("settings:save", input),
  addChannel: () => call("channel:add"),
  removeChannel: (id) => call("channel:remove", id),
  switchChannel: (id) => call("channel:switch", id),
  cancelLogin: () => call("channel:cancelLogin"),
  getChannel: () => call("channel:get"),
  listVideos: (pageToken) => call("videos:list", pageToken),
  getVideo: (id) => call("video:get", id),
  research: (id, seed, format) => call("video:research", id, seed, format),
  guessSeed: (id) => call("video:guessSeed", id),
  suggest: (id, research, notes, format, keepPhrase) => call("video:suggest", id, research, notes, format, keepPhrase),
  applyMetadata: (id, change) => call("video:apply", id, change),
  undoLast: (id) => call("video:undo", id),
  history: (id) => call("video:history", id),
  optimized: () => call("history:summary"),
  traffic: (id) => call("insights:traffic", id),
  results: () => call("insights:results"),
  standing: (id) => call("insights:standing", id),
  searchTerms: (id) => call("video:searchTerms", id),
  ranks: (id) => call("ranks:get", id),
  checkRanks: (id, phrases) => call("ranks:check", id, phrases),
  currentThumbnail: (id) => call("thumb:current", id),
  uploadThumbnail: (id, jpeg) => call("thumb:upload", id, jpeg),
  saveJpeg: (jpeg, name) => call("file:saveJpeg", jpeg, name),
  openExternal: (url) => call("open:external", url),
};

contextBridge.exposeInMainWorld("api", api);
