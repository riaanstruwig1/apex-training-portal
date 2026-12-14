import { sql } from "drizzle-orm";
import {
  sqliteTable,
  text,
  integer,
  real,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";

// ---------------------------------------------------------------------------
// Users & roles
// ---------------------------------------------------------------------------

export const users = sqliteTable("users", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash"), // null until an invited student/instructor sets a password
  // Set when someone uses the "Forgot your password?" link on the login
  // page (V22 rollout item 11, 23 Sep 2026). Originally the ONLY path here
  // (this app had no outbound email provider yet), so it just flagged the
  // account for CFI/Admin attention on a dedicated queue page, same spirit
  // as the verification queue -- they'd call/message the person and reset
  // it via the existing admin-reset-password flow below. Now that Resend's
  // sending domain is verified ("V23" item 5, 25 Sep 2026), this is the
  // FALLBACK: requestPasswordReset only sets this when the reset email
  // itself couldn't be sent (not configured, or Resend failed), so the
  // person isn't just stuck. Cleared (set back to null) once a CFI/Admin
  // has dealt with the request, whether by resetting or dismissing it.
  passwordResetRequestedAt: integer("password_reset_requested_at", {
    mode: "timestamp",
  }),
  // "V23" item 5 (25 Sep 2026): a real, emailed self-service reset link --
  // now that Resend's sending domain is verified in production (confirmed
  // by Riaan), src/lib/email.ts's sendEmail() actually reaches people, so
  // this no longer has to be the CFI/Admin-mediated-only flow above.
  // passwordResetToken is a single-use, random, unguessable token; null
  // once unused/expired/consumed. Deliberately NOT unique-indexed the same
  // way email is -- a null column with a unique index would collide across
  // every account that has never requested a reset, and SQLite treats every
  // NULL as unique for that anyway, so it works, but the safer/simpler
  // choice here is just to look it up directly (a random 32-byte token has
  // no realistic collision risk) rather than relying on the DB to enforce
  // it. passwordResetRequestedAt (above) and the CFI/Admin queue it drives
  // are KEPT, not replaced -- this is a fallback for whenever the email
  // doesn't get through (or arrives late), not removed just because the
  // happy path is now automated.
  passwordResetToken: text("password_reset_token"),
  passwordResetTokenExpiresAt: integer("password_reset_token_expires_at", {
    mode: "timestamp",
  }),
  name: text("name").notNull(),
  // "cfi" = Chief Flight Instructor / admin: full access, incl. managing
  // students and other instructors, the syllabus, and settings.
  // "instructor" = a regular instructor created by the CFI: can sign off
  // exercises and countersign logbook entries, nothing administrative.
  // "admin" = Office Manager: reviews/approves new sign-ups, no
  // instructional authority.
  // "pilot" = a licensed pilot / club member with no student folio.
  // A cfi/instructor account MAY also carry a pilotProfiles row (an
  // instructor is a pilot too) -- role stays "cfi"/"instructor" in that
  // case, it just gets a linked pilot profile alongside it.
  role: text("role", {
    enum: ["cfi", "instructor", "student", "pilot", "admin"],
  }).notNull(),
  // Invite token for an instructor account created by the CFI (mirrors
  // studentProfiles.inviteToken below, but instructors have no profile row
  // to hang it off of, so it lives here instead).
  inviteToken: text("invite_token").unique(),
  inviteTokenExpiresAt: integer("invite_token_expires_at", {
    mode: "timestamp",
  }),
  // Governs public self-sign-up (Student or Pilot). Accounts created
  // directly by the CFI (existing student-invite / instructor-invite flow)
  // are "active" from the start and never touch this gate.
  accountStatus: text("account_status", {
    enum: ["pending_verification", "active", "rejected", "suspended"],
  })
    .notNull()
    .default("active"),
  rejectionReason: text("rejection_reason"),

  // ---- Shared applicant/personal details, captured at public sign-up ----
  // (nullable -- existing CFI-created accounts predate this and don't have
  // them; the sign-up form is the only writer for new rows.)
  apexNumber: text("apex_number").unique(), // system-generated, e.g. "APEX-000123"
  title: text("title"),
  initials: text("initials"),
  nickname: text("nickname"),
  idPassportNumber: text("id_passport_number"),
  idPassportFile: text("id_passport_file"), // filename under data/uploads/<userId>/
  profilePictureFile: text("profile_picture_file"),
  dob: integer("dob", { mode: "timestamp" }),
  sex: text("sex"),
  phone: text("phone"),
  altPhone: text("alt_phone"),
  nokName: text("nok_name"),
  nokContactNo: text("nok_contact_no"),
  postalAddress: text("postal_address"),
  homeAddress: text("home_address"),
  clubName: text("club_name"),
  // Medical details -- added 20 Sep 2026 (Notes4 item 19: the profile-edit
  // form needs to capture these, not just contact/next-of-kin details).
  // Shared across every role on the same "one profile" reasoning as
  // nokName/nokContactNo above -- a student, pilot or instructor can all be
  // flying, so all can usefully record this.
  medicalAid: text("medical_aid"),
  medicalAidNo: text("medical_aid_no"),
  bloodGroup: text("blood_group"),
  allergies: text("allergies"),
  flightMedicalCertFile: text("flight_medical_cert_file"), // filename under data/uploads/<userId>/
  // Online self-declaration of the SAHPA Appendix R62.22 "Pilot's
  // Declaration of Medical Fitness" -- an alternative to uploading a signed
  // copy of the form via flightMedicalCertFile above. Same simple e-sign
  // pattern as consent/indemnity below (typed full name + timestamp).
  // Deliberately only ever offered/written for someone under 60 with a
  // known DOB -- see medicalDeclarationEligible() in src/lib/medical.ts --
  // because the real form requires a separate Medical Practitioner's
  // Declaration, signed by a GP, for anyone 60 or over (or with a flagged
  // medical condition); that half can't be satisfied online, so that case
  // is routed to download-sign-upload (flightMedicalCertFile) instead.
  medicalDeclarationSignedAt: integer("medical_declaration_signed_at", { mode: "timestamp" }),
  medicalDeclarationSignedName: text("medical_declaration_signed_name"),
  // When the declaration above stops counting -- V22 rollout item 9 (23 Sep
  // 2026), always 12 months from medicalDeclarationSignedAt, set at sign
  // time (see signOwnMedicalDeclaration). Null until first signed. Read-only
  // derived data, kept as a real column (rather than computed on the fly)
  // so it's a plain indexable date wherever it's displayed.
  medicalDeclarationExpiresAt: integer("medical_declaration_expires_at", { mode: "timestamp" }),
  // Consent (CA 183-540) and Indemnity/Release -- required on every
  // application. Simple e-sign for now (typed full name + timestamp counts
  // as signature); populating the actual SACAA/SAHPA PDF is a later stage.
  consentSigned: integer("consent_signed", { mode: "boolean" })
    .notNull()
    .default(false),
  consentSignedAt: integer("consent_signed_at", { mode: "timestamp" }),
  consentSignedName: text("consent_signed_name"),
  indemnitySigned: integer("indemnity_signed", { mode: "boolean" })
    .notNull()
    .default(false),
  indemnitySignedAt: integer("indemnity_signed_at", { mode: "timestamp" }),
  indemnitySignedName: text("indemnity_signed_name"),

  // Saved signature image -- filename under data/uploads/<userId>/, same
  // pattern as profilePictureFile. Self-service only: a person uploads
  // their OWN signature once, and it is only ever offered back to that
  // same account when THEY are signing something under their own login.
  // No admin/CFI capability to view, select, or apply it on someone
  // else's behalf -- it is never rendered to any other user or role, and
  // never exposed via the shared /api/uploads/<userId>/<filename> route
  // (that route is for other file kinds; signatures get their own
  // access-checked route -- see src/app/api/signature/[userId]/route.ts).
  // Kept out of every admin/CFI profile view and editor for the same
  // reason. Vault-like guarantee, not just "hidden in the UI."
  signatureFile: text("signature_file"),
  // Batch 90 (3 Nov 2026): name typed under a signature drawn on the signature pad.
  signatureName: text("signature_name"),
  // 14 Oct 2026 (student sign-off + SAHPA/CAA form pack, batch 61): the
  // vault promise above is kept -- nobody can view, download or apply this
  // signature on someone else's behalf. The ONE way it reaches a form is the
  // owner's own standing consent, ticked under their own login: "place my
  // saved signature on my SAHPA/CAA application forms when my instructor
  // signs me off". Null = no consent given, so the signature is never used
  // on a form pack. Clearing it withdraws the consent (future packs only).
  signatureFormsConsentAt: integer("signature_forms_consent_at", { mode: "timestamp" }),
  // Set when the person answered NO. Both null = not answered yet (batch 65: the
  // question is compulsory on the profile, so it can't be skipped).
  signatureFormsConsentDeclinedAt: integer("signature_forms_consent_declined_at", { mode: "timestamp" }),

  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

// Extra fields specific to a student pilot. One row per student user.
export const studentProfiles = sqliteTable("student_profiles", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  phone: text("phone"),
  // What the student signed up to train toward -- gates which exam
  // categories they (and their instructor) see for them. Null means not
  // yet declared, e.g. an older account from before this field existed --
  // treated as "show everything" rather than hiding exams unexpectedly.
  // A student can be enrolled in more than one course at once (e.g. PG
  // *and* PPG), so this stores a comma-separated list of TrainingType
  // values (same convention as exams.mustPassSections below) -- a plain
  // "pg" is still a perfectly valid single-course value. Always go through
  // parseTrainingTypes()/formatTrainingTypes() in lib/exams.ts rather than
  // reading/writing this column directly, so every call site agrees on the
  // format.
  trainingType: text("training_type"),
  callSign: text("call_sign"), // radio call sign, e.g. "PPG-DYB"
  licenseNumber: text("license_number"),
  startDate: integer("start_date", { mode: "timestamp" }), // date the student started training
  // The date the student actually joined/enrolled, as CFI/Admin knows it --
  // distinct from `createdAt` below (when the app *account* was created,
  // which for many students is much later than when they really signed up,
  // e.g. accounts created in bulk when this portal launched). Null means
  // nobody has set it yet; every screen that shows a "signed up" date should
  // prefer this over createdAt once set. 29 Sep 2026, Riaan: "some studnets
  // have signed up a year ago" but the app only showed the account's
  // creation date.
  signUpDate: integer("sign_up_date", { mode: "timestamp" }),
  // Two distinct regulator numbers -- added 20 Sep 2026. Before this there
  // was only `sahpaNumber`, but every screen labelled it "SACAA No.", which
  // was simply wrong: SACAA and SAHPA are two different bodies with two
  // different numbers. sahpaNumber now genuinely means the SAHPA
  // membership/SPL number it was always documented as; sacaaNumber is new.
  sacaaNumber: text("sacaa_number"),
  sahpaNumber: text("sahpa_number"), // SAHPA membership / student pilot license (SPL) number
  sahpaExpiryDate: integer("sahpa_expiry_date", { mode: "timestamp" }), // SAHPA membership expiry
  dtoNumber: text("dto_number").default("SACAA-0012DTO"),
  shopifyCustomerId: text("shopify_customer_id").unique(),
  // Proof of Payment (POP) for training fees -- chat request, 16 Sep 2026.
  // A student uploads their own POP for safekeeping; until they have, the
  // app shows a "contact the office" note (no bank details stored in-app,
  // per Riaan) plus a one-click "request an invoice" that just flags the
  // office -- no document is generated, no Shopify integration (that's
  // still pending per the "Add a student" form's own note above).
  popFile: text("pop_file"),
  popUploadedAt: integer("pop_uploaded_at", { mode: "timestamp" }),
  invoiceRequestedAt: integer("invoice_requested_at", { mode: "timestamp" }),
  // Batch 92 (Riaan, 9 Nov 2026): payment option chosen at sign-up (see
  // lib/payment-options.ts) and who the invoice goes to.
  paymentOption: text("payment_option"),
  invoiceTo: text("invoice_to"), // "self" | "company"
  invoiceCompanyName: text("invoice_company_name"),
  invoiceCompanyVat: text("invoice_company_vat"),
  invoiceCompanyAddress: text("invoice_company_address"),
  // Batch 95 (Riaan, 9 Nov 2026): ticked "I'd like to discuss payment first -
  // please contact me" at sign-up, so he could submit without a POP.
  paymentDiscussFirst: integer("payment_discuss_first", { mode: "boolean" }).notNull().default(false),
  // Batch 97 (Riaan, 24 Nov 2026): the instructor the student picked at sign-up.
  chosenInstructorId: text("chosen_instructor_id").references(() => users.id, { onDelete: "set null" }),
  // 19 Oct 2026 (Riaan): "PG/PPG Intro training" -- a student who signs up
  // for Phase 1 only. "intro": Phase 1 folio + logbook only; Phase 2 and
  // theory sections, study notes and exams are shown but locked, until the
  // student asks to "Sign up for Phase 2" and a CFI approves -- then
  // "full", i.e. a normal student (see lib/intro-course.ts). Existing
  // students are "full".
  courseLevel: text("course_level", { enum: ["intro", "full"] })
    .notNull()
    .default("full"),
  // The student's "Sign up for Phase 2" request: when, and the course(s)
  // they picked (comma-separated pg/ppg/ppt, like trainingType). Cleared
  // when a CFI approves or declines it.
  phase2RequestedAt: integer("phase2_requested_at", { mode: "timestamp" }),
  phase2RequestedTypes: text("phase2_requested_types"),
  phase2ApprovedAt: integer("phase2_approved_at", { mode: "timestamp" }),
  phase2ApprovedByUserId: text("phase2_approved_by_user_id").references(() => users.id),
  phase2DeclinedAt: integer("phase2_declined_at", { mode: "timestamp" }),
  phase2DeclineReason: text("phase2_decline_reason"),
  status: text("status", {
    enum: ["invited", "active", "suspended", "archived"],
  })
    .notNull()
    .default("invited"),
  inviteToken: text("invite_token").unique(),
  inviteTokenExpiresAt: integer("invite_token_expires_at", {
    mode: "timestamp",
  }),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

// A site/skill endorsement granted to a STUDENT (not a licensed pilot) as
// they progress through training -- added 22 Sep 2026 (item 3 of Riaan's
// "big problem" request). Deliberately much simpler than pilotEndorsements
// below: a student doesn't self-declare/apply first, the CFI just grants it
// directly (Riaan: "CFI must have the option to do student endorsments as he
// continues"), so there's no declared/verified/declined split to track --
// a row existing IS the grant. See STUDENT_ENDORSEMENT_OPTIONS in
// lib/pilot-endorsements.ts for the (much shorter, non-tiered-only) key
// list -- students don't get the Basic/Intermediate/Sport/Tandem licensing
// ladder or Instructor/Display ratings, those are pilot-only per Riaan.
export const studentEndorsements = sqliteTable(
  "student_endorsements",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    studentProfileId: text("student_profile_id")
      .notNull()
      .references(() => studentProfiles.id, { onDelete: "cascade" }),
    key: text("key").notNull(), // see STUDENT_ENDORSEMENT_OPTIONS in lib/pilot-endorsements.ts
    grantedAt: integer("granted_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    grantedByUserId: text("granted_by_user_id").references(() => users.id),
  },
  (table) => [
    uniqueIndex("student_endorsement_unique").on(
      table.studentProfileId,
      table.key
    ),
  ]
);

// ---------------------------------------------------------------------------
// Syllabus: sections group exercises into a gated progression.
// Instructors can reorder/rename these from the admin UI -- the seed data
// below is a proposed grouping of DTO Manual Appendix A, not gospel.
// ---------------------------------------------------------------------------

export const sections = sqliteTable("sections", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  description: text("description"),
  order: integer("order").notNull(),
  // V24 item 75 (1 Oct 2026): which training this section belongs to and
  // which phase -- drives what each student sees and the display order
  // (see lib/syllabus-tags.ts). "all" = applies to every student.
  trainingType: text("training_type", { enum: ["pg", "ppg", "ppt", "all"] })
    .notNull()
    .default("all"),
  phase: text("phase", { enum: ["p1", "p2", "p3", "cv", "pt"] }).notNull().default("p1"),
});

export const exercises = sqliteTable(
  "exercises",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    sectionId: text("section_id")
      .notNull()
      .references(() => sections.id, { onDelete: "cascade" }),
    code: text("code").notNull(), // e.g. "1", "1E", "10A", "12/13E"
    title: text("title").notNull(),
    description: text("description"),
    order: integer("order").notNull(),
  },
  (table) => [uniqueIndex("exercises_code_unique").on(table.code)]
);

// One row per (student, exercise): tracks sign-off status.
export const studentExerciseProgress = sqliteTable(
  "student_exercise_progress",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    studentId: text("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    exerciseId: text("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "cascade" }),
    status: text("status", {
      enum: ["not_started", "in_progress", "signed_off"],
    })
      .notNull()
      .default("not_started"),
    notes: text("notes"),
    signedOffByUserId: text("signed_off_by_user_id").references(
      () => users.id
    ),
    signedOffAt: integer("signed_off_at", { mode: "timestamp" }),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    uniqueIndex("student_exercise_unique").on(
      table.studentId,
      table.exerciseId
    ),
  ]
);

