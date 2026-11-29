// Keeps a copy of the old title/description/tags before each change, so you can undo.
import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import type { HistoryEntry, OptimizedInfo } from "../shared/types";

const file = () => path.join(app.getPath("userData"), "history.json");

function readAll(): HistoryEntry[] {
  try {
    const data = JSON.parse(fs.readFileSync(file(), "utf8"));
    return Array.isArray(data) ? (data as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function writeAll(list: HistoryEntry[]) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = file() + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(list.slice(-2000), null, 2), "utf8");
  fs.renameSync(tmp, file());
}

export function add(entry: HistoryEntry) {
  writeAll([...readAll(), entry]);
}

export function forVideo(videoId: string): HistoryEntry[] {
  return readAll()
    .filter((e) => e.videoId === videoId)
    .reverse();
}

/** The newest metadata entry for a video (not removed). */
export function lastMetadata(videoId: string): HistoryEntry | undefined {
  const list = readAll();
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].videoId === videoId && list[i].kind === "metadata" && list[i].before) return list[i];
  }
  return undefined;
}

export function remove(entry: HistoryEntry) {
  const list = readAll();
  const i = list.findIndex((e) => e.time === entry.time && e.videoId === entry.videoId && e.kind === entry.kind);
  if (i >= 0) {
    list.splice(i, 1);
    writeAll(list);
  }
}

/** For each video: the time of the newest text change and the newest thumbnail upload made with this app. */
export function summary(): Record<string, OptimizedInfo> {
  const out: Record<string, OptimizedInfo> = {};
  for (const e of readAll()) {
    const o = (out[e.videoId] ??= {});
    if (e.kind === "metadata" && e.before) o.text = e.time;
    if (e.kind === "thumbnail") o.thumb = e.time;
  }
  return out;
}
