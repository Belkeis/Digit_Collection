import { getSupabase } from "../lib/supabase";
import type { ReviewStatus } from "../types/game";
import type { DbChallenge, DbMethod } from "./mappers";

export type ImageKind = "cropped" | "original";

export interface AdminSample {
  id: string;
  digit: number;
  challenge: DbChallenge;
  method: DbMethod;
  character: string;
  dominantHand: string;
  writingHand: string;
  writerId: string;
  createdAt: string;
  status: ReviewStatus;
  note: string | null;
  width: number | null;
  height: number | null;
  croppedPath: string;
  originalPath: string | null;
}

export interface AdminStatistics {
  total: number; approved: number; pending: number; rejected: number;
  uniqueWriters: number; paper: number; digital: number; last7Days: number;
  byDigit: number[];                       // always 10 entries, index = digit
  byChallenge: Record<DbChallenge, number>;
}

export interface SampleFilters {
  digit?: number;
  challenge?: DbChallenge;
  method?: DbMethod;
  status?: ReviewStatus;
  sort?: "newest" | "oldest";
  page?: number;      // 1-based
  pageSize?: number;
}

export interface SamplePage { items: AdminSample[]; total: number; page: number; pageSize: number }

const COLUMNS =
  "id, digit_label, challenge_type, collection_method, writer_id, selected_character, dominant_hand, writing_hand, created_at, review_status, reviewer_note, image_width, image_height, cropped_image_path, original_image_path";

const SIGNED_URL_SECONDS = 600;
export const BUCKETS = { cropped: "processed-handwriting", original: "original-handwriting" } as const;

export class AdminError extends Error {
  constructor(public code: "not_admin" | "unauthenticated" | "failed", message: string) { super(message); }
}

const toSample = (r: any): AdminSample => ({
  id: r.id, digit: r.digit_label, challenge: r.challenge_type, method: r.collection_method,
  character: r.selected_character, dominantHand: r.dominant_hand, writingHand: r.writing_hand,
  writerId: r.writer_id, createdAt: r.created_at, status: r.review_status, note: r.reviewer_note,
  width: r.image_width, height: r.image_height, croppedPath: r.cropped_image_path, originalPath: r.original_image_path,
});

// ---- Authentication -------------------------------------------------------------------------

export async function isCurrentUserAdmin(): Promise<boolean> {
  const { data, error } = await getSupabase().rpc("is_admin");
  return !error && data === true;
}

/** Signs in, then verifies the account is on the admin allow-list. Non-admins are signed straight back out. */
export async function adminLogin(email: string, password: string): Promise<{ email: string }> {
  const sb = getSupabase();
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error || !data.user) throw new AdminError("unauthenticated", "بيانات الدخول غير صحيحة.");
  if (!(await isCurrentUserAdmin())) {
    await sb.auth.signOut();
    throw new AdminError("not_admin", "هذا الحساب لا يملك صلاحية المشرف.");
  }
  return { email: data.user.email ?? email };
}

export async function adminLogout(): Promise<void> {
  await getSupabase().auth.signOut();
}

/** Existing session (page reload) that is ALSO a verified admin, else null. */
export async function getAdminSession(): Promise<{ email: string } | null> {
  const sb = getSupabase();
  const { data } = await sb.auth.getSession();
  if (!data.session) return null;
  if (!(await isCurrentUserAdmin())) return null;
  return { email: data.session.user.email ?? "" };
}

// ---- Statistics -----------------------------------------------------------------------------

export async function getAdminStatistics(): Promise<AdminStatistics> {
  const { data, error } = await getSupabase().rpc("get_admin_statistics");
  if (error || !data) throw new AdminError(error?.code === "42501" ? "not_admin" : "failed", "تعذّر تحميل الإحصاءات.");
  return {
    total: data.total, approved: data.approved, pending: data.pending, rejected: data.rejected,
    uniqueWriters: data.unique_writers, paper: data.paper, digital: data.digital, last7Days: data.last_7_days,
    byDigit: Array.from({ length: 10 }, (_, d) => Number(data.by_digit?.[String(d)] ?? 0)),
    byChallenge: data.by_challenge,
  };
}

// ---- Gallery --------------------------------------------------------------------------------

/** Builds the filtered query; shared by the gallery and the exports so they agree exactly. */
export function applyFilters<T extends { eq: (c: string, v: unknown) => T }>(q: T, f: SampleFilters): T {
  if (f.digit !== undefined) q = q.eq("digit_label", f.digit);
  if (f.challenge) q = q.eq("challenge_type", f.challenge);
  if (f.method) q = q.eq("collection_method", f.method);
  if (f.status) q = q.eq("review_status", f.status);
  return q;
}

export async function getHandwritingSamples(filters: SampleFilters = {}): Promise<SamplePage> {
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 12));
  const from = (page - 1) * pageSize;
  let q: any = getSupabase().from("handwriting_samples").select(COLUMNS, { count: "exact" });
  q = applyFilters(q, filters);
  const { data, error, count } = await q
    .order("created_at", { ascending: filters.sort === "oldest" })
    .order("id", { ascending: true })
    .range(from, from + pageSize - 1);
  if (error) throw new AdminError("failed", "تعذّر تحميل العينات.");
  return { items: (data ?? []).map(toSample), total: count ?? 0, page, pageSize };
}

