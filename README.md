# logkit-demo [![MIT license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Build and Test](https://github.com/sebesjoberg/logkit-demo/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sebesjoberg/logkit-demo/actions/workflows/ci.yml)

A demo page and a relay for [logkit](https://github.com/sebesjoberg/logkit), with tests of the page, of the relay and of
the two together.

## Run it

Requires Node 24.2 or later.

```sh
npm install
npm run dev
```

The page is on `http://127.0.0.1:5173` and the relay on `http://127.0.0.1:8787`. The page has buttons to log at
each level, throw an uncaught error, reject a promise and call the relay through a traced `fetch`. One panel shows
what the page logged, another what the relay received.

## What is where

| Path                   | What it is                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `src/log.ts`           | The page's logging setup: one `createLogger` call with three sinks and a `redact` list.                             |
| `src/panel-sink.ts`    | A custom sink that lists the latest records in the page.                                                            |
| `src/errors.ts`        | The page's own handlers for uncaught errors and unhandled rejections.                                               |
| `src/*.test.ts`        | Tests of the page's logging code, run in Chromium.                                                                  |
| `relay/server.ts`      | The backend endpoint: validates batches and can forward them as OTLP.                                               |
| `relay/server.test.ts` | Tests of the relay over HTTP.                                                                                       |
| `relay/log.ts`         | The relay's own logging; each line carries the trace id of its request. `LOG_FORMAT=json` prints one JSON per line. |
| `e2e/`                 | Playwright tests that drive the page and check what the relay received.                                             |
| `docker-compose.yml`   | Grafana with Loki and Tempo.                                                                                        |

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
  opens its trace in Tempo, where `{resource.service.name="demo-relay" && status=error}` finds the same traces.

![Grafana Explore with the demo's records in Loki and the fields of one of them](docs/grafana-logs.png)

The records in Loki, with the fields of a failed `/api/work` call.

![The relay's span of the same request in Tempo](docs/grafana-trace.png)

The relay's span for that call, found by the record's `trace_id`.

`npm run check:grafana` sends one record through the running relay and checks that Loki has it with the stamped
fields. Stop the stack with `docker compose down`.

## Tests

| Command              | What it covers                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `npm run test:web`   | The page's logging code in Chromium (Vitest browser mode): panel sink, error handlers, redaction, levels, HTTP sink. |
| `npm run test:relay` | The relay over HTTP on a free port (`node --test`): validation, server-stamped identity, trace ids, OTLP forwarding. |
| `npm run test:e2e`   | The page and the relay together (Playwright); it starts both.                                                        |

`npm test` runs all three. The first and the last need Chromium once: `npx playwright install chromium`.

Code that logs is tested by giving its logger a `getMemorySink()` and asserting on the sink's `records`. That is
why `createAppLogger` and `createRelayLogger` take their sinks as an argument.

## Development

| Command             | What it does                                            |
| ------------------- | ------------------------------------------------------- |
| `npm run typecheck` | Type-check the page, the relay and the tests.           |
| `npm run lint`      | oxlint, with logkit's lint rules, and the format check. |

## License

[MIT](LICENSE)
