"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ensureAttempt } from "@/lib/actions/exams";

export default function StartExamGate({
  examId,
  timeLimitMinutes,
  retryCooldownDays,
  courseOptions = [],
}: {
  examId: string;
  timeLimitMinutes: number | null;
  retryCooldownDays: number | null;
  /** Batch 113: combined PPG/PPT/PPC exam -- the course to write. */
  courseOptions?: { value: string; label: string }[];
}) {
  const [course, setCourse] = useState<string>(courseOptions.length === 1 ? courseOptions[0].value : "");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function handleStart() {
    startTransition(async () => {
      await ensureAttempt(examId, course || undefined);
      router.refresh();
    });
  }

  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
      <p className="mb-2 font-semibold">Before you start:</p>
      {courseOptions.length > 0 && (
        <div className="mb-4">
          <p className="mb-1">
            This exam has a common part (Sections A and B) plus one section for your own course.
            Which course are you writing?
          </p>
          <div className="space-y-1">
            {courseOptions.map((o) => (
              <label key={o.value} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="course"
                  value={o.value}
                  checked={course === o.value}
                  onChange={() => setCourse(o.value)}
                />
                {o.label}
              </label>
            ))}
          </div>
        </div>
      )}
      <ul className="mb-4 list-disc space-y-1 pl-5">
        {timeLimitMinutes ? (<li>
          This exam is timed. The moment you click Start, a{" "}
          <span className="font-semibold">{timeLimitMinutes}-minute clock</span> begins and
          stays on screen for the rest of the exam.
        </li>) : null}
        {timeLimitMinutes ? (<li>
          If the clock runs out before you finish, the exam stops immediately -- whatever
          you&apos;ve answered is submitted, and anything left blank counts as incorrect.
        </li>) : null}
        {retryCooldownDays ? (
          <li>
            If you fail, you can only attempt it again after a{" "}
            <span className="font-semibold">{retryCooldownDays}-day wait</span>.
          </li>
        ) : null}
      </ul>
      <button
        type="button"
        disabled={isPending || (courseOptions.length > 0 && !course)}
        onClick={handleStart}
        className="rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
      >
        {isPending ? "Starting..." : timeLimitMinutes ? `Start Exam (${timeLimitMinutes} min)` : "Start Exam"}
      </button>
    </div>
  );
}
