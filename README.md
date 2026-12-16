# logkit-demo [![MIT license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Build and Test](https://github.com/sebesjoberg/logkit-demo/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sebesjoberg/logkit-demo/actions/workflows/ci.yml)

A demo page and a relay for [logkit](https://github.com/sebesjoberg/logkit), with end-to-end tests.

## Run it

Requires Node 24 or later.

```sh
npm install
npm run dev
```

The page is on `http://127.0.0.1:5173` and the relay on `http://127.0.0.1:8787`. The page has buttons to log at
each level, throw an uncaught error, reject a promise and call the relay through a traced `fetch`. One panel shows
what the page logged, another what the relay received.

## What is where

| Path                 | What it is                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `src/log.ts`         | The page's logging setup: one `createLogger` call with three sinks and a `redact` list.                             |
| `src/panel-sink.ts`  | A custom sink that lists the latest records in the page.                                                            |
| `src/errors.ts`      | The page's own handlers for uncaught errors and unhandled rejections.                                               |
| `relay/server.ts`    | The backend endpoint: validates batches and can forward them as OTLP.                                               |
| `relay/log.ts`       | The relay's own logging; each line carries the trace id of its request. `LOG_FORMAT=json` prints one JSON per line. |
| `e2e/`               | Playwright tests that drive the page and check what the relay received.                                             |
| `docker-compose.yml` | Grafana with Loki and Tempo.                                                                                        |

## Grafana

```sh
docker compose up -d
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318 npm run dev
```

Open `http://127.0.0.1:3000`. In Explore, the Loki query `{service_name="demo-web"}` shows the logs, and a
`trace_id` from a failed `/api/work` call opens its trace in Tempo. Stop the stack with `docker compose down`.

## Development

| Command             | What it does                                                 |
| ------------------- | ------------------------------------------------------------ |
| `npm run test:e2e`  | Run the Playwright tests; they start the relay and the page. |
| `npm run typecheck` | Type-check the page, the relay and the tests.                |
| `npm run lint`      | oxlint, with logkit's lint rules, and the format check.      |

The tests need Chromium once: `npx playwright install chromium`.

## License

[MIT](LICENSE)
