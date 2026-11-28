import { useEffect, useRef, useState } from "react";
import type { VideoDetail } from "../shared/types";
import { api, errText } from "./api";

const W = 1280;
const H = 720;

type Pos = "top" | "middle" | "bottom";
type Align = "left" | "center" | "right";

export function ThumbnailEditor({ video, ideas }: { video: VideoDetail; ideas: string[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [bg, setBg] = useState<CanvasImageSource | null>(null);
  const [vidEl, setVidEl] = useState<HTMLVideoElement | null>(null);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [tick, setTick] = useState(0);
  const [line1, setLine1] = useState(ideas[0] ?? "");
  const [line2, setLine2] = useState("");
  const [size, setSize] = useState(140);
  const [color1, setColor1] = useState("#ffffff");
  const [color2, setColor2] = useState("#ffd400");
  const [stroke, setStroke] = useState(14);
  const [pos, setPos] = useState<Pos>("bottom");
  const [align, setAlign] = useState<Align>("left");
  const [shade, setShade] = useState(true);
  const [upper, setUpper] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (ideas[0] && !line1) setLine1(ideas[0]);
  }, [ideas]);

  const loadImage = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Could not open the image."));
      img.src = src;
    });

  const useCurrent = async () => {
    setErr("");
    try {
      setVidEl(null);
      setBg(await loadImage(await api.currentThumbnail(video.id)));
    } catch (e) {
      setErr(errText(e));
    }
  };

  useEffect(() => {
    void useCurrent();
  }, [video.id]);

  const onImageFile = async (f?: File) => {
    if (!f) return;
    setErr("");
    try {
      setVidEl(null);
      setBg(await loadImage(URL.createObjectURL(f)));
    } catch (e) {
      setErr(errText(e));
    }
  };

  const onVideoFile = (f?: File) => {
    if (!f) return;
    setErr("");
    const v = document.createElement("video");
    v.muted = true;
    v.preload = "auto";
    v.src = URL.createObjectURL(f);
    v.onloadedmetadata = () => {
      setDuration(v.duration || 0);
      const t = Math.min(5, (v.duration || 0) / 3);
      setTime(t);
      v.currentTime = t;
    };
    v.onseeked = () => {
      setBg(v);
      setTick((n) => n + 1);
    };
    v.onerror = () => setErr("This video file cannot be opened here. Try an MP4 file.");
    setVidEl(v);
  };

  const seek = (t: number) => {
    setTime(t);
    if (vidEl) vidEl.currentTime = t;
  };

  // Draw everything.
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#222";
    ctx.fillRect(0, 0, W, H);

    if (bg) {
      const sw = (bg as HTMLVideoElement).videoWidth || (bg as HTMLImageElement).naturalWidth || W;
      const sh = (bg as HTMLVideoElement).videoHeight || (bg as HTMLImageElement).naturalHeight || H;
      const scale = Math.max(W / sw, H / sh) * zoom;
      const dw = sw * scale;
      const dh = sh * scale;
      ctx.drawImage(bg, (W - dw) / 2, (H - dh) / 2, dw, dh);
    }

    if (shade) {
      const g =
        pos === "top"
          ? ctx.createLinearGradient(0, 0, 0, H * 0.7)
          : pos === "bottom"
            ? ctx.createLinearGradient(0, H, 0, H * 0.3)
            : ctx.createLinearGradient(0, 0, W, 0);
      g.addColorStop(0, "rgba(0,0,0,0.75)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }

    const pad = 60;
    const maxW = W - pad * 2;
    ctx.textAlign = align;
    ctx.textBaseline = "alphabetic";
    ctx.lineJoin = "round";
    ctx.font = `900 ${size}px Impact, "Arial Black", "Segoe UI", sans-serif`;

    const wrap = (text: string) => {
      const words = text.split(/\s+/).filter(Boolean);
      const out: string[] = [];
      let cur = "";
      for (const w of words) {
        const test = cur ? `${cur} ${w}` : w;
        if (ctx.measureText(test).width > maxW && cur) {
          out.push(cur);
          cur = w;
        } else cur = test;
      }
      if (cur) out.push(cur);
      return out;
    };

    const prep = (s: string) => (upper ? s.toUpperCase() : s);
    const lines = [
      ...wrap(prep(line1)).map((t) => ({ t, color: color1 })),
      ...wrap(prep(line2)).map((t) => ({ t, color: color2 })),
    ];
    const lh = size * 1.05;
    const block = lines.length * lh;
    let y = pos === "top" ? pad + size * 0.85 : pos === "middle" ? (H - block) / 2 + size * 0.85 : H - pad - block + size * 0.85;
    const x = align === "left" ? pad : align === "right" ? W - pad : W / 2;

    for (const l of lines) {
      if (stroke > 0) {
        ctx.lineWidth = stroke;
        ctx.strokeStyle = "#000";
        ctx.strokeText(l.t, x, y);
      }
      ctx.fillStyle = l.color;
      ctx.fillText(l.t, x, y);
      y += lh;
    }
  }, [bg, tick, line1, line2, size, color1, color2, stroke, pos, align, shade, upper, zoom]);

  /** JPEG under 2 MB (YouTube limit). */
  const toJpeg = async (): Promise<Uint8Array> => {
    const c = canvas.current!;
    for (const q of [0.92, 0.85, 0.75, 0.6]) {
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", q));
      if (blob && blob.size <= 2 * 1024 * 1024) return new Uint8Array(await blob.arrayBuffer());
    }
    throw new Error("Could not make the image small enough.");
  };

  const save = async () => {
    setErr("");
    setMsg("");
    try {
      if (await api.saveJpeg(await toJpeg(), video.title.slice(0, 40))) setMsg("Saved.");
    } catch (e) {
      setErr(errText(e));
    }
  };

  const upload = async () => {
    if (!confirm("Replace this video's thumbnail on YouTube with this image?\n\nTip: click \"Save JPG\" first to keep a copy.")) return;
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      await api.uploadThumbnail(video.id, await toJpeg());
      setMsg("Thumbnail uploaded. YouTube can take a few minutes to show it.");
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cols thumbcols">
      <div className="col wide">
        <canvas ref={canvas} width={W} height={H} className="thumbcanvas" />
        {vidEl && duration > 0 && (
          <label>
            Pick a frame: {time.toFixed(1)}s
            <input type="range" min={0} max={duration} step={0.1} value={time} onChange={(e) => seek(Number(e.target.value))} />
          </label>
        )}
        {err && <div className="banner error">{err}</div>}
        {msg && <div className="banner good-bg">{msg}</div>}
        <div className="row">
          <button onClick={() => void save()}>Save JPG</button>
          <button className="primary" disabled={busy} onClick={() => void upload()}>
            {busy ? "Uploading..." : "Upload to YouTube"}
          </button>
        </div>
        <p className="muted small">YouTube allows custom thumbnails only on verified channels (phone number confirmed).</p>
      </div>

      <div className="col">
        <section className="card">
          <h2>Background</h2>
          <div className="row wrap">
            <button onClick={() => void useCurrent()}>Current thumbnail</button>
            <label className="filebtn">
              Frame from video file...
              <input type="file" accept="video/*" onChange={(e) => onVideoFile(e.target.files?.[0])} />
            </label>
            <label className="filebtn">
              Image file...
              <input type="file" accept="image/*" onChange={(e) => void onImageFile(e.target.files?.[0])} />
            </label>
          </div>
          <label>
            Zoom {zoom.toFixed(2)}x
            <input type="range" min={1} max={2} step={0.01} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
          </label>
        </section>

        <section className="card">
          <h2>Text</h2>
          {ideas.length > 0 && (
            <div className="chips">
              {ideas.map((t) => (
                <button key={t} className="chip" onClick={() => setLine1(t)}>
                  {t}
                </button>
              ))}
            </div>
          )}
          {!ideas.length && <p className="muted small">Click "Write suggestions with AI" on the first tab to get text ideas.</p>}
          <label>
            Line 1
            <input value={line1} onChange={(e) => setLine1(e.target.value)} />
          </label>
          <label>
            Line 2 (other color)
            <input value={line2} onChange={(e) => setLine2(e.target.value)} />
          </label>
          <div className="row wrap">
            <label>
              Color 1 <input type="color" value={color1} onChange={(e) => setColor1(e.target.value)} />
            </label>
            <label>
              Color 2 <input type="color" value={color2} onChange={(e) => setColor2(e.target.value)} />
            </label>
            <label className="inline">
              <input type="checkbox" checked={upper} onChange={(e) => setUpper(e.target.checked)} /> CAPITALS
            </label>
            <label className="inline">
              <input type="checkbox" checked={shade} onChange={(e) => setShade(e.target.checked)} /> Dark shade
            </label>
          </div>
          <label>
            Size {size}
            <input type="range" min={60} max={260} value={size} onChange={(e) => setSize(Number(e.target.value))} />
          </label>
          <label>
            Outline {stroke}
            <input type="range" min={0} max={30} value={stroke} onChange={(e) => setStroke(Number(e.target.value))} />
          </label>
          <div className="row wrap">
            {(["top", "middle", "bottom"] as Pos[]).map((p) => (
              <button key={p} className={pos === p ? "tab on" : "tab"} onClick={() => setPos(p)}>
                {p}
              </button>
            ))}
            <span className="spacer" />
            {(["left", "center", "right"] as Align[]).map((a) => (
              <button key={a} className={align === a ? "tab on" : "tab"} onClick={() => setAlign(a)}>
                {a}
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
