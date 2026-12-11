// Batch 113: the combined "South African Powered Flight Theoretical
// Knowledge Test" (PPG / PPT / PPC). Sections are tagged with a course:
// common sections are written by everyone, a course section only by a
// candidate who chose that course. Client-safe (no server-only imports).

export type ExamCourse = "ppg" | "ppt" | "ppc";

export const EXAM_COURSE_LABELS: Record<ExamCourse, string> = {
  ppg: "PPG - Powered Paragliding",
  ppt: "PPT - Powered Trike",
  ppc: "PPC - Powered Chute (Parachute)",
};

export function isExamCourse(v: string | null | undefined): v is ExamCourse {
  return v === "ppg" || v === "ppt" || v === "ppc";
}

/** Does a section count for an attempt with this course choice? */
export function sectionApplies(sectionCourse: string | null | undefined, choice: string | null | undefined): boolean {
  if (!sectionCourse || sectionCourse === "common") return true;
  return choice === sectionCourse;
}

/** Courses a student may pick for a combined exam, from his training types
 * (the Hub has ONE "ppt" type covering both PPT and PPC). No training type
 * declared = all three. */
export function courseOptionsFor(trainingTypes: string[]): ExamCourse[] {
  if (trainingTypes.length === 0) return ["ppg", "ppt", "ppc"];
  const out: ExamCourse[] = [];
  if (trainingTypes.includes("ppg")) out.push("ppg");
  if (trainingTypes.includes("ppt")) out.push("ppt", "ppc");
  return out;
}

/** Retired single-course exams, replaced by the combined exam in batch 113.
 * Hidden from the exam list unless the student already has an attempt. */
export const RETIRED_EXAM_SLUGS = ["ppg-theoretical-knowledge", "ppt-theoretical-knowledge"];
export const COMBINED_EXAM_SLUG = "powered-flight-theoretical-knowledge";
