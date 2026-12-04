import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { as, freshDb } from "./harness";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const W1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const W2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let db: PGlite;
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

type Over = Record<string, unknown>;
async function insertSample(over: Over = {}) {
  const row: Record<string, unknown> = {
    digit_label: 3, challenge_type: "normal", collection_method: "digital", writer_id: W1,
    selected_character: "bear", cropped_image_path: `digital/3/${uuid()}.png`, submission_key: uuid(), ...over,
  };
  const cols = Object.keys(row);
  return db.query(
    `insert into public.handwriting_samples (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")}) returning *`,
    Object.values(row),
  );
}
const asService = <T>(fn: () => Promise<T>) => as(db, "service_role", null, fn);

beforeAll(async () => {
  db = await freshDb();
  await db.exec(`insert into auth.users (id, email) values ('${ADMIN}','admin@x.test'), ('${OTHER}','other@x.test');
                 insert into public.admin_users (user_id) values ('${ADMIN}');`);
});

describe("data integrity constraints", () => {
  it("accepts a valid digital sample with pending status by default", async () => {
    const r = await asService(() => insertSample());
    expect(r.rows[0]).toMatchObject({ digit_label: 3, review_status: "pending", dominant_hand: "unknown", writing_hand: "unknown" });
  });
  it.each([[-1], [10], [99]])("rejects digit %i", async (d) => {
    await expect(asService(() => insertSample({ digit_label: d }))).rejects.toThrow(/hs_digit_range/);
  });
  it("rejects unknown challenge / method / hand / status", async () => {
    await expect(asService(() => insertSample({ challenge_type: "hard" }))).rejects.toThrow(/hs_challenge/);
    await expect(asService(() => insertSample({ collection_method: "scan" }))).rejects.toThrow(/hs_method/);
    await expect(asService(() => insertSample({ writing_hand: "both" }))).rejects.toThrow(/hs_writing_hand/);
    await expect(asService(() => insertSample({ review_status: "needs-review" }))).rejects.toThrow(/hs_review_status/);
  });
  it("requires digit, writer, method, challenge and cropped path (NOT NULL)", async () => {
    for (const col of ["digit_label", "writer_id", "collection_method", "challenge_type", "cropped_image_path", "submission_key"]) {
      await expect(asService(() => insertSample({ [col]: null }))).rejects.toThrow(/null value/);
    }
  });
  it("paper samples must keep the original; digital samples must not have one", async () => {
    await expect(asService(() => insertSample({ collection_method: "paper" }))).rejects.toThrow(/hs_original_by_method/);
    await expect(asService(() => insertSample({ original_image_path: "paper/3/x.jpg" }))).rejects.toThrow(/hs_original_by_method/);
    const ok = await asService(() => insertSample({ collection_method: "paper", original_image_path: `paper/3/${uuid()}.jpg`, cropped_image_path: `paper/3/${uuid()}.jpg` }));
    expect(ok.rows).toHaveLength(1);
  });
  it("prevents duplicate submissions via the idempotency key and never reuses a path", async () => {
    const key = uuid();
    await asService(() => insertSample({ submission_key: key }));
    await expect(asService(() => insertSample({ submission_key: key }))).rejects.toThrow(/hs_submission_key_uq/);
    const p = `digital/1/${uuid()}.png`;
    await asService(() => insertSample({ cropped_image_path: p }));
    await expect(asService(() => insertSample({ cropped_image_path: p }))).rejects.toThrow(/hs_cropped_path_uq/);
  });
  it("has the required indexes", async () => {
    const r = await db.query<{ indexname: string }>(`select indexname from pg_indexes where tablename='handwriting_samples'`);
    const names = r.rows.map((x) => x.indexname);
    for (const i of ["hs_digit_idx", "hs_created_idx", "hs_method_idx", "hs_challenge_idx", "hs_status_idx", "hs_writer_idx"]) expect(names).toContain(i);
  });
});

describe("security: anonymous users", () => {
  it("cannot read, insert, update or delete samples", async () => {
    const anon = <T>(fn: () => Promise<T>) => as(db, "anon", null, fn);
    await expect(anon(() => db.query("select * from public.handwriting_samples"))).rejects.toThrow(/permission denied/);
    await expect(anon(() => insertSample())).rejects.toThrow(/permission denied/);
    await expect(anon(() => db.query("update public.handwriting_samples set review_status='approved'"))).rejects.toThrow(/permission denied/);
    await expect(anon(() => db.query("delete from public.handwriting_samples"))).rejects.toThrow(/permission denied/);
  });
  it("cannot call admin or rate-limit functions", async () => {
    const anon = <T>(fn: () => Promise<T>) => as(db, "anon", null, fn);
    await expect(anon(() => db.query("select public.get_admin_statistics()"))).rejects.toThrow(/permission denied/);
    await expect(anon(() => db.query("select public.consume_rate_limit('x',1,60)"))).rejects.toThrow(/permission denied/);
    await expect(anon(() => db.query("select * from public.submission_rate_limits"))).rejects.toThrow(/permission denied/);
    await expect(anon(() => db.query("select * from public.admin_users"))).rejects.toThrow(/permission denied/);
  });
  it("cannot see storage objects or write them", async () => {
    await db.exec(`insert into storage.objects (bucket_id, name) values ('processed-handwriting','digital/3/a.png')`);
    const anon = <T>(fn: () => Promise<T>) => as(db, "anon", null, fn);
    expect((await anon(() => db.query("select * from storage.objects"))).rows).toHaveLength(0);
    await expect(anon(() => db.query(`insert into storage.objects (bucket_id,name) values ('processed-handwriting','digital/3/evil.png')`))).rejects.toThrow(/row-level security/);
  });
  it("buckets are private with MIME and size limits", async () => {
    const r = await db.query<{ id: string; public: boolean; file_size_limit: number; allowed_mime_types: string[] }>(`select * from storage.buckets order by id`);
    expect(r.rows.map((b) => b.id)).toEqual(["original-handwriting", "processed-handwriting"]);
    for (const b of r.rows) { expect(b.public).toBe(false); expect(b.allowed_mime_types).toEqual(["image/jpeg", "image/png", "image/webp"]); }
  });
});

