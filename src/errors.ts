import type { Logger } from "@sebesjoberg/logkit";

/** The page decides which unhandled errors are logged, and how; the library registers no handlers itself. */
export function registerErrorHandlers(log: Logger): void {
    window.addEventListener("error", (event) => {
        log.error("Uncaught error: {Message}", event.error, {
            Message: event.message,
            Source: event.filename,
            Line: event.lineno,
            Column: event.colno,
        });
    });

    window.addEventListener("unhandledrejection", (event) => {
        const reason: unknown = event.reason;
        log.error("Unhandled promise rejection: {Message}", reason, {
            Message: reason instanceof Error ? reason.message : String(reason),
        });
    });
}
