import type { DbChallenge } from "../services/mappers";
import type { ReviewStatus } from "../types/game";

// Arabic labels for the admin screens (the titles match the ones children see in the game).
export const challengeLabels: Record<DbChallenge, string> = {
  normal: "اكتب عادي",
  other_hand: "اليد الثانية",
  free: "من دون مساعدة",
  scale: "كبير وصغير",
  big: "كبير",
  small: "صغير",
  mystery: "رقم مفاجأة",
};

export const statusLabels: Record<ReviewStatus, string> = {
  pending: "قيد المراجعة",
  approved: "مقبولة",
  rejected: "مرفوضة",
};
