import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { Camera, Check, Pencil, Refresh } from "./Icons";

export function PhotoTool({ onReady }: { onReady: (original: string, cropped: string) => void }) {
  const [source, setSource] = useState("");
  const [crop, setCrop] = useState({ x: 20, y: 18, size: 62 });
  const imageRef = useRef<HTMLImageElement>(null);
  const dragging = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null);

  const upload = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setSource(String(reader.result));
    reader.readAsDataURL(file);
  };

  const pointerDown = (event: ReactPointerEvent) => {
    dragging.current = { x: crop.x, y: crop.y, startX: event.clientX, startY: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const pointerMove = (event: ReactPointerEvent) => {
    if (!dragging.current || !imageRef.current) return;
    const rect = imageRef.current.getBoundingClientRect();
    const x = dragging.current.x + ((event.clientX - dragging.current.startX) / rect.width) * 100;
    const y = dragging.current.y + ((event.clientY - dragging.current.startY) / rect.height) * 100;
    setCrop((current) => ({ ...current, x: Math.max(0, Math.min(100 - current.size, x)), y: Math.max(0, Math.min(100 - current.size, y)) }));
  };

  const finishCrop = async () => {
    const image = imageRef.current;
    if (!image) return;
    const canvas = document.createElement("canvas");
    canvas.width = SIZE_IMAGE_PX;
    canvas.height = SIZE_IMAGE_PX;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return;
    const x = (crop.x / 100) * image.naturalWidth;
    const y = (crop.y / 100) * image.naturalHeight;
    const width = (crop.size / 100) * image.naturalWidth;
    const height = (crop.size / 100) * image.naturalHeight;
    context.fillStyle = "#fff";
    context.imageSmoothingQuality = "high";
    context.fillRect(0, 0, SIZE_IMAGE_PX, SIZE_IMAGE_PX);
    context.drawImage(image, x, y, width, height, 0, 0, SIZE_IMAGE_PX, SIZE_IMAGE_PX);
    onReady(source, await canvasToGreyPng(context));
  };

  if (!source) return (
    <label className="upload-zone">
      <span className="upload-icon"><Camera /></span>
      <strong>صوّر ورقتك أو اختر صورة</strong>
      <small>ستبقى الصورة الأصلية محفوظة منفصلة عن قصاصة الرقم</small>
      <span className="primary-button compact">فتح الكاميرا</span>
      <input type="file" accept="image/*" capture="environment" onChange={(e) => upload(e.target.files?.[0])} />
    </label>
  );

  return (
    <div className="crop-tool">
      <p className="tool-hint">حرّك الإطار فوق الرقم، ثم عدّل حجمه واحفظ القصاصة.</p>
      <div className="crop-stage">
        <img ref={imageRef} src={source} alt="الصورة الأصلية المراد قصها" />
        <div className="crop-shade" />
        <div
          className="crop-box"
          style={{ right: `${crop.x}%`, top: `${crop.y}%`, width: `${crop.size}%`, aspectRatio: "1" }}
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={() => { dragging.current = null; }}
        ><span /></div>
      </div>
      <label className="range-label">حجم الإطار <input type="range" min="30" max="90" value={crop.size} onChange={(e) => setCrop((c) => ({ ...c, size: Number(e.target.value), x: Math.min(c.x, 100 - Number(e.target.value)), y: Math.min(c.y, 100 - Number(e.target.value)) }))} /></label>
      <div className="tool-actions">
        <button className="secondary-button" onClick={() => setSource("")}><Refresh /> إعادة التصوير</button>
        <button className="primary-button" onClick={finishCrop}><Check /> حفظ القصاصة</button>
      </div>
    </div>
  );
}

export function DrawingTool({ digit, onReady }: { digit?: number; onReady: (data: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [ink, setInk] = useState("#66548f");
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
  }, []);

  const point = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * (canvas.width / rect.width), y: (event.clientY - rect.top) * (canvas.height / rect.height) };
  };
  const start = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    drawing.current = true;
    setEmpty(false);
    const context = canvasRef.current!.getContext("2d")!;
    const p = point(event);
    context.beginPath();
    context.moveTo(p.x, p.y);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const draw = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const context = canvasRef.current!.getContext("2d")!;
    const p = point(event);
    context.strokeStyle = ink;
    context.lineWidth = 24;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.lineTo(p.x, p.y);
    context.stroke();
  };
  const clear = () => {
    const canvas = canvasRef.current!;
    const context = canvas.getContext("2d")!;
    context.clearRect(0, 0, canvas.width, canvas.height);
    setEmpty(true);
  };
  return (
    <div className="draw-tool">
      <div className="drawing-toolbar">
        <span><Pencil /> اختر لونك</span>
        {["#66548f", "#ef7f95", "#4aaeb8", "#e59343"].map((color) => <button key={color} className={ink === color ? "color-dot active" : "color-dot"} style={{ background: color }} onClick={() => setInk(color)} aria-label={`اختيار اللون ${color}`} />)}
      </div>
      <div className="canvas-stage">
        {digit !== undefined && <span className="digit-guide">{digit}</span>}
        <canvas ref={canvasRef} width="700" height="500" onPointerDown={start} onPointerMove={draw} onPointerUp={() => { drawing.current = false; }} onPointerCancel={() => { drawing.current = false; }} />
      </div>
      <div className="tool-actions">
        <button className="secondary-button" onClick={clear}><Refresh /> مسح اللوحة</button>
        <button className="primary-button" disabled={empty} onClick={() => { canvasTo64(canvasRef.current!).then(onReady); }}><Check /> حفظ الرسمة</button>
      </div>
    </div>
  );
}

