import { describe, expect, it } from "vitest";
import { sniffImage } from "../../supabase/functions/_shared/image";
import { fixture } from "./helpers";

describe("sniffImage", () => {
  it("reads PNG, JPEG, lossy and lossless WebP dimensions from real files", () => {
    expect(sniffImage(fixture("sample.png"))).toEqual({ mime: "image/png", ext: "png", width: 64, height: 48 });
    expect(sniffImage(fixture("rgba.png"))).toMatchObject({ width: 300, height: 100 });
    expect(sniffImage(fixture("sample.jpg"))).toEqual({ mime: "image/jpeg", ext: "jpg", width: 64, height: 48 });
    expect(sniffImage(fixture("sample.webp"))).toEqual({ mime: "image/webp", ext: "webp", width: 64, height: 48 });
    expect(sniffImage(fixture("lossless.webp"))).toMatchObject({ mime: "image/webp", width: 40, height: 40 });
  });
  it("returns null for non-images, truncated files and other formats", () => {
    expect(sniffImage(new Uint8Array())).toBeNull();
    expect(sniffImage(new TextEncoder().encode("hello world, not an image at all......"))).toBeNull();
    expect(sniffImage(fixture("sample.png").subarray(0, 10))).toBeNull();
    expect(sniffImage(new TextEncoder().encode("GIF89a" + "\0".repeat(30)))).toBeNull();
    expect(sniffImage(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/>"))).toBeNull();
  });
});
