import { createLogger, createTracedFetch, getConsoleSink, getHttpSink, getHttpSpanSink } from "@sebesjoberg/logkit";
import type { Logger, LoggerOptions, RootLogger, SpanSink } from "@sebesjoberg/logkit";
import { getPanelSink } from "./panel-sink.js";

// The relay takes batches of records and of spans at the same address.
const relayUrl = "/api/logkit";

export interface AppLoggerOptions {
    /** Replaces the console and panel sinks. Tests pass a memory sink. */
    sinks?: LoggerOptions["sinks"];
    /** Replaces the global `fetch` of the HTTP sink. */
    fetch?: typeof fetch;
}

/** The page's logging setup: redaction, the sinks that show records locally, and the HTTP sink to the relay. */
export function createAppLogger(options: AppLoggerOptions = {}): RootLogger {
    return createLogger({
        category: "demo",
        redact: ["password", "token"],
        sinks: [
            ...(options.sinks ?? [
                { sink: getConsoleSink(), minLevel: "debug" },
                { sink: getPanelSink("local-records"), minLevel: "debug" },
            ]),
            {
                sink: getHttpSink({
                    url: relayUrl,
                    // Short, so the relay panel updates while you watch. The default is 5000.
                    flushIntervalMs: 1000,
                    context: () => ({ release: "demo-dev", page: location.pathname }),
                    fetch: options.fetch,
                }),
                minLevel: "warn",
            },
        ],
    });
}

export interface AppFetchOptions {
    /** Where the span of each request is written. Tests pass a memory span sink. */
    spans: SpanSink;
    /** Replaces the global `fetch`. */
    fetch?: typeof fetch;
}

/** The page's `fetch` for its own backend: a `traceparent` header, a span per request and a warning on failure. */
export function createAppFetch(logger: Logger, options: AppFetchOptions): typeof fetch {
    return createTracedFetch({
        logger: logger.child("fetch"),
        spans: options.spans,
        // A route template, so the name stays the same whatever the query string or an id in the path.
        spanName: ({ method, url }) => (url.pathname === "/api/work" ? `${method} /api/work` : undefined),
        fetch: options.fetch,
    });
}

export const logger = createAppLogger();

export const spans = getHttpSpanSink({
    url: relayUrl,
    flushIntervalMs: 1000,
    context: () => ({ release: "demo-dev", page: location.pathname }),
});

// A hot reload of this module creates a new logger and span sink; the old ones send what they hold and remove
// their listeners.
import.meta.hot?.dispose(async () => {
    spans.dispose();
    await logger.dispose();
});

export const tracedFetch = createAppFetch(logger, { spans });
