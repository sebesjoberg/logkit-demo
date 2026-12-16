import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { getMemorySink } from "@sebesjoberg/logkit";
import type { MemorySink } from "@sebesjoberg/logkit";
import type {
    OtlpKeyValue,
    OtlpLogsRequest,
    OtlpTracesRequest,
    SpanRecord,
    WireRecord,
} from "@sebesjoberg/logkit/server";
import { createRelayLogger } from "./log.ts";
import { createRelay } from "./server.ts";

interface StoredRecord extends WireRecord {
    context: Record<string, unknown>;
    server: { tenant: string; user: string; receivedAt: string };
}

interface StoredSpan extends SpanRecord {
    context: Record<string, unknown>;
    server: { tenant: string; user: string; receivedAt: string };
}

interface Received {
    records: StoredRecord[];
    spans: StoredSpan[];
    dropped: number;
}

interface CollectorRequest<Body> {
    path: string | undefined;
    contentType: string | undefined;
    body: Body;
}

async function listen(t: TestContext, server: Server): Promise<string> {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("The server has no port");
    return `http://127.0.0.1:${address.port}`;
}

async function startRelay(t: TestContext, otlpEndpoint?: string): Promise<{ url: string; logged: MemorySink }> {
    const logged = getMemorySink();
    const logger = createRelayLogger([logged]);
    t.after(() => logger.dispose());
    const url = await listen(t, createRelay({ logger, otlpEndpoint }));
    return { url, logged };
}

/** Starts a stand-in for the collector and a relay that forwards to it. `forwarded` is the first request it gets. */
async function startRelayWithCollector<Body>(
    t: TestContext,
): Promise<{ url: string; forwarded: Promise<CollectorRequest<Body>> }> {
    const collector = createServer();
    const forwarded = new Promise<CollectorRequest<Body>>((resolve) => {
        collector.on("request", (request, response) => {
            request.setEncoding("utf8");
            let body = "";
            request.on("data", (chunk: string) => (body += chunk));
            request.on("end", () => {
                response.writeHead(200, { "Content-Type": "application/json" }).end("{}");
                resolve({ path: request.url, contentType: request.headers["content-type"], body: JSON.parse(body) });
            });
        });
    });
    // A trailing slash, as the endpoint is often written in the environment variable.
    const { url } = await startRelay(t, `${await listen(t, collector)}/`);
    return { url, forwarded };
}

function wireRecord(overrides: Partial<WireRecord> = {}): WireRecord {
    return {
        timestamp: 1_700_000_000_000,
        level: "warn",
        category: ["demo", "ui"],
        template: "Order {OrderId} is late",
        message: "Order 1042 is late",
        properties: { OrderId: 1042 },
        ...overrides,
    };
}

function wireSpan(overrides: Partial<SpanRecord> = {}): SpanRecord {
    // Close to now: the relay leaves out a span that is more than a day from its own clock.
    const startTime = Date.now() - 1000;
    return {
        traceId: "0af7651916cd43dd8448eb211c80319c",
        spanId: "b7ad6b7169203331",
        name: "GET /api/work",
        kind: "client",
        startTime,
        endTime: startTime + 42.5,
        status: "unset",
        attributes: { "http.request.method": "GET", "http.response.status_code": 200 },
        ...overrides,
    };
}

