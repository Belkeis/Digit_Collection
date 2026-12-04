import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import type { AdminSample } from "../../src/services/adminService";
import { buildCsv, buildZipResponse, csvCell, fetchApprovedSamples, fetchExportSamples } from "../../src/services/datasetExport";

const mk = (i: number, over: Partial<AdminSample> = {}): AdminSample => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, digit: i % 10, challenge: "normal", method: "digital",
  character: "bear", dominantHand: "unknown", writingHand: "unknown", writerId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  createdAt: "2026-05-01T10:00:00.000Z", status: "approved", note: "private reviewer note", width: 64, height: 48,
  croppedPath: `digital/${i % 10}/${i}.png`, originalPath: null, ...over,
});
const paper = (i: number) => mk(i, { method: "paper", croppedPath: `paper/${i % 10}/${i}.jpg`, originalPath: `paper/${i % 10}/${i}-o.jpg` });

describe("CSV", () => {
  it("has the required columns and one row per sample, and leaks no reviewer notes", () => {
    const csv = buildCsv([mk(1), paper(2)], { zip: false });
    const [head, ...rows] = csv.trim().split("\n");
    expect(head).toBe("sample_id,digit_label,challenge_type,collection_method,writer_id,selected_character,dominant_hand,writing_hand,created_at,review_status,image_width,image_height,cropped_image_path,original_image_path");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toContain("paper,");
    expect(rows[1]).toContain("paper/2/2-o.jpg");
    expect(csv).not.toContain("private reviewer note");
  });
  it("escapes quotes/commas and neutralises spreadsheet formulas", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell(null)).toBe("");
    expect(csvCell(0)).toBe("0");
  });
  it("zip layout lists in-archive filenames and only mentions originals when included", () => {
    const withOrig = buildCsv([paper(3)], { zip: true, includeOriginals: true });
    expect(withOrig.split("\n")[0].endsWith("image_file,original_file")).toBe(true);
    expect(withOrig).toContain("pictures/3/00000000-0000-4000-8000-000000000003.jpg,pictures/3/00000000-0000-4000-8000-000000000003_original.jpg");
    expect(buildCsv([paper(3)], { zip: true }).split("\n")[0].endsWith("image_file")).toBe(true);
  });
});

describe("approved-only paging", () => {
  it("forces approved status, walks every page and stops", async () => {
    const all = Array.from({ length: 250 }, (_, i) => mk(i));
    const seen: any[] = [];
    const out = await fetchApprovedSamples({ digit: undefined, status: "rejected" }, async (f) => {
      seen.push(f);
      const start = (f.page! - 1) * f.pageSize!;
      return { items: all.slice(start, start + f.pageSize!), total: all.length };
    });
    expect(out).toHaveLength(250);
    expect(seen.every((f) => f.status === "approved")).toBe(true);
    expect(seen).toHaveLength(3);
  });
});

describe("export scope", () => {
  it("'all' does not force a status, so pending and rejected samples are exported too", async () => {
    const all = Array.from({ length: 130 }, (_, i) => mk(i, { status: i % 3 === 0 ? "pending" : "approved" }));
    const seen: any[] = [];
    const out = await fetchExportSamples({}, async (f) => { seen.push(f); const s = (f.page! - 1) * f.pageSize!; return { items: all.slice(s, s + f.pageSize!), total: all.length }; }, "all");
    expect(out).toHaveLength(130);
    expect(seen.every((f) => f.status === undefined)).toBe(true);
  });
});

describe("ZIP", () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  const deps = (fail = false) => ({
    signUrls: async (_t: string, paths: string[]) => new Map(paths.map((p) => [p, `https://signed.test/${p}`])),
    fetchImage: async (url: string) => (fail ? new Response("nope", { status: 403 }) : new Response(bytes("IMG:" + url))),
  });
  const unzip = async (r: Response) => unzipSync(new Uint8Array(await r.arrayBuffer()));

  it("puts paper samples in pictures/<digit>/ and on-screen drawings in handwritten/<digit>/", async () => {
    const files = await unzip(buildZipResponse([mk(1), mk(12), paper(23)], deps(), { includeOriginals: false }));
    expect(Object.keys(files).sort()).toEqual([
      "dataset/handwritten/1/00000000-0000-4000-8000-000000000001.png",
      "dataset/handwritten/2/00000000-0000-4000-8000-000000000012.png",
      "dataset/metadata.csv",
      "dataset/pictures/3/00000000-0000-4000-8000-000000000023.jpg",
    ]);
    expect(strFromU8(files["dataset/handwritten/1/00000000-0000-4000-8000-000000000001.png"])).toBe("IMG:https://signed.test/digital/1/1.png");
    expect(strFromU8(files["dataset/metadata.csv"])).toContain("00000000-0000-4000-8000-000000000023");
  });
  it("adds the original photo next to its crop only when requested", async () => {
    const files = await unzip(buildZipResponse([paper(5), mk(6)], deps(), { includeOriginals: true }));
    expect(Object.keys(files).filter((k) => k.includes("_original"))).toEqual(["dataset/pictures/5/00000000-0000-4000-8000-000000000005_original.jpg"]);
  });
  it("batches signed-url requests (50 per call)", async () => {
    let calls = 0;
    const d = { ...deps(), signUrls: async (_t: string, p: string[]) => { calls++; return new Map(p.map((x) => [x, "https://s/" + x])); } };
    await unzip(buildZipResponse(Array.from({ length: 120 }, (_, i) => mk(i)), d, { includeOriginals: false }));
    expect(calls).toBe(3);
  });
  it("never aborts the archive: failed downloads are retried, reported and listed in _missing.txt", async () => {
    const report = { added: 0, failed: [] as string[] };
    const files = await unzip(buildZipResponse([mk(1)], deps(true), { includeOriginals: false, report }));
    expect(Object.keys(files).sort()).toEqual(["dataset/_missing.txt", "dataset/metadata.csv"]);
    expect(report.failed).toHaveLength(1);
    expect(report.added).toBe(0);
  });
  it("keeps the good images when only one image fails", async () => {
    const d = { ...deps(), fetchImage: async (url: string) => (url.endsWith("/2.png") ? new Response("x", { status: 500 }) : new Response("IMG")) };
    const files = await unzip(buildZipResponse([mk(1), mk(2), mk(3)], d, { includeOriginals: false }));
    expect(Object.keys(files).filter((k) => k.endsWith(".png"))).toHaveLength(2);
  });
});