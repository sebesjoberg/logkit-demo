import { createLogger, getConsoleSink, toWireRecord } from "@sebesjoberg/logkit";
import type { Sink } from "@sebesjoberg/logkit";
import { createLogContext } from "@sebesjoberg/logkit/node";

// One JSON object per line, the shape a log shipper on a server reads.
const jsonLineSink: Sink = (record) => {
    process.stdout.write(`${JSON.stringify(toWireRecord(record))}\n`);
};

/** Holds the trace id of the request being handled, so every log line of that request carries it. */
export const requestContext = createLogContext();

export const logger = createLogger({
    category: "relay",
    context: requestContext.get,
    sinks: [process.env.LOG_FORMAT === "json" ? jsonLineSink : getConsoleSink()],
});
