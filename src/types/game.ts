export type AnimalId = "bear" | "fox" | "bunny" | "cat";
export type ChallengeId = "normal" | "other-hand" | "free" | "scale" | "big" | "small" | "mystery";
export type CollectionMethod = "photo" | "drawing";
// "needs-review" was replaced by "rejected" to match the database (pending / approved / rejected).
export type ReviewStatus = "pending" | "approved" | "rejected";

export interface ChildProfile {
  nickname: string;
  consent: boolean;
}

export interface DigitSample {
  id: string;
  digit: number;
  challenge: ChallengeId;
  method: CollectionMethod;
  animal: AnimalId;
  createdAt: string;
  originalImageUrl?: string;
  croppedImageUrl: string;
  status: ReviewStatus;
}

export interface GameSession {
  child: ChildProfile | null;
  animal: AnimalId;
  challenge: ChallengeId;
  samples: DigitSample[];
  /** Anonymous random id for this play session. Never derived from the nickname or the device. */
  writerId: string;
}

/** Everything the app knows when a child saves one sample. */
export interface SubmissionInput {
  digit: number;
  challenge: ChallengeId;
  method: CollectionMethod;
  animal: AnimalId;
  writerId: string;
  /** Idempotency key: generated once per attempt and REUSED on retry so a retry can never duplicate. */
  submissionKey: string;
  croppedImageUrl: string;   // data: URL from the canvas
  originalImageUrl?: string; // data: URL of the photograph (paper only)
}

export interface CollectionRepository {
  save(input: SubmissionInput): Promise<DigitSample>;
}
