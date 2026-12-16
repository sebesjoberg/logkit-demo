import { createTelemetry, getConsoleSink, getHttpSinks } from "@sebesjoberg/logkit";
import type { SpanSink, Telemetry, TelemetryOptions } from "@sebesjoberg/logkit";
import { getPanelSink } from "./panel-sink.js";

// The relay takes the page's records and spans in one batch at one address.
const relayUrl = "/api/logkit";

export interface AppTelemetryOptions {
    /** Replaces the console and panel sinks. Tests pass a memory sink. */
    sinks?: TelemetryOptions["sinks"];
    /** Replaces the relay as the place spans go. Tests pass a memory span sink. */
    spans?: SpanSink;
    /** Replaces the global `fetch` that posts batches to the relay. */
    relay?: typeof fetch;
    /** Replaces the global `fetch` that the page's traced `fetch` calls. */
    backend?: typeof fetch;
}

/**
 * The page's logging and tracing: redaction, the sinks that show records locally, and one batch of warnings,
 * errors and spans to the relay. `fetch` sets a `traceparent` header, writes a span per request and logs a
 * warning when a request fails.
 */
export function createAppTelemetry(options: AppTelemetryOptions = {}): Telemetry {
    const relay = getHttpSinks({
        url: relayUrl,
        // Short, so the relay panel updates while you watch. The default is 5000.
        flushIntervalMs: 1000,
        context: () => ({ release: "demo-dev", page: location.pathname }),
        fetch: options.relay,
    });
    // The pair is released when both of its sinks are disposed, so a side that is replaced is disposed now.
    if (options.spans !== undefined) relay.spans.dispose();

    return createTelemetry({
        category: "demo",
        redact: ["password", "token"],
        sinks: [
            ...(options.sinks ?? [
                { sink: getConsoleSink(), minLevel: "debug" },
                { sink: getPanelSink("local-records"), minLevel: "debug" },
            ]),
            { sink: relay.logs, minLevel: "warn" },
        ],
        spans: options.spans ?? relay.spans,
        // A route template, so the name stays the same whatever the query string or an id in the path.
        spanName: ({ method, url }) => (url.pathname === "/api/work" ? `${method} /api/work` : undefined),
        fetch: options.backend,
    });
}

export const telemetry = createAppTelemetry();

export const { logger, fetch: tracedFetch } = telemetry;

// A hot reload of this module creates new telemetry; the old one sends what it holds and removes its listeners.
import.meta.hot?.dispose(() => telemetry.dispose());
