import { SUPABASE_ANON_KEY, SUPABASE_URL, isSupabaseConfigured } from "../lib/supabase";
import type { CollectionRepository, DigitSample, SubmissionInput } from "../types/game";
import { toDbChallenge, toDbMethod } from "./mappers";

/** A failed submission. `message` is already a friendly Arabic sentence that can be shown to the child. */
export class SubmissionError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = "SubmissionError";
  }
}

const RETRY = "رسمتك ما زالت هنا، اضغط حفظ لتحاول مرة أخرى.";
const messages: Record<string, string> = {
  not_configured: "الخدمة غير جاهزة بعد. اطلب المساعدة من المعلّم أو ولي الأمر.",
  network: `تعذّر الاتصال بالإنترنت. تأكد من الاتصال ثم حاول مجدداً. ${RETRY}`,
  rate_limited: "أرسلنا عدداً كبيراً من الرسومات! انتظر قليلاً ثم حاول مرة أخرى.",
  too_large: "الصورة كبيرة جداً. جرّب التقاط صورة أصغر أو أقرب.",
  cropped_too_large: "الصورة كبيرة جداً. جرّب التقاط صورة أصغر أو أقرب.",
  original_too_large: "الصورة كبيرة جداً. جرّب التقاط صورة أصغر أو أقرب.",
  unsupported_image: "نوع الصورة غير مدعوم. استخدم صورة بصيغة JPG أو PNG.",
  bad_dimensions: "حجم الصورة غير مناسب. جرّب صورة أخرى.",
  server: `حدث خطأ أثناء حفظ الرسمة. ${RETRY}`,
};

export const arabicMessageFor = (code: string) => messages[code] ?? messages.server;

const MAX_ORIGINAL_BYTES = 12 * 1024 * 1024;

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const response = await fetch(dataUrl);
  return response.blob();
}

/** Phone photos can exceed the 12 MB server limit. Re-encode only in that case (browser only). */
async function fitOriginal(blob: Blob): Promise<Blob> {
  if (blob.size <= MAX_ORIGINAL_BYTES || typeof createImageBitmap !== "function") return blob;
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, 3200 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/jpeg", 0.88));
}

export const supabaseCollectionRepository: CollectionRepository = {
  async save(input: SubmissionInput): Promise<DigitSample> {
    if (!isSupabaseConfigured) throw new SubmissionError("not_configured", messages.not_configured);

    const method = toDbMethod(input.method);
    const form = new FormData();
    form.set("digit_label", String(input.digit));
    form.set("challenge_type", toDbChallenge(input.challenge));
    form.set("collection_method", method);
    form.set("writer_id", input.writerId);
    form.set("selected_character", input.animal);
    // The current UI does not ask which hand a child uses, and we never guess.
    form.set("dominant_hand", "unknown");
    form.set("writing_hand", "unknown");
    form.set("submission_key", input.submissionKey);

    try {
      const cropped = await dataUrlToBlob(input.croppedImageUrl);
      form.set("cropped", cropped, `cropped.${cropped.type === "image/png" ? "png" : "jpg"}`);
      if (method === "paper" && input.originalImageUrl) {
        const original = await fitOriginal(await dataUrlToBlob(input.originalImageUrl));
        form.set("original", original, "original.jpg");
      }
    } catch {
      throw new SubmissionError("unsupported_image", messages.unsupported_image);
    }

    let response: Response;
    try {
      response = await fetch(`${SUPABASE_URL}/functions/v1/submit-sample`, {
        method: "POST",
        headers: { apikey: SUPABASE_ANON_KEY },
        body: form,
        signal: AbortSignal.timeout(90_000),
      });
    } catch {
      throw new SubmissionError("network", messages.network);
    }

    let payload: any = null;
    try { payload = await response.json(); } catch { /* non-JSON gateway error */ }
    if (!response.ok || !payload?.ok) {
      const code: string = payload?.error?.code ?? (response.status === 429 ? "rate_limited" : "server");
      throw new SubmissionError(code, arabicMessageFor(code));
    }

    const s = payload.sample;
    return {
      id: s.id,
      digit: s.digit_label,
      challenge: input.challenge,
      method: input.method,
      animal: input.animal,
      createdAt: s.created_at,
      croppedImageUrl: input.croppedImageUrl, // local preview only; the server copy stays private
      status: s.review_status,
    };
  },
};

/** One idempotency key per save attempt (reused on retry). */
export const createSubmissionKey = () => crypto.randomUUID();
