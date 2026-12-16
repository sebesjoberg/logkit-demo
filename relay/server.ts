import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { Logger } from "@sebesjoberg/logkit";
import { toNodeHandler, traceProperties } from "@sebesjoberg/logkit/node";
import { batchToOtlpLogs, batchToOtlpTraces, createRelayHandler } from "@sebesjoberg/logkit/server";
import type { SpanRecord, WireBatch, WireRecord } from "@sebesjoberg/logkit/server";
import { createRelayLogger, requestContext } from "./log.ts";

interface ReceivedRecord extends WireRecord {
    context: WireBatch["context"];
    server: { tenant: string; user: string; receivedAt: string };
}

interface ReceivedSpan extends SpanRecord {
    context: WireBatch["context"];
    server: { tenant: string; user: string; receivedAt: string };
}

interface SeenTraceparent {
    traceparent: string | null;
    status: number;
}

export interface RelayOptions {
    /** Where the relay writes its own log lines. */
    logger: Logger;
    /** Base URL of an OTLP/HTTP collector that logs and spans are forwarded to. Left out: nothing is forwarded. */
    otlpEndpoint?: string;
}

const maxKept = 200;

// Stands in for what a real backend takes from the authenticated session, never from the request body.
const session = { tenant: "demo-tenant", user: "demo-user" };

// The resource the relay vouches for when it forwards the page's records and spans; no batch can replace it.
const pageResource = { "service.name": "demo-web", "deployment.environment.name": "local" };

function sendJson(response: ServerResponse, status: number, body: unknown): void {
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(body));
}

function sendEmpty(response: ServerResponse, status: number): void {
    response.writeHead(status);
    response.end();
}

function toUnixNano(milliseconds: number): string {
    return `${Math.trunc(milliseconds)}000000`;
}

