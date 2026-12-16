import { createLogger } from "@sebesjoberg/logkit";
import { afterEach, beforeEach, expect, test } from "vitest";
import { getPanelSink } from "./panel-sink.js";

let list: HTMLOListElement;

beforeEach(() => {
    list = document.createElement("ol");
    list.id = "records";
    document.body.append(list);
});

afterEach(() => {
    list.remove();
});

function itemTexts(): (string | null)[] {
    return Array.from(list.children, (item) => item.textContent);
}

test("a record is listed with its level, category and rendered message", () => {
    const log = createLogger({ category: "demo", sinks: [getPanelSink("records")] }).child("ui");

    log.warn("Order {OrderId} is late", { OrderId: 1042 });

    const item = list.querySelector("li");
    expect(item?.querySelector(".level")?.textContent).toBe("warn");
    expect(item?.textContent).toBe("warndemo.ui: Order 1042 is late");
});

test("the newest record is first, and the oldest leave when the list is full", () => {
    const log = createLogger({ category: "demo", sinks: [getPanelSink("records", 2)] });

    log.debug("first");
    log.info("second");
    log.error("third");

    expect(itemTexts()).toEqual(["errordemo: third", "infodemo: second"]);
});

test("logging goes on when the page has no list for the sink", () => {
    const failures: unknown[] = [];
    const log = createLogger({ sinks: [getPanelSink("missing")], onSinkError: (error) => failures.push(error) });

    log.info("nowhere to show this");

    expect(failures).toEqual([]);
    expect(itemTexts()).toEqual([]);
});
