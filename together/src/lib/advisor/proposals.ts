/** A change the assistant suggests. Nothing is saved until a person confirms it, and then it goes through the same path as a manual edit. */
export type Proposal =
  | { type: "budget"; categoryId: string; category: string; from: number | null; to: number; reason: string }
  | { type: "goal_target"; goalId: string; goal: string; from: number; to: number; reason: string }
  | { type: "goal_date"; goalId: string; goal: string; from: string | null; to: string; reason: string };
