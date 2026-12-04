// Public, anonymous submission endpoint for the children's app.
// Runs with the service-role key (provided automatically by Supabase as SUPABASE_SERVICE_ROLE_KEY);
// that key exists ONLY here, server-side. It is never sent to the browser.
import { createClient } from "npm:@supabase/supabase-js@2";
import { DEFAULT_CONFIG, handleSubmit, type SampleRow } from "../_shared/submit.ts";

const url = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

const csv = (name: string) => (Deno.env.get(name) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const num = (name: string, fallback: number) => {
  const v = Number(Deno.env.get(name));
  return Number.isFinite(v) && v > 0 ? v : fallback;
};
// Secret salt so stored rate-limit keys cannot be reversed back into IP addresses.
const salt = Deno.env.get("RATE_LIMIT_SALT") ?? "";

const config = {
  ...DEFAULT_CONFIG,
  allowedOrigins: csv("ALLOWED_ORIGINS"),
  allowedCharacters: csv("ALLOWED_CHARACTERS").length ? csv("ALLOWED_CHARACTERS") : DEFAULT_CONFIG.allowedCharacters,
  ipLimitPerHour: num("IP_LIMIT_PER_HOUR", DEFAULT_CONFIG.ipLimitPerHour),
  writerLimitPerHour: num("WRITER_LIMIT_PER_HOUR", DEFAULT_CONFIG.writerLimitPerHour),
};

const SELECT = "id, created_at, digit_label, challenge_type, collection_method, review_status, image_width, image_height";

async function sha256Hex(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve((req) =>
  handleSubmit(req, {
    config,
    newId: () => crypto.randomUUID(),
    clientKey: async (r) => {
      const ip = r.headers.get("cf-connecting-ip") ?? r.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
      return (await sha256Hex(`${salt}|${ip}`)).slice(0, 32);
    },
    consumeRateLimit: async (bucket, limit, windowSeconds) => {
      const { data, error } = await admin.rpc("consume_rate_limit", { p_bucket: bucket, p_limit: limit, p_window_seconds: windowSeconds });
      if (error) { console.error("rate limit rpc failed", error.message); return true; } // fail open: never block kids because of a counter outage
      return data === true;
    },
    findByKey: async (key) => {
      const { data } = await admin.from("handwriting_samples").select(SELECT).eq("submission_key", key).maybeSingle();
      return (data as SampleRow | null) ?? null;
    },
    upload: async (bucket, path, bytes, contentType) => {
      const { error } = await admin.storage.from(bucket).upload(path, bytes, { contentType, upsert: false, cacheControl: "3600" });
      return error ? { error: error.message } : {};
    },
    remove: async (bucket, paths) => { await admin.storage.from(bucket).remove(paths); },
    insert: async (row) => {
      const { data, error } = await admin.from("handwriting_samples").insert(row).select(SELECT).single();
      return error ? { error: { code: error.code, message: error.message } } : { row: data as SampleRow };
    },
    log: (msg, extra) => console.error(msg, extra ?? ""),
  })
);
