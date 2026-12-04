import { app, BrowserWindow, dialog, ipcMain, Menu, shell, type IpcMainInvokeEvent } from "electron";
import fs from "node:fs";
import path from "node:path";
import * as settings from "./settings";
import * as google from "./google";
import * as yt from "./youtube";
import * as history from "./history";
import { research } from "./research";
import { guessSeed, suggest } from "./ai";
import * as ranks from "./ranks";
import * as insights from "./insights";
import { claudeVersion } from "./claudeCode";
import type { MetaChange } from "../shared/types";

let win: BrowserWindow | null = null;
const rendererIndex = path.join(__dirname, "../renderer/index.html");
const iconPath = path.join(__dirname, "../../build/icon.png");

/** Dev mode only (run.bat): screens come from the local Vite server. Never in the packaged app. */
const devUrl = (() => {
  const u = process.env.TUBEHELPER_DEV_URL;
  if (app.isPackaged || !u) return undefined;
  return /^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(u) ? u : undefined;
})();

function isOurPage(url: string) {
  if (devUrl) return url.startsWith(new URL(devUrl).origin + "/");
  return url.startsWith("file://");
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 1000,
    minHeight: 650,
    backgroundColor: "#0f0f10",
    title: "TubeHelper",
    icon: iconPath,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // Never open other pages inside the app. https links go to the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  // Always open maximized. The width/height above is the size when the user restores the window.
  win.once("ready-to-show", () => {
    win?.maximize();
    win?.show();
  });
  win.on("closed", () => (win = null));
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(rendererIndex);
}

/** Only our own window may call the main process. Errors come back as plain text. */
function handle(channel: string, fn: (...args: any[]) => unknown) {
  ipcMain.handle(channel, async (e: IpcMainInvokeEvent, ...args: unknown[]) => {
    const url = e.senderFrame?.url ?? "";
    if (!isOurPage(url)) return { ok: false, error: "Blocked." };
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      return { ok: false, error: (err as Error)?.message || String(err) };
    }
  });
}

