<p align="center">
  <img src="build/icon.png" width="96" alt="TubeHelper icon">
</p>

<h1 align="center">TubeHelper</h1>

<p align="center">
  A free Windows desktop app that helps you optimize your own YouTube videos:<br>
  keyword research, AI-written titles, descriptions and tags, and a thumbnail editor.
</p>

---

## Features

- **Many channels.** Sign in to as many channels as you like (including Brand Account channels) and switch between them from the top bar.
- **Keyword research.**
  - Real phrases people type in YouTube search (YouTube autocomplete), with a rough demand bar.
  - The search terms that already bring viewers to your video (YouTube Analytics).
  - The top 15 videos for your topic, with their views and public tags.
- **AI suggestions (Claude).** Uses your Claude subscription through Claude Code, or an API key. You get 5 title ideas, a full description, 10–25 tags and 3 thumbnail text ideas, based on the research above.
- **Shorts and long videos.** The app finds out whether a video is a Short, and you can change it. Shorts and long videos get different rules: title length, description length, chapters, tags, and **#shorts** always first on Shorts.
- **Hashtags.** A separate list of 3–10 hashtags, ranked by how much the top videos that use them are watched. The list is kept in step with the last line of the description.
- **SEO checklist.** A simple 0–100 score for the current text and your new text.
- **Safe changes.** The app asks before it changes YouTube. It keeps the old title, description and tags, so **Undo last change** can put them back.
- **Thumbnail editor.** Use a frame from your video file, an image, or the current thumbnail. Add big outlined text. Save as JPG or upload to YouTube.
- **Private by design.** Your keys stay on your PC, encrypted with Windows secure storage. No tracking and no server of our own.

## Requirements

- Windows 10 or 11 (64-bit)
- [Node.js](https://nodejs.org) 22 or newer, to build or run from source
- A Google Cloud project (free)
- **One** of these for the AI:
  - [Claude Code](https://claude.com/claude-code) installed and logged in to your Claude Pro/Max plan (no API key, no extra cost), **or**
  - a Claude API key (pay per use)

## Quick start

```bat
git clone https://github.com/sarfraznawaz2005/TubeHelper.git
cd TubeHelper
run.bat
```

`run.bat` installs packages the first time, then starts the **dev version**. The dev version reloads the screens live when you change the code, and it does not make a production build.

## Build the production app

```bat
build.bat
```

Or in PowerShell: `.\build.ps1` (add `-Clean` to delete old output first).

The output is one file: `release\TubeHelper-<version>.exe`.

It is a portable app: there is no installer. Copy the file anywhere and double-click it to run. Your settings are kept in `%APPDATA%\TubeHelper`, so they stay when you replace the `.exe` with a newer version.

The app is not code-signed, so Windows SmartScreen can show "Windows protected your PC". Click **More info → Run anyway**. To remove this warning, sign the app with a code-signing certificate (see the [electron-builder docs](https://www.electron.build/code-signing)).

## One-time setup (in the app: Settings)

### 1. Google (YouTube access)

1. Open [Google Cloud Console](https://console.cloud.google.com/projectcreate) and make a new project.
2. Turn on [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) and [YouTube Analytics API](https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com).
3. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview). Choose **External**.
4. In **Audience**, add your Google account(s) as **test users**.
5. In **Clients**, click **Create client** and choose **Desktop app**.
6. Copy the **Client ID** and **Client Secret** into TubeHelper → Settings, then click **Save**.
7. Click **+ Add channel**. Your browser opens. Pick the account, then the channel. Repeat for each channel.

> In **Testing** mode, Google signs you out after 7 days. To stop that, click **Publish app** in **Audience**. Google then shows an "unverified app" screen at login. That is normal for your own private app: click **Advanced → Go to (app name)**.

### 2. Claude (AI)

In Settings → **Claude AI**, pick one AI source:

**Claude Code (your subscription) - default**

1. Install [Claude Code](https://claude.com/claude-code).
2. Open a terminal, run `claude` once, and log in with your Claude Pro/Max account.
3. In TubeHelper, click **Test Claude Code**.

TubeHelper runs your own `claude.exe` in headless mode (`claude -p`), with no tools, no MCP servers, and no saved session. AI use counts toward your plan's usage limits. This mode is for your own personal use of your own subscription. Follow [Anthropic's terms](https://www.anthropic.com/legal/consumer-terms) for your plan.

**Claude API key**

1. Get a key at [console.anthropic.com](https://console.anthropic.com/settings/keys).
2. Paste it into Settings and click **Save**.
3. Pick a model. Opus is the best, and Sonnet and Haiku cost less. One video costs about 2–8 US cents with Opus.

## How it works

| Data | Source |
|---|---|
| Your videos, other videos and their tags | YouTube Data API v3 (official) |
| Phrases people type in search | YouTube autocomplete (`suggestqueries.google.com`, not official) |
| Search terms that bring viewers to your video | YouTube Analytics API (official; owner/manager only) |
| Titles, description, tags, thumbnail text | Claude: your local Claude Code (`claude -p --json-schema`) or the Claude API (`@anthropic-ai/sdk`), with structured JSON output |
| Thumbnails | Built-in canvas editor |

**YouTube quota:** Google gives each project 10,000 free units per day. Research for one video uses about 102 units, saving a change uses 50, and a thumbnail upload uses 50.

**"Demand" is a rough guess** from the order of autocomplete suggestions. It is not real search volume, because no free source has that.

## Privacy and security

- API keys and Google logins are encrypted with Windows DPAPI (Electron `safeStorage`) in `%APPDATA%\TubeHelper\settings.json`. The screens never see them.
- Undo backups are stored in `%APPDATA%\TubeHelper\history.json`.
- The app connects only to Google (login, YouTube APIs, autocomplete, thumbnails) and Anthropic (Claude API), or it runs your local Claude Code. When it runs Claude Code, it removes `ANTHROPIC_API_KEY` from the child process environment, so your subscription login is used.
- Google login uses OAuth 2.0 for desktop apps (loopback redirect + PKCE).
- The screens run sandboxed with context isolation, no Node.js access, and a strict Content Security Policy. Only one small, fixed API is exposed to them (`src/main/preload.ts`).
- The production build turns off Electron debug features (Electron fuses: no `RunAsNode`, no `NODE_OPTIONS`, no inspect flags, asar integrity check on).

To remove all local data, delete `%APPDATA%\TubeHelper`.

## Development

| Command | What it does |
|---|---|
| `run.bat` / `npm run dev` | Dev version with live reload. Restart it after you change files in `src/main`. |
| `npm start` | Build, then run the built app. |
| `npm run typecheck` | Type check all code. |
| `build.bat` / `npm run dist` | Production portable exe (no installer). |
| `npm run icon` | Remake `build/icon.png` and `build/icon.ico` from `build/icon.svg`. |

Note for npm 12+: npm skips install scripts unless they are allowed. `package.json` → `allowScripts` allows Electron's script, which downloads `electron.exe`. If Electron is missing, run `node node_modules\electron\install.js`.

### Project layout

```
build/            icon (svg source, png, ico)
docs/             GitHub Pages site: home page + privacy policy (needed to publish the Google app)
scripts/          dev runner, icon maker
src/main/         Electron main process
  main.ts         window, IPC handlers, single-instance lock
  preload.ts      the only bridge to the screens
  settings.ts     encrypted settings and channel logins
  google.ts       OAuth login, one token per channel
  youtube.ts      YouTube Data + Analytics API calls
  research.ts     autocomplete + competitor research
  ai.ts           Claude suggestions (Claude Code or API)
  claudeCode.ts   runs the local Claude Code CLI
  history.ts      undo backups
src/renderer/     React screens (Settings, Videos, Optimize, Thumbnail editor)
src/shared/       types shared by both sides
```

## Troubleshooting

| Problem | Fix |
|---|---|
| "Access blocked: app has not completed verification" | Add your Google account as a test user (setup step 4). |
| Signed out after 7 days | Publish the app in Google Auth Platform → Audience. |
| "quotaExceeded" | You used the 10,000 daily units. Wait until midnight Pacific time. |
| No search terms shown | New videos have no data yet, or your role on the channel is not Owner/Manager. |
| Thumbnail upload fails | The channel must be verified (phone number) to use custom thumbnails. |
| "Claude Code (claude.exe) was not found" | Install Claude Code, or check that `claude.exe` is in PATH or in `%USERPROFILE%\.local\bin`. |
| Claude Code login error | Open a terminal, run `claude`, and log in again. |
| "Saved keys cannot be read" | Delete `%APPDATA%\TubeHelper\settings.json` and enter the keys again. |

## Disclaimer

TubeHelper is an independent project. It is not affiliated with or endorsed by YouTube, Google, or vidIQ. Use of the YouTube APIs is subject to the [YouTube API Services Terms of Service](https://developers.google.com/youtube/terms/api-services-terms-of-service).

## License

[MIT](LICENSE)
