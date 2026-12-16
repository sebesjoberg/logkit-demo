import type { Sink } from "@sebesjoberg/logkit";

/** A sink written in the demo: lists the latest records in the page, newest first, whatever their level. */
export function getPanelSink(listId: string, maxRecords = 50): Sink {
    return (record) => {
        const list = document.getElementById(listId);
        if (list === null) return;
        const item = document.createElement("li");
        const level = document.createElement("span");
        level.className = "level";
        level.textContent = record.level;
        item.append(level, `${record.category.join(".")}: ${record.message}`);
        list.prepend(item);
        while (list.children.length > maxRecords) list.lastElementChild?.remove();
    };
}
