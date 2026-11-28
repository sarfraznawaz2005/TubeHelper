// Makes build/icon.png (512) and build/icon.ico (16-256) from build/icon.svg.
// Run: npx electron scripts/make-icon.cjs
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const dir = path.join(__dirname, "..", "build");
const svg = fs.readFileSync(path.join(dir, "icon.svg"), "utf8");
const sizes = [16, 24, 32, 48, 64, 128, 256, 512];

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL("data:text/html,<body></body>");
  const pngs = await win.webContents.executeJavaScript(`(async () => {
    const img = new Image();
    img.src = "data:image/svg+xml;base64," + ${JSON.stringify(Buffer.from(svg).toString("base64"))};
    await img.decode();
    const out = {};
    for (const s of ${JSON.stringify(sizes)}) {
      const c = document.createElement("canvas");
      c.width = c.height = s;
      const ctx = c.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, s, s);
      out[s] = c.toDataURL("image/png").split(",")[1];
    }
    return out;
  })()`);

  const buf = (s) => Buffer.from(pngs[s], "base64");
  fs.writeFileSync(path.join(dir, "icon.png"), buf(512));

  // ICO file with PNG images inside (supported since Windows Vista).
  const icoSizes = sizes.filter((s) => s <= 256);
  const images = icoSizes.map(buf);
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(icoSizes.length, 4);
  let offset = 6 + 16 * icoSizes.length;
  const entries = icoSizes.map((s, i) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(s >= 256 ? 0 : s, 0);
    e.writeUInt8(s >= 256 ? 0 : s, 1);
    e.writeUInt16LE(1, 4); // planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(images[i].length, 8);
    e.writeUInt32LE(offset, 12);
    offset += images[i].length;
    return e;
  });
  fs.writeFileSync(path.join(dir, "icon.ico"), Buffer.concat([header, ...entries, ...images]));
  console.log("Wrote build/icon.png and build/icon.ico");
  app.quit();
});
