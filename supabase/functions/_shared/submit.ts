// Core of the public "submit-sample" endpoint. All I/O is injected so the flow
// (validation, rate limiting, idempotency, partial-failure clean-up) is unit-testable.
import { sniffImage } from "./image.ts";
import { DEFAULT_LIMITS, parseMetadata, type Limits, type SubmissionMeta } from "./validate.ts";

export interface SampleRow {
  id: string;
  created_at: string;
  digit_label: number;
  challenge_type: string;
  collection_method: string;
  review_status: string;
  image_width: number | null;
  image_height: number | null;
}

export interface NewSampleRow extends SubmissionMeta {
  id: string;
  original_image_path: string | null;
  cropped_image_path: string;
  image_width: number;
  image_height: number;
}

export interface SubmitConfig {
  allowedOrigins: string[];            // [] or ["*"] = any origin
  allowedCharacters: string[];
  limits: Limits;
  ipLimitPerHour: number;              // generous: a whole classroom may share one school IP
  writerLimitPerHour: number;
  maxRequestBytes: number;
}

export const DEFAULT_CONFIG: SubmitConfig = {
  allowedOrigins: [],
  allowedCharacters: ["bear", "fox", "bunny", "cat"],
  limits: DEFAULT_LIMITS,
  ipLimitPerHour: 1500,
  writerLimitPerHour: 120,
  maxRequestBytes: 16 * 1024 * 1024,
};

export interface SubmitDeps {
  config: SubmitConfig;
  newId: () => string;
  clientKey: (req: Request) => Promise<string>;
  consumeRateLimit: (bucket: string, limit: number, windowSeconds: number) => Promise<boolean>;
  findByKey: (key: string) => Promise<SampleRow | null>;
  upload: (bucket: string, path: string, bytes: Uint8Array, contentType: string) => Promise<{ error?: string }>;
  remove: (bucket: string, paths: string[]) => Promise<void>;
  insert: (row: NewSampleRow) => Promise<{ row?: SampleRow; error?: { code?: string; message: string } }>;
  log?: (msg: string, extra?: unknown) => void;
}

const ORIGINAL_BUCKET = "original-handwriting";
const PROCESSED_BUCKET = "processed-handwriting";

function corsHeaders(req: Request, cfg: SubmitConfig): Record<string, string> {
  const origin = req.headers.get("origin");
  const any = cfg.allowedOrigins.length === 0 || cfg.allowedOrigins.includes("*");
  const allow = any ? "*" : origin && cfg.allowedOrigins.includes(origin) ? origin : cfg.allowedOrigins[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(req: Request, cfg: SubmitConfig, status: number, body: unknown, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders(req, cfg), ...extra },
  });
}

const publicSample = (s: SampleRow) => ({
  id: s.id, created_at: s.created_at, digit_label: s.digit_label, challenge_type: s.challenge_type,
  collection_method: s.collection_method, review_status: s.review_status,
  image_width: s.image_width, image_height: s.image_height,
});

