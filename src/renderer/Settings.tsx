import { useEffect, useState } from "react";
import { MODELS, type AiProvider, type SettingsView } from "../shared/types";
import { api, errText } from "./api";

interface Props {
  settings: SettingsView;
  onChange: (s: SettingsView) => void;
  onAddChannel: () => Promise<void>;
  busy: boolean;
}

const link = (url: string, text: string) => (
  <a
    href={url}
    onClick={(e) => {
      e.preventDefault();
      void api.openExternal(url);
    }}
  >
    {text}
  </a>
);

export function Settings({ settings, onChange, onAddChannel, busy }: Props) {
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [key, setKey] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [version, setVersion] = useState("");
  const [cc, setCc] = useState<{ ok: boolean; text: string } | null>(null);

  const setProvider = async (aiProvider: AiProvider) => {
    try {
      onChange(await api.saveSettings({ aiProvider }));
    } catch (e) {
      setErr(errText(e));
    }
  };

  const testCc = async () => {
    setCc({ ok: true, text: "Checking..." });
    try {
      const r = await api.testClaudeCode();
      setCc({ ok: true, text: `Found: ${r.version}` });
    } catch (e) {
      setCc({ ok: false, text: errText(e) });
    }
  };

  useEffect(() => {
    api.getVersion().then(setVersion, () => undefined);
  }, []);

  const save = async () => {
    setMsg("");
    setErr("");
    if (settings.channels.length && (clientId || clientSecret)) {
      if (!confirm("A new Google client signs out all channels. Continue?")) return;
    }
    try {
      onChange(await api.saveSettings({ googleClientId: clientId, googleClientSecret: clientSecret, anthropicKey: key }));
      setClientId("");
      setClientSecret("");
      setKey("");
      setMsg("Saved.");
    } catch (e) {
      setErr(errText(e));
    }
  };

  const setModel = async (model: string) => {
    try {
      onChange(await api.saveSettings({ model }));
    } catch (e) {
      setErr(errText(e));
    }
  };

  const remove = async (id: string, title: string) => {
    if (!confirm(`Sign out "${title}"?`)) return;
    try {
      onChange(await api.removeChannel(id));
    } catch (e) {
      setErr(errText(e));
    }
  };

  const status = (ok: boolean) => <span className={ok ? "pill ok" : "pill"}>{ok ? "Saved" : "Not set"}</span>;

  return (
    <div className="page narrow">
      <h1>Settings</h1>
      {!settings.secureStorage && (
        <div className="banner error">Windows secure storage is not available. The app cannot save secrets.</div>
      )}

      <section className="card">
        <h2>1. Google (YouTube) {status(settings.hasGoogleClient)}</h2>
        <label>
          Client ID
          <input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder={settings.hasGoogleClient ? "Saved. Type to replace." : "....apps.googleusercontent.com"} />
        </label>
        <label>
          Client Secret
          <input type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} placeholder={settings.hasGoogleClient ? "Saved. Type to replace." : "GOCSPX-..."} />
        </label>
        <details>
          <summary>How do I get these? (one time, about 10 minutes)</summary>
          <ol>
            <li>Open {link("https://console.cloud.google.com/projectcreate", "Google Cloud: new project")}. Make a project, for example "TubeHelper".</li>
            <li>
              Turn on {link("https://console.cloud.google.com/apis/library/youtube.googleapis.com", "YouTube Data API v3")} and{" "}
              {link("https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com", "YouTube Analytics API")}.
            </li>
            <li>
              Open {link("https://console.cloud.google.com/auth/overview", "Google Auth Platform")}. Set it up as "External". Use your own email.
            </li>
            <li>In "Audience", add your Google account(s) as test users.</li>
            <li>
              In "Clients", click "Create client". Type: <b>Desktop app</b>. Copy the Client ID and Client Secret here.
            </li>
            <li>
              Tip: in "Testing" mode, Google signs you out after 7 days. To stop that, click "Publish app" in "Audience". Google then shows an "unverified app" warning at login. That is normal for your own private app.
            </li>
          </ol>
        </details>
      </section>

      <section className="card">
        <h2>2. Claude AI</h2>
        <label className="pick-row">
          <input type="radio" name="ai" checked={settings.aiProvider === "claude-code"} onChange={() => void setProvider("claude-code")} />
          <span>
            <b>Claude Code (your Claude subscription)</b> <span className="muted">- no API key, no extra cost</span>
          </span>
        </label>
        <label className="pick-row">
          <input type="radio" name="ai" checked={settings.aiProvider === "api"} onChange={() => void setProvider("api")} />
          <span>
            <b>Claude API key</b> <span className="muted">- pay per use</span> {status(settings.hasAnthropicKey)}
          </span>
        </label>

        {settings.aiProvider === "claude-code" && (
          <div className="sub">
            <div className="row">
              <button onClick={() => void testCc()}>Test Claude Code</button>
              {cc && <span className={cc.ok ? "good" : "bad"}>{cc.text}</span>}
            </div>
            <p className="muted small">
              Needs {link("https://claude.com/claude-code", "Claude Code")} installed on this PC and logged in to your Pro/Max plan (run <code>claude</code> in a terminal once). AI use counts toward your plan's usage limits.
            </p>
          </div>
        )}

        {settings.aiProvider === "api" && (
          <div className="sub">
            <label>
              API key
              <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={settings.hasAnthropicKey ? "Saved. Type to replace." : "sk-ant-..."} />
            </label>
            <p className="muted small">
              Get a key at {link("https://console.anthropic.com/settings/keys", "console.anthropic.com")}. One video costs about 2-8 US cents with Opus, less with Sonnet or Haiku.
            </p>
          </div>
        )}

        <label>
          Model
          <select value={settings.model} onChange={(e) => void setModel(e.target.value)}>
            {MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
                {settings.aiProvider === "api" ? ` - $${m.inPerM} / $${m.outPerM} per million tokens` : ""}
              </option>
            ))}
          </select>
        </label>
      </section>

      <div className="row">
        <button className="primary" onClick={() => void save()} disabled={!clientId && !clientSecret && !key}>
          Save
        </button>
        {msg && <span className="good">{msg}</span>}
        {err && <span className="bad">{err}</span>}
      </div>

      <section className="card">
        <h2>3. Channels</h2>
        {!settings.channels.length && <p className="muted">No channel yet. Save the Google keys, then add a channel.</p>}
        {settings.channels.map((c) => (
          <div key={c.id} className="chan">
            {c.thumb && <img src={c.thumb} alt="" />}
            <span>{c.title}</span>
            {c.id === settings.activeChannelId && <span className="pill ok">Active</span>}
            <div className="spacer" />
            <button onClick={() => void remove(c.id, c.title)}>Sign out</button>
          </div>
        ))}
        <button className="primary" disabled={!settings.hasGoogleClient || busy} onClick={() => void onAddChannel()}>
          + Add channel
        </button>
        <p className="muted">
          Your browser opens. Pick the Google account, then pick the channel (Brand Account channels show in the list). Do this once for each channel.
        </p>
      </section>

      <p className="muted small">
        Your keys are encrypted with Windows secure storage and stay on this PC. The app talks only to Google, YouTube and Anthropic.
        {version && ` TubeHelper v${version}.`}
      </p>
    </div>
  );
}