function MiniCanvas({ canvasRef, label, hint, color }: { canvasRef: RefObject<HTMLCanvasElement | null>; label: string; hint: string; color: string }) {
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);

  const point = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * (canvas.width / rect.width), y: (event.clientY - rect.top) * (canvas.height / rect.height) };
  };
  const start = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    drawing.current = true;
    setEmpty(false);
    const context = canvasRef.current!.getContext("2d")!;
    const p = point(event);
    context.beginPath();
    context.moveTo(p.x, p.y);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const draw = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const context = canvasRef.current!.getContext("2d")!;
    const p = point(event);
    context.strokeStyle = color;
    context.lineWidth = label === "صغير جداً" ? 12 : 25;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.lineTo(p.x, p.y);
    context.stroke();
  };
  const clear = () => {
    canvasRef.current!.getContext("2d")!.clearRect(0, 0, 500, 460);
    setEmpty(true);
  };

  return (
    <div className="size-pad">
      <strong>{label}</strong>
      <small>{hint}</small>
      <canvas ref={canvasRef} width="500" height="460" onPointerDown={start} onPointerMove={draw} onPointerUp={() => { drawing.current = false; }} onPointerCancel={() => { drawing.current = false; }} />
      <button className="clear-mini" onClick={clear} disabled={empty}><Refresh /> امسح</button>
    </div>
  );
}

/** Side length (px) of each saved big/small image. */
export const SIZE_IMAGE_PX = 64;

// ---- True single-channel (8-bit greyscale, PNG colour type 0) encoder -------------------------------------------
// canvas.toDataURL() can only write RGB(A) files, so the PNG is written by hand.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Reads the canvas (SIZE_IMAGE_PX square) and returns a 1-channel 8-bit greyscale PNG as a data URL. */
export async function canvasToGreyPng(ctx: CanvasRenderingContext2D): Promise<string> {
  const n = SIZE_IMAGE_PX;
  const rgba = ctx.getImageData(0, 0, n, n).data;
  const raw = new Uint8Array((n + 1) * n);                       // every row = filter byte 0 + n grey pixels
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4;
    raw[y * (n + 1) + 1 + x] = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
  }
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, n); v.setUint32(4, n); ihdr[8] = 8; ihdr[9] = 0;  // 8-bit, colour type 0 = greyscale
  const zlib = new Uint8Array(await new Response(new Blob([raw as BlobPart]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  const png = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", ihdr), pngChunk("IDAT", zlib), pngChunk("IEND", new Uint8Array(0))] as BlobPart[], { type: "image/png" });
  return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(r.error); r.readAsDataURL(png); });
}