// ---- Private images (signed URLs) ------------------------------------------------------------

export async function getSampleImageUrl(sample: Pick<AdminSample, "croppedPath" | "originalPath">, type: ImageKind): Promise<string | null> {
  const path = type === "original" ? sample.originalPath : sample.croppedPath;
  if (!path) return null;
  const { data, error } = await getSupabase().storage.from(BUCKETS[type]).createSignedUrl(path, SIGNED_URL_SECONDS);
  if (error || !data) throw new AdminError("failed", "تعذّر عرض الصورة.");
  return data.signedUrl;
}

/** One request for many images (gallery page, export batches). Returns path -> signed url. */
export async function getSignedUrls(type: ImageKind, paths: string[], seconds = SIGNED_URL_SECONDS): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (paths.length === 0) return out;
  const { data, error } = await getSupabase().storage.from(BUCKETS[type]).createSignedUrls(paths, seconds);
  if (error || !data) throw new AdminError("failed", "تعذّر عرض الصور.");
  for (const item of data) if (item.path && item.signedUrl && !item.error) out.set(item.path, item.signedUrl);
  return out;
}

// ---- Review & deletion ---------------------------------------------------------------------

export async function updateSampleReview(sampleId: string, status: ReviewStatus, note: string): Promise<AdminSample> {
  const trimmed = note.trim();
  if (trimmed.length > 1000) throw new AdminError("failed", "الملاحظة أطول من 1000 حرف.");
  const { data, error } = await getSupabase()
    .from("handwriting_samples")
    .update({ review_status: status, reviewer_note: trimmed === "" ? null : trimmed })
    .eq("id", sampleId)
    .select(COLUMNS)
    .single();
  // RLS silently filters rows a non-admin may not touch, which surfaces as "no rows".
  if (error || !data) throw new AdminError("failed", "تعذّر حفظ المراجعة.");
  return toSample(data);
}

export async function deleteSamples(sampleIds: string[], reason: string): Promise<number> {
  const { data, error } = await getSupabase().functions.invoke("admin-delete", { body: { sample_ids: sampleIds, reason } });
  if (error) {
    // Say WHY it failed instead of a generic message.
    let detail = "";
    try { const ctx = (error as { context?: Response }).context; if (ctx && typeof ctx.json === "function") detail = (await ctx.json())?.error?.message ?? ""; } catch { /* ignore */ }
    const status = (error as { context?: Response }).context?.status;
    if (status === 404) throw new AdminError("failed", "دالة الحذف admin-delete غير منشورة على Supabase. نفّذ: supabase functions deploy admin-delete");
    if (status === 401 || status === 403) throw new AdminError("not_admin", "انتهت الجلسة أو الحساب ليس مشرفاً. سجّل الخروج ثم ادخل من جديد.");
    if (!status) throw new AdminError("failed", "تعذّر الوصول إلى دالة الحذف (غير منشورة، أو أن عنوان موقعك غير مسموح في ALLOWED_ORIGINS).");
    throw new AdminError("failed", `تعذّر حذف العينة${detail ? `: ${detail}` : ` (HTTP ${status})`}.`);
  }
  if (!data?.ok) throw new AdminError("failed", `تعذّر حذف العينة${data?.error?.message ? `: ${data.error.message}` : "."}`);
  return data.deleted as number;
}

/** Downloads a private image with the admin's own session (no signed URL / CORS involved). */
export async function downloadSampleImage(type: ImageKind, path: string): Promise<Blob> {
  const { data, error } = await getSupabase().storage.from(BUCKETS[type]).download(path);
  if (error || !data) throw new AdminError("failed", error?.message || "تعذّر تنزيل الصورة.");
  return data;
}

/** How many PENDING samples match the filters (status filter is ignored: only pending can be bulk-approved). */
export async function countPendingSamples(filters: SampleFilters = {}): Promise<number> {
  let q: any = getSupabase().from("handwriting_samples").select("id", { count: "exact", head: true }).eq("review_status", "pending");
  q = applyFilters(q, { ...filters, status: undefined });
  const { count, error } = await q;
  if (error) throw new AdminError("failed", "تعذّر عدّ العينات.");
  return count ?? 0;
}

/** Approves every PENDING sample matching the filters (all pages, not just the visible one). Returns how many were approved. */
export async function approveAllPending(filters: SampleFilters = {}): Promise<number> {
  let q: any = getSupabase().from("handwriting_samples").update({ review_status: "approved" }, { count: "exact" }).eq("review_status", "pending");
  q = applyFilters(q, { ...filters, status: undefined });
  const { count, error } = await q;
  if (error) throw new AdminError("failed", "تعذّر قبول العينات.");
  return count ?? 0;
}