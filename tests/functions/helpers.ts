import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { as } from "../db/harness";
import { DEFAULT_CONFIG, type SubmitDeps, type SampleRow, type SubmitConfig } from "../../supabase/functions/_shared/submit";

export const fixture = (name: string) => new Uint8Array(readFileSync(join(process.cwd(), "tests", "fixtures", name)));
export const W = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

let counter = 0;
export const newUuid = () => `10000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;

export function makeForm(over: Record<string, string | undefined> = {}, files: { cropped?: [string, string, Uint8Array] | null; original?: [string, string, Uint8Array] | null } = {}) {
  const f = new FormData();
  const base: Record<string, string | undefined> = {
    digit_label: "4", challenge_type: "normal", collection_method: "digital", writer_id: W,
    selected_character: "fox", dominant_hand: "unknown", writing_hand: "unknown", submission_key: newUuid(), ...over,
  };
  for (const [k, v] of Object.entries(base)) if (v !== undefined) f.set(k, v);
  const c = files.cropped === undefined ? ["c.png", "image/png", fixture("sample.png")] as const : files.cropped;
  if (c) f.set("cropped", new File([c[2] as BlobPart], c[0], { type: c[1] }));
  if (files.original) f.set("original", new File([files.original[2] as BlobPart], files.original[0], { type: files.original[1] }));
  return f;
}

export const post = (form: FormData, headers: Record<string, string> = {}) =>
  new Request("https://x.test/functions/v1/submit-sample", { method: "POST", body: form, headers });

/** In-memory Storage + the real Postgres (PGlite) standing in for Supabase. */
export function makeDeps(db: PGlite, over: Partial<SubmitConfig> = {}, hooks: { failUpload?: (bucket: string) => boolean; failInsert?: boolean; limitAfter?: number } = {}) {
  const storage = new Map<string, { bytes: Uint8Array; contentType: string }>();
  const calls = { rate: 0, removed: [] as string[] };
  const SELECT = "id, created_at, digit_label, challenge_type, collection_method, review_status, image_width, image_height";
  const svc = <T>(fn: () => Promise<T>) => as(db, "service_role", null, fn);

  const deps: SubmitDeps = {
    config: { ...DEFAULT_CONFIG, ...over },
    newId: () => crypto.randomUUID(),
    clientKey: async () => "client-1",
    consumeRateLimit: async (bucket, limit, windowSeconds) => {
      calls.rate++;
      if (hooks.limitAfter !== undefined && bucket.startsWith("ip:") && calls.rate > hooks.limitAfter) return false;
      return (await svc(() => db.query<{ ok: boolean }>("select public.consume_rate_limit($1,$2,$3) as ok", [bucket, limit, windowSeconds]))).rows[0].ok;
    },
    findByKey: async (key) => (await svc(() => db.query<SampleRow>(`select ${SELECT} from public.handwriting_samples where submission_key=$1`, [key]))).rows[0] ?? null,
    upload: async (bucket, path, bytes, contentType) => {
      if (hooks.failUpload?.(bucket)) return { error: "boom" };
      const k = `${bucket}/${path}`;
      if (storage.has(k)) return { error: "The resource already exists" }; // upsert:false semantics
      storage.set(k, { bytes, contentType });
      return {};
    },
    remove: async (bucket, paths) => { for (const p of paths) { storage.delete(`${bucket}/${p}`); calls.removed.push(`${bucket}/${p}`); } },
    insert: async (row) => {
      if (hooks.failInsert) return { error: { message: "db down" } };
      const cols = Object.keys(row);
      try {
        const r = await svc(() => db.query<SampleRow>(
          `insert into public.handwriting_samples (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")}) returning ${SELECT}`,
          Object.values(row),
        ));
        return { row: r.rows[0] };
      } catch (e: any) {
        return { error: { code: e.code, message: String(e.message) } };
      }
    },
  };
  return { deps, storage, calls };
}
