import { createLogger, createTracedFetch, getConsoleSink, getHttpSink } from "@sebesjoberg/logkit";
import type { LoggerOptions, RootLogger } from "@sebesjoberg/logkit";
import { getPanelSink } from "./panel-sink.js";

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
                    url: "/api/logs",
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

export const logger = createAppLogger();

// A hot reload of this module creates a new logger; the old one sends what it holds and removes its listeners.
import.meta.hot?.dispose(() => logger.dispose());

export const tracedFetch = createTracedFetch({ logger: logger.child("fetch") });
