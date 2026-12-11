import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { studentProfiles } from "@/db/schema";
import { requireStudent } from "@/lib/auth/dal";
import { getExamDetail, getAttemptHistory, visibleExamCategories, type ExamCategory } from "@/lib/exams";
import { ensureAttempt } from "@/lib/actions/exams";
import ExamForm from "./exam-form";
import { defaultCallSignPrefix } from "@/lib/call-sign";
import StartExamGate from "./start-exam-gate";
import { INTRO_LOCK_TEXT, isIntroCourse } from "@/lib/intro-course";
import { courseOptionsFor, EXAM_COURSE_LABELS } from "@/lib/exam-course";
import { parseTrainingTypes } from "@/lib/training-types";

export default async function StudentExamPage(
  props: PageProps<"/student/exams/[examId]">
) {
  const { user } = await requireStudent();
  const { examId } = await props.params;

  // Timed exams (e.g. the RT exam's 60-minute clock) don't auto-start:
  // creating the attempt row is what starts the clock, so the student
  // has to see the warning and confirm first. Untimed exams (PG) keep
  // the old auto-start-on-visit behaviour.
  const peek = await getExamDetail(examId, user.id, false);
  if (!peek) notFound();

  // Defense in depth: the dashboard already hides exams outside the
  // student's training type, but that's just UI -- block a direct URL
  // too, so a PG-only student can't reach the PPT exam by guessing the
  // link. A category-less exam (not yet slotted into PG/PPG/PPT/RT)
  // always stays reachable.
  const [studentProfile] = await db
    .select({ trainingType: studentProfiles.trainingType, courseLevel: studentProfiles.courseLevel })
    .from(studentProfiles)
    .where(eq(studentProfiles.userId, user.id))
    .limit(1);
  const visibleCategories = visibleExamCategories(studentProfile?.trainingType);
  if (
    peek.exam.category &&
    visibleCategories &&
    !visibleCategories.includes(peek.exam.category as ExamCategory)
  ) {
    notFound();
  }

  // 19 Oct 2026: PG/PPG Intro (Phase 1 only) students see the exams but
  // can't open or write them until Phase 2 is approved.
  if (isIntroCourse(studentProfile?.courseLevel)) {
    return (
      <div className="max-w-2xl space-y-4">
        <h1 className="text-xl font-semibold text-slate-900">{peek.exam.title}</h1>
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          🔒 {INTRO_LOCK_TEXT}. You&apos;re on the PG/PPG Intro training (Phase 1) -- use the
          &ldquo;Sign up for Phase 2&rdquo; button on your dashboard.
        </p>
      </div>
    );
  }

  // A "paper" attempt (submitted via /paper -- pre-written exam or an
  // already-held radio licence) has no online answers at all, so it never
  // goes through ensureAttempt/ExamForm below -- those assume real exam
  // content to answer. Just show where the review stands.
  if (peek.attempt?.source === "paper") {
    const a = peek.attempt;
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{peek.exam.title}</h1>
          {peek.exam.subtitle && <p className="text-sm text-slate-500">{peek.exam.subtitle}</p>}
        </div>
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            a.status === "verified"
              ? a.passed
                ? "border-green-200 bg-green-50 text-green-800"
                : "border-red-200 bg-red-50 text-red-800"
              : "border-amber-200 bg-amber-50 text-amber-800"
          }`}
        >
          {a.status === "verified" ? (
            <>
              <span className="font-semibold">{a.passed ? "PASS" : "FAIL"}</span> -- submitted as a
              paper exam, verified by {a.verifiedByName}
              {a.verifiedAt ? ` on ${a.verifiedAt.toLocaleDateString()}` : ""}.
            </>
          ) : (
            <>
              Submitted{a.submittedAt ? ` on ${a.submittedAt.toLocaleDateString()}` : ""} as a paper
              exam -- awaiting review by your CFI or Admin.
            </>
          )}
        </div>
        {a.externalLicenseNumber && (
          <p className="text-sm text-slate-600">
            Radio licence number: <span className="font-medium">{a.externalLicenseNumber}</span>
          </p>
        )}
        {a.proofFile && (
          <a
            href={`/api/uploads/${user.id}/${a.proofFile}`}
            target="_blank"
            rel="noreferrer"
            className="inline-block rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            View what you submitted
          </a>
        )}
      </div>
    );
  }

  // Batch 113: a combined exam also stops here (timed or not) so the student
  // can pick his course -- PPG, PPT or PPC -- before the attempt is created.
  if ((peek.exam.timeLimitMinutes || peek.exam.hasCourseSections) && !peek.attempt) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{peek.exam.title}</h1>
          {peek.exam.subtitle && (
            <p className="text-sm text-slate-500">{peek.exam.subtitle}</p>
          )}
        </div>
        <StartExamGate
          examId={examId}
          timeLimitMinutes={peek.exam.timeLimitMinutes}
          retryCooldownDays={peek.exam.retryCooldownDays}
          courseOptions={
            peek.exam.hasCourseSections
              ? courseOptionsFor(parseTrainingTypes(studentProfile?.trainingType)).map((c) => ({
                  value: c,
                  label: EXAM_COURSE_LABELS[c],
                }))
              : []
          }
        />
      </div>
    );
  }

  // Creates the attempt row on first visit; a no-op afterwards. For a
  // timed exam this only runs once we already know an attempt exists
  // (the gate above handles first-start), so it never silently starts
  // the clock without the student having seen the warning.
  await ensureAttempt(examId);

  const detail = await getExamDetail(examId, user.id, false);
  if (!detail) notFound();

  // Once verified, reveal the student's own right/wrong marks (never the
  // correct answer for anything they got wrong -- see getExamDetail).
  const finalDetail =
    detail.attempt?.status === "verified"
      ? await getExamDetail(examId, user.id, true)
      : detail;
  if (!finalDetail) notFound();

  const history = await getAttemptHistory(user.id, examId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{finalDetail.exam.title}</h1>
        {finalDetail.exam.subtitle && (
          <p className="text-sm text-slate-500">{finalDetail.exam.subtitle}</p>
        )}
      </div>
      <ExamForm
        examId={examId}
        exam={finalDetail.exam}
        attempt={finalDetail.attempt}
        history={history}
        defaultCallSignPrefix={defaultCallSignPrefix(studentProfile?.trainingType)}
      />
    </div>
  );
}