describe("security: authenticated but NOT an admin", () => {
  const other = <T>(fn: () => Promise<T>) => as(db, "authenticated", OTHER, fn);
  it("sees zero samples and zero images, and cannot review", async () => {
    expect((await other(() => db.query("select * from public.handwriting_samples"))).rows).toHaveLength(0);
    expect((await other(() => db.query("select * from storage.objects"))).rows).toHaveLength(0);
    const upd = await other(() => db.query("update public.handwriting_samples set review_status='approved' returning id"));
    expect(upd.rows).toHaveLength(0);
  });
  it("cannot get statistics", async () => {
    await expect(other(() => db.query("select public.get_admin_statistics()"))).rejects.toThrow(/not authorized/);
  });
  it("is not reported as admin", async () => {
    expect((await other(() => db.query<{ is_admin: boolean }>("select public.is_admin()"))).rows[0].is_admin).toBe(false);
  });
});

describe("administrator access", () => {
  const admin = <T>(fn: () => Promise<T>) => as(db, "authenticated", ADMIN, fn);
  it("is recognised as admin and can read samples and images", async () => {
    expect((await admin(() => db.query<{ is_admin: boolean }>("select public.is_admin()"))).rows[0].is_admin).toBe(true);
    expect((await admin(() => db.query("select * from public.handwriting_samples"))).rows.length).toBeGreaterThan(0);
    expect((await admin(() => db.query("select * from storage.objects"))).rows.length).toBeGreaterThan(0);
  });
  it("can approve / reject with a note; reviewer and time are stamped server-side", async () => {
    const id = (await asService(() => insertSample())).rows[0].id as string;
    const r = await admin(() => db.query(`update public.handwriting_samples set review_status='rejected', reviewer_note='blurry' where id=$1 returning *`, [id]));
    expect(r.rows[0]).toMatchObject({ review_status: "rejected", reviewer_note: "blurry", reviewed_by: ADMIN });
    expect(r.rows[0].reviewed_at).toBeTruthy();
  });
  it("cannot tamper with data columns, insert or delete", async () => {
    await expect(admin(() => db.query("update public.handwriting_samples set digit_label = 4"))).rejects.toThrow(/permission denied/);
    await expect(admin(() => db.query("update public.handwriting_samples set writer_id = gen_random_uuid()"))).rejects.toThrow(/permission denied/);
    await expect(admin(() => insertSample())).rejects.toThrow(/permission denied/);
    await expect(admin(() => db.query("delete from public.handwriting_samples"))).rejects.toThrow(/permission denied/);
  });
  it("rejects a note longer than 1000 characters", async () => {
    await expect(admin(() => db.query(`update public.handwriting_samples set reviewer_note=$1`, ["x".repeat(1001)]))).rejects.toThrow(/hs_note_len/);
  });
});

describe("statistics", () => {
  it("returns zero-filled digit and challenge distributions and correct totals", async () => {
    await db.exec(`truncate public.handwriting_samples`);
    await asService(async () => {
      await insertSample({ digit_label: 0, writer_id: W1 });
      await insertSample({ digit_label: 0, writer_id: W1, challenge_type: "mystery", review_status: "approved" });
      await insertSample({ digit_label: 7, writer_id: W2, collection_method: "paper", original_image_path: `paper/7/${uuid()}.jpg`, cropped_image_path: `paper/7/${uuid()}.jpg`, challenge_type: "other_hand", review_status: "rejected" });
    });
    const s = (await as(db, "authenticated", ADMIN, () => db.query<{ s: any }>("select public.get_admin_statistics() as s"))).rows[0].s;
    expect(s).toMatchObject({ total: 3, approved: 1, pending: 1, rejected: 1, unique_writers: 2, paper: 1, digital: 2 });
    expect(Object.keys(s.by_digit)).toHaveLength(10);
    expect(s.by_digit["0"]).toBe(2); expect(s.by_digit["7"]).toBe(1); expect(s.by_digit["5"]).toBe(0);
    expect(s.by_challenge).toMatchObject({ normal: 1, other_hand: 1, mystery: 1, big: 0, small: 0, free: 0, scale: 0 });
  });
});

describe("rate limiting function", () => {
  it("allows up to the limit within a window and then refuses", async () => {
    const hit = async () => (await asService(() => db.query<{ ok: boolean }>("select public.consume_rate_limit('ip:test', 3, 3600) as ok"))).rows[0].ok;
    expect([await hit(), await hit(), await hit(), await hit()]).toEqual([true, true, true, false]);
  });
});
