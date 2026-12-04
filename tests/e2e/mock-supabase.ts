// Local stand-in for Supabase used ONLY by the browser E2E test.
// It runs the REAL handleSubmit() from supabase/functions/_shared against a REAL Postgres engine (PGlite)
// loaded with our migrations, with in-memory storage. Start: node --experimental-strip-types tests/e2e/mock-supabase.ts
import { createServer } from "node:http";
import { freshDb, as } from "../db/harness.ts";
import { DEFAULT_CONFIG, handleSubmit } from "../../supabase/functions/_shared/submit.ts";

const db = await freshDb();
const svc = <T>(fn: () => Promise<T>) => as(db, "service_role", null, fn);
const storage = new Map<string, number>();
const SELECT = "id, created_at, digit_label, challenge_type, collection_method, review_status, image_width, image_height";
let failNextInsert = false;

const deps = {
  config: { ...DEFAULT_CONFIG },
  newId: () => crypto.randomUUID(),
  clientKey: async () => "e2e",
  consumeRateLimit: async (b: string, l: number, w: number) => (await svc(() => db.query<{ ok: boolean }>("select public.consume_rate_limit($1,$2,$3) as ok", [b, l, w]))).rows[0].ok,
  findByKey: async (k: string) => (await svc(() => db.query<any>(`select ${SELECT} from public.handwriting_samples where submission_key=$1`, [k]))).rows[0] ?? null,
  upload: async (bucket: string, path: string, bytes: Uint8Array) => { storage.set(`${bucket}/${path}`, bytes.length); return {}; },
  remove: async (bucket: string, paths: string[]) => { paths.forEach((p) => storage.delete(`${bucket}/${p}`)); },
  insert: async (row: Record<string, unknown>) => {
    if (failNextInsert) { failNextInsert = false; return { error: { message: "simulated outage" } }; }
    const cols = Object.keys(row);
    try {
      const r = await svc(() => db.query<any>(`insert into public.handwriting_samples (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")}) returning ${SELECT}`, Object.values(row)));
      return { row: r.rows[0] };
    } catch (e: any) { return { error: { code: e.code, message: String(e.message) } }; }
  },
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const cors = { "Access-Control-Allow-Origin": "*" };
  if (url.pathname === "/debug/samples") {
    const rows = (await svc(() => db.query<any>("select * from public.handwriting_samples order by created_at"))).rows;
    res.writeHead(200, { "content-type": "application/json", ...cors }).end(JSON.stringify({ rows, storage: [...storage.keys()] }));
    return;
  }
  if (url.pathname === "/debug/fail-next-insert") { failNextInsert = true; res.writeHead(200, cors).end("ok"); return; }
  if (url.pathname !== "/functions/v1/submit-sample") { res.writeHead(404, cors).end(); return; }

  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const hasBody = req.method !== "GET" && req.method !== "OPTIONS";
  const request = new Request(`http://127.0.0.1${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body: hasBody ? Buffer.concat(chunks) : undefined, duplex: "half" } as RequestInit);
  const response = await handleSubmit(request, deps);
  res.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()));
}).listen(54399, "127.0.0.1", () => console.log("mock supabase ready"));
