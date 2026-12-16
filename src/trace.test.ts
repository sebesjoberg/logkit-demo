import { getMemorySink, getMemorySpanSink } from "@sebesjoberg/logkit";
import type { MemorySink, MemorySpanSink, Telemetry } from "@sebesjoberg/logkit";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createAppTelemetry } from "./log.js";

const backend = vi.fn<typeof fetch>();
let logged: MemorySink;
let spans: MemorySpanSink;
let telemetry: Telemetry;
let appFetch: typeof fetch;

beforeEach(() => {
    backend.mockReset().mockImplementation(() => Promise.resolve(new Response("{}", { status: 200 })));
    logged = getMemorySink();
    spans = getMemorySpanSink();
    telemetry = createAppTelemetry({ sinks: [logged], spans, backend });
    appFetch = telemetry.fetch;
});

afterEach(() => telemetry.dispose());

function sentTraceparent(): string | null {
    return new Headers(backend.mock.calls[0]?.[1]?.headers).get("traceparent");
}

test("a traced fetch writes a client span with the span id it sent in traceparent", async () => {
    await appFetch("/api/work?job=42&token=not-for-the-logs");

    expect(spans.spans).toHaveLength(1);
    const [span] = spans.spans;
    expect(sentTraceparent()).toBe(`00-${span?.traceId}-${span?.spanId}-01`);
    expect(span).toMatchObject({
        name: "GET /api/work",
        kind: "client",
        status: "unset",
        attributes: {
            "http.request.method": "GET",
            "http.response.status_code": 200,
            "url.full": `${location.origin}/api/work`,
        },
    });
    expect(span).not.toHaveProperty("parentSpanId");
    expect(logged.records).toHaveLength(0);
});

test("a failed request's warning and its span have the same trace id and span id", async () => {
    backend.mockImplementation(() => Promise.resolve(new Response("{}", { status: 500 })));

    await appFetch("/api/work");

    const [span] = spans.spans;
    expect(span).toMatchObject({ status: "error", attributes: { "error.type": "500" } });
    expect(logged.records).toHaveLength(1);
    expect(logged.records[0]).toMatchObject({
        level: "warn",
        category: ["demo", "fetch"],
        properties: { traceId: span?.traceId, spanId: span?.spanId, status: 500 },
    });
});

test("a request to a path without a route template is named by its method", async () => {
    await appFetch("/api/received");

    expect(spans.spans.map((span) => span.name)).toEqual(["GET"]);
});

test("a span of the page's own work is the parent of the requests made under it", async () => {
    await telemetry.withSpan("load work", (span) =>
        appFetch("/api/work", { headers: { traceparent: span.traceparent } }),
    );

    const [request, work] = spans.spans;
    expect(work).toMatchObject({ name: "load work", kind: "internal" });
    expect(request).toMatchObject({ name: "GET /api/work", traceId: work?.traceId, parentSpanId: work?.spanId });
});
