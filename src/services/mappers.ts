import type { ChallengeId, CollectionMethod } from "../types/game";

/** Database vocabulary (snake_case, paper/digital). */
export type DbChallenge = "normal" | "other_hand" | "free" | "scale" | "big" | "small" | "mystery";
export type DbMethod = "paper" | "digital";

const challengeToDb: Record<ChallengeId, DbChallenge> = {
  normal: "normal",
  "other-hand": "other_hand",
  free: "free",
  scale: "scale",
  big: "big",
  small: "small",
  mystery: "mystery",
};

export const toDbChallenge = (c: ChallengeId): DbChallenge => challengeToDb[c];
export const toDbMethod = (m: CollectionMethod): DbMethod => (m === "photo" ? "paper" : "digital");

export const fromDbChallenge = (c: DbChallenge): ChallengeId | null =>
  (Object.entries(challengeToDb).find(([, v]) => v === c)?.[0] as ChallengeId | undefined) ?? null;
