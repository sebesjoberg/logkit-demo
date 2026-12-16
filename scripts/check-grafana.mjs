import { randomBytes, randomUUID } from "node:crypto";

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
const posted = await fetch(`${relay}/api/logkit`, {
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

// What the page does for one traced fetch: the request with a traceparent header, then the client span of it.
const traceId = randomBytes(16).toString("hex");
const spanId = randomBytes(8).toString("hex");
const startTime = Date.now();
const worked = await fetch(`${relay}/api/work`, { headers: { traceparent: `00-${traceId}-${spanId}-01` } });
const span = {
    traceId,
    spanId,
    name: "GET /api/work",
    kind: "client",
    startTime,
    endTime: Date.now(),
    status: worked.ok ? "unset" : "error",
    attributes: { "http.request.method": "GET", "http.response.status_code": worked.status },
};
const postedSpan = await fetch(`${relay}/api/logkit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ context: { release: "check" }, dropped: 0, spans: [span] }),
});
if (postedSpan.status !== 204) throw new Error(`The relay answered ${postedSpan.status} to the span`);

// Matches only when the relay's server span is a direct child of the page's client span.
const traceQuery = new URLSearchParams({
    q: `{trace:id="${traceId}" && resource.service.name="demo-web" && kind=client} > {resource.service.name="demo-relay" && kind=server}`,
});
const traceUrl = `${grafana}/api/datasources/proxy/uid/tempo/api/search?${traceQuery}`;

async function findTrace() {
    for (let attempt = 0; attempt < 20; attempt++) {
        const response = await fetch(traceUrl);
        if (!response.ok) throw new Error(`Tempo answered ${response.status} through ${grafana}`);
        const body = await response.json();
        const trace = body.traces?.[0];
        if (trace !== undefined) return trace;
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error("Tempo does not have the page's span as the parent of the relay's span.");
}

const trace = await findTrace();
if (trace.rootServiceName !== "demo-web")
    throw new Error(`Expected the trace to start in demo-web, Tempo has ${trace.rootServiceName}`);
console.log(`Tempo has the trace ${traceId}: ${trace.rootTraceName} in demo-web, with the relay's span as its child`);