/** Crops a canvas to its ink (with padding), centres it on a square, scales to 64x64 and returns a 1-channel greyscale PNG. */
async function canvasTo64(source: HTMLCanvasElement): Promise<string> {
  const ctx = source.getContext("2d")!;
  const { width, height } = source;
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] > 20) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  if (maxX < 0) { minX = 0; minY = 0; maxX = width - 1; maxY = height - 1; } // blank: keep whole canvas
  const side = Math.max(maxX - minX + 1, maxY - minY + 1) * 1.2;      // 10% padding each side
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const out = document.createElement("canvas");
  out.width = SIZE_IMAGE_PX; out.height = SIZE_IMAGE_PX;
  const o = out.getContext("2d", { willReadFrequently: true })!;
  o.fillStyle = "#fffdf9"; o.fillRect(0, 0, SIZE_IMAGE_PX, SIZE_IMAGE_PX);
  o.imageSmoothingEnabled = true; o.imageSmoothingQuality = "high";
  o.drawImage(source, cx - side / 2, cy - side / 2, side, side, 0, 0, SIZE_IMAGE_PX, SIZE_IMAGE_PX);
  return canvasToGreyPng(o);
}

/**
 * Big/small level: scales the WHOLE drawing pad down to 64x64 - no cropping, no centring of the digit - so a small
 * digit stays small and a big one stays big relative to the frame. (The pad is 500x460, so it gets a ~2px margin
 * top and bottom.) Output: 1-channel greyscale PNG.
 */
async function canvasTo64Scaled(source: HTMLCanvasElement): Promise<string> {
  const N = SIZE_IMAGE_PX;
  const k = N / Math.max(source.width, source.height);
  const w = Math.round(source.width * k), h = Math.round(source.height * k);
  let cur = source;
  while (cur.width > w * 2) {                       // halve step by step: one 500 -> 64 jump looks jagged
    const half = document.createElement("canvas");
    half.width = Math.ceil(cur.width / 2); half.height = Math.ceil(cur.height / 2);
    const hc = half.getContext("2d")!;
    hc.imageSmoothingQuality = "high";
    hc.drawImage(cur, 0, 0, half.width, half.height);
    cur = half;
  }
  const out = document.createElement("canvas");
  out.width = N; out.height = N;
  const o = out.getContext("2d", { willReadFrequently: true })!;
  o.fillStyle = "#fffdf9"; o.fillRect(0, 0, N, N);
  o.imageSmoothingQuality = "high";
  o.drawImage(cur, (N - w) / 2, (N - h) / 2, w, h);
  return canvasToGreyPng(o);
}

export function SizeDrawingTool({ onReady }: { onReady: (images: { small: string; big: string }) => void }) {
  const smallRef = useRef<HTMLCanvasElement>(null);
  const bigRef = useRef<HTMLCanvasElement>(null);
  const [color, setColor] = useState("#66548f");

  // Each size is its own 64x64 image; the game saves them as two separate samples ("small" and "big").
  const save = async () => {
    if (!smallRef.current || !bigRef.current) return;
    onReady({ small: await canvasTo64Scaled(smallRef.current), big: await canvasTo64Scaled(bigRef.current) });
  };

  return (
    <div className="size-drawing">
      <div className="drawing-toolbar">
        <span><Pencil /> اختر لونك</span>
        {["#66548f", "#ef4f87", "#1fa9c0", "#ee8a26"].map((item) => <button key={item} className={color === item ? "color-dot active" : "color-dot"} style={{ background: item }} onClick={() => setColor(item)} aria-label={`اختيار اللون ${item}`} />)}
      </div>
      <div className="size-pads" dir="ltr">
        <MiniCanvas canvasRef={smallRef} label="صغير جداً" hint="اكتب أصغر رقم تستطيع" color={color} />
        <MiniCanvas canvasRef={bigRef} label="كبير جداً" hint="املأ المكان بالرقم" color={color} />
      </div>
      <button className="primary-button size-save" onClick={save}><Check /> انتهيت من الرقمين</button>
    </div>
  );
}