// ---------------------------------------------------------------------------
// Flight logbook
// ---------------------------------------------------------------------------

export const flightLogEntries = sqliteTable("flight_log_entries", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  studentId: text("student_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  date: integer("date", { mode: "timestamp" }).notNull(),
  site: text("site").notNull(),
  aircraftType: text("aircraft_type").notNull(), // e.g. "PPG - Cumulus Frame / Ozone Motoprime"
  // Which equipment type the flight was on -- matches the training-type
  // vocabulary used everywhere else (PG/PPG/PPT). Replaced the old solo/dual
  // distinction (solo_ppg/solo_trike/dual_trike) as of v16, per Riaan's
  // request -- equipment type is what he actually wants tracked here.
  flightType: text("flight_type", {
    // "winching" added 16 Sep 2026 per Riaan's request -- a launch method
    // students log distinctly from PG/PPG/PPT equipment type, same "no
    // migration needed" story as the rest of this column (plain TEXT, no
    // CHECK constraint -- see the 0004 migration's own note).
    enum: ["pg", "ppg", "ppt", "winching"],
  }).notNull(),
  // Wing and motor logged separately (15 Oct 2026, Riaan); aircraftType above
  // still holds the combined "Wing / Motor" text for the pack, CSV import etc.
  wing: text("wing"),
  motor: text("motor"),
  // Wind at the time of the flight: compass point + speed band (km/h).
  windDirection: text("wind_direction"),
  windSpeed: text("wind_speed"),
  durationMinutes: integer("duration_minutes").notNull(),
  launches: integer("launches").notNull().default(1),
  exerciseCodesCovered: text("exercise_codes_covered"), // comma-separated codes
  notes: text("notes"),
  // Which instructor/CFI the student says flew this flight with them --
  // student-picked from a dropdown at logging time (Notes4 item 3). This is
  // distinct from verifiedByUserId below: that's whoever actually clicked
  // "Verify" (any instructor/CFI can), this is who was on the flight. Any
  // instructor/CFI can still countersign, but the named instructor and any
  // CFI are the ones expected to.
  instructorUserId: text("instructor_user_id").references(() => users.id),
  verified: integer("verified", { mode: "boolean" })
    .notNull()
    .default(false),
  verifiedByUserId: text("verified_by_user_id").references(() => users.id),
  verifiedAt: integer("verified_at", { mode: "timestamp" }),
  instructorComment: text("instructor_comment"), // instructor's note added at verification time
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

// ---------------------------------------------------------------------------
// Pilot Portal: licensed pilots (and club members). A pilotProfiles row can
// belong to a "pilot" user, or to a "cfi"/"instructor" user who is also a
// pilot -- either way it's one row per userId.
// ---------------------------------------------------------------------------

export const pilotProfiles = sqliteTable("pilot_profiles", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  // Self-declared at sign-up, verified by CFI/Admin like everything else
  // here. Only ever set for a genuine "pilot" role account -- a student
  // never has one (it's allocated on completion of their licence, which is
  // a later stage of this system, not sign-up).
  callSign: text("call_sign"),
  sacaaNumber: text("sacaa_number"),
  sahpaNumber: text("sahpa_number"),
  sahpaExpiryDate: integer("sahpa_expiry_date", { mode: "timestamp" }),
  caaLicenceFile: text("caa_licence_file"), // filename under data/uploads/<userId>/
  // The pilot's own flying licence (CAA/SACAA) expiry -- distinct from
  // sahpaExpiryDate above, which is SAHPA *membership*, not the licence
  // itself. V22 rollout items 6/7 (23 Sep 2026): entered by the pilot at
  // sign-up (self-declared, sourced from their current licence, same
  // pattern as every other pilot-only field here), editable later by
  // CFI/Admin once a renewed licence is reviewed. Once this date passes,
  // PilotLayout hard-locks the account (LicenceExpiredGate, mirroring the
  // existing Consent/Indemnity gate) until a CFI/Admin pushes it forward
  // again. Null means never declared -- no gate applies in that case
  // (nothing to compare against), same "don't invent a lock nobody asked
  // for" reasoning as everywhere else optional dates are treated.
  caaLicenceExpiryDate: integer("caa_licence_expiry_date", { mode: "timestamp" }),
  // Historical baseline for a pilot transferring from a paper logbook --
  // V22 rollout items 6/7. Added to this app's own logged flightLogEntries
  // totals (see lib/logbook.ts's summarizeLogbook) to show a true
  // cumulative "total flights"/"total hours", not just what's been logged
  // here. Self-declared like the rest of this table; startingFlightHours
  // is a plain decimal figure (not minutes) since a historical total is
  // rarely known to the exact minute.
  startingFlightCount: integer("starting_flight_count").notNull().default(0),
  startingFlightHours: real("starting_flight_hours").notNull().default(0),
  // "V23" item 3 (25 Sep 2026): the date the pilot's CAA licence was FIRST
  // ever issued -- not the date it was uploaded here, and not the renewal/
  // expiry date above. Self-declared at sign-up from the pilot's existing
  // licence (critical for an existing pilot with years of hours carrying
  // over into this system unchanged), editable later by CFI/Admin once
  // they've actually looked at the uploaded licence and confirmed the real
  // date. Null just means "not entered yet" -- nothing else depends on it
  // being set (unlike caaLicenceExpiryDate, this never gates anything).
  licenceFirstIssuedAt: integer("licence_first_issued_at", { mode: "timestamp" }),
  // Set by submitRenewedLicence (src/lib/actions/licence-renewal.ts) the
  // moment a pilot re-uploads their licence after LicenceExpiredGate locks
  // them out -- this is what actually surfaces the submission to a CFI/
  // Admin. Before this existed, a resubmission just quietly overwrote
  // caaLicenceFile with nothing anywhere flagging that review was needed
  // (Riaan, 28 Sep 2026: "i submit a file... but then there is nothing to
  // review or verification queue" -- confirmed MAJOR). Cleared by
  // adminUpdateProfile the moment a CFI/Admin saves a caaLicenceExpiryDate
  // for this pilot, since doing that is the review action itself.
  caaLicenceRenewalSubmittedAt: integer("caa_licence_renewal_submitted_at", { mode: "timestamp" }),
  // 14 Oct 2026 (batch 61): set when a student is signed off and moved over
  // to Pilot -- "Pending upload of licence from CAA". While set, the pilot
  // portfolio shows the pending banner and the Pilots list shows "Awaiting
  // CAA licence". Cleared the moment a CAA licence is uploaded (which also
  // raises caaLicenceRenewalSubmittedAt so CFI/Admin review it and enter the
  // expiry + first-issued dates, exactly like a renewal).
  awaitingCaaLicenceSince: integer("awaiting_caa_licence_since", { mode: "timestamp" }),
  status: text("status", {
    enum: ["pending_verification", "active", "suspended", "archived"],
  })
    .notNull()
    .default("pending_verification"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

// One row per licence/endorsement/instructor-rating a pilot has declared
// (checkbox list at sign-up, e.g. "sport_endorsement", "pg_instructor_a").
// Nothing here is shown on the pilot's dashboard until `verified` -- see
// SOW Section 3.7/3.8.
export const pilotEndorsements = sqliteTable(
  "pilot_endorsements",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    pilotProfileId: text("pilot_profile_id")
      .notNull()
      .references(() => pilotProfiles.id, { onDelete: "cascade" }),
    key: text("key").notNull(), // see ENDORSEMENT_OPTIONS in lib/pilot-endorsements.ts
    // When this was first declared/applied for -- at sign-up, or later via
    // the pilot's own "Apply" button on their dashboard (v17). Existing
    // pre-v17 rows get "now" as a stand-in via the column default, since
    // their real declare date wasn't recorded.
    declaredAt: integer("declared_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    verified: integer("verified", { mode: "boolean" })
      .notNull()
      .default(false),
    verifiedAt: integer("verified_at", { mode: "timestamp" }),
    verifiedByUserId: text("verified_by_user_id").references(() => users.id),
    // Decline-with-comment (added v18, Notes3 item 7) -- a CFI/Admin can
    // decline a single declared item with a reason, instead of the only
    // previous option (verify it, or leave it sitting unverified forever).
    // Declining and verifying are mutually exclusive: declineEndorsement
    // always clears verified/verifiedAt/verifiedByUserId, and
    // setEndorsementVerified (verifying) always clears these decline
    // fields back out -- whichever action ran most recently wins. Applying
    // again for a previously-declined item (applyForEndorsement) also
    // clears these fields, so a pilot can retry after fixing whatever the
    // comment flagged.
    declined: integer("declined", { mode: "boolean" }).notNull().default(false),
    declineReason: text("decline_reason"),
    declinedAt: integer("declined_at", { mode: "timestamp" }),
    declinedByUserId: text("declined_by_user_id").references(() => users.id),
  },
  (table) => [
    uniqueIndex("pilot_endorsement_unique").on(
      table.pilotProfileId,
      table.key
    ),
  ]
);

// ---------------------------------------------------------------------------
// Site-wide settings: a single row (id "singleton"), edited by the
// instructor and applied to every student -- e.g. the standard radio call
// script every student is taught. Not per-student; add a proper key/value
// shape here later if more settings like this show up.
// ---------------------------------------------------------------------------

export const siteSettings = sqliteTable("site_settings", {
  id: text("id").primaryKey(), // always "singleton"
  radioCallScript: text("radio_call_script"),
  // Student-portal notification bar (28 Sep 2026, Riaan: "One line big
  // ORANGE... type a note and add a button... doc, or hyperlink... option
  // to hide or show"). noticeFile and noticeLinkUrl are mutually exclusive
  // -- the button links to whichever was set most recently; see
  // updateStudentNotice in lib/actions/settings.ts.
  noticeMessage: text("notice_message"),
  noticeButtonLabel: text("notice_button_label"),
  noticeLinkUrl: text("notice_link_url"),
  noticeFile: text("notice_file"), // filename under data/uploads/forms-procedures/
  noticeFileOriginalName: text("notice_file_original_name"),
  noticeVisible: integer("notice_visible", { mode: "boolean" }).notNull().default(false),
  // Birthday WhatsApp (20 Oct 2026, batch 78, Riaan: "Whatsapp that goes out
  // to Henna, 0725614474 ... birthdays, day before and on the day at 8am of
  // all pilots and students"). Recipient(s) comma-separated; lastSentOn is
  // the SA date (YYYY-MM-DD) of the last daily run so it only sends once a
  // day. See lib/birthdays.ts.
  birthdayWhatsappTo: text("birthday_whatsapp_to").default("0725614474"),
  birthdayWhatsappEnabled: integer("birthday_whatsapp_enabled", { mode: "boolean" })
    .notNull()
    .default(true),
  birthdayLastSentOn: text("birthday_last_sent_on"),
  // Batch 82 (Riaan, 22 Oct 2026): birthday wish posted in the Team Apex
  // WhatsApp group ON THE DAY, at a random time between 08:00 and 10:00,
  // one of several wishes. groupChatId is the Green-API group id (...@g.us);
  // templates is a JSON array of strings with {name} (null = defaults);
  // groupSent is "YYYY-MM-DD|userId,userId" for today's sends.
  birthdayGroupChatId: text("birthday_group_chat_id"),
  birthdayGroupName: text("birthday_group_name"),
  birthdayGroupEnabled: integer("birthday_group_enabled", { mode: "boolean" }).notNull().default(false),
  birthdayGroupTemplates: text("birthday_group_templates"),
  birthdayGroupSent: text("birthday_group_sent"),
  // Batch 92: WhatsApp to the accounts person (Henna) when a CFI/Admin
  // verifies a new student -- "load him on both accounting systems" + details.
  accountsWhatsappTo: text("accounts_whatsapp_to").default("0725614474"),
  // Batch 108 (Riaan, 27 Nov 2026): the Safety Officer (staff member) who may
  // send safety notices, together with the CFI.
  safetyOfficerUserId: text("safety_officer_user_id"),
  // Batch 111 (Riaan, 27 Nov 2026): the Quality (QA) person -- a separate
  // function from the Safety Officer. Does the audits; signs off quality findings.
  qualityPersonUserId: text("quality_person_user_id"),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

// ---------------------------------------------------------------------------
// Exams: a bank of multiple-choice theory tests. Content (sections,
// questions, options, marks, images) is loaded by db:seed from a JSON
// export of the official paper exam -- not editable from the UI yet.
// ---------------------------------------------------------------------------

export const exams = sqliteTable("exams", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  slug: text("slug").notNull().unique(), // e.g. "pg-basic-licence-theory"
  title: text("title").notNull(),
  subtitle: text("subtitle"),
  // Which of the roster's four headline exam badges this counts toward
  // (PG Exam / PPG Exam / PPT Exam / SAHPA RT exam). Null for anything that
  // doesn't map to one of those. No PPT-category exam has content loaded
  // yet -- same situation PPG was in before -- but the slot exists so one
  // can be added later without another migration.
  category: text("category", { enum: ["pg", "ppg", "ppt", "rt"] }),
  passPercent: integer("pass_percent").notNull().default(85),
  // Section code(s) that must be passed in full regardless of overall score
  // (e.g. "E" for Airlaw on the PG Basic Licence Theory Test), comma-separated.
  mustPassSections: text("must_pass_sections"),
  // Null = no clock (PG). Set (e.g. 60 for the RT exam) = a hard countdown
  // shown on screen; time running out auto-submits whatever's answered.
  timeLimitMinutes: integer("time_limit_minutes"),
  // Null = unlimited retries any time (PG). Set (e.g. 7 for the RT exam) =
  // a fail starts a cooldown before the student can start another attempt.
  retryCooldownDays: integer("retry_cooldown_days"),
  order: integer("order").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export const examSections = sqliteTable("exam_sections", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  examId: text("exam_id")
    .notNull()
    .references(() => exams.id, { onDelete: "cascade" }),
  code: text("code").notNull(), // "A".."F"
  name: text("name").notNull(),
  order: integer("order").notNull(),
  totalMarks: real("total_marks").notNull(),
  // Batch 113: combined PPG/PPT/PPC exam. Null or "common" = every candidate
  // writes this section; "ppg" | "ppt" | "ppc" = only a candidate who chose
  // that course (examAttempts.courseChoice) sees and is marked on it.
  course: text("course"),
});

export const examQuestions = sqliteTable("exam_questions", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  sectionId: text("section_id")
    .notNull()
    .references(() => examSections.id, { onDelete: "cascade" }),
  code: text("code").notNull(), // e.g. "B.7a" -- matches the master paper's numbering
  prompt: text("prompt").notNull(),
  // Alternate wording used ONLY on the printed/downloaded exam, for the
  // handful of questions whose on-screen multiple-choice phrasing ("Which
  // of the four diagrams (A-D)...") would give away that it was a
  // multiple-choice test. Null means the printed copy just uses `prompt`.
  printPrompt: text("print_prompt"),
  marks: real("marks").notNull(),
  order: integer("order").notNull(),
  stemImage: text("stem_image"), // filename under /exam-media/<exam-slug>/, if any
});

export const examOptions = sqliteTable("exam_options", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  questionId: text("question_id")
    .notNull()
    .references(() => examQuestions.id, { onDelete: "cascade" }),
  label: text("label", { enum: ["A", "B", "C", "D"] }).notNull(),
  text: text("text"), // null when the option is image-only
  image: text("image"), // filename under /exam-media/<exam-slug>/, null when text-only
  isCorrect: integer("is_correct", { mode: "boolean" })
    .notNull()
    .default(false),
  order: integer("order").notNull(),
});

// One row per attempt at an exam. A student normally has one, but a
// verified FAIL unlocks another (attemptNumber 2, 3, ...) via
// startNewAttempt -- so (studentId, examId) is intentionally NOT unique
// here. "Current" attempt for a student+exam = the most recent row.
export const examAttempts = sqliteTable("exam_attempts", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  studentId: text("student_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  examId: text("exam_id")
    .notNull()
    .references(() => exams.id, { onDelete: "cascade" }),
  attemptNumber: integer("attempt_number").notNull().default(1),
  // Batch 113: which course section of a combined exam this attempt covers
  // ("ppg" | "ppt" | "ppc"). Null for ordinary single-course exams.
  courseChoice: text("course_choice"),
  status: text("status", {
    enum: ["in_progress", "submitted", "verified"],
  })
    .notNull()
    .default("in_progress"),
  startedAt: integer("started_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  submittedAt: integer("submitted_at", { mode: "timestamp" }),
  verifiedAt: integer("verified_at", { mode: "timestamp" }),
  verifiedByUserId: text("verified_by_user_id").references(() => users.id),
  scoreMarks: real("score_marks"),
  totalMarks: real("total_marks"),
  scorePercent: real("score_percent"),
  passed: integer("passed", { mode: "boolean" }),
  mustPassSectionsOk: integer("must_pass_sections_ok", { mode: "boolean" }),
  // "Pre-written" exams (25 Sep 2026 -- Riaan: some students already wrote
  // the Basic/PPG exam on paper, or already hold an SACAA radio (RT)
  // licence obtained outside this school). `source` distinguishes such an
  // attempt from a normal online one -- a "paper" attempt has no
  // exam_answers rows at all (there was no online exam to answer), so
  // every place that walks a submitted exam's question/answer breakdown
  // (the CFI review page, the marked-exam .docx download) must branch on
  // this instead of assuming online content exists. Student self-submits
  // (uploads proofFile via a dedicated route, status -> "submitted"),
  // exactly like a flight logbook entry needing a CFI countersign -- it
  // is NOT auto-passed; a CFI/Admin still reviews and sets `passed`
  // explicitly via verifyPaperExam (see lib/actions/exams.ts), since
  // there's no online score to compute it from.
  source: text("source", { enum: ["online", "paper"] })
    .notNull()
    .default("online"),
  proofFile: text("proof_file"), // uploaded scan/photo of the paper exam or radio licence
  // Only meaningful for a "paper" attempt against the RT-category exam --
  // the SACAA radio licence number the student says they already hold.
  // Typing this in + uploading proof IS how the RT exam gets marked
  // passed (Riaan's answer, 25 Sep 2026: "same thing", not a separate
  // field elsewhere) -- there's no dedicated radio-licence column on
  // studentProfiles, this is it.
  externalLicenseNumber: text("external_license_number"),
  // 13 Oct 2026 (Riaan: "after correction, I need to pass the student. It
  // is showing fail" -- 99.5% but one Airlaw mark short of the must-pass
  // rule). CFI's own final result for an online attempt, overriding the
  // calculated PASS/FAIL: "pass" | "fail" | null (= calculated). Kept
  // through any later re-marking. The note is shown to the student.
  resultOverride: text("result_override", { enum: ["pass", "fail"] }),
  resultOverrideNote: text("result_override_note"),
  resultOverrideByUserId: text("result_override_by_user_id").references(() => users.id),
  resultOverrideAt: integer("result_override_at", { mode: "timestamp" }),
  // Batch 90 (Riaan, 3 Nov 2026): radio exam only -- the student's three
  // call sign choices (no marks), "PPG-ABC|PPT-XYZ|PPG-QRS". Printed on the
  // exam copy and pre-filled into CA 62-16 section C at sign-off.
  callSignChoices: text("call_sign_choices"),
});

// ---------------------------------------------------------------------------
// Study material: up to 8 CFI-managed downloads (notes, slide decks, etc.)
// shown to every student alongside their exams. Fixed slots 1-8 rather than
// a free-form list, matching how Riaan described it ("8 download buttons")
// -- an empty slot (title/filename both null) just doesn't render a button.
// ---------------------------------------------------------------------------

export const studyMaterials = sqliteTable(
  "study_materials",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    slot: integer("slot").notNull(), // 1-8, fixed position in the list
    title: text("title"), // null = this slot is empty/unused
    filename: text("filename"), // stored filename under data/uploads/study-material/
    originalName: text("original_name"), // shown as the downloaded file's name
    fileSize: integer("file_size"),
    uploadedAt: integer("uploaded_at", { mode: "timestamp" }),
    uploadedByUserId: text("uploaded_by_user_id").references(() => users.id),
    // Link-instead-of-upload option, 30 Sep 2026 -- added after a CFI's
    // slide deck turned out to be ~330MB (embedded video/full-res images),
    // far past what's sane to host and have every student re-download from
    // here. Mutually exclusive with filename/originalName/fileSize above,
    // same pattern as siteSettings.noticeLinkUrl -- whichever was set most
    // recently wins; see saveStudyMaterialSlot in lib/actions/study-materials.ts.
    linkUrl: text("link_url"),
    // V24 item 74 (1 Oct 2026): which dashboard box this note sits in, next
    // to the matching exam -- 1 = Basic Licence (PG), 2 = PPG, 3 = DTO
    // Radio, 4 = PPT (see STUDY_NOTE_BOXES in lib/study-note-boxes.ts).
    // Null = Study Notes page only, not on the dashboard.
    dashboardBox: integer("dashboard_box"),
    // Batch 114 (Riaan, 11 Dec 2026): a note can sit next to several exams --
    // comma list of exam categories ("pg,ppg,rt"). Null = fall back to
    // dashboardBox (older rows); "" = Study Notes page only.
    dashboardExams: text("dashboard_exams"),
  },
  (table) => [uniqueIndex("study_materials_slot_unique").on(table.slot)]
);

// ---------------------------------------------------------------------------
// Forms & procedures: a separate CFI/Admin-managed upload library shown to
// BOTH students and pilots (V22 rollout item 2, 23 Sep 2026) -- distinct
// from study material above, which is student-only and has a fixed 8-slot
// cap. This one starts at 10 slots but is open-ended ("10 plus an add
// more"), so unlike study_materials there's no hard maximum enforced here;
// getFormsProcedures() in lib/actions/forms-procedures.ts pads to whatever
// the highest real slot number is, at minimum 10.
// ---------------------------------------------------------------------------

export const formsProcedures = sqliteTable(
  "forms_procedures",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    slot: integer("slot").notNull(), // 1-10+, open-ended position in the list
    title: text("title"), // null = this slot is empty/unused
    filename: text("filename"), // stored filename under data/uploads/forms-procedures/
    originalName: text("original_name"), // shown as the downloaded file's name
    fileSize: integer("file_size"),
    uploadedAt: integer("uploaded_at", { mode: "timestamp" }),
    uploadedByUserId: text("uploaded_by_user_id").references(() => users.id),
    // Batch 84 (27 Oct 2026): which heading it shows under -- see
    // src/lib/forms-categories.ts (apex_client_info, apex_forms, sacaa,
    // sahpa, general). Existing documents start in apex_forms.
    category: text("category").notNull().default("apex_forms"),
  },
  (table) => [uniqueIndex("forms_procedures_slot_unique").on(table.slot)]
);

// Batch 87 (Riaan, 29 Oct 2026): up to six "send packs" on the Forms &
// procedures page -- a named tab with a chosen set of the documents already
// loaded, sent together on WhatsApp in one go (e.g. "General notice to
// student": sample quote, how to start, ...).
export const formsSendTabs = sqliteTable(
  "forms_send_tabs",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    position: integer("position").notNull(), // 1-6, the tab's place
    name: text("name").notNull(),
    message: text("message"), // optional extra text sent with the first document
    // JSON array of forms_procedures.slot numbers, in send order
    slots: text("slots").notNull().default("[]"),
    updatedAt: integer("updated_at", { mode: "timestamp" }),
  },
  (table) => [uniqueIndex("forms_send_tabs_position_unique").on(table.position)]
);

// Batch 88 (Riaan, 29 Oct 2026): log of every Forms & procedures WhatsApp
// send -- who it went to, which number, what was sent and when.
export const formsSendLog = sqliteTable("forms_send_log", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  sentAt: integer("sent_at", { mode: "timestamp_ms" }).notNull(), // ms, so two sends in the same second keep their order
  sentByUserId: text("sent_by_user_id").references(() => users.id, { onDelete: "set null" }),
  sentByName: text("sent_by_name"),
  recipientName: text("recipient_name"), // null when a number was typed that isn't on the Hub
  phone: text("phone").notNull(), // normalized, e.g. 27821234567
  kind: text("kind").notNull(), // "document" | "pack"
  title: text("title").notNull(), // document title or send-pack tab name
  documents: text("documents"), // pack: one document title per line
  status: text("status").notNull(), // "sent" | "partial" | "failed"
  detail: text("detail"), // error text when not fully sent
});

export const examAnswers = sqliteTable(
  "exam_answers",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    attemptId: text("attempt_id")
      .notNull()
      .references(() => examAttempts.id, { onDelete: "cascade" }),
    questionId: text("question_id")
      .notNull()
      .references(() => examQuestions.id, { onDelete: "cascade" }),
    selectedOptionId: text("selected_option_id").references(
      () => examOptions.id
    ),
    // 13 Oct 2026 (Riaan: "if CFI verifies or reviews the exam answers, I
    // must be able to edit and change the mark, with note ... if corrected
    // it will remark"). awardedMarks overrides the automatic mark for this
    // question (null = automatic: full marks if the chosen option is
    // correct, else 0). staffNote is the CFI's note to the student, shown
    // on the student's results once the attempt is verified. A row can
    // exist with no selectedOptionId when the CFI marks an unanswered
    // question.
    // 13 Oct 2026 (follow-up): when the CFI changes the student's answer
    // (e.g. to the correct option after discussing it), the student's own
    // first answer is kept here so the change stays visible. Null = the
    // answer was never changed by staff.
    originalOptionId: text("original_option_id").references(() => examOptions.id),
    answerChanged: integer("answer_changed", { mode: "boolean" }).notNull().default(false),
    awardedMarks: real("awarded_marks"),
    staffNote: text("staff_note"),
    markedByUserId: text("marked_by_user_id").references(() => users.id),
    markedAt: integer("marked_at", { mode: "timestamp" }),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    uniqueIndex("exam_answers_attempt_question_unique").on(
      table.attemptId,
      table.questionId
    ),
  ]
);

