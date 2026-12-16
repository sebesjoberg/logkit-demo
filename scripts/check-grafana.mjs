import { randomUUID } from "node:crypto";

const relay = process.env.RELAY_URL ?? "http://127.0.0.1:8787";
const grafana = process.env.GRAFANA_URL ?? "http://127.0.0.1:3000";
const marker = randomUUID();
const expected = { client_CheckId: marker, client_release: "check", tenant: "demo-tenant", user_id: "demo-user" };

const record = {
    timestamp: Date.now(),
    level: "warn",
    category: ["demo", "check"],
    template: "Grafana check {CheckId}",
    message: `Grafana check ${marker}`,
    properties: { CheckId: marker },
};
const posted = await fetch(`${relay}/api/logs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ context: { release: "check" }, dropped: 0, records: [record] }),
});
if (posted.status !== 204) throw new Error(`The relay answered ${posted.status}; is it running on ${relay}?`);

const query = new URLSearchParams({
    query: `{service_name="demo-web"} | client_CheckId="${marker}"`,
    start: `${Date.now() - 300_000}000000`,
});
const url = `${grafana}/api/datasources/proxy/uid/loki/loki/api/v1/query_range?${query}`;

async function findStream() {
    // Loki makes a record queryable a moment after the collector has taken it.
    for (let attempt = 0; attempt < 20; attempt++) {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Loki answered ${response.status} through ${grafana}`);
        const body = await response.json();
        const stream = body.data.result[0]?.stream;
        if (stream !== undefined) return stream;
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error("The record did not reach Loki. Was the relay started with OTEL_EXPORTER_OTLP_ENDPOINT?");
}

const stream = await findStream();
for (const [key, value] of Object.entries(expected)) {
    if (stream[key] !== value) throw new Error(`Expected ${key}=${value}, Loki has ${stream[key]}`);
}
console.log(`Loki has the record ${marker} with ${Object.keys(expected).join(", ")}`);
