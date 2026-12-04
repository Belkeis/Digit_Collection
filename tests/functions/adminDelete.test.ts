import { beforeEach, describe, expect, it } from "vitest";
import { handleDelete, type DeleteDeps, type SampleFiles } from "../../supabase/functions/_shared/adminDelete";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const WR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

let store: Map<string, SampleFiles & { writer: string }>;
let files: Set<string>;
let log: any[];
let failStorage: boolean;

const make = (user: { userId: string; isAdmin: boolean } | null): DeleteDeps => ({
  allowedOrigins: [],
  authenticate: async () => user,
  findByIds: async (ids) => ids.map((i) => store.get(i)!).filter(Boolean),
  findByWriter: async (w) => [...store.values()].filter((s) => s.writer === w),
  removeFiles: async (bucket, paths) => { if (failStorage) return { error: "x" }; paths.forEach((p) => files.delete(`${bucket}/${p}`)); return {}; },
  deleteRows: async (ids) => { ids.forEach((i) => store.delete(i)); return {}; },
  writeLog: async (e) => { log.push(e); },
});
const call = (deps: DeleteDeps, body: unknown) =>
  handleDelete(new Request("https://x.test", { method: "POST", body: JSON.stringify(body) }), deps);

beforeEach(() => {
  store = new Map([
    [A, { id: A, writer: WR, original_image_path: "paper/1/a.jpg", cropped_image_path: "paper/1/a.jpg" }],
    [B, { id: B, writer: WR, original_image_path: null, cropped_image_path: "digital/2/b.png" }],
  ]);
  files = new Set(["original-handwriting/paper/1/a.jpg", "processed-handwriting/paper/1/a.jpg", "processed-handwriting/digital/2/b.png"]);
  log = []; failStorage = false;
});

describe("admin-delete", () => {
  it("rejects unauthenticated callers (401) and non-admin users (403); nothing is deleted", async () => {
    expect((await call(make(null), { sample_ids: [A], reason: "parent request" })).status).toBe(401);
    expect((await call(make({ userId: "u", isAdmin: false }), { sample_ids: [A], reason: "parent request" })).status).toBe(403);
    expect(store.size).toBe(2); expect(files.size).toBe(3);
  });
  it("deletes selected samples: files in both buckets, rows, and writes an audit log", async () => {
    const res = await call(make({ userId: "admin-1", isAdmin: true }), { sample_ids: [A], reason: "parent request" });
    expect(await res.json()).toEqual({ ok: true, deleted: 1 });
    expect([...store.keys()]).toEqual([B]);
    expect([...files]).toEqual(["processed-handwriting/digital/2/b.png"]);
    expect(log).toEqual([{ admin_id: "admin-1", scope: "samples", writer_id: null, sample_count: 1, reason: "parent request" }]);
  });
  it("deletes everything for a writer id", async () => {
    const res = await call(make({ userId: "admin-1", isAdmin: true }), { writer_id: WR, reason: "teacher request" });
    expect((await res.json()).deleted).toBe(2);
    expect(store.size).toBe(0); expect(files.size).toBe(0);
    expect(log[0]).toMatchObject({ scope: "writer", writer_id: WR, sample_count: 2 });
  });
  it("keeps DB rows when file removal fails so the request can be retried", async () => {
    failStorage = true;
    const res = await call(make({ userId: "a", isAdmin: true }), { sample_ids: [A, B], reason: "parent request" });
    expect(res.status).toBe(500);
    expect(store.size).toBe(2); expect(log).toHaveLength(0);
  });
  it("validates input: reason, exactly one scope, uuids, size cap", async () => {
    const admin = make({ userId: "a", isAdmin: true });
    expect((await call(admin, { sample_ids: [A] })).status).toBe(400);
    expect((await call(admin, { sample_ids: [A], writer_id: WR, reason: "both given" })).status).toBe(400);
    expect((await call(admin, { reason: "no scope" })).status).toBe(400);
    expect((await call(admin, { sample_ids: ["1; drop table"], reason: "sql injection" })).status).toBe(400);
    expect((await call(admin, { sample_ids: Array(201).fill(A), reason: "too many ids" })).status).toBe(400);
    expect(store.size).toBe(2);
  });
});
