import { createLogger, createTracedFetch, getConsoleSink, getHttpSink } from "@sebesjoberg/logkit";
import { getPanelSink } from "./panel-sink.js";

export const logger = createLogger({
    category: "demo",
    sinks: [
        { sink: getConsoleSink(), minLevel: "debug" },
        {
            sink: getHttpSink({
                url: "/api/logs",
                // Short, so the relay panel updates while you watch. The default is 5000.
                flushIntervalMs: 1000,
                context: () => ({ release: "demo-dev", page: location.pathname }),
            }),
            minLevel: "warn",
        },
        { sink: getPanelSink("local-records"), minLevel: "debug" },
    ],
});

export const tracedFetch = createTracedFetch({ logger: logger.child("fetch") });
