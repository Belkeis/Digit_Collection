// Pure helpers (no Deno / Node APIs) so they can be unit-tested anywhere.
// We never trust the client-declared MIME type: the real format and size come from the file's own bytes.

export interface ImageInfo {
  mime: "image/png" | "image/jpeg" | "image/webp";
  ext: "png" | "jpg" | "webp";
  width: number;
  height: number;
}

const u32be = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u16be = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const u16le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u24le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));

export function sniffImage(b: Uint8Array): ImageInfo | null {
  // PNG: 8-byte signature, then IHDR chunk with width/height.
  if (b.length >= 24 && b[0] === 0x89 && ascii(b, 1, 3) === "PNG" && ascii(b, 12, 4) === "IHDR") {
    const width = u32be(b, 16), height = u32be(b, 20);
    return width > 0 && height > 0 ? { mime: "image/png", ext: "png", width, height } : null;
  }

  // JPEG: FFD8, then walk segments until a Start-Of-Frame marker.
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let o = 2;
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) { o++; continue; }
      const marker = b[o + 1];
      if (marker === 0xff) { o++; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { o += 2; continue; }
      const len = u16be(b, o + 2);
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) {
        const height = u16be(b, o + 5), width = u16be(b, o + 7);
        return width > 0 && height > 0 ? { mime: "image/jpeg", ext: "jpg", width, height } : null;
      }
      if (len < 2) return null;
      o += 2 + len;
    }
    return null;
  }

  // WebP: RIFF....WEBP + VP8 / VP8L / VP8X
  if (b.length >= 30 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") {
    const kind = ascii(b, 12, 4);
    let width = 0, height = 0;
    if (kind === "VP8 ") { width = u16le(b, 26) & 0x3fff; height = u16le(b, 28) & 0x3fff; }
    else if (kind === "VP8L") {
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      width = (bits & 0x3fff) + 1; height = ((bits >>> 14) & 0x3fff) + 1;
    } else if (kind === "VP8X") { width = u24le(b, 24) + 1; height = u24le(b, 27) + 1; }
    return width > 0 && height > 0 ? { mime: "image/webp", ext: "webp", width, height } : null;
  }

  return null;
}
