# logkit-demo [![MIT license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Build and Test](https://github.com/sebesjoberg/logkit-demo/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sebesjoberg/logkit-demo/actions/workflows/ci.yml)

A demo page and a relay for [logkit](https://github.com/sebesjoberg/logkit), with tests of the page, of the relay and of
the two together. The library's documentation is its [wiki](https://github.com/sebesjoberg/logkit/wiki) and its
[API reference](https://sebesjoberg.github.io/logkit/).

## Run it

Requires Node 24.2 or later.

```sh
npm install
npm run dev
```

The page is on `http://127.0.0.1:5173` and the relay on `http://127.0.0.1:8787`. The page has buttons to log at
each level, throw an uncaught error, reject a promise and call the relay through a traced `fetch`, which also sends
the relay a span of each request. One panel shows what the page logged, another what the relay received.

[Open in StackBlitz](https://stackblitz.com/github/sebesjoberg/logkit-demo) to try it without installing anything. It
starts the page and the relay in the browser; Grafana and the tests that need Chromium do not run there.

## What is where

| Path                   | What it is                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `src/log.ts`           | The page's logging and tracing: one `createTelemetry` call with three sinks, a span sink and a `redact` list, and its traced `fetch`. |
| `src/panel-sink.ts`    | A custom sink that lists the latest records in the page.                                                                              |
| `src/errors.ts`        | The page's own handlers for uncaught errors and unhandled rejections.                                                                 |
| `src/*.test.ts`        | Tests of the page's logging code, run in Chromium.                                                                                    |
| `relay/server.ts`      | The backend: logkit's `createRelayHandler` at `/api/logkit` takes the page's records and spans and can forward them as OTLP.          |
| `relay/server.test.ts` | Tests of the relay over HTTP.                                                                                                         |
| `relay/log.ts`         | The relay's own logging; each line carries the trace id of its request. `LOG_FORMAT=json` prints one JSON per line with `jsonLines()`. |
| `e2e/`                 | Playwright tests that drive the page and check what the relay received.                                                               |
| `docker-compose.yml`   | Grafana with Loki and Tempo.                                                                                                          |

## Grafana

```sh
docker compose up -d
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318 npm run dev
```

In PowerShell, set the variable first: `$env:OTEL_EXPORTER_OTLP_ENDPOINT = "http://127.0.0.1:4318"`. The stack needs
about half a minute before it answers. The relay's first line says where it forwards to.

Open `http://127.0.0.1:3000`, click a few buttons in the page, and look in Explore for:

- `{service_name="demo-web"}` in Loki: the page's records from `warn` up. Each has `tenant` and `user_id`, which the
  relay stamps, and what the browser sent under `client_`.
- `{service_name="demo-web"} | client_Customer_token="[redacted]"` in Loki: the warning with fields; the token was
  redacted in the page.
- `{service_name="demo-web"} | trace_id!=""` in Loki: the failed `/api/work` calls. The `trace_id` link of a record
  opens its trace in Tempo.
- `{resource.service.name="demo-web" && kind=client} > {resource.service.name="demo-relay" && kind=server}` in Tempo:
  the `/api/work` calls, each a trace of two spans. The page's span of the request is the root and the relay's span
  of handling it is its child. Add `&& status=error` inside the first braces for the failed calls only.

![Grafana Explore with the demo's records in Loki and the fields of one of them](docs/grafana-logs.png)

The records in Loki, with the fields of a failed `/api/work` call.

![The trace of a failed request in Tempo, with the page's span and the relay's span](docs/grafana-trace.png)

The trace of a failed call, found by its record's `trace_id`: the page's span and, under it, the relay's.

`npm run check:grafana` sends one record and one traced request with its span through the running relay. It checks
that Loki has the record with the stamped fields and that Tempo has the trace with the page's span as the parent of
the relay's. Stop the stack with `docker compose down`.

## Tests

| Command              | What it covers                                                                                                              |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `npm run test:web`   | The page's logging code in Chromium (Vitest browser mode): panel sink, error handlers, redaction, levels, HTTP sink, spans. |
| `npm run test:relay` | The relay over HTTP on a free port (`node --test`): validation, server-stamped identity, trace ids, spans, OTLP forwarding. |
| `npm run test:e2e`   | The page and the relay together (Playwright); it starts both.                                                               |

`npm test` runs all three. The first and the last need Chromium once: `npx playwright install chromium`.

Code that logs is tested by giving its logger a `getMemorySink()` and asserting on the sink's `records`. That is
why `createAppTelemetry` and `createRelayLogger` take their sinks as an argument. Spans are tested the same way:
`createAppTelemetry` takes a span sink too, and a test gives it a `getMemorySpanSink()`.

## Development

| Command             | What it does                                            |
| ------------------- | ------------------------------------------------------- |
| `npm run typecheck` | Type-check the page, the relay and the tests.           |
| `npm run lint`      | oxlint, with logkit's lint rules, and the format check. |

## License

[MIT](LICENSE)
