import { getStore } from "@/lib/store";
import type { RingbackEvent, StoreStats } from "@/lib/types";

export const dynamic = "force-dynamic";

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace("T", " ").replace("Z", "Z");
}

function StatsRow({
  label,
  total,
  last24h,
}: {
  label: string;
  total: number;
  last24h: number;
}) {
  return (
    <tr>
      <td>{label}</td>
      <td className="num">{total}</td>
      <td className="num">{last24h}</td>
    </tr>
  );
}

function StatsTable({ stats }: { stats: StoreStats }) {
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">Metric</th>
          <th scope="col" className="num">
            All time
          </th>
          <th scope="col" className="num">
            Last 24h
          </th>
        </tr>
      </thead>
      <tbody>
        <StatsRow label="Calls handled" total={stats.callsHandled} last24h={stats.last24h.callsHandled} />
        <StatsRow
          label={`Texts sent (twilio driver)`}
          total={stats.textsVia.twilio}
          last24h={stats.last24h.textsSent}
        />
        <tr>
          <td>Texts sent (mock driver)</td>
          <td className="num">{stats.textsVia.mock}</td>
          <td className="num">—</td>
        </tr>
        <StatsRow label="Texts sent (total)" total={stats.textsSent} last24h={stats.last24h.textsSent} />
        <StatsRow label="Inbound SMS" total={stats.smsInbound} last24h={stats.last24h.smsInbound} />
      </tbody>
    </table>
  );
}

function EventRow({ event, businessName }: { event: RingbackEvent; businessName: string }) {
  return (
    <tr>
      <td>{formatTime(event.created_at)}</td>
      <td className="event-kind">{event.kind}</td>
      <td>{businessName}</td>
      <td>{event.from_number ?? "—"}</td>
      <td>{event.via}</td>
    </tr>
  );
}

export default async function StatsPage() {
  const store = getStore();
  await store.ensureSchema();
  const [stats, businesses, events] = await Promise.all([
    store.getStats(new Date()),
    store.listBusinesses(),
    store.listEvents(25),
  ]);
  const businessNames = new Map(businesses.map((b) => [b.id, b.name]));

  return (
    <>
      <h1>Stats</h1>

      {store.mode === "jsonl" ? (
        <div className="banner">
          Fallback store active: Turso is not configured, so data lives in the local JSONL
          file (DEV_STORE_PATH, default data/ringback.jsonl). Set TURSO_DATABASE_URL and
          TURSO_AUTH_TOKEN for production.
        </div>
      ) : null}

      <h2>Numbers</h2>
      <StatsTable stats={stats} />

      <h2>Recent events</h2>
      {events.length === 0 ? (
        <p className="muted">
          No events yet. Trigger a missed call (or simulate one) and it will show up here.
        </p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">Time (UTC)</th>
              <th scope="col">Kind</th>
              <th scope="col">Business</th>
              <th scope="col">From</th>
              <th scope="col">Via</th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <EventRow
                key={event.id}
                event={event}
                businessName={event.business_id ? (businessNames.get(event.business_id) ?? "—") : "—"}
              />
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
