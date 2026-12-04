// Server-side validation of everything the browser sends. Nothing here trusts the client.

export const CHALLENGES = ["normal", "other_hand", "free", "scale", "big", "small", "mystery"] as const;
export const METHODS = ["paper", "digital"] as const;
export const HANDS = ["left", "right", "unknown"] as const;

export type Challenge = (typeof CHALLENGES)[number];
export type Method = (typeof METHODS)[number];
export type Hand = (typeof HANDS)[number];

export interface SubmissionMeta {
  digit_label: number;
  challenge_type: Challenge;
  collection_method: Method;
  writer_id: string;
  selected_character: string;
  dominant_hand: Hand;
  writing_hand: Hand;
  submission_key: string;
}

export interface Limits {
  maxCroppedBytes: number;
  maxOriginalBytes: number;
  minImageSide: number;
  maxImageSide: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxCroppedBytes: 2 * 1024 * 1024,
  maxOriginalBytes: 12 * 1024 * 1024,
  minImageSide: 16,
  maxImageSide: 8000,
};

export const DEFAULT_CHARACTERS = ["bear", "fox", "bunny", "cat"];

export type Failure = { ok: false; status: number; code: string; message: string };
export type Parsed<T> = { ok: true; value: T } | Failure;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

const fail = (code: string, message: string, status = 400): Failure => ({ ok: false, status, code, message });

export function parseMetadata(
  fields: Record<string, string | undefined>,
  allowedCharacters: string[] = DEFAULT_CHARACTERS,
): Parsed<SubmissionMeta> {
  const digitRaw = fields.digit_label;
  if (digitRaw === undefined || !/^\d$/.test(digitRaw.trim())) return fail("invalid_digit", "digit_label must be an integer from 0 to 9");
  const digit_label = Number(digitRaw);

  const challenge_type = fields.challenge_type as Challenge;
  if (!CHALLENGES.includes(challenge_type)) return fail("invalid_challenge", "unknown challenge_type");

  const collection_method = fields.collection_method as Method;
  if (!METHODS.includes(collection_method)) return fail("invalid_method", "collection_method must be paper or digital");

  if (!isUuid(fields.writer_id)) return fail("invalid_writer", "writer_id must be a random UUID");
  if (!isUuid(fields.submission_key)) return fail("invalid_key", "submission_key must be a UUID");

  const selected_character = fields.selected_character ?? "";
  if (!allowedCharacters.includes(selected_character)) return fail("invalid_character", "unknown selected_character");

  const dominant_hand = (fields.dominant_hand || "unknown") as Hand;
  const writing_hand = (fields.writing_hand || "unknown") as Hand;
  if (!HANDS.includes(dominant_hand) || !HANDS.includes(writing_hand)) return fail("invalid_hand", "hand must be left, right or unknown");

  return {
    ok: true,
    value: {
      digit_label, challenge_type, collection_method,
      writer_id: fields.writer_id.toLowerCase(),
      submission_key: fields.submission_key.toLowerCase(),
      selected_character, dominant_hand, writing_hand,
    },
  };
}
