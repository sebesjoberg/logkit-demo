import { expect, test } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";

interface ReceivedRecord {
    level: string;
    category: string[];
    template: string;
    message: string;
    properties: Record<string, unknown>;
    traceId?: string;
    spanId?: string;
    context: Record<string, unknown>;
    server: { tenant: string; user: string };
}

interface ReceivedSpan {
    traceId: string;
    spanId: string;
    parentSpanId?: string;
    name: string;
    kind: string;
    status: string;
    attributes: Record<string, unknown>;
    context: Record<string, unknown>;
    server: { tenant: string; user: string };
}

interface Received {
    records: ReceivedRecord[];
    spans: ReceivedSpan[];
    traceparents: { traceparent: string | null; status: number }[];
}

const relay = "http://127.0.0.1:8787";

async function received(request: APIRequestContext): Promise<Received> {
    const response = await request.get(`${relay}/api/received`);
    return response.json();
}

async function recordsWhere(
    request: APIRequestContext,
    matches: (record: ReceivedRecord) => boolean,
): Promise<ReceivedRecord[]> {
    const { records } = await received(request);
    return records.filter(matches);
}

async function click(page: Page, name: string): Promise<void> {
    await page.getByRole("button", { name, exact: true }).click();
}

function isUncaughtError(record: ReceivedRecord): boolean {
    return record.template === "Uncaught error: {Message}";
}

function isUnhandledRejection(record: ReceivedRecord): boolean {
    return record.template === "Unhandled promise rejection: {Message}";
}

function isFailedRequest(record: ReceivedRecord): boolean {
    return record.category.at(-1) === "fetch";
}

function isFromUi(record: ReceivedRecord): boolean {
    return record.category.at(-1) === "ui";
}

test.beforeEach(async ({ page, request }) => {
    await request.delete(`${relay}/api/received`);
    await page.goto("/");
    await expect(page.locator("#received-summary")).toContainText("0 records");
});

test("a warning arrives with its structured fields, template, batch context and server-stamped identity", async ({
    page,
    request,
}) => {
    await click(page, "Log warning with fields");
    await click(page, "Flush now");

    await expect.poll(() => recordsWhere(request, (record) => record.level === "warn")).toHaveLength(1);
    const [record] = await recordsWhere(request, (candidate) => candidate.level === "warn");
    expect(record).toMatchObject({
        category: ["demo", "ui"],
        template: "Order {OrderId} is {MinutesLate} minutes late",
        message: "Order 1042 is 17 minutes late",
        properties: {
            OrderId: 1042,
            MinutesLate: 17,
            Customer: { id: "c-7", tier: "gold", token: "[redacted]" },
            Tags: ["late", "priority"],
            PageLoad: expect.any(String),
        },
        context: { release: "demo-dev", page: "/" },
        server: { tenant: "demo-tenant", user: "demo-user" },
    });
    await expect(page.locator("#received")).toContainText("Order 1042 is 17 minutes late");
});

test("an uncaught error arrives with its stack", async ({ page, request }) => {
    await click(page, "Throw uncaught error");

    await expect.poll(() => recordsWhere(request, isUncaughtError)).toHaveLength(1);
    const [record] = await recordsWhere(request, isUncaughtError);
    expect(record).toMatchObject({
        level: "error",
        category: ["demo", "unhandled"],
        properties: {
            Line: expect.any(Number),
            Source: expect.stringContaining("main.ts"),
            error: { name: "Error", message: "Demo uncaught error", stack: expect.stringContaining("main.ts") },
        },
    });
});

test("an unhandled promise rejection arrives with its stack", async ({ page, request }) => {
    await click(page, "Reject a promise");

    await expect.poll(() => recordsWhere(request, isUnhandledRejection)).toHaveLength(1);
    const [record] = await recordsWhere(request, isUnhandledRejection);
    expect(record).toMatchObject({
        level: "error",
        message: "Unhandled promise rejection: Demo unhandled rejection",
        properties: {
            error: { message: "Demo unhandled rejection", stack: expect.stringContaining("main.ts") },
        },
    });
});

test("a failed traced fetch logs a warning with the trace id the server saw, and no query string", async ({
    page,
    request,
}) => {
    for (const expectedStatus of [200, 200, 500]) {
        const answered = page.waitForResponse((response) => response.url().includes("/api/work"));
        await click(page, "Call /api/work");
        expect((await answered).status()).toBe(expectedStatus);
    }

    await expect.poll(() => recordsWhere(request, isFailedRequest)).toHaveLength(1);
    const [record] = await recordsWhere(request, isFailedRequest);
    const { traceparents } = await received(request);
    const failed = traceparents.find((seen) => seen.status === 500);

    expect(traceparents.every((seen) => seen.traceparent !== null)).toBe(true);
    expect(failed?.traceparent).toBe(`00-${record?.traceId}-${record?.spanId}-01`);
    expect(record).toMatchObject({
        level: "warn",
        properties: { method: "GET", path: "/api/work", status: 500 },
    });
    expect(JSON.stringify(record)).not.toContain("not-for-the-logs");
});

test("each traced fetch posts a client span with the span id the server saw, and no query string", async ({
    page,
    request,
}) => {
    const answered = page.waitForResponse((response) => response.url().includes("/api/work"));
    await click(page, "Call /api/work");
    await answered;

    await expect.poll(async () => (await received(request)).spans).toHaveLength(1);
    const { spans, traceparents } = await received(request);
    const [span] = spans;

    expect(traceparents).toEqual([{ traceparent: `00-${span?.traceId}-${span?.spanId}-01`, status: 200 }]);
    expect(span).toMatchObject({
        name: "GET /api/work",
        kind: "client",
        status: "unset",
        attributes: { "http.response.status_code": 200, "url.full": "http://127.0.0.1:5173/api/work" },
        context: { release: "demo-dev", page: "/" },
        server: { tenant: "demo-tenant", user: "demo-user" },
    });
    expect(span).not.toHaveProperty("parentSpanId");
    expect(JSON.stringify(span)).not.toContain("not-for-the-logs");
});

test("each sink gets the levels it is configured for: debug stays in the page, a warning reaches the relay", async ({
    page,
    request,
}) => {
    await click(page, "Log debug");
    await click(page, "Log warning");
    await click(page, "Flush now");
    await expect.poll(() => recordsWhere(request, isFromUi)).toHaveLength(1);
    expect((await recordsWhere(request, isFromUi)).map((record) => record.level)).toEqual(["warn"]);
});

test("a custom sink in the page lists records the relay never receives", async ({ page, request }) => {
    await click(page, "Log debug");

    await expect(page.locator("#local-records li").first()).toHaveText(
        "debugdemo.ui: Button debug clicked, click number 1",
    );
    await click(page, "Flush now");
    await expect(page.locator("#status")).toHaveText("Flushed");
    expect(await recordsWhere(request, isFromUi)).toHaveLength(0);
});

test("records still queued are delivered when the page is left", async ({ page, request }) => {
    await click(page, "Log error");
    await page.goto("about:blank");

    await expect.poll(() => recordsWhere(request, (record) => record.level === "error")).toHaveLength(1);
});