function postSpans(url: string, body: string): Promise<Response> {
    return fetch(`${url}/api/spans`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
}

function postSpanBatch(url: string, spans: unknown[], context: Record<string, unknown> = {}): Promise<Response> {
    return postSpans(url, JSON.stringify({ context, dropped: 0, spans }));
}

function postLogs(url: string, body: string): Promise<Response> {
    return fetch(`${url}/api/logs`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
}

function postBatch(url: string, records: unknown[], context: Record<string, unknown> = {}): Promise<Response> {
    return postLogs(url, JSON.stringify({ context, dropped: 0, records }));
}

async function received(url: string): Promise<Received> {
    const response = await fetch(`${url}/api/received`);
    return response.json();
}

async function errorCode(response: Response): Promise<unknown> {
    const body: { error: { code: string } } = await response.json();
    return body.error.code;
}

function attribute(attributes: OtlpKeyValue[], key: string): unknown {
    return attributes.find((candidate) => candidate.key === key)?.value;
}

test("a valid batch is stored with the batch context and the identity the server stamps", async (t) => {
    const { url } = await startRelay(t);

    const response = await postBatch(url, [wireRecord()], { release: "demo-dev" });

    assert.equal(response.status, 204);
    const { records } = await received(url);
    assert.equal(records.length, 1);
    assert.partialDeepStrictEqual(records[0], {
        level: "warn",
        category: ["demo", "ui"],
        template: "Order {OrderId} is late",
        message: "Order 1042 is late",
        properties: { OrderId: 1042 },
        context: { release: "demo-dev" },
        server: { tenant: "demo-tenant", user: "demo-user" },
    });
    assert.ok(!Number.isNaN(Date.parse(records[0]?.server.receivedAt ?? "")));
});

test("an identity sent by the client does not replace the one the server stamps", async (t) => {
    const { url, logged } = await startRelay(t);
    const forged = { ...wireRecord(), server: { tenant: "other-tenant", user: "admin" } };

    await postBatch(url, [forged], { tenant: "other-tenant" });

    const { records } = await received(url);
    assert.partialDeepStrictEqual(records[0]?.server, { tenant: "demo-tenant", user: "demo-user" });
    const line = logged.records.find((record) => record.template.startsWith("Browser sent"));
    assert.partialDeepStrictEqual(line?.properties, { Tenant: "demo-tenant", User: "demo-user" });
});

test("a body that is not JSON is answered 400 invalid_json", async (t) => {
    const { url } = await startRelay(t);

    const response = await postLogs(url, "{ not json");

    assert.equal(response.status, 400);
    assert.equal(await errorCode(response), "invalid_json");
});

test("JSON without the batch envelope is answered 400 invalid_batch", async (t) => {
    const { url } = await startRelay(t);

    const response = await postLogs(url, JSON.stringify({ records: "none" }));

    assert.equal(response.status, 400);
    assert.equal(await errorCode(response), "invalid_batch");
});

test("a body over 256 KiB is answered 413 and nothing is stored", async (t) => {
    const { url } = await startRelay(t);
    const oversized = wireRecord({ message: "x".repeat(300 * 1024) });

    const response = await postBatch(url, [oversized]);

    assert.equal(response.status, 413);
    assert.deepEqual((await received(url)).records, []);
});

test("an invalid record is left out and counted, and the rest of the batch is stored", async (t) => {
    const { url, logged } = await startRelay(t);
    const invalid = { ...wireRecord(), level: "loud" };

    const response = await postBatch(url, [wireRecord({ message: "kept" }), invalid]);

    assert.equal(response.status, 204);
    assert.deepEqual(
        (await received(url)).records.map((record) => record.message),
        ["kept"],
    );
    const warning = logged.records.find((record) => record.level === "warn");
    assert.equal(warning?.message, "Left out 1 invalid records of a batch");
    assert.deepEqual(warning?.category, ["relay", "http"]);
});

test("the relay's log lines for a request carry the trace id of its traceparent header", async (t) => {
    const { url, logged } = await startRelay(t);
    const traceId = "0af7651916cd43dd8448eb211c80319c";
    const spanId = "b7ad6b7169203331";

    await fetch(`${url}/api/work`, { headers: { traceparent: `00-${traceId}-${spanId}-01` } });
    await fetch(`${url}/api/work`);

    const [traced, untraced] = logged.records.filter((record) => record.template === "Work request answered {Status}");
    assert.partialDeepStrictEqual(traced?.properties, { traceId, spanId, Status: 200 });
    assert.equal(untraced?.properties.traceId, undefined);
});

test("every third work request fails, and each answer is logged with its status", async (t) => {
    const { url, logged } = await startRelay(t);

    const statuses: number[] = [];
    for (let request = 0; request < 6; request++) {
        const response = await fetch(`${url}/api/work`);
        statuses.push(response.status);
    }

    assert.deepEqual(statuses, [200, 200, 500, 200, 200, 500]);
    assert.deepEqual(
        logged.records.map((record) => record.properties.Status),
        statuses,
    );
});

test("with an OTLP endpoint, a batch is forwarded as OTLP/HTTP JSON with the server's attributes", async (t) => {
    const { url, forwarded } = await startRelayWithCollector<OtlpLogsRequest>(t);
    const traceId = "0af7651916cd43dd8448eb211c80319c";
    const record = wireRecord({ properties: { OrderId: 1042, tenant: "other-tenant" }, traceId });

    await postBatch(url, [record], { release: "demo-dev" });

    const { path, contentType, body } = await forwarded;
    assert.equal(path, "/v1/logs");
    assert.equal(contentType, "application/json");
    const [resourceLogs] = body.resourceLogs;
    const resource = resourceLogs?.resource.attributes ?? [];
    assert.deepEqual(attribute(resource, "service.name"), { stringValue: "demo-web" });
    assert.deepEqual(attribute(resource, "deployment.environment.name"), { stringValue: "local" });
    const [scope] = resourceLogs?.scopeLogs ?? [];
    assert.equal(scope?.scope.name, "demo.ui");
    const [logRecord] = scope?.logRecords ?? [];
    assert.partialDeepStrictEqual(logRecord, {
        severityText: "WARN",
        body: { stringValue: "Order 1042 is late" },
        traceId,
    });
    const attributes = logRecord?.attributes ?? [];
    assert.deepEqual(attribute(attributes, "tenant"), { stringValue: "demo-tenant" });
    assert.deepEqual(attribute(attributes, "user.id"), { stringValue: "demo-user" });
    assert.deepEqual(attribute(attributes, "client.tenant"), { stringValue: "other-tenant" });
    assert.deepEqual(attribute(attributes, "client.release"), { stringValue: "demo-dev" });
});

test("a valid span batch is stored with the batch context and the identity the server stamps", async (t) => {
    const { url } = await startRelay(t);
    const span = wireSpan();

    const response = await postSpanBatch(url, [span], { release: "demo-dev" });

    assert.equal(response.status, 204);
    const { spans } = await received(url);
    assert.equal(spans.length, 1);
    assert.partialDeepStrictEqual(spans[0], {
        ...span,
        context: { release: "demo-dev" },
        server: { tenant: "demo-tenant", user: "demo-user" },
    });
});

test("with an OTLP endpoint, a span batch is forwarded as OTLP traces under the server's resource", async (t) => {
    const { url, forwarded } = await startRelayWithCollector<OtlpTracesRequest>(t);
    const span = wireSpan({ status: "error", parentSpanId: "00f067aa0ba902b7" });

    await postSpanBatch(url, [span], { release: "demo-dev" });

    const { path, contentType, body } = await forwarded;
    assert.equal(path, "/v1/traces");
    assert.equal(contentType, "application/json");
    const [resourceSpans] = body.resourceSpans;
    assert.deepEqual(resourceSpans?.resource.attributes, [
        { key: "service.name", value: { stringValue: "demo-web" } },
        { key: "deployment.environment.name", value: { stringValue: "local" } },
    ]);
    const [otlpSpan] = resourceSpans?.scopeSpans[0]?.spans ?? [];
    assert.partialDeepStrictEqual(otlpSpan, {
        traceId: span.traceId,
        spanId: span.spanId,
        parentSpanId: "00f067aa0ba902b7",
        name: "GET /api/work",
        kind: 3,
        status: { code: 2 },
    });
    const attributes = otlpSpan?.attributes ?? [];
    assert.deepEqual(attribute(attributes, "http.request.method"), { stringValue: "GET" });
    assert.deepEqual(attribute(attributes, "tenant"), { stringValue: "demo-tenant" });
    assert.deepEqual(attribute(attributes, "user.id"), { stringValue: "demo-user" });
    assert.deepEqual(attribute(attributes, "client.release"), { stringValue: "demo-dev" });
});

test("a resource or an identity sent with a span batch does not replace the server's", async (t) => {
    const { url, forwarded } = await startRelayWithCollector<OtlpTracesRequest>(t);
    const forgedSpan = {
        ...wireSpan({ attributes: { tenant: "other-tenant", "user.id": "admin" } }),
        resource: { "service.name": "billing" },
    };
    const forgedBatch = {
        resource: { "service.name": "billing" },
        context: { "service.name": "billing", tenant: "other-tenant" },
        dropped: 0,
        spans: [forgedSpan],
    };

    await postSpans(url, JSON.stringify(forgedBatch));

    const { body } = await forwarded;
    const [resourceSpans] = body.resourceSpans;
    assert.deepEqual(resourceSpans?.resource.attributes, [
        { key: "service.name", value: { stringValue: "demo-web" } },
        { key: "deployment.environment.name", value: { stringValue: "local" } },
    ]);
    const attributes = resourceSpans?.scopeSpans[0]?.spans[0]?.attributes ?? [];
    assert.deepEqual(attribute(attributes, "tenant"), { stringValue: "demo-tenant" });
    assert.deepEqual(attribute(attributes, "user.id"), { stringValue: "demo-user" });
    assert.deepEqual(attribute(attributes, "client.tenant"), { stringValue: "other-tenant" });
    assert.deepEqual(attribute(attributes, "client.service.name"), { stringValue: "billing" });
    assert.partialDeepStrictEqual((await received(url)).spans[0]?.server, { tenant: "demo-tenant", user: "demo-user" });
});

test("a span body that is not JSON, or JSON without the batch envelope, is answered 400", async (t) => {
    const { url } = await startRelay(t);

    const notJson = await postSpans(url, "{ not json");
    const notBatch = await postSpans(url, JSON.stringify({ spans: "none" }));

    assert.equal(notJson.status, 400);
    assert.equal(await errorCode(notJson), "invalid_json");
    assert.equal(notBatch.status, 400);
    assert.equal(await errorCode(notBatch), "invalid_batch");
});

test("a span body over 256 KiB is answered 413 and nothing is stored", async (t) => {
    const { url } = await startRelay(t);
    const oversized = wireSpan({ attributes: { padding: "x".repeat(300 * 1024) } });

    const response = await postSpanBatch(url, [oversized]);

    assert.equal(response.status, 413);
    assert.deepEqual((await received(url)).spans, []);
});

test("an invalid span is left out and counted, and the rest of the batch is stored", async (t) => {
    const { url, logged } = await startRelay(t);
    const invalid = { ...wireSpan(), traceId: "not-a-trace-id" };
    const stale = wireSpan({ startTime: 1_700_000_000_000, endTime: 1_700_000_000_010 });

    const response = await postSpanBatch(url, [wireSpan({ name: "kept" }), invalid, stale]);

    assert.equal(response.status, 204);
    assert.deepEqual(
        (await received(url)).spans.map((span) => span.name),
        ["kept"],
    );
    const warning = logged.records.find((record) => record.level === "warn");
    assert.equal(warning?.message, "Left out 2 invalid spans of a batch");
});
