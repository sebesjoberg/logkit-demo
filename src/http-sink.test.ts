import { createLogger, getHttpSink } from "@sebesjoberg/logkit";
import type { RootLogger, WireBatch } from "@sebesjoberg/logkit";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { MockInstance } from "vitest";

let fetchSpy: MockInstance<typeof fetch>;
let beaconSpy: MockInstance<typeof navigator.sendBeacon>;
let logger: RootLogger;

beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(new Response(null)));
    beaconSpy = vi.spyOn(navigator, "sendBeacon").mockReturnValue(true);
    const sink = getHttpSink({
        url: "/api/logkit",
        maxBatchSize: 2,
        // Long, so only the batch size and the page events send anything during a test.
        flushIntervalMs: 60_000,
        context: () => ({ release: "test-build" }),
    });
    logger = createLogger({ category: "shop", sinks: [sink] });
});

afterEach(async () => {
    await logger.dispose();
    vi.restoreAllMocks();
});

function parseBatch(body: unknown): WireBatch {
    return JSON.parse(String(body));
}

test("a full batch is posted as JSON in the wire format", async () => {
    logger.warn("Order {OrderId} is late", { OrderId: 1042 });
    expect(fetchSpy).not.toHaveBeenCalled();
    logger.child("cart").error("Checkout failed", new Error("Card declined"));

    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce());
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe("/api/logkit");
    expect(init).toMatchObject({ method: "POST", headers: { "Content-Type": "application/json" } });
    expect(parseBatch(init?.body)).toEqual({
        context: { release: "test-build" },
        dropped: 0,
        records: [
            {
                timestamp: expect.any(Number),
                level: "warn",
                category: ["shop"],
                template: "Order {OrderId} is late",
                message: "Order 1042 is late",
                properties: { OrderId: 1042 },
            },
            {
                timestamp: expect.any(Number),
                level: "error",
                category: ["shop", "cart"],
                template: "Checkout failed",
                message: "Checkout failed",
                properties: { error: expect.objectContaining({ name: "Error", message: "Card declined" }) },
            },
        ],
    });
});

test("a record still queued is sent with a beacon when the page is left", () => {
    logger.warn("Left on the way out");

    window.dispatchEvent(new PageTransitionEvent("pagehide"));

    expect(beaconSpy).toHaveBeenCalledExactlyOnceWith("/api/logkit", expect.any(String));
    expect(parseBatch(beaconSpy.mock.calls[0]?.[1]).records.map((record) => record.message)).toEqual([
        "Left on the way out",
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
});

test("a record still queued is sent with a beacon when the tab is hidden", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    logger.warn("Tab switched away");

    document.dispatchEvent(new Event("visibilitychange"));

    expect(parseBatch(beaconSpy.mock.calls[0]?.[1]).records.map((record) => record.message)).toEqual([
        "Tab switched away",
    ]);
});

test("a beacon the browser refuses is replaced by a keepalive fetch", () => {
    beaconSpy.mockReturnValue(false);
    logger.warn("Too much for a beacon");

    window.dispatchEvent(new PageTransitionEvent("pagehide"));

    expect(fetchSpy).toHaveBeenCalledExactlyOnceWith("/api/logkit", expect.objectContaining({ keepalive: true }));
});
