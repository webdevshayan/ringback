/**
 * GET /api/stats — aggregate counts: calls handled, texts sent (split by
 * twilio vs mock driver), inbound SMS, and the same numbers for the last 24h.
 */
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    const store = getStore();
    await store.ensureSchema();
    const stats = await store.getStats(new Date());
    return Response.json({
      store_mode: store.mode,
      totals: {
        calls_handled: stats.callsHandled,
        texts_sent: stats.textsSent,
        texts_sent_via: {
          twilio: stats.textsVia.twilio,
          mock: stats.textsVia.mock,
        },
        sms_inbound: stats.smsInbound,
      },
      last_24h: {
        calls_handled: stats.last24h.callsHandled,
        texts_sent: stats.last24h.textsSent,
        sms_inbound: stats.last24h.smsInbound,
      },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "failed to load stats" },
      { status: 500 }
    );
  }
}
