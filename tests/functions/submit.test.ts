import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb, as } from "../db/harness";
import { handleSubmit } from "../../supabase/functions/_shared/submit";
import { fixture, makeDeps, makeForm, newUuid, post, W } from "./helpers";

let db: PGlite;
beforeEach(async () => { db = await freshDb(); });
const rows = async () => (await as(db, "service_role", null, () => db.query<any>("select * from public.handwriting_samples"))).rows;
const body = async (r: Response) => r.json() as Promise<any>;

describe("successful submissions", () => {
  it("digital drawing: stores one PNG in processed-handwriting, status pending, correct metadata", async () => {
    const { deps, storage } = makeDeps(db);
    const form = makeForm({ digit_label: "7", challenge_type: "other_hand", selected_character: "bunny" });
    const res = await handleSubmit(post(form), deps);
    expect(res.status).toBe(201);
    const j = await body(res);
    expect(j).toMatchObject({ ok: true, duplicate: false, sample: { digit_label: 7, challenge_type: "other_hand", collection_method: "digital", review_status: "pending", image_width: 64, image_height: 48 } });
    const [row] = await rows();
    expect(row).toMatchObject({ digit_label: 7, writer_id: W, selected_character: "bunny", original_image_path: null, review_status: "pending" });
    expect(row.cropped_image_path).toBe(`digital/7/${row.id}.png`);
    expect([...storage.keys()]).toEqual([`processed-handwriting/digital/7/${row.id}.png`]);
    expect(storage.get(`processed-handwriting/${row.cropped_image_path}`)!.contentType).toBe("image/png");
  });

  it("paper photo: original goes to original-handwriting, crop to processed-handwriting", async () => {
    const { deps, storage } = makeDeps(db);
    const form = makeForm({ collection_method: "paper", digit_label: "2" }, { cropped: ["c.jpg", "image/jpeg", fixture("sample.jpg")], original: ["o.jpg", "image/jpeg", fixture("sample.jpg")] });
    const res = await handleSubmit(post(form), deps);
    expect(res.status).toBe(201);
    const [row] = await rows();
    expect(row.collection_method).toBe("paper");
    expect(row.original_image_path).toBe(`paper/2/${row.id}.jpg`);
    expect(row.cropped_image_path).toBe(`paper/2/${row.id}.jpg`);
    expect(new Set(storage.keys())).toEqual(new Set([`original-handwriting/paper/2/${row.id}.jpg`, `processed-handwriting/paper/2/${row.id}.jpg`]));
  });

  it("detects the real format from bytes, ignoring a wrong client-declared MIME type", async () => {
    const { deps, storage } = makeDeps(db);
    const form = makeForm({}, { cropped: ["x.png", "image/png", fixture("sample.webp")] });
    expect((await handleSubmit(post(form), deps)).status).toBe(201);
    const [row] = await rows();
    expect(row.cropped_image_path.endsWith(".webp")).toBe(true);
    expect(storage.get(`processed-handwriting/${row.cropped_image_path}`)!.contentType).toBe("image/webp");
  });

  it("ignores any client attempt to set status or paths (mass-assignment)", async () => {
    const { deps } = makeDeps(db);
    const form = makeForm({ review_status: "approved", cropped_image_path: "../../evil", id: newUuid() } as any);
    expect((await handleSubmit(post(form), deps)).status).toBe(201);
    const [row] = await rows();
    expect(row.review_status).toBe("pending");
    expect(row.cropped_image_path).toMatch(/^digital\/4\//);
  });
});

describe("validation", () => {
  const cases: [string, Record<string, string | undefined>, string][] = [
    ["digit out of range", { digit_label: "10" }, "invalid_digit"],
    ["negative digit", { digit_label: "-1" }, "invalid_digit"],
    ["non numeric digit", { digit_label: "abc" }, "invalid_digit"],
    ["missing digit", { digit_label: undefined }, "invalid_digit"],
    ["bad challenge", { challenge_type: "other-hand" }, "invalid_challenge"],
    ["bad method", { collection_method: "photo" }, "invalid_method"],
    ["non-uuid writer", { writer_id: "sara" }, "invalid_writer"],
    ["missing key", { submission_key: undefined }, "invalid_key"],
    ["unknown character", { selected_character: "dragon" }, "invalid_character"],
    ["bad hand", { writing_hand: "both" }, "invalid_hand"],
  ];
  it.each(cases)("rejects %s", async (_n, over, code) => {
    const { deps, storage } = makeDeps(db);
    const res = await handleSubmit(post(makeForm(over)), deps);
    expect(res.status).toBe(400);
    expect((await body(res)).error.code).toBe(code);
    expect(storage.size).toBe(0);
    expect(await rows()).toHaveLength(0);
  });

  it("requires the original photo for paper and forbids it for digital", async () => {
    const { deps } = makeDeps(db);
    expect((await body(await handleSubmit(post(makeForm({ collection_method: "paper" })), deps))).error.code).toBe("missing_original");
    expect((await body(await handleSubmit(post(makeForm({}, { original: ["o.png", "image/png", fixture("sample.png")] })), deps))).error.code).toBe("unexpected_original");
  });

  it("rejects a missing cropped image", async () => {
    const { deps } = makeDeps(db);
    expect((await body(await handleSubmit(post(makeForm({}, { cropped: null })), deps))).error.code).toBe("missing_cropped");
  });

  it("rejects non-image data even when labelled image/png (415)", async () => {
    const { deps, storage } = makeDeps(db);
    const fake = new TextEncoder().encode("<script>alert(1)</script>");
    for (const mime of ["image/png", "text/html"]) {
      const res = await handleSubmit(post(makeForm({}, { cropped: ["a.png", mime, fake] })), deps);
      expect(res.status).toBe(415);
    }
    // GIF and SVG are not accepted either
    const gif = new TextEncoder().encode("GIF89a\x01\x00\x01\x00");
    expect((await handleSubmit(post(makeForm({}, { cropped: ["a.gif", "image/gif", gif] })), deps)).status).toBe(415);
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect((await handleSubmit(post(makeForm({}, { cropped: ["a.svg", "image/svg+xml", svg] })), deps)).status).toBe(415);
    expect(storage.size).toBe(0);
  });

  it("rejects oversized images (413) for both cropped and original", async () => {
    const { deps, storage } = makeDeps(db, { limits: { maxCroppedBytes: 1000, maxOriginalBytes: 2000, minImageSide: 16, maxImageSide: 8000 } });
    const bigPng = new Uint8Array(1500); bigPng.set(fixture("sample.png").subarray(0, 40)); // valid header, too many bytes
    expect((await handleSubmit(post(makeForm({}, { cropped: ["c.png", "image/png", bigPng] })), deps)).status).toBe(413);
    const bigOriginal = new Uint8Array(2500); bigOriginal.set(fixture("sample.jpg").subarray(0, 100));
    const res = await handleSubmit(post(makeForm({ collection_method: "paper" }, { cropped: ["c.png", "image/png", fixture("sample.png")], original: ["o.jpg", "image/jpeg", bigOriginal] })), deps);
    expect(res.status).toBe(413);
    expect(storage.size).toBe(0);
  });

  it("rejects images with out-of-range dimensions (422)", async () => {
    const { deps } = makeDeps(db);
    expect((await handleSubmit(post(makeForm({}, { cropped: ["t.png", "image/png", fixture("tiny.png")] })), deps)).status).toBe(422);
  });

  it("rejects GET and respects the origin allow-list", async () => {
    const { deps } = makeDeps(db, { allowedOrigins: ["https://kids.example"] });
    expect((await handleSubmit(new Request("https://x.test/", { method: "GET" }), deps)).status).toBe(405);
    expect((await handleSubmit(post(makeForm(), { origin: "https://evil.example" }), deps)).status).toBe(403);
    const ok = await handleSubmit(post(makeForm(), { origin: "https://kids.example" }), deps);
    expect(ok.status).toBe(201);
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://kids.example");
    const pre = await handleSubmit(new Request("https://x.test/", { method: "OPTIONS", headers: { origin: "https://kids.example" } }), deps);
    expect(pre.status).toBe(204);
  });
});

describe("failure handling and retries", () => {
  it("upload failure: friendly error, nothing in DB, nothing orphaned", async () => {
    const { deps, storage } = makeDeps(db, {}, { failUpload: (b) => b === "processed-handwriting" });
    const res = await handleSubmit(post(makeForm()), deps);
    expect(res.status).toBe(500);
    expect((await body(res)).error.code).toBe("storage_failed");
    expect(storage.size).toBe(0);
    expect(await rows()).toHaveLength(0);
  });

  it("original upload fails after cropped succeeded: the cropped file is cleaned up", async () => {
    const { deps, storage, calls } = makeDeps(db, {}, { failUpload: (b) => b === "original-handwriting" });
    const form = makeForm({ collection_method: "paper" }, { original: ["o.png", "image/png", fixture("sample.png")] });
    const res = await handleSubmit(post(form), deps);
    expect(res.status).toBe(500);
    expect(storage.size).toBe(0);
    expect(calls.removed).toHaveLength(2);
    expect(await rows()).toHaveLength(0);
  });

  it("DB insert failure removes both uploaded files and reports db_failed", async () => {
    const { deps, storage } = makeDeps(db, {}, { failInsert: true });
    const form = makeForm({ collection_method: "paper" }, { original: ["o.png", "image/png", fixture("sample.png")] });
    const res = await handleSubmit(post(form), deps);
    expect(res.status).toBe(500);
    expect((await body(res)).error.code).toBe("db_failed");
    expect(storage.size).toBe(0);
  });

  it("retry with the same submission_key after a failure succeeds exactly once", async () => {
    const key = newUuid();
    const failing = makeDeps(db, {}, { failInsert: true });
    expect((await handleSubmit(post(makeForm({ submission_key: key })), failing.deps)).status).toBe(500);
    const ok = makeDeps(db);
    const r1 = await handleSubmit(post(makeForm({ submission_key: key })), ok.deps);
    expect(r1.status).toBe(201);
    expect(await rows()).toHaveLength(1);
  });

  it("double-submit (child taps twice / network retry after success) returns the same record, no duplicate", async () => {
    const { deps, storage } = makeDeps(db);
    const key = newUuid();
    const a = await body(await handleSubmit(post(makeForm({ submission_key: key })), deps));
    const bRes = await handleSubmit(post(makeForm({ submission_key: key })), deps);
    const b = await body(bRes);
    expect(bRes.status).toBe(200);
    expect(b.duplicate).toBe(true);
    expect(b.sample.id).toBe(a.sample.id);
    expect(await rows()).toHaveLength(1);
    expect(storage.size).toBe(1);
  });

  it("concurrent submissions with the same key create one record and leave no orphan files", async () => {
    const { deps, storage } = makeDeps(db);
    const key = newUuid();
    const results = await Promise.all([1, 2, 3].map(() => handleSubmit(post(makeForm({ submission_key: key })), deps)));
    const bodies = await Promise.all(results.map(body));
    expect(bodies.every((b) => b.ok)).toBe(true);
    expect(new Set(bodies.map((b) => b.sample.id)).size).toBe(1);
    expect(await rows()).toHaveLength(1);
    expect(storage.size).toBe(1);
  });

  it("a different digit/attempt with a new key is a separate sample (bonus photo of the same digit is allowed)", async () => {
    const { deps } = makeDeps(db);
    await handleSubmit(post(makeForm({ digit_label: "9" })), deps);
    await handleSubmit(post(makeForm({ digit_label: "9" })), deps);
    expect(await rows()).toHaveLength(2);
  });
});

describe("abuse protection", () => {
  it("returns 429 with Retry-After once the per-client limit is exceeded", async () => {
    const { deps } = makeDeps(db, { ipLimitPerHour: 3 });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await handleSubmit(post(makeForm()), deps)).status);
    expect(statuses).toEqual([201, 201, 201, 429, 429]);
    const last = await handleSubmit(post(makeForm()), deps);
    expect(last.headers.get("retry-after")).toBeTruthy();
    expect(await rows()).toHaveLength(3);
  });

  it("limits a single anonymous writer id even across different clients", async () => {
    const { deps } = makeDeps(db, { writerLimitPerHour: 2 });
    const s: number[] = [];
    for (let i = 0; i < 4; i++) s.push((await handleSubmit(post(makeForm()), deps)).status);
    expect(s).toEqual([201, 201, 429, 429]);
  });

  it("rejects a declared body larger than the cap before reading it", async () => {
    const { deps } = makeDeps(db, { maxRequestBytes: 100 });
    const req = post(makeForm(), { "content-length": "5000" });
    expect((await handleSubmit(req, deps)).status).toBe(413);
  });
});
