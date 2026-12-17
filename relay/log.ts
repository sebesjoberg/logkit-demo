import { createLogger, getConsoleSink, jsonLines } from "@sebesjoberg/logkit";
import type { LoggerOptions, RootLogger } from "@sebesjoberg/logkit";
import { createLogContext } from "@sebesjoberg/logkit/node";

/** Holds the trace id of the request being handled, so every log line of that request carries it. */
export const requestContext = createLogContext();

/**
 * The relay's logger. Without `sinks` it writes to the console, or with `LOG_FORMAT=json` one JSON object per line,
 * the shape a log shipper on a server reads.
 */
export function createRelayLogger(sinks?: LoggerOptions["sinks"]): RootLogger {
    const json = process.env.LOG_FORMAT === "json";
    return createLogger({
        category: "relay",
        context: requestContext.get,
        sinks: sinks ?? [getConsoleSink(json ? { formatter: jsonLines() } : { timestamps: "utc" })],
    });
}
