import { getWhatsAppState, whatsAppStateText } from "@/lib/whatsapp";

/** Batch 115: red warning for staff while the Hub's WhatsApp is disconnected
 * -- messages would only sit in Green-API's queue. */
export default async function WhatsAppStatusBanner() {
  const s = await getWhatsAppState();
  if (!s.configured || s.authorized) return null;
  return (
    <div className="rounded-xl border-2 border-red-400 bg-red-50 p-4 text-sm text-red-900">
      <p className="font-bold">⚠️ WhatsApp is NOT connected - Hub WhatsApps are not going out</p>
      <p className="mt-1">{whatsAppStateText(s)}</p>
      <p className="mt-1">
        To fix: Green-API console → click Instance {process.env.GREEN_API_ID_INSTANCE} → QR code → on the Hub&apos;s phone open
        WhatsApp → Settings → Linked devices → Link a device → scan. Then resend anything that failed.
      </p>
    </div>
  );
}
