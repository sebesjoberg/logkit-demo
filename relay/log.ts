import { createLogger, getConsoleSink, toWireRecord } from "@sebesjoberg/logkit";
import type { Sink } from "@sebesjoberg/logkit";

// One JSON object per line, the shape a log shipper on a server reads.
const jsonLineSink: Sink = (record) => {
    process.stdout.write(`${JSON.stringify(toWireRecord(record))}\n`);
};

export const logger = createLogger({
    category: "relay",
    sinks: [process.env.LOG_FORMAT === "json" ? jsonLineSink : getConsoleSink()],
});