function registerIpc() {
  handle("app:version", () => app.getVersion());
  handle("settings:get", () => settings.view());
  handle("claude:test", () => claudeVersion());
  handle("settings:save", (input) => settings.save(input ?? {}));

  handle("channel:add", async () => {
    await google.addChannel();
    yt.resetChannelCache();
    return settings.view();
  });
  handle("channel:remove", async (id: string) => {
    if (typeof id !== "string") throw new Error("Bad channel id.");
    await google.removeChannel(id);
    yt.resetChannelCache();
    return settings.view();
  });
  handle("channel:switch", async (id: string) => {
    if (typeof id !== "string") throw new Error("Bad channel id.");
    await google.switchChannel(id);
    yt.resetChannelCache();
    return settings.view();
  });
  handle("channel:cancelLogin", () => google.cancelPendingLogin());
  handle("channel:get", () => yt.getChannel());

  handle("videos:list", (pageToken?: string) =>
    yt.listMyVideos(typeof pageToken === "string" ? pageToken : undefined),
  );
  handle("video:get", (id: string) => yt.getVideo(id));
  const fmt = (f: unknown) => (f === "short" || f === "long" ? f : undefined);
  handle("video:research", (id: string, seed: string, format: unknown) => {
    yt.assertVideoId(id);
    return research(id, typeof seed === "string" ? seed : "", fmt(format));
  });
  handle("video:guessSeed", (id: string) => {
    yt.assertVideoId(id);
    return guessSeed(id);
  });
  handle("video:suggest", (id: string, r, notes: string, format: unknown, keepPhrase: unknown) => {
    yt.assertVideoId(id);
    return suggest(id, r, notes, fmt(format), keepPhrase === true);
  });

  handle("video:apply", async (id: string, change: MetaChange) => {
    yt.assertVideoId(id);
    const clean = yt.cleanChange(change);
    const before = await yt.getVideo(id);
    let sent = clean;
    let updated;
    try {
      updated = await yt.updateMetadata(id, sent);
    } catch (e) {
      // A Test & Compare test runs in YouTube Studio: YouTube blocks title changes until it ends.
      // Then keep the current title and still save the description and tags.
      // The screen sees the old title in the answer and tells the user.
      const titleBlocked = /UPDATE_TITLE_NOT_ALLOWED_DURING_TEST_AND_COMPARE/.test((e as Error)?.message ?? "");
      if (!titleBlocked || clean.title === before.title) throw e;
      sent = { ...clean, title: before.title };
      updated = await yt.updateMetadata(id, sent);
    }
    // Save the backup only after YouTube accepted the change.
    history.add({
      time: new Date().toISOString(),
      videoId: id,
      kind: "metadata",
      before: { title: before.title, description: before.description, tags: before.tags },
      after: sent,
    });
    return updated;
  });
  handle("video:undo", async (id: string) => {
    yt.assertVideoId(id);
    const last = history.lastMetadata(id);
    if (!last?.before) throw new Error("Nothing to undo for this video.");
    const updated = await yt.updateMetadata(id, last.before);
    // Remove the backup only after YouTube accepted the undo.
    history.remove(last);
    return updated;
  });
  handle("history:summary", () => history.summary());
  handle("insights:traffic", (id?: unknown) => {
    if (id === undefined || id === null) return insights.traffic();
    yt.assertVideoId(id);
    return insights.traffic(id);
  });
  handle("insights:results", () => insights.results());
  handle("insights:standing", (id: string) => {
    yt.assertVideoId(id);
    return insights.standing(id);
  });
  handle("video:searchTerms", async (id: string) => {
    yt.assertVideoId(id);
    const v = await yt.getVideo(id);
    return yt.searchTerms(id, v.publishedAt);
  });
  handle("ranks:get", (id: string) => {
    yt.assertVideoId(id);
    return ranks.forVideo(id);
  });
  handle("ranks:check", (id: string, phrases: unknown) => {
    yt.assertVideoId(id);
    const list = Array.isArray(phrases) ? phrases.filter((p): p is string => typeof p === "string").map((p) => p.slice(0, 100)) : [];
    return ranks.checkRanks(id, list);
  });
  handle("video:history", (id: string) => {
    yt.assertVideoId(id);
    return history.forVideo(id);
  });

  handle("thumb:current", (id: string) => yt.currentThumbnail(id));
  handle("thumb:upload", async (id: string, jpeg: Uint8Array) => {
    await yt.uploadThumbnail(id, jpeg);
    history.add({ time: new Date().toISOString(), videoId: id, kind: "thumbnail" });
  });
  handle("file:saveJpeg", async (jpeg: Uint8Array, name: string) => {
    if (!(jpeg instanceof Uint8Array) || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error("Not a JPEG.");
    const safe = (typeof name === "string" ? name : "thumbnail").replace(/[^\w\- ]+/g, "").slice(0, 60) || "thumbnail";
    const r = await dialog.showSaveDialog(win!, {
      defaultPath: path.join(app.getPath("pictures"), `${safe}.jpg`),
      filters: [{ name: "JPEG image", extensions: ["jpg"] }],
    });
    if (r.canceled || !r.filePath) return false;
    fs.writeFileSync(r.filePath, Buffer.from(jpeg));
    return true;
  });
  handle("open:external", async (url: string) => {
    if (typeof url !== "string" || !url.startsWith("https://")) throw new Error("Only https links.");
    await shell.openExternal(url);
  });
}

// Only one copy of the app at a time. A second start brings the first window to the front.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.setAppUserModelId("com.tubehelper.app");

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    registerIpc();
    createWindow();
  });
}

process.on("unhandledRejection", (err) => console.error("Unhandled error:", err));

app.on("window-all-closed", () => app.quit());
