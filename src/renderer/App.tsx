import { useCallback, useEffect, useState } from "react";
import type { SettingsView } from "../shared/types";
import { api, errText } from "./api";
import { Settings } from "./Settings";
import { Videos } from "./Videos";
import { Optimize } from "./Optimize";

type Page = { name: "videos" } | { name: "settings" } | { name: "optimize"; videoId: string };

export function App() {
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [page, setPage] = useState<Page>({ name: "videos" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Changes when the channel changes, so the screens load fresh data.
  const [channelKey, setChannelKey] = useState(0);

  const load = useCallback(async () => {
    try {
      const s = await api.getSettings();
      setSettings(s);
      if (!s.hasGoogleClient || !s.channels.length) setPage({ name: "settings" });
    } catch (e) {
      setError(errText(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onSettings = (s: SettingsView) => {
    const changed = s.activeChannelId !== settings?.activeChannelId;
    setSettings(s);
    if (changed) setChannelKey((k) => k + 1);
  };

  const switchTo = async (id: string) => {
    if (id === "__add") return addChannel();
    setBusy(true);
    setError("");
    try {
      onSettings(await api.switchChannel(id));
      setPage({ name: "videos" });
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const addChannel = async () => {
    setBusy(true);
    setError("");
    try {
      onSettings(await api.addChannel());
      setPage({ name: "videos" });
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!settings) return <div className="center">{error || "Loading..."}</div>;

  const active = settings.channels.find((c) => c.id === settings.activeChannelId);

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          Tube<span>Helper</span>
        </div>
        <nav>
          <button className={page.name !== "settings" ? "tab on" : "tab"} onClick={() => setPage({ name: "videos" })}>
            Videos
          </button>
          <button className={page.name === "settings" ? "tab on" : "tab"} onClick={() => setPage({ name: "settings" })}>
            Settings
          </button>
        </nav>
        <div className="spacer" />
        {settings.hasGoogleClient && (
          <div className="switcher">
            {active?.thumb && <img src={active.thumb} alt="" />}
            <select
              value={active?.id ?? ""}
              disabled={busy}
              onChange={(e) => void switchTo(e.target.value)}
              title="Switch channel"
            >
              {!settings.channels.length && <option value="">No channel</option>}
              {settings.channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
              <option value="__add">+ Add channel...</option>
            </select>
          </div>
        )}
      </header>

      {busy && (
        <div className="banner row">
          <span className="grow">Waiting for Google login in your browser...</span>
          <button onClick={() => void api.cancelLogin()}>Cancel</button>
        </div>
      )}
      {error && (
        <div className="banner error" onClick={() => setError("")}>
          {error}
        </div>
      )}

      <main key={channelKey}>
        {page.name === "settings" && <Settings settings={settings} onChange={onSettings} onAddChannel={addChannel} busy={busy} />}
        {page.name === "videos" &&
          (active ? (
            <Videos onOpen={(id) => setPage({ name: "optimize", videoId: id })} />
          ) : (
            <div className="center">Add a channel in Settings first.</div>
          ))}
        {page.name === "optimize" && active && (
          <Optimize videoId={page.videoId} hasAi={settings.aiProvider === "claude-code" || settings.hasAnthropicKey} onBack={() => setPage({ name: "videos" })} />
        )}
      </main>
    </div>
  );
}