/** Creates the relay without listening, so a test can start it on a port of its own. */
export function createRelay(options: RelayOptions): Server {
    const log = options.logger.child("http");
    const otlpEndpoint = options.otlpEndpoint?.replace(/\/+$/, "");

    let received: ReceivedRecord[] = [];
    let receivedSpans: ReceivedSpan[] = [];
    let traceparents: SeenTraceparent[] = [];
    let dropped = 0;
    let workRequests = 0;

    async function postOtlp(path: string, body: unknown): Promise<void> {
        if (otlpEndpoint === undefined) return;
        try {
            const response = await fetch(`${otlpEndpoint}${path}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            if (!response.ok)
                log.warn("OTLP export to {Path} answered {Status}", { Path: path, Status: response.status });
        } catch (error) {
            log.error("OTLP export to {Path} failed", error, { Path: path });
        }
    }

    function logReceived(record: ReceivedRecord): void {
        log.info("Browser sent {Level} from {Category}: {Message}", {
            Level: record.level,
            Category: record.category.join("."),
            Message: record.message,
            Tenant: record.server.tenant,
            User: record.server.user,
            TraceId: record.traceId,
        });
    }

    // Validates what the page posts and answers it. A valid batch is then handed to the callbacks below, which
    // keep it for the page's relay panel before they forward it; without the panel, `otlpEndpoint` and `resource`
    // in place of the callbacks would do the forwarding.
    const receiveTelemetry = toNodeHandler(
        createRelayHandler({
            identify: () => ({ tenant: session.tenant, "user.id": session.user }),
            onLogs: async (batch, { attributes, rejected }) => {
                if (rejected > 0) log.warn("Left out {Rejected} invalid records of a batch", { Rejected: rejected });
                const receivedAt = new Date().toISOString();
                for (const record of batch.records) {
                    const stamped = { ...record, context: batch.context, server: { ...session, receivedAt } };
                    received.push(stamped);
                    logReceived(stamped);
                }
                received = received.slice(-maxKept);
                dropped += batch.dropped;
                if (batch.records.length === 0) return;

                await postOtlp("/v1/logs", batchToOtlpLogs(batch, { resource: pageResource, attributes }));
            },
            onSpans: async (batch, { attributes, rejected }) => {
                if (rejected > 0) log.warn("Left out {Rejected} invalid spans of a batch", { Rejected: rejected });
                const receivedAt = new Date().toISOString();
                for (const span of batch.spans) {
                    receivedSpans.push({ ...span, context: batch.context, server: { ...session, receivedAt } });
                    log.info("Browser sent span {Name}, status {SpanStatus}", {
                        Name: span.name,
                        SpanStatus: span.status,
                        TraceId: span.traceId,
                    });
                }
                receivedSpans = receivedSpans.slice(-maxKept);
                dropped += batch.dropped;
                if (batch.spans.length === 0) return;

                await postOtlp("/v1/traces", batchToOtlpTraces(batch, { resource: pageResource, attributes }));
            },
            onError: (error) => log.error("Could not handle a batch from the page", error),
        }),
    );

    async function exportWorkSpan(traceparent: string | null, status: number, startedAt: number): Promise<void> {
        const parent = traceProperties(traceparent);
        if (parent.traceId === undefined || parent.spanId === undefined) return;
        const span = {
            traceId: parent.traceId,
            spanId: randomBytes(8).toString("hex"),
            parentSpanId: parent.spanId,
            name: "GET /api/work",
            kind: 2,
            startTimeUnixNano: toUnixNano(startedAt),
            endTimeUnixNano: toUnixNano(Date.now()),
            attributes: [
                { key: "http.request.method", value: { stringValue: "GET" } },
                { key: "url.path", value: { stringValue: "/api/work" } },
                { key: "http.response.status_code", value: { intValue: String(status) } },
                { key: "tenant", value: { stringValue: session.tenant } },
            ],
            status: status >= 500 ? { code: 2, message: "simulated failure" } : { code: 1 },
        };
        await postOtlp("/v1/traces", {
            resourceSpans: [
                {
                    resource: { attributes: [{ key: "service.name", value: { stringValue: "demo-relay" } }] },
                    scopeSpans: [{ scope: { name: "demo-relay" }, spans: [span] }],
                },
            ],
        });
    }

    async function handleWork(request: IncomingMessage, response: ServerResponse): Promise<void> {
        const startedAt = Date.now();
        const header = request.headers.traceparent;
        const traceparent = typeof header === "string" ? header : null;
        workRequests++;
        // Every third request fails, so the demo and the end-to-end tests see a failure without waiting on chance.
        const status = workRequests % 3 === 0 ? 500 : 200;
        await new Promise((resolve) => setTimeout(resolve, 20 + Math.random() * 60));

        traceparents.push({ traceparent, status });
        traceparents = traceparents.slice(-maxKept);
        log.info("Work request answered {Status}", { Status: status });
        sendJson(response, status, status === 200 ? { result: "done" } : { error: "simulated failure" });
        await exportWorkSpan(traceparent, status, startedAt);
    }

    async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
        const { pathname } = new URL(request.url ?? "/", "http://relay.invalid");
        const target = `${request.method} ${pathname}`;
        switch (target) {
            case "POST /api/logkit":
                await receiveTelemetry(request, response);
                return;
            case "GET /api/work":
                await handleWork(request, response);
                return;
            case "GET /api/received":
                sendJson(response, 200, { records: received, spans: receivedSpans, traceparents, dropped });
                return;
            case "DELETE /api/received":
                received = [];
                receivedSpans = [];
                traceparents = [];
                dropped = 0;
                workRequests = 0;
                sendEmpty(response, 204);
                return;
            case "GET /api/health":
                sendJson(response, 200, { status: "ok" });
                return;
            default:
                sendJson(response, 404, { error: "not found" });
        }
    }

    return createServer((request, response) => {
        requestContext.run(traceProperties(request.headers.traceparent), () => {
            route(request, response).catch((error: unknown) => {
                log.error("Request {Method} {Url} failed", error, { Method: request.method, Url: request.url });
                if (!response.headersSent) sendJson(response, 500, { error: "internal error" });
            });
        });
    });
}

function start(): void {
    const logger = createRelayLogger();
    const log = logger.child("http");
    const port = Number(process.env.PORT ?? 8787);
    const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    const server = createRelay({ logger, otlpEndpoint });

    server.listen(port, "127.0.0.1", () => {
        const forwarding =
            otlpEndpoint === undefined
                ? "not forwarding (OTEL_EXPORTER_OTLP_ENDPOINT is not set)"
                : `forwarding to ${otlpEndpoint}`;
        log.info("Relay listening on {Url}, {Forwarding}", { Url: `http://127.0.0.1:${port}`, Forwarding: forwarding });
    });

    function shutdown(): void {
        server.close(() => void logger.dispose().then(() => process.exit(0)));
        server.closeAllConnections();
    }

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
}

if (import.meta.main) start();
