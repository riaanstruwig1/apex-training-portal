import type { ReactNode } from "react";
import Link from "next/link";
import SafetyNoticeBanner from "@/components/safety-notice-banner";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { studentProfiles, studentEndorsements } from "@/db/schema";
import { requireStudent } from "@/lib/auth/dal";
import { getStudentProgress } from "@/lib/progress";
import { getLogbookEntries, summarizeLogbook } from "@/lib/logbook";
import Avatar from "@/components/avatar";
import {
  getExamsForStudent,
  visibleExamCategories,
  parseTrainingTypes,
  EXAM_CATEGORY_ORDER,
  type TrainingType,
} from "@/lib/exams";
import { groupEndorsementItems } from "@/lib/pilot-endorsements";
import { getStudyMaterials, type StudyMaterialSlot } from "@/lib/actions/study-materials";
import { DASHBOARD_EXAM_ORDER } from "@/lib/study-note-boxes";
import {
  SECTION_PHASE_LABELS,
  SECTION_TYPE_SHORT,
  type SectionTrainingType,
} from "@/lib/syllabus-tags";
import type { ExamSummary, ExamCategory } from "@/lib/exams";
import { INTRO_LABEL, INTRO_LOCK_TEXT, isIntroCourse } from "@/lib/intro-course";
import Phase2SignupCard from "./phase2-signup-card";

/** Intro (Phase 1 only) student: the exam is shown but can't be opened. */
function LockedExamCard({ title }: { title: string }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4" title={INTRO_LOCK_TEXT}>
      <div className="text-sm font-medium text-slate-500">{title}</div>
      <span className="mt-1 inline-block rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-600">
        🔒 {INTRO_LOCK_TEXT}
      </span>
    </div>
  );
}

function LockedStudyNoteCard({ title }: { title: string }) {
  return (
    <div
      className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5"
      title={INTRO_LOCK_TEXT}
    >
      <div className="flex items-center gap-2 text-sm text-slate-500">
        <span aria-hidden>📄</span>
        {title}
      </div>
      <span className="shrink-0 text-xs font-medium text-slate-500">🔒 Locked</span>
    </div>
  );
}

