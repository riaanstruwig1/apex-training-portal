// V24 item 74 (1 Oct 2026): the CFI picks where a study note shows on the
// student dashboard, next to the matching exam. Client-safe (used by the CFI
// editor too).
//
// Batch 114 (Riaan, 11 Dec 2026): tick boxes instead of one "box" -- a note
// can sit next to several exams (e.g. the PG/PPG presentation next to both
// the PG exam and the powered-flight exam). Box 4 (the old PPT/PPC exam) was
// retired by batch 113; its notes now show next to the combined powered exam.

import type { ExamCategoryKey } from "@/lib/exam-category-key";

export type StudyNoteBox = 1 | 2 | 3 | 4;

/** The exams a note can be shown next to, in dashboard order. */
export const DASHBOARD_EXAM_CHOICES: { category: ExamCategoryKey; label: string }[] = [
  { category: "pg", label: "Basic Licence (PG) exam" },
  { category: "ppg", label: "Powered flight (PPG / PPT / PPC) exam" },
  { category: "rt", label: "DTO Restricted Radio exam" },
];

/** Dashboard exam rows run in this order. */
export const DASHBOARD_EXAM_ORDER: ExamCategoryKey[] = ["pg", "ppg", "rt"];

const BOX_TO_CATEGORY: Record<number, ExamCategoryKey> = { 1: "pg", 2: "ppg", 3: "rt", 4: "ppg" };
const VALID = new Set<string>(DASHBOARD_EXAM_CHOICES.map((c) => c.category));

/** Which exams a note shows next to. `dashboardExams` wins; older rows only
 * have `dashboardBox`. */
export function noteExamCategories(note: { dashboardExams: string | null; dashboardBox: number | null }): ExamCategoryKey[] {
  if (note.dashboardExams !== null) {
    return note.dashboardExams
      .split(",")
      .map((c) => c.trim())
      .filter((c): c is ExamCategoryKey => VALID.has(c));
  }
  const c = note.dashboardBox ? BOX_TO_CATEGORY[note.dashboardBox] : undefined;
  return c ? [c] : [];
}

export function examChoiceLabel(category: ExamCategoryKey): string {
  return DASHBOARD_EXAM_CHOICES.find((c) => c.category === category)?.label ?? category;
}

/** Clean a list of posted categories (form tick boxes). */
export function cleanExamCategories(values: string[]): ExamCategoryKey[] {
  return DASHBOARD_EXAM_CHOICES.map((c) => c.category).filter((c) => values.includes(c));
}
