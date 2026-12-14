import "server-only";
import { desc, eq, inArray, and } from "drizzle-orm";
import { db } from "@/db";
import { safetyNotices, siteSettings, studentProfiles, users } from "@/db/schema";
import { HUB_URL, normalizePhone } from "@/lib/invite-message";
import { getWhatsAppState, sendWhatsAppText, whatsAppStateText } from "@/lib/whatsapp";

export type SafetyNotice = typeof safetyNotices.$inferSelect;

export function homeFor(role: string) {
  return role === "student" ? "/student" : role === "pilot" ? "/pilot" : role === "admin" ? "/admin" : "/instructor/dashboard";
}

export const snRef = (n: number) => `SN-${String(n).padStart(3, "0")}`;

export function fmtSaDate(d: Date): string {
  return d.toLocaleDateString("en-ZA", { timeZone: "Africa/Johannesburg", day: "2-digit", month: "short", year: "numeric" });
}

export async function getSafetyNotices(): Promise<SafetyNotice[]> {
  return db.select().from(safetyNotices).orderBy(desc(safetyNotices.number));
}

export async function getLatestSafetyNotice(): Promise<SafetyNotice | null> {
  const [row] = await db.select().from(safetyNotices).orderBy(desc(safetyNotices.number)).limit(1);
  return row ?? null;
}

export async function getSafetyNotice(number: number): Promise<SafetyNotice | null> {
  const [row] = await db.select().from(safetyNotices).where(eq(safetyNotices.number, number)).limit(1);
  return row ?? null;
}

export async function getSafetyOfficerId(): Promise<string | null> {
  const [row] = await db.select({ id: siteSettings.safetyOfficerUserId }).from(siteSettings).where(eq(siteSettings.id, "singleton")).limit(1);
  return row?.id ?? null;
}

/** The CFI and the Safety Officer (Settings) may send safety notices. */
export async function canSendSafetyNotices(user: { id: string; role: string }): Promise<boolean> {
  if (user.role === "cfi") return true;
  return (await getSafetyOfficerId()) === user.id;
}

/** Everyone who gets the WhatsApp: every active student, pilot, instructor
 * and CFI with a cell number (demo logins left out), one message per number. */
async function recipientPhones(): Promise<string[]> {
  const people = await db
    .select({ id: users.id, phone: users.phone, email: users.email })
    .from(users)
    .where(and(inArray(users.role, ["student", "pilot", "instructor", "cfi"]), eq(users.accountStatus, "active")));
  const sp = await db.select({ userId: studentProfiles.userId, phone: studentProfiles.phone }).from(studentProfiles);
  const spPhone = new Map(sp.map((p) => [p.userId, p.phone]));
  const out = new Set<string>();
  for (const p of people) {
    if (p.email.toLowerCase().endsWith("@apexhub.demo")) continue;
    const n = normalizePhone(p.phone) ?? normalizePhone(spPhone.get(p.id));
    if (n) out.add(n);
  }
  return [...out];
}

export function safetyMessage(n: SafetyNotice): string {
  const desc = n.description.length > 700 ? n.description.slice(0, 700) + "..." : n.description;
  return (
    `⚠️ *APEX SAFETY NOTICE ${snRef(n.number)}* - ${fmtSaDate(n.createdAt)}\n\n` +
    `*${n.title}*\nSubject: ${n.subject}\n\n${desc}\n\n` +
    (n.file ? "A document is attached to this notice in the Hub.\n" : "") +
    `Read it in the Apex Flight Hub: ${HUB_URL}/safety/${n.number}\n- Team Apex`
  );
}

/** Sends the notice to everyone, one by one (a short pause between sends so
 * WhatsApp doesn't see a burst), and records how many went out. */
export function parseFailedPhones(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Batch 115: who the failed numbers belong to (name + number), for the list. */
export async function namesForPhones(phones: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (phones.length === 0) return out;
  const want = new Set(phones);
  const people = await db.select({ id: users.id, name: users.name, phone: users.phone }).from(users);
  const sp = await db.select({ userId: studentProfiles.userId, phone: studentProfiles.phone }).from(studentProfiles);
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  for (const p of people) {
    const n = normalizePhone(p.phone);
    if (n && want.has(n) && !out.has(n)) out.set(n, p.name);
  }
  for (const p of sp) {
    const n = normalizePhone(p.phone);
    if (n && want.has(n) && !out.has(n)) out.set(n, nameOf.get(p.userId) ?? "");
  }
  return out;
}

/** Sends the notice one by one (a short pause between sends so WhatsApp
 * doesn't see a burst) and records how many went out and which failed.
 * Batch 115: mode "failed" resends only to the numbers that failed last time. */
export async function sendSafetyNoticeWhatsApps(noticeId: string, mode: "all" | "failed" = "all"): Promise<void> {
  const [n] = await db.select().from(safetyNotices).where(eq(safetyNotices.id, noticeId)).limit(1);
  if (!n) return;
  const phones = mode === "failed" ? parseFailedPhones(n.failedPhones) : await recipientPhones();
  let ok = mode === "failed" ? n.sentOk : 0;
  if (mode === "all") await db.update(safetyNotices).set({ recipients: phones.length, sentOk: 0, sentFailed: 0 }).where(eq(safetyNotices.id, noticeId));
  // Batch 115: don't count queued messages as sent while WhatsApp is logged out.
  const wa = await getWhatsAppState(true);
  if (!wa.authorized) {
    const all = phones;
    await db
      .update(safetyNotices)
      .set({ sentFailed: all.length, failedPhones: JSON.stringify(all), sendError: whatsAppStateText(wa), sendDone: true })
      .where(eq(safetyNotices.id, noticeId));
    return;
  }
  const msg = safetyMessage(n);
  const failedList: string[] = [];
  let done = 0;
  for (const phone of phones) {
    const r = await sendWhatsAppText(phone, msg).catch((e) => ({ ok: false as const, error: String(e) }));
    if (r.ok) ok++;
    else {
      failedList.push(phone);
      console.error("[safety notice WhatsApp]", phone.slice(0, 5) + "...", r.error);
    }
    done++;
    if (done % 10 === 0) await db.update(safetyNotices).set({ sentOk: ok, sentFailed: failedList.length }).where(eq(safetyNotices.id, noticeId));
    await new Promise((res) => setTimeout(res, 1200));
  }
  await db
    .update(safetyNotices)
    .set({ sentOk: ok, sentFailed: failedList.length, failedPhones: JSON.stringify(failedList), sendError: null, sendDone: true })
    .where(eq(safetyNotices.id, noticeId));
}
