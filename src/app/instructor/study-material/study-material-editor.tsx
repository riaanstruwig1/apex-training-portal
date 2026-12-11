"use client";

import { useActionState, useState, useTransition, useRef } from "react";
import {
  saveStudyMaterialSlot,
  deleteStudyMaterialSlot,
  type StudyMaterialSlot,
  type SaveSlotState,
} from "@/lib/actions/study-materials";
import { DASHBOARD_EXAM_CHOICES, examChoiceLabel } from "@/lib/study-note-boxes";

function formatBytes(bytes: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Mirrors lib/study-material-uploads.ts's MAX_BYTES -- checked client-side
// too so an over-size file is rejected immediately with a clear message
// instead of the form silently hanging on "Saving..." while the upload
// gets cut off in transit (which is what happened before next.config.ts's
// serverActions.bodySizeLimit was raised to actually cover this, 29 Sep
// 2026). Two checks of the same number, kept side by side on purpose.
const MAX_STUDY_MATERIAL_BYTES = 50 * 1024 * 1024;

function SlotForm({ slot, onDone }: { slot: StudyMaterialSlot; onDone: () => void }) {
  const [state, formAction, isPending] = useActionState<SaveSlotState, FormData>(
    saveStudyMaterialSlot,
    undefined
  );
  const [title, setTitle] = useState(slot.title ?? "");
  const [linkUrl, setLinkUrl] = useState(slot.linkUrl ?? "");
  const [clientError, setClientError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // A successful save closes the form back to the read-only view.
  if (state && "success" in state) {
    onDone();
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file && file.size > MAX_STUDY_MATERIAL_BYTES) {
      setClientError(
        `"${file.name}" is ${formatBytes(file.size)} -- max is 50MB. Choose a smaller file, or paste a link below instead.`
      );
      e.target.value = "";
    } else {
      setClientError(null);
      if (file) setLinkUrl("");
    }
  }

  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        if (clientError) e.preventDefault();
      }}
      className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
    >
      <input type="hidden" name="slot" value={slot.slot} />
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-500">Title</label>
        <input
          name="title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Airlaw Study Notes"
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
      </div>
      <div>
        <div className="mb-1 block text-xs font-medium text-slate-500">
          Show on the student dashboard next to (tick one or more)
        </div>
        <div className="space-y-1 rounded-md border border-slate-200 bg-slate-50 p-2">
          {DASHBOARD_EXAM_CHOICES.map((c) => (
            <label key={c.category} className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                name="dashboardExams"
                value={c.category}
                defaultChecked={slot.dashboardExams.includes(c.category)}
                className="h-4 w-4"
              />
              {c.label}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Nothing ticked = Study Notes page only. A note only shows to students who can see that
          exam. Every item is also on the students&apos; Study Notes page.
        </p>
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-500">
          {slot.filename ? "Replace file (leave blank to keep the current one)" : "File (max 50MB)"}
        </label>
        <input
          ref={fileInputRef}
          type="file"
          name="file"
          accept=".zip,.ppt,.pptx,.doc,.docx,.pdf"
          onChange={handleFileChange}
          className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
        />
        {slot.filename && (
          <p className="mt-1 text-xs text-slate-400">
            Currently: {slot.originalName} ({formatBytes(slot.fileSize)})
          </p>
        )}
      </div>
      <div className="flex items-center gap-3">
        <div className="h-px flex-1 bg-slate-200" />
        <span className="text-xs text-slate-400">or</span>
        <div className="h-px flex-1 bg-slate-200" />
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-500">
          Link instead (Google Drive, OneDrive, YouTube...) -- better for anything too big to
          upload, like a slide deck with video
        </label>
        <input
          name="linkUrl"
          value={linkUrl}
          onChange={(e) => {
            setLinkUrl(e.target.value);
            if (e.target.value && fileInputRef.current) {
              fileInputRef.current.value = "";
              setClientError(null);
            }
          }}
          placeholder="https://drive.google.com/..."
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
        {slot.linkUrl && !linkUrl && (
          <p className="mt-1 text-xs text-slate-400">Currently linked to: {slot.linkUrl}</p>
        )}
      </div>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={isPending || !!clientError}
          className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
        >
          {isPending ? "Saving..." : "Save"}
        </button>
        <button
          type="button"
          onClick={onDone}
          className="text-sm text-slate-500 hover:text-slate-700"
        >
          Cancel
        </button>
        {clientError && <span className="text-sm text-red-600">{clientError}</span>}
        {!clientError && state && "error" in state && (
          <span className="text-sm text-red-600">{state.error}</span>
        )}
      </div>
    </form>
  );
}

/** Batch 105 (Riaan, 24 Nov 2026): copy a link to this study note to paste in
 * a WhatsApp / email. It opens after the student logs in (/study/<slot>). */
function CopyLinkButton({ slot }: { slot: number }) {
  const [copied, setCopied] = useState<"" | "ok" | "fail">("");
  return (
    <button
      type="button"
      title="Copy a link to this study note -- students open it after logging in"
      onClick={async () => {
        const url = `${window.location.origin}/study/${slot}`;
        try {
          await navigator.clipboard.writeText(url);
          setCopied("ok");
        } catch {
          window.prompt("Copy this link:", url);
          setCopied("fail");
        }
        setTimeout(() => setCopied(""), 2500);
      }}
      className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
    >
      {copied === "ok" ? "✓ Link copied" : "🔗 Copy link"}
    </button>
  );
}

function SlotRow({ slot, canEdit }: { slot: StudyMaterialSlot; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  const [isDeleting, startDeleteTransition] = useTransition();

  function handleClear() {
    if (!confirm(`Clear "${slot.title}"? Students will no longer see this download.`)) return;
    startDeleteTransition(async () => {
      await deleteStudyMaterialSlot(slot.slot);
    });
  }

  if (editing) {
    return <SlotForm slot={slot} onDone={() => setEditing(false)} />;
  }

  if (!slot.filename && !slot.linkUrl) {
    if (!canEdit) return null;
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="flex w-full items-center justify-between rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500 hover:border-red-400 hover:text-red-600"
      >
        <span>Slot {slot.slot} &mdash; empty</span>
        <span>+ Add item</span>
      </button>
    );
  }

  return (
    <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4">
      <div>
        <div className="text-sm font-medium text-slate-900">
          {slot.title}
          {slot.dashboardExams.map((c) => (
            <span key={c} className="ml-2 rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-700">
              Next to {examChoiceLabel(c)}
            </span>
          ))}
          {slot.dashboardExams.length === 0 && (
            <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">
              Study Notes page only
            </span>
          )}
        </div>
        <div className="text-xs text-slate-500">
          {slot.filename
            ? `${slot.originalName} (${formatBytes(slot.fileSize)})`
            : `Link: ${slot.linkUrl}`}
          {slot.uploadedAt && ` · ${slot.filename ? "uploaded" : "set"} ${slot.uploadedAt.toLocaleDateString()}`}
        </div>
      </div>
      <div className="flex items-center gap-3">
        <CopyLinkButton slot={slot.slot} />
        <a
          href={slot.filename ? `/api/study-material/${slot.filename}` : slot.linkUrl!}
          target={slot.filename ? undefined : "_blank"}
          rel={slot.filename ? undefined : "noreferrer"}
          className="text-sm text-slate-500 hover:text-slate-700"
        >
          {slot.filename ? "Download" : "Open link"}
        </a>
        {canEdit && (
          <>
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="text-sm text-red-600 hover:text-red-700"
            >
              Edit
            </button>
            <button
              type="button"
              disabled={isDeleting}
              onClick={handleClear}
              className="text-sm text-slate-400 hover:text-red-600 disabled:opacity-60"
            >
              {isDeleting ? "Clearing..." : "Clear"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export default function StudyMaterialEditor({ slots, canEdit = true }: { slots: StudyMaterialSlot[]; canEdit?: boolean }) {
  return (
    <div className="space-y-3">
      {slots.map((slot) => (
        <SlotRow key={slot.slot} slot={slot} canEdit={canEdit} />
      ))}
    </div>
  );
}
