import { getMemorySink } from "@sebesjoberg/logkit";
import type { Logger, MemorySink, SpanRecord, Telemetry, WireRecord } from "@sebesjoberg/logkit";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createAppTelemetry } from "./log.js";

/** What the page posts to the relay: records and spans in one batch, an empty kind left out. */
interface PostedBatch {
    context: Record<string, unknown>;
    dropped: number;
    records?: WireRecord[];
    spans?: SpanRecord[];
}

const relay = vi.fn<typeof fetch>();
const backend = vi.fn<typeof fetch>();
let logged: MemorySink;
let telemetry: Telemetry;
let logger: Logger;

beforeEach(() => {
    relay.mockReset().mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
    backend.mockReset().mockImplementation(() => Promise.resolve(new Response("{}", { status: 200 })));
    logged = getMemorySink();
    telemetry = createAppTelemetry({ sinks: [logged], relay, backend });
    logger = telemetry.logger;
});

afterEach(() => telemetry.dispose());

function postedBatches(): PostedBatch[] {
    return relay.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
}

test("password and token values are masked at any depth, in the rendered message too", () => {
    logger.info("Session for {User} opened with {Token}", {
        User: "ada",
        Token: "t-123",
        Credentials: { password: "hunter2", method: "form" },
    });

    expect(logged.records[0]).toMatchObject({
        message: "Session for ada opened with [redacted]",
        properties: {
            User: "ada",
            Token: "[redacted]",
            Credentials: { password: "[redacted]", method: "form" },
        },
    });
});

test("properties bound with with() are on every record of that logger, next to the call's own", () => {
    const log = logger.child("ui").with({ PageLoad: "load-1" });

    log.info("Button {Button} clicked", { Button: "save" });
    log.warn("Nothing to save");

    expect(logged.records).toMatchObject([
        { category: ["demo", "ui"], properties: { PageLoad: "load-1", Button: "save" } },
        { category: ["demo", "ui"], properties: { PageLoad: "load-1" } },
    ]);
});

test("only warnings and errors are posted to the relay, with the page's batch context", async () => {
    logger.debug("Stays in the page");
    logger.info("Stays in the page as well");
    logger.warn("Goes to the relay");
    logger.error("Goes to the relay too");
    await telemetry.flush();

    expect(logged.records.map((record) => record.level)).toEqual(["debug", "info", "warn", "error"]);
    expect(relay).toHaveBeenCalledExactlyOnceWith("/api/logkit", expect.objectContaining({ method: "POST" }));
    const [batch] = postedBatches();
    expect(batch?.records?.map((record) => record.level)).toEqual(["warn", "error"]);
    expect(batch?.context).toEqual({ release: "demo-dev", page: location.pathname });
});

test("a redacted value never leaves the page", async () => {
    logger.error("Sign-in failed", { password: "hunter2" });
    await telemetry.flush();

    expect(postedBatches()[0]?.records?.[0]?.properties).toEqual({ password: "[redacted]" });
});

test("a warning and the span of its request reach the relay in one batch", async () => {
    backend.mockImplementation(() => Promise.resolve(new Response("{}", { status: 500 })));

    await telemetry.fetch("/api/work");
    await telemetry.flush();

    expect(relay).toHaveBeenCalledOnce();
    const [batch] = postedBatches();
    const [span] = batch?.spans ?? [];
    expect(span).toMatchObject({ name: "GET /api/work", status: "error" });
    expect(batch?.records).toMatchObject([
        { level: "warn", category: ["demo", "fetch"], traceId: span?.traceId, spanId: span?.spanId },
    ]);
});