// ---------------------------------------------------------------------------
// WhatsApp invites (30 Sep 2026, Riaan): CFI/Admin sends a WhatsApp invite
// to join the Hub from the Pilots page, via Riaan's Green-API account (see
// lib/whatsapp.ts). One row per invited number. An invite drops off the
// Pilots page's "Invites" block once anyone signs up with the same cell
// number (matched on the normalised number at read time -- nothing is
// written at sign-up), or when a CFI/Admin clicks Remove (removedAt).
// ---------------------------------------------------------------------------

export const whatsappInvites = sqliteTable("whatsapp_invites", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  // Which list/message this invite belongs to (30 Sep 2026: students got
  // their own Invites block + message on Admin -> Students). Existing rows
  // from batch 46 were all pilot invites.
  audience: text("audience", { enum: ["pilot", "student"] }).notNull().default("pilot"),
  // Normalised to international digits only, no "+" -- e.g. "27821234567".
  phone: text("phone").notNull(),
  // The exact text sent last time -- Re-invite resends this.
  message: text("message").notNull(),
  invitedByUserId: text("invited_by_user_id").references(() => users.id),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  lastSentAt: integer("last_sent_at", { mode: "timestamp" }).notNull(),
  sendCount: integer("send_count").notNull().default(1),
  lastStatus: text("last_status", { enum: ["sent", "failed"] }).notNull(),
  lastError: text("last_error"),
  removedAt: integer("removed_at", { mode: "timestamp" }),
});