export async function handleSubmit(req: Request, deps: SubmitDeps): Promise<Response> {
  const { config: cfg } = deps;
  const err = (status: number, code: string, message: string, extra?: Record<string, string>) =>
    json(req, cfg, status, { ok: false, error: { code, message } }, extra);

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req, cfg) });
  if (req.method !== "POST") return err(405, "method_not_allowed", "POST only");

  // Browser-origin allow-list. This only stops casual cross-site abuse (non-browser clients can lie),
  // so the real protections are validation + rate limits below.
  const origin = req.headers.get("origin");
  const restricted = cfg.allowedOrigins.length > 0 && !cfg.allowedOrigins.includes("*");
  if (restricted && origin && !cfg.allowedOrigins.includes(origin)) return err(403, "origin_not_allowed", "origin not allowed");

  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > cfg.maxRequestBytes) return err(413, "too_large", "request too large");

  // 1) Per-client rate limit, before doing any expensive work.
  const ipBucket = `ip:${await deps.clientKey(req)}`;
  if (!(await deps.consumeRateLimit(ipBucket, cfg.ipLimitPerHour, 3600))) {
    return err(429, "rate_limited", "too many submissions, try again later", { "Retry-After": "600" });
  }

  let form: FormData;
  try { form = await req.formData(); } catch { return err(400, "bad_form", "expected multipart/form-data"); }

  const fields: Record<string, string | undefined> = {};
  for (const k of ["digit_label", "challenge_type", "collection_method", "writer_id", "selected_character", "dominant_hand", "writing_hand", "submission_key"]) {
    const v = form.get(k);
    fields[k] = typeof v === "string" ? v : undefined;
  }
  const meta = parseMetadata(fields, cfg.allowedCharacters);
  if (!meta.ok) return err(meta.status, meta.code, meta.message);
  const m = meta.value;

  // 2) Idempotency: a retry of an already-saved submission just returns the saved record.
  const existing = await deps.findByKey(m.submission_key);
  if (existing) return json(req, cfg, 200, { ok: true, duplicate: true, sample: publicSample(existing) });

  // 3) Per-writer limit (stops one anonymous id from flooding the dataset).
  if (!(await deps.consumeRateLimit(`w:${m.writer_id}`, cfg.writerLimitPerHour, 3600))) {
    return err(429, "rate_limited", "too many submissions for this session", { "Retry-After": "600" });
  }

  // 4) Files: presence by method, size, real format (magic bytes) and dimensions.
  const cropped = form.get("cropped");
  const original = form.get("original");
  if (!(cropped instanceof File)) return err(400, "missing_cropped", "cropped image is required");
  if (m.collection_method === "paper" && !(original instanceof File)) return err(400, "missing_original", "paper submissions must include the original photograph");
  if (m.collection_method === "digital" && original instanceof File) return err(400, "unexpected_original", "digital submissions must not include an original photograph");

  const L = cfg.limits;
  if (cropped.size === 0 || cropped.size > L.maxCroppedBytes) return err(413, "cropped_too_large", `cropped image must be 1 byte to ${L.maxCroppedBytes} bytes`);
  if (original instanceof File && (original.size === 0 || original.size > L.maxOriginalBytes)) return err(413, "original_too_large", `original image must be at most ${L.maxOriginalBytes} bytes`);

  const croppedBytes = new Uint8Array(await cropped.arrayBuffer());
  const croppedInfo = sniffImage(croppedBytes);
  if (!croppedInfo) return err(415, "unsupported_image", "cropped image must be PNG, JPEG or WebP");

  let originalBytes: Uint8Array | null = null;
  let originalInfo = null;
  if (original instanceof File) {
    originalBytes = new Uint8Array(await original.arrayBuffer());
    originalInfo = sniffImage(originalBytes);
    if (!originalInfo) return err(415, "unsupported_image", "original image must be PNG, JPEG or WebP");
  }

  for (const info of [croppedInfo, originalInfo]) {
    if (info && (Math.min(info.width, info.height) < L.minImageSide || Math.max(info.width, info.height) > L.maxImageSide)) {
      return err(422, "bad_dimensions", "image dimensions out of range");
    }
  }

  // 5) Upload to PRIVATE storage with server-chosen UUID names. upsert is never used: nothing is overwritten.
  const id = deps.newId();
  const croppedPath = `${m.collection_method}/${m.digit_label}/${id}.${croppedInfo.ext}`;
  const originalPath = originalInfo ? `paper/${m.digit_label}/${id}.${originalInfo.ext}` : null;

  const up1 = await deps.upload(PROCESSED_BUCKET, croppedPath, croppedBytes, croppedInfo.mime);
  if (up1.error) { deps.log?.("upload cropped failed", up1.error); return err(500, "storage_failed", "could not store the image"); }

  const cleanup = async () => {
    try { await deps.remove(PROCESSED_BUCKET, [croppedPath]); } catch (e) { deps.log?.("cleanup cropped failed", String(e)); }
    if (originalPath) {
      try { await deps.remove(ORIGINAL_BUCKET, [originalPath]); } catch (e) { deps.log?.("cleanup original failed", String(e)); }
    }
  };

  if (originalPath && originalBytes && originalInfo) {
    const up2 = await deps.upload(ORIGINAL_BUCKET, originalPath, originalBytes, originalInfo.mime);
    if (up2.error) { deps.log?.("upload original failed", up2.error); await cleanup(); return err(500, "storage_failed", "could not store the image"); }
  }

  // 6) Insert the record. Review status is ALWAYS 'pending' (column default); the client cannot choose it.
  const result = await deps.insert({
    ...m, id,
    original_image_path: originalPath, cropped_image_path: croppedPath,
    image_width: croppedInfo.width, image_height: croppedInfo.height,
  });

  if (result.error || !result.row) {
    await cleanup();
    if (result.error?.code === "23505") {
      // A concurrent retry with the same key won the race: return its record, not an error.
      const winner = await deps.findByKey(m.submission_key);
      if (winner) return json(req, cfg, 200, { ok: true, duplicate: true, sample: publicSample(winner) });
    }
    deps.log?.("insert failed", result.error);
    return err(500, "db_failed", "could not save the sample");
  }

  return json(req, cfg, 201, { ok: true, duplicate: false, sample: publicSample(result.row) });
}
