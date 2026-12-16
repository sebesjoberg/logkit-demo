import { createLogger, getMemorySink } from "@sebesjoberg/logkit";
import { expect, test, vi } from "vitest";
import { registerErrorHandlers } from "./errors.js";

// Registered once: the handlers stay on the window, as they do in the page.
const logged = getMemorySink();
registerErrorHandlers(createLogger({ category: "demo", sinks: [logged] }).child("unhandled"));

test("an error thrown outside any handler is logged with where it was thrown", async () => {
    setTimeout(() => {
        throw new TypeError("Thrown by the test");
    });

    await vi.waitFor(() => expect(logged.records).toHaveLength(1));
    expect(logged.records[0]).toMatchObject({
        level: "error",
        category: ["demo", "unhandled"],
        message: "Uncaught error: Uncaught TypeError: Thrown by the test",
        properties: {
            Source: expect.stringContaining("errors.test.ts"),
            Line: expect.any(Number),
            Column: expect.any(Number),
            error: expect.objectContaining({ name: "TypeError", message: "Thrown by the test" }),
        },
    });
});

test("a rejected promise that nothing handles is logged with the error it was rejected with", async () => {
    logged.clear();
    const reason = new Error("Rejected by the test");

    void Promise.reject(reason);

    await vi.waitFor(() => expect(logged.records).toHaveLength(1));
    expect(logged.records[0]).toMatchObject({
        level: "error",
        category: ["demo", "unhandled"],
        message: "Unhandled promise rejection: Rejected by the test",
        properties: { error: reason },
    });
});

test("a promise rejected with something other than an error is logged as text", async () => {
    logged.clear();

    void Promise.reject("just a string");

    await vi.waitFor(() => expect(logged.records).toHaveLength(1));
    expect(logged.records[0]?.message).toBe("Unhandled promise rejection: just a string");
});
