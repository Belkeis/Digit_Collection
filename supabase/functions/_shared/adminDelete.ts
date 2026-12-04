// Admin-only deletion of samples (data-deletion requests). I/O is injected for testing.
import { isUuid } from "./validate.ts";

export interface SampleFiles { id: string; original_image_path: string | null; cropped_image_path: string }

export interface DeleteDeps {
  allowedOrigins: string[];
  /** Resolve the caller from the Authorization header and tell us if they are a listed admin. */
  authenticate: (req: Request) => Promise<{ userId: string; isAdmin: boolean } | null>;
  findByIds: (ids: string[]) => Promise<SampleFiles[]>;
  findByWriter: (writerId: string) => Promise<SampleFiles[]>;
  removeFiles: (bucket: string, paths: string[]) => Promise<{ error?: string }>;
  deleteRows: (ids: string[]) => Promise<{ error?: string }>;
  writeLog: (entry: { admin_id: string; scope: "samples" | "writer"; writer_id: string | null; sample_count: number; reason: string }) => Promise<void>;
}

const MAX_IDS = 200;

export async function handleDelete(req: Request, deps: DeleteDeps): Promise<Response> {
  const origin = req.headers.get("origin");
  const any = deps.allowedOrigins.length === 0 || deps.allowedOrigins.includes("*");
  const cors = {
    "Access-Control-Allow-Origin": any ? "*" : origin && deps.allowedOrigins.includes(origin) ? origin : deps.allowedOrigins[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  const send = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...cors } });
  const fail = (status: number, code: string, message: string) => send(status, { ok: false, error: { code, message } });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return fail(405, "method_not_allowed", "POST only");

  const who = await deps.authenticate(req);
  if (!who) return fail(401, "unauthenticated", "login required");
  if (!who.isAdmin) return fail(403, "forbidden", "administrator access required");

  let body: { sample_ids?: unknown; writer_id?: unknown; reason?: unknown };
  try { body = await req.json(); } catch { return fail(400, "bad_json", "invalid JSON"); }

  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500) return fail(400, "invalid_reason", "a reason of 3-500 characters is required for the audit log");

  const hasIds = Array.isArray(body.sample_ids);
  const hasWriter = body.writer_id !== undefined;
  if (hasIds === hasWriter) return fail(400, "invalid_scope", "provide exactly one of sample_ids or writer_id");

  let rows: SampleFiles[];
  let scope: "samples" | "writer";
  let writerId: string | null = null;
  if (hasIds) {
    const ids = body.sample_ids as unknown[];
    if (ids.length === 0 || ids.length > MAX_IDS || !ids.every(isUuid)) return fail(400, "invalid_ids", `sample_ids must be 1-${MAX_IDS} UUIDs`);
    scope = "samples";
    rows = await deps.findByIds([...new Set(ids as string[])]);
  } else {
    if (!isUuid(body.writer_id)) return fail(400, "invalid_writer", "writer_id must be a UUID");
    scope = "writer";
    writerId = body.writer_id.toLowerCase();
    rows = await deps.findByWriter(writerId);
  }
  if (rows.length === 0) return send(200, { ok: true, deleted: 0 });

  // Files first. If any removal fails we stop BEFORE touching the rows, so nothing is left pointing nowhere
  // and the request can simply be retried.
  const processed = rows.map((r) => r.cropped_image_path);
  const originals = rows.map((r) => r.original_image_path).filter((p): p is string => !!p);
  const a = await deps.removeFiles("processed-handwriting", processed);
  if (a.error) return fail(500, "storage_failed", "could not remove image files; nothing was deleted from the database");
  if (originals.length) {
    const b = await deps.removeFiles("original-handwriting", originals);
    if (b.error) return fail(500, "storage_failed", "could not remove original photographs; retry the request");
  }

  const del = await deps.deleteRows(rows.map((r) => r.id));
  if (del.error) return fail(500, "db_failed", "files were removed but database rows could not be deleted; retry the request");

  await deps.writeLog({ admin_id: who.userId, scope, writer_id: writerId, sample_count: rows.length, reason });
  return send(200, { ok: true, deleted: rows.length });
}