function formatBytes(bytes: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const TRAINING_TYPE_LABELS: Record<TrainingType, string> = {
  pg: "Paraglider (PG)",
  ppg: "Powered Paragliding (PPG)",
  ppt: "Powered Trike/Chute (PPT/PPC)",
};

function isExpired(d: Date): boolean {
  return d.getTime() < Date.now();
}

/** Shown when a student's training puts an exam category in scope but no
 * exam has been loaded for it yet (e.g. PPT, still under construction). */
const PLACEHOLDER_EXAM_TITLES: Record<ExamCategory, string> = {
  pg: "Basic Licence Theory Test",
  ppg: "PPG Theory Knowledge Test",
  ppt: "PPT/PPC Theory Knowledge Test",
  rt: "DTO Restricted Radio",
};

/** Batch 114 (Riaan, 11 Dec 2026): each exam and its study notes sit together
 * in one subject block with a heading, so exams and notes no longer look alike. */
const SUBJECT_HEADINGS: Record<ExamCategory, { icon: string; title: string; band: string }> = {
  pg: { icon: "🪂", title: "Paragliding (PG) - Basic Licence", band: "bg-emerald-50 border-emerald-200 text-emerald-900" },
  ppg: { icon: "⚙️", title: "Powered flight (PPG / PPT / PPC)", band: "bg-red-50 border-red-200 text-red-900" },
  ppt: { icon: "⚙️", title: "Powered Trike/Chute (PPT/PPC)", band: "bg-amber-50 border-amber-200 text-amber-900" },
  rt: { icon: "📻", title: "Radio (DTO Restricted)", band: "bg-indigo-50 border-indigo-200 text-indigo-900" },
};

function SubjectBlock({
  icon,
  title,
  band,
  exams,
  notes,
}: {
  icon: string;
  title: string;
  band: string;
  exams: ReactNode;
  notes: ReactNode | null;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className={`flex items-center gap-2 border-b px-4 py-2.5 ${band}`}>
        <span aria-hidden className="text-lg">{icon}</span>
        <h3 className="text-sm font-bold">{title}</h3>
      </div>
      <div className="grid md:grid-cols-2 md:divide-x md:divide-slate-100">
        <div className="space-y-3 p-4">
          <div className="text-xs font-bold uppercase tracking-wide text-red-700">📝 Exam</div>
          {exams}
        </div>
        <div className="space-y-2 border-t border-slate-100 p-4 md:border-t-0">
          <div className="text-xs font-bold uppercase tracking-wide text-sky-700">📚 Study notes for this exam</div>
          {notes ?? <p className="text-sm text-slate-400">No study notes for this subject yet.</p>}
        </div>
      </div>
    </div>
  );
}

function ExamCard({ e }: { e: ExamSummary }) {
  const isPaper = e.source === "paper";
  const statusLabel =
    e.status === "not_started"
      ? "Not started"
      : e.status === "in_progress"
        ? `In progress — ${e.answeredCount} / ${e.totalQuestions} answered`
        : e.status === "submitted"
          ? isPaper
            ? "Paper exam submitted — awaiting review"
            : e.scorePercent !== null && e.passed !== null
              ? `Preliminary ${e.passed ? "PASS" : "FAIL"} (${e.scorePercent.toFixed(0)}%) — awaiting CFI sign-off`
              : "Submitted — awaiting verification"
          : e.passed
            ? isPaper
              ? "Verified — PASS (paper)"
              : `Verified — PASS (${e.scorePercent?.toFixed(0)}%)`
            : isPaper
              ? "Verified — FAIL (paper)"
              : `Verified — FAIL (${e.scorePercent?.toFixed(0)}%)`;
  const badgeColor =
    e.status === "verified"
      ? e.passed
        ? "bg-green-100 text-green-800"
        : "bg-red-100 text-red-800"
      : e.status === "submitted"
        ? "bg-amber-100 text-amber-800"
        : "bg-slate-100 text-slate-600";

  // Batch 114: a clear action so the exam reads as "something to do",
  // unlike the study notes beside it (which are things to read).
  const action = e.status === "not_started" ? "Start exam" : e.status === "in_progress" ? "Continue" : "View";

  return (
    <div className="overflow-hidden rounded-xl border border-l-4 border-slate-200 border-l-red-500 bg-white shadow-sm hover:border-red-300 hover:border-l-red-600">
      <Link href={`/student/exams/${e.examId}`} className="flex items-center justify-between gap-3 p-4">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-900">{e.title}</div>
          <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${badgeColor}`}>
            {statusLabel}
          </span>
        </div>
        {e.status !== "not_started" && e.status !== "submitted" && e.status !== "verified" && (
          <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-red-600"
              style={{
                width: `${e.totalQuestions ? (e.answeredCount / e.totalQuestions) * 100 : 0}%`,
              }}
            />
          </div>
        )}
        <span className="shrink-0 rounded-md bg-red-600 px-3 py-1.5 text-xs font-semibold text-white">{action} &rarr;</span>
      </Link>
      {e.category === "rt" && e.status === "verified" && e.passed && (
        <a
          href="/api/radio-certificate/me"
          className="block border-t border-slate-100 px-4 py-2 text-xs font-semibold text-green-700 hover:underline"
        >
          Download your radio certificate (PDF) →
        </a>
      )}
      {e.canSubmitPaper && (
        <Link
          href={`/student/exams/${e.examId}/paper`}
          className="block border-t border-slate-100 px-4 py-2 text-xs font-medium text-red-600 hover:underline"
        >
          {e.category === "rt"
            ? "Already hold a radio licence? Submit it →"
            : "Already wrote this on paper? Submit it →"}
        </Link>
      )}
    </div>
  );
}

function StudyNoteCard({ item }: { item: StudyMaterialSlot }) {
  return (
    <a
      href={item.filename ? `/api/study-material/${item.filename}` : item.linkUrl!}
      target={item.filename ? undefined : "_blank"}
      rel={item.filename ? undefined : "noreferrer"}
      className="flex items-center justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2.5 hover:border-sky-400 hover:bg-sky-100"
    >
      <div className="flex min-w-0 items-start gap-2">
        <span aria-hidden className="mt-0.5">{item.filename ? "📄" : "🔗"}</span>
        <div className="min-w-0">
          <div className="text-sm text-slate-800">{item.title}</div>
          {item.filename && <div className="text-xs text-slate-500">{formatBytes(item.fileSize)}</div>}
        </div>
      </div>
      <span className="shrink-0 text-xs font-semibold text-sky-700">
        {item.filename ? "Download ↓" : "Open link ↗"}
      </span>
    </a>
  );
}

export default async function StudentDashboard() {
  const { user } = await requireStudent();
  const [sections, logEntries, [profile], studyMaterialSlots] = await Promise.all([
    getStudentProgress(user.id),
    getLogbookEntries(user.id),
    db.select().from(studentProfiles).where(eq(studentProfiles.userId, user.id)).limit(1),
    getStudyMaterials(),
  ]);
  const studyMaterialItems = studyMaterialSlots.filter((s) => s.filename || s.linkUrl);
  const examSummaries = await getExamsForStudent(user.id, profile?.trainingType);
  const summary = summarizeLogbook(logEntries);
  const studentTrainingTypes = parseTrainingTypes(profile?.trainingType);
  // 19 Oct 2026: PG/PPG Intro training (Phase 1 only) -- exams and study
  // notes are shown but locked until Phase 2 is approved.
  const intro = isIntroCourse(profile?.courseLevel);

  // V24 item 74: one row per exam the student can see, in Riaan's order
  // (Basic Licence PG, PPG, DTO Radio, PPT), with the CFI's study note for
  // that exam's dashboard box beside it.
  const visibleCategories = visibleExamCategories(profile?.trainingType) ?? EXAM_CATEGORY_ORDER;
  const examRows = DASHBOARD_EXAM_ORDER.filter((cat) => visibleCategories.includes(cat)).map(
    (cat) => ({
      category: cat,
      exams: examSummaries.filter((e) => e.category === cat),
      notes: studyMaterialItems.filter((n) => n.dashboardExams.includes(cat)),
    })
  );
  const uncategorisedExams = examSummaries.filter((e) => !e.category);
  // Falls back to when the student profile was created until a CFI/Admin
  // sets the real initial sign-up date.
  const signUpDate = profile?.signUpDate ?? profile?.createdAt ?? null;

  const grantedEndorsements = profile
    ? await db
        .select()
        .from(studentEndorsements)
        .where(eq(studentEndorsements.studentProfileId, profile.id))
    : [];
  const groupedGrantedEndorsements = groupEndorsementItems(grantedEndorsements);

  const totalExercises = sections.filter((s) => !s.isShadow).reduce((n, s) => n + s.totalCount, 0);
  const signedOff = sections.filter((s) => !s.isShadow).reduce((n, s) => n + s.signedOffCount, 0);

  return (
    <div className="space-y-8">
      {!user.signatureFormsConsentAt && !user.signatureFormsConsentDeclinedAt && (
        <a href="/student/profile" className="block rounded-lg border-2 border-red-400 bg-red-50 p-4 text-sm font-semibold text-red-800 hover:bg-red-100">
          Action needed: answer the Yes / No question about using your saved signature on your SAHPA / CAA forms (Edit profile → Saved signature).
        </a>
      )}
      {/* V24 item 73 (1 Oct 2026): welcome line, then the training the
          student signed up for, then SACAA No / SAHPA No / SAHPA expiry /
          Apex No / Call Sign. The date on the right of the welcome line is
          now the initial sign-up date (the SAHPA expiry moved into the line
          below). Both dates are set by the CFI/Admin, not the student. */}
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
        <div className="flex items-start gap-3">
          <Avatar userId={user.id} filename={user.profilePictureFile} name={user.name} size={48} />
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              Welcome, {user.name.split(" ")[0]}
            </h1>
            {intro ? (
              <p className="text-sm text-slate-500">
                Training: <span className="font-medium text-slate-900">{INTRO_LABEL} (Phase 1)</span>
              </p>
            ) : studentTrainingTypes.length > 0 && (
              <p className="text-sm text-slate-500">
                Training:{" "}
                <span className="font-medium text-slate-900">
                  {studentTrainingTypes.map((t) => TRAINING_TYPE_LABELS[t]).join(" + ")}
                </span>
              </p>
            )}
            <p className="text-sm text-slate-500">
              {signedOff} of {totalExercises} exercises signed off
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Link
                href="/student/profile/view"
                className="inline-block rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                View profile
              </Link>
              <Link
                href="/student/profile"
                className="inline-block rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Edit profile
              </Link>
              <Link
                href="/student/portfolio/print"
                className="inline-block rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Printable copy
              </Link>
            </div>
          </div>
        </div>
        <div className="text-sm text-slate-500 sm:text-right">
          Initial student sign-up date:{" "}
          <span className="font-medium text-slate-900">{signUpDate ? signUpDate.toLocaleDateString() : "—"}</span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        <div>
          <div className="text-xs text-slate-500">SACAA No.</div>
          <div className="text-sm font-medium text-slate-900">{profile?.sacaaNumber ?? "—"}</div>
        </div>
        <div>
          <div className="text-xs text-slate-500">SAHPA No.</div>
          <div className="text-sm font-medium text-slate-900">{profile?.sahpaNumber ?? "—"}</div>
        </div>
        <div>
          <div className="text-xs text-slate-500">SAHPA expiry date</div>
          {profile?.sahpaExpiryDate ? (
            <div
              className={`text-sm font-medium ${
                isExpired(profile.sahpaExpiryDate) ? "text-red-600" : "text-slate-900"
              }`}
            >
              {profile.sahpaExpiryDate.toLocaleDateString()}
              {isExpired(profile.sahpaExpiryDate) ? " (expired)" : ""}
            </div>
          ) : (
            <div className="text-sm font-medium text-slate-900">—</div>
          )}
        </div>
        <div>
          <div className="text-xs text-slate-500">Apex No.</div>
          <div className="text-sm font-medium text-slate-900">{user.apexNumber ?? "—"}</div>
        </div>
        <div>
          <div className="text-xs text-slate-500">Call Sign</div>
          <div className="text-sm font-medium text-slate-900">{profile?.callSign ?? "—"}</div>
        </div>
      </div>

      {intro && (
        <Phase2SignupCard
          requestedAt={profile?.phase2RequestedAt ?? null}
          requestedTypes={profile?.phase2RequestedTypes ?? null}
          declinedAt={profile?.phase2DeclinedAt ?? null}
          declineReason={profile?.phase2DeclineReason ?? null}
        />
      )}

      <Link
        href="/student/logbook"
        className="flex items-center justify-center gap-2 rounded-xl bg-red-600 px-6 py-5 text-lg font-semibold text-white shadow-sm hover:bg-red-700"
      >
        + Log a flight
      </Link>

      {/* Batch 108: latest safety notice + all notices. */}
      <SafetyNoticeBanner />

      {(examRows.length > 0 || uncategorisedExams.length > 0) && (
        <section>
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Exams &amp; study notes</h2>
            <Link href="/student/study-notes" className="text-sm font-medium text-sky-700 hover:underline">
              All study notes &rarr;
            </Link>
          </div>
          <div className="space-y-4">
            {examRows.map((row) => {
              const h = SUBJECT_HEADINGS[row.category];
              return (
                <SubjectBlock
                  key={row.category}
                  icon={h.icon}
                  title={h.title}
                  band={h.band}
                  exams={
                    row.exams.length > 0 ? (
                      row.exams.map((e) =>
                        intro ? <LockedExamCard key={e.examId} title={e.title} /> : <ExamCard key={e.examId} e={e} />
                      )
                    ) : (
                      <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4">
                        <div className="text-sm font-medium text-slate-500">{PLACEHOLDER_EXAM_TITLES[row.category]}</div>
                        <span className="mt-1 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">
                          Under construction
                        </span>
                      </div>
                    )
                  }
                  notes={
                    row.notes.length > 0
                      ? row.notes.map((n) =>
                          intro ? (
                            <LockedStudyNoteCard key={n.id} title={n.title ?? n.originalName ?? "Study note"} />
                          ) : (
                            <StudyNoteCard key={n.id} item={n} />
                          )
                        )
                      : null
                  }
                />
              );
            })}
            {uncategorisedExams.length > 0 && (
              <SubjectBlock
                icon="📝"
                title="Other exams"
                band="bg-slate-50 border-slate-200 text-slate-800"
                exams={uncategorisedExams.map((e) =>
                  intro ? <LockedExamCard key={e.examId} title={e.title} /> : <ExamCard key={e.examId} e={e} />
                )}
                notes={null}
              />
            )}
          </div>
        </section>
      )}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Total flights</div>
          <div className="text-xl font-semibold text-slate-900">
            {summary.totalFlights}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Total flight time</div>
          <div className="text-xl font-semibold text-slate-900">
            {Math.round(summary.totalMinutes / 6) / 10} h
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">
            {studentTrainingTypes.length
              ? `${studentTrainingTypes.map((t) => t.toUpperCase()).join(" + ")} time`
              : "PG time"}
          </div>
          <div className="text-xl font-semibold text-slate-900">
            {Math.round(
              (studentTrainingTypes.length
                ? studentTrainingTypes.reduce(
                    (sum, t) => sum + (summary.minutesByType[t] ?? 0),
                    0
                  )
                : summary.minutesByType.pg) / 6
            ) / 10}{" "}
            h
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Launches</div>
          <div className="text-xl font-semibold text-slate-900">
            {summary.totalLaunches}
          </div>
        </div>
      </div>

      {groupedGrantedEndorsements.length > 0 && (
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">
            Endorsements
          </h2>
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            {groupedGrantedEndorsements.map(({ group, items }) => (
              <div key={group}>
                <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                  {group}
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {items.map((e) => (
                    <span
                      key={e.id}
                      className="rounded-full bg-green-100 px-2.5 py-1 text-xs font-medium text-green-800"
                      title={e.grantedAt ? `Granted ${e.grantedAt.toLocaleDateString()}` : undefined}
                    >
                      {e.label}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
            Progress by section
          </h2>
          <Link href="/student/exercises" className="text-sm text-red-600 hover:underline">
            View full folio →
          </Link>
        </div>
        {sections.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">
            No training sections for your training type yet -- your instructor is setting them up.
          </div>
        )}
        <div className="space-y-3">
          {sections.map((section, i) => {
            const isComplete =
              section.totalCount > 0 && section.signedOffCount === section.totalCount;
            const isStarted = section.signedOffCount > 0;
            const barColor = isComplete
              ? "bg-green-600"
              : isStarted
                ? "bg-red-600"
                : "bg-slate-300";
            const countColor = isComplete
              ? "text-green-700"
              : isStarted
                ? "text-red-700"
                : "text-slate-500";

            const newGroup = i === 0 || sections[i - 1].phase !== section.phase;
            return (
              <div key={section.id} className="space-y-3">
              {newGroup && (
                <h3 className="pt-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                  {SECTION_PHASE_LABELS[section.phase]}
                </h3>
              )}
              <div
                className={`rounded-xl border p-4 ${
                  section.isUnlocked
                    ? "border-slate-200 bg-white"
                    : "border-slate-200 bg-slate-50 opacity-60"
                }`}
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-medium text-slate-900">
                    <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-500">
                      {SECTION_TYPE_SHORT[section.trainingType as SectionTrainingType]}
                    </span>
                    {section.name}
                    {section.isShadow ? (
                      <span className="ml-2 text-xs font-normal text-slate-400">
                        (after Phase 2 sign-up)
                      </span>
                    ) : !section.isUnlocked && (
                      <span className="ml-2 text-xs font-normal text-slate-400">
                        (locked)
                      </span>
                    )}
                    {section.isUnlocked && isComplete && (
                      <span className="ml-2 text-xs font-normal text-green-600">
                        Complete
                      </span>
                    )}
                  </span>
                  <span className={`text-xs font-medium ${countColor}`}>
                    {section.signedOffCount} / {section.totalCount}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full ${barColor}`}
                    style={{
                      width: `${
                        section.totalCount
                          ? (section.signedOffCount / section.totalCount) * 100
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
