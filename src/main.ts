import { isLogLevel } from "@sebesjoberg/logkit";
import type { WireRecord } from "@sebesjoberg/logkit";
import { registerErrorHandlers } from "./errors.js";
import { logger, spans, tracedFetch } from "./log.js";

interface Received {
    records: (WireRecord & { server: { tenant: string; user: string } })[];
    spans: unknown[];
    dropped: number;
}

// Bound once, so every record from the page's own code can be grouped by page load.
const log = logger.child("ui").with({ PageLoad: crypto.randomUUID() });

registerErrorHandlers(logger.child("unhandled"));

function element(id: string): HTMLElement {
    const found = document.getElementById(id);
    if (found === null) throw new Error(`Missing element #${id}`);
    return found;
}

function onClick(id: string, handler: () => void | Promise<void>): void {
    element(id).addEventListener("click", () => void handler());
}

function setStatus(text: string): void {
    element("status").textContent = text;
}

let clicks = 0;

for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-level]")) {
    button.addEventListener("click", () => {
        const level = button.dataset.level ?? "";
        if (!isLogLevel(level)) return;
        log[level]("Button {Button} clicked, click number {Clicks}", { Button: level, Clicks: ++clicks });
    });
}

onClick("log-fields", () => {
    log.warn("Order {OrderId} is {MinutesLate} minutes late", {
        OrderId: 1042,
        MinutesLate: 17,
        Customer: { id: "c-7", tier: "gold", token: "redacted-before-any-sink" },
        Tags: ["late", "priority"],
    });
});

onClick("throw-error", () => {
    throw new Error("Demo uncaught error");
});

onClick("reject-promise", () => {
    void Promise.reject(new Error("Demo unhandled rejection"));
});

onClick("call-work", async () => {
    const response = await tracedFetch("/api/work?job=42&token=not-for-the-logs");
    setStatus(`/api/work answered ${response.status}`);
});

onClick("flush", async () => {
    await Promise.all([logger.flush(), spans.flush()]);
    setStatus("Flushed");
});

function isReceived(value: unknown): value is Received {
    if (typeof value !== "object" || value === null) return false;
    return "records" in value && Array.isArray(value.records) && "spans" in value && Array.isArray(value.spans);
}

function renderRecord(record: Received["records"][number]): HTMLLIElement {
    const item = document.createElement("li");
    const level = document.createElement("span");
    level.className = "level";
    level.textContent = record.level;
    const trace = record.traceId === undefined ? "" : ` trace=${record.traceId}`;
    const text = `${record.category.join(".")}: ${record.message} [tenant=${record.server.tenant}${trace}]`;
    item.append(level, text);
    return item;
}

async function refreshReceived(): Promise<void> {
    try {
        const response = await fetch("/api/received");
        const body: unknown = await response.json();
        if (!isReceived(body)) return;
        element("received-summary").textContent =
            `${body.records.length} records, ${body.spans.length} spans, ${body.dropped} dropped by the browser`;
        element("received").replaceChildren(...body.records.toReversed().map(renderRecord));
    } catch {
        element("received-summary").textContent = "The relay is not answering. Start it with: npm run dev";
    }
}

log.log("Demo page loaded at {Path}", { Path: location.pathname });
setInterval(() => void refreshReceived(), 1000);
void refreshReceived();
