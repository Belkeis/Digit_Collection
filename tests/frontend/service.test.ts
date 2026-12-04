import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixture } from "../functions/helpers";
import { fromDbChallenge, toDbChallenge, toDbMethod } from "../../src/services/mappers";
import type { SubmissionInput } from "../../src/types/game";

const dataUrl = (name: string, mime: string) => `data:${mime};base64,${Buffer.from(fixture(name)).toString("base64")}`;
const input = (over: Partial<SubmissionInput> = {}): SubmissionInput => ({
  digit: 5, challenge: "other-hand", method: "drawing", animal: "cat", writerId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  submissionKey: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", croppedImageUrl: dataUrl("sample.png", "image/png"), ...over,
});

describe("mappers", () => {
  it("maps frontend vocabulary to the database vocabulary", () => {
    expect(toDbChallenge("other-hand")).toBe("other_hand");
    expect(toDbChallenge("scale")).toBe("scale");
    expect(toDbMethod("photo")).toBe("paper");
    expect(toDbMethod("drawing")).toBe("digital");
    expect(fromDbChallenge("other_hand")).toBe("other-hand");
  });
});

describe("collectionService (browser side)", () => {
  const realFetch = globalThis.fetch;
  let sent: { url: string; init: RequestInit } | null;
  beforeEach(() => { vi.resetModules(); sent = null; });
  afterEach(() => { globalThis.fetch = realFetch; vi.unstubAllEnvs(); });

  async function load(configured = true) {
    if (configured) { vi.stubEnv("VITE_SUPABASE_URL", "https://proj.supabase.co/"); vi.stubEnv("VITE_SUPABASE_ANON_KEY", "anon-public-key"); }
    else { vi.stubEnv("VITE_SUPABASE_URL", ""); vi.stubEnv("VITE_SUPABASE_ANON_KEY", ""); }
    return import("../../src/services/collectionService");
  }
  const mockServer = (status: number, body: unknown) => {
    globalThis.fetch = (async (url: any, init?: any) => {
      if (String(url).startsWith("data:")) return realFetch(url);
      sent = { url: String(url), init };
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
  };

  it("posts multipart data with the mapped fields and the public key only", async () => {
    mockServer(201, { ok: true, sample: { id: "s1", digit_label: 5, created_at: "2026-01-01T00:00:00Z", review_status: "pending" } });
    const { supabaseCollectionRepository } = await load();
    const saved = await supabaseCollectionRepository.save(input());
    expect(sent!.url).toBe("https://proj.supabase.co/functions/v1/submit-sample");
    expect(sent!.init.headers).toEqual({ apikey: "anon-public-key" });
    const form = sent!.init.body as FormData;
    expect(Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string"))).toEqual({
      digit_label: "5", challenge_type: "other_hand", collection_method: "digital", writer_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      selected_character: "cat", dominant_hand: "unknown", writing_hand: "unknown", submission_key: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    });
    expect((form.get("cropped") as File).type).toBe("image/png");
    expect(form.get("original")).toBeNull();
    expect(saved).toMatchObject({ id: "s1", status: "pending", digit: 5 });
  });

  it("paper submissions include the original photograph", async () => {
    mockServer(201, { ok: true, sample: { id: "s2", digit_label: 5, created_at: "x", review_status: "pending" } });
    const { supabaseCollectionRepository } = await load();
    await supabaseCollectionRepository.save(input({ method: "photo", croppedImageUrl: dataUrl("sample.jpg", "image/jpeg"), originalImageUrl: dataUrl("sample.jpg", "image/jpeg") }));
    const form = sent!.init.body as FormData;
    expect(form.get("collection_method")).toBe("paper");
    expect((form.get("original") as File).size).toBeGreaterThan(0);
  });

  it("turns server errors into friendly Arabic messages and throws (so no stars are awarded)", async () => {
    mockServer(429, { ok: false, error: { code: "rate_limited", message: "x" } });
    const { supabaseCollectionRepository, SubmissionError } = await load();
    const err = await supabaseCollectionRepository.save(input()).catch((e) => e);
    expect(err).toBeInstanceOf(SubmissionError);
    expect(err.message).toMatch(/[\u0600-\u06FF]/);
    expect(err.code).toBe("rate_limited");
  });

  it("network failure -> Arabic retry message; gateway HTML error -> generic Arabic message", async () => {
    globalThis.fetch = (async (url: any) => { if (String(url).startsWith("data:")) return realFetch(url); throw new TypeError("Failed to fetch"); }) as typeof fetch;
    const { supabaseCollectionRepository } = await load();
    const e1 = await supabaseCollectionRepository.save(input()).catch((e) => e);
    expect(e1.code).toBe("network");
    globalThis.fetch = (async (url: any) => (String(url).startsWith("data:") ? realFetch(url) : new Response("<html>502</html>", { status: 502 }))) as typeof fetch;
    const e2 = await supabaseCollectionRepository.save(input()).catch((e) => e);
    expect(e2.code).toBe("server");
    expect(e2.message).toMatch(/[\u0600-\u06FF]/);
  });

  it("refuses (with a clear code) when Supabase is not configured instead of pretending to save", async () => {
    const { supabaseCollectionRepository } = await load(false);
    const err = await supabaseCollectionRepository.save(input()).catch((e) => e);
    expect(err.code).toBe("not_configured");
  });
});