// ---------------------------------------------------------------------------
// Content items (line 70, 1 Oct 2026): sub-sections the CFI adds to an
// exercise with an "Add+" button -- a title plus any of a note, a picture,
// a document or a link. Shown in the exercise's info overlay on the
// student folio, the CFI student folio and Manage Syllabus.
// Deliberately generic (ownerType + ownerId) so the same table can later
// hold ratings-ladder content for line 62 without another table.
// ---------------------------------------------------------------------------

export const contentItems = sqliteTable("content_items", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  ownerType: text("owner_type", { enum: ["exercise", "rating"] }).notNull(),
  // exercises.id for ownerType "exercise" (no FK -- the owner can be either
  // kind; deleteExercise removes an exercise's items itself).
  ownerId: text("owner_id").notNull(),
  title: text("title").notNull(),
  body: text("body"), // the note / sub-section text
  filename: text("filename"), // stored under data/uploads/content-items/
  originalName: text("original_name"),
  mimeType: text("mime_type"),
  fileSize: integer("file_size"),
  linkUrl: text("link_url"),
  order: integer("order").notNull().default(0),
  createdByUserId: text("created_by_user_id").references(() => users.id),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

// ---------------------------------------------------------------------------
// Line 62 (13 Oct 2026): documents a pilot uploads for a rating / licence /
// endorsement application, from that rating's requirements overlay. Keyed
// on the endorsement key (ENDORSEMENT_OPTIONS), not a pilot_endorsements
// row, so a pilot can upload before clicking Apply, while it's pending, or
// for a re-application. Files live in the pilot's own upload folder
// (saveUpload -> data/uploads/<userId>/), served by /api/uploads to the
// pilot and to staff only. The requirements and forms-to-download the CFI
// adds are content_items with ownerType "rating", ownerId = the key.
// ---------------------------------------------------------------------------

export const ratingApplicationDocuments = sqliteTable(
  "rating_application_documents",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    pilotProfileId: text("pilot_profile_id")
      .notNull()
      .references(() => pilotProfiles.id, { onDelete: "cascade" }),
    // The pilot's user id -- the folder the file is stored in.
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endorsementKey: text("endorsement_key").notNull(),
    label: text("label").notNull(), // what the pilot called it, e.g. "Logbook summary"
    filename: text("filename").notNull(),
    originalName: text("original_name"),
    uploadedByUserId: text("uploaded_by_user_id").references(() => users.id),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [index("rating_app_docs_pilot_key").on(t.pilotProfileId, t.endorsementKey)]
);

// ---------------------------------------------------------------------------
// Batch 61 (14 Oct 2026): student sign-off. A CFI/instructor signs a student
// off at the end of a training type (PG / PPG / PPT): Solo wings are awarded,
// the student is moved over to Pilot ("pending upload of licence from CAA")
// and the SAHPA/CAA submission pack (CA 183-540, Medical Fitness, CA 62-16,
// CA 62-15, logbook copy, passport photo) is generated from the portfolio and
// zipped. One row per (student, training type); the student's user id stays
// the same after the move to Pilot, so all history stays attached.
// ---------------------------------------------------------------------------

export const studentSignoffs = sqliteTable(
  "student_signoffs",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    studentUserId: text("student_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    trainingType: text("training_type", { enum: ["pg", "ppg", "ppt"] }).notNull(),
    signedOffByUserId: text("signed_off_by_user_id")
      .notNull()
      .references(() => users.id),
    signedOffAt: integer("signed_off_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    wingsAwarded: integer("wings_awarded", { mode: "boolean" }).notNull().default(true),
    // CA 62-15 skill test grades, JSON: { takeoff, landing, turns360, ridge,
    // spot, engine, weather, airlaw, turbulence } -> excellent|good|average|need_practice
    skillGrades: text("skill_grades"),
    remedialAction: text("remedial_action"),
    // Entered at sign-off for CA 62-16 section D / C
    instructorLicenceNumber: text("instructor_licence_number"),
    // Printed under the instructor's signature on the DTO certificate, e.g.
    // "CFI-Grade A PPG, PPT, PPC" (added 14 Oct 2026, batch 62)
    instructorRatingLine: text("instructor_rating_line"),
    radioExaminerName: text("radio_examiner_name"),
    radioExaminerLicence: text("radio_examiner_licence"),
    callSignChoices: text("call_sign_choices"), // "1st|2nd|3rd", pipe separated
    // Which signatures actually went onto the pack (for the record)
    studentSignatureApplied: integer("student_signature_applied", { mode: "boolean" })
      .notNull()
      .default(false),
    instructorSignatureApplied: integer("instructor_signature_applied", { mode: "boolean" })
      .notNull()
      .default(false),
    medicalSignatureApplied: integer("medical_signature_applied", { mode: "boolean" })
      .notNull()
      .default(false),
    // Pack zip: filename under data/uploads/<studentUserId>/
    packFile: text("pack_file"),
    packGeneratedAt: integer("pack_generated_at", { mode: "timestamp" }),
    // Batch 98 (Riaan, 24 Nov 2026): "initial" (Solo wings) or "renewal"
    // (renewal/refresher course -- SACAA renewal pack, no wings).
    kind: text("kind").notNull().default("initial"),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [uniqueIndex("student_signoff_unique").on(t.studentUserId, t.trainingType)]
);

/** Batch 97 (Riaan, 24 Nov 2026): "keep a LOG of changes, who logs in, who did
 * what and who signs off". One row per event; written by logActivity(). */
export const activityLog = sqliteTable("activity_log", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  at: integer("at", { mode: "timestamp_ms" }).notNull(),
  actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
  actorName: text("actor_name"),
  actorRole: text("actor_role"),
  action: text("action").notNull(), // see ACTIVITY_LABELS in lib/activity-log
  targetUserId: text("target_user_id").references(() => users.id, { onDelete: "set null" }),
  targetName: text("target_name"),
  details: text("details"),
});

/** Batch 108 (Riaan, 27 Nov 2026): numbered safety notices (SN-001...) sent
 * by the CFI or the Safety Officer to every student and pilot by WhatsApp,
 * shown under "Log a flight" on the dashboards. */
export const safetyNotices = sqliteTable("safety_notices", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  number: integer("number").notNull().unique(),
  title: text("title").notNull(),
  subject: text("subject").notNull(),
  description: text("description").notNull(),
  file: text("file"), // under data/uploads/safety-notices/
  fileOriginalName: text("file_original_name"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  createdByUserId: text("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdByName: text("created_by_name"),
  recipients: integer("recipients").notNull().default(0),
  sentOk: integer("sent_ok").notNull().default(0),
  sentFailed: integer("sent_failed").notNull().default(0),
  sendDone: integer("send_done", { mode: "boolean" }).notNull().default(false),
  // Batch 109: "Save only" -- on everyone's screen, no WhatsApp (can be sent later).
  whatsappSkipped: integer("whatsapp_skipped", { mode: "boolean" }).notNull().default(false),
  // Batch 115: numbers whose WhatsApp failed on the last send (JSON array), for "Resend to failed".
  failedPhones: text("failed_phones"),
  // Batch 115: why the last send didn't go out (e.g. WhatsApp not connected).
  sendError: text("send_error"),
});


// ---------------------------------------------------------------------------
// Batch 111 (Riaan, 27 Nov 2026): Safety (SO) and Quality (QA) modules, from
// the DTO Procedures Manual (MOP) sections 13 and 14. Two separate functions
// -- Safety Officer and Quality person -- that share one action flow:
// SO/QA raise -> CFI completes and submits -> SO/QA signs off -> logged in the
// Single Integrated Reporting System Log (SIRSL, MOP 14.4).
// ---------------------------------------------------------------------------

export const sirslEntries = sqliteTable("sirsl_entries", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  number: integer("number").notNull().unique(),
  entryDate: integer("entry_date", { mode: "timestamp" }).notNull(),
  area: text("area", { enum: ["safety", "quality", "general"] }).notNull().default("general"),
  event: text("event").notNull(),
  action: text("action"),
  completedAt: integer("completed_at", { mode: "timestamp" }),
  comments: text("comments"),
  byName: text("by_name"),
  byUserId: text("by_user_id"),
  refType: text("ref_type"),
  refId: text("ref_id"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const occurrenceReports = sqliteTable("occurrence_reports", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  number: integer("number").notNull().unique(),
  type: text("type").notNull(), // accident | incident | near_miss | hazard | equipment | other
  occurredAt: integer("occurred_at", { mode: "timestamp" }).notNull(),
  site: text("site"),
  equipment: text("equipment"),
  people: text("people"),
  description: text("description").notNull(),
  injuries: text("injuries").notNull().default("none"), // none | minor | serious | fatal
  damage: text("damage"),
  weather: text("weather"),
  immediateAction: text("immediate_action"),
  confidential: integer("confidential", { mode: "boolean" }).notNull().default(false),
  reporterUserId: text("reporter_user_id"),
  reporterName: text("reporter_name"),
  status: text("status").notNull().default("new"), // new | action | closed
  soNotes: text("so_notes"),
  externalReportedAt: text("external_reported_at"), // free text: when / to whom (SAHPA, AIID...)
  closedAt: integer("closed_at", { mode: "timestamp" }),
  closedByName: text("closed_by_name"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

/** A safety action (area safety) or a quality finding (area quality). */
export const qsActions = sqliteTable("qs_actions", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  number: integer("number").notNull(),
  area: text("area", { enum: ["safety", "quality"] }).notNull(),
  level: integer("level"), // quality findings: 1 or 2
  title: text("title").notNull(),
  description: text("description"),
  reference: text("reference"),
  sourceType: text("source_type"), // occurrence | audit | manual
  sourceId: text("source_id"),
  raisedByUserId: text("raised_by_user_id"),
  raisedByName: text("raised_by_name"),
  raisedAt: integer("raised_at", { mode: "timestamp" }).notNull(),
  dueDate: integer("due_date", { mode: "timestamp" }),
  // draft (audit not completed yet) | with_cfi | submitted | closed
  status: text("status").notNull().default("with_cfi"),
  cfiResponse: text("cfi_response"),
  cfiUserId: text("cfi_user_id"),
  cfiName: text("cfi_name"),
  cfiSubmittedAt: integer("cfi_submitted_at", { mode: "timestamp" }),
  returnComment: text("return_comment"),
  signedOffByUserId: text("signed_off_by_user_id"),
  signedOffByName: text("signed_off_by_name"),
  signedOffAt: integer("signed_off_at", { mode: "timestamp" }),
  signOffComment: text("sign_off_comment"),
});

export const auditChecklists = sqliteTable("audit_checklists", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  key: text("key").notNull().unique(),
  title: text("title").notNull(),
  reference: text("reference"),
  sortOrder: integer("sort_order").notNull().default(0),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
});

export const auditChecklistItems = sqliteTable("audit_checklist_items", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  checklistId: text("checklist_id").notNull().references(() => auditChecklists.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  question: text("question").notNull(),
  reference: text("reference"),
});

export const audits = sqliteTable("audits", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  number: integer("number").notNull().unique(),
  checklistId: text("checklist_id").notNull(),
  checklistTitle: text("checklist_title").notNull(),
  scope: text("scope"),
  auditDate: integer("audit_date", { mode: "timestamp" }).notNull(),
  auditorUserId: text("auditor_user_id").notNull(),
  auditorName: text("auditor_name").notNull(),
  status: text("status").notNull().default("in_progress"), // in_progress | completed
  conclusion: text("conclusion"),
  completedAt: integer("completed_at", { mode: "timestamp" }),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const auditResults = sqliteTable("audit_results", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  auditId: text("audit_id").notNull().references(() => audits.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  question: text("question").notNull(), // snapshot: the item as it was asked
  reference: text("reference"),
  result: text("result"), // compliant | non_compliant | observation | na
  comment: text("comment"),
  evidence: text("evidence"),
  findingLevel: integer("finding_level"),
  actionId: text("action_id"),
});
