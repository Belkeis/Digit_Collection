// Admin-only deletion endpoint (data-deletion requests). Requires a valid admin session.
import { createClient } from "npm:@supabase/supabase-js@2";
import { handleDelete } from "../_shared/adminDelete.ts";

const url = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const service = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const origins = (Deno.env.get("ALLOWED_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);

const COLS = "id, original_image_path, cropped_image_path";

Deno.serve((req) =>
  handleDelete(req, {
    allowedOrigins: origins,
    authenticate: async (r) => {
      const authHeader = r.headers.get("Authorization");
      if (!authHeader) return null;
      // Act AS the caller so auth.uid() inside is_admin() is the caller's id.
      const asUser = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
      const { data: userData, error } = await asUser.auth.getUser();
      if (error || !userData.user) return null;
      const { data: isAdmin } = await asUser.rpc("is_admin");
      return { userId: userData.user.id, isAdmin: isAdmin === true };
    },
    findByIds: async (ids) => (await service.from("handwriting_samples").select(COLS).in("id", ids)).data ?? [],
    findByWriter: async (w) => (await service.from("handwriting_samples").select(COLS).eq("writer_id", w).limit(5000)).data ?? [],
    removeFiles: async (bucket, paths) => {
      const { error } = await service.storage.from(bucket).remove(paths);
      return error ? { error: error.message } : {};
    },
    deleteRows: async (ids) => {
      const { error } = await service.from("handwriting_samples").delete().in("id", ids);
      return error ? { error: error.message } : {};
    },
    writeLog: async (entry) => { await service.from("deletion_log").insert(entry); },
  })
);
