---
name: analyze-server-logs
description: "Analyze a Zulip server's production logs (server.log, slow_queries.log, errors.log, and PostgreSQL logs) to investigate slow requests, errors, load, or outages. Use when the user shares or asks about these log files, or asks to query Zulip Cloud's logs in Loki or Grafana."
---

# Analyze Zulip server logs

The formats below are the same on every Zulip server. Zulip Cloud
also loads these logs into Loki; see the last section.

## Privacy

Logs contain IP addresses, user IDs, and organization names.
PostgreSQL logs also contain message content and email addresses,
in the string constants of SQL statements. Do not commit log files,
paste them into issues or chat, or send them to other services. When
you report results, quote only the lines you need.

## Log files

All timestamps are UTC.

| File                                   | Contents                                                                                                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/var/log/zulip/errors.log`            | Warnings and errors, with tracebacks. Look here first for errors.                                                                                                   |
| `/var/log/zulip/server.log`            | A line for each request, and warnings, errors, and tracebacks, from Django and Tornado. Rotated daily; `server.log.1` is not compressed, and older files are `.gz`. |
| `/var/log/zulip/slow_queries.log`      | The request lines for requests that took at least 1.2 seconds (5 seconds for the `/activity` pages). Rotated at 25 MB.                                              |
| `/var/log/postgresql/postgresql-*.log` | SQL statements that took at least 500 ms, and database errors.                                                                                                      |

`docs/production/troubleshooting.md` describes the other files in
`/var/log/zulip/`.

## server.log and slow_queries.log

Each entry starts with a timestamp. A line without a timestamp, such
as a line of a traceback, belongs to the entry before it.

```text
2026-12-08 14:03:22.517 INFO [zr] 192.0.2.10      GET     200  86ms (db: 12ms/9q) /json/messages (8@example via website)
2026-12-08 14:03:23.004 INFO [zr:9800] 192.0.2.11      GET     200 31ms (lp: 49.8s) /json/events [1765203803:0] (12@example via ZulipMobile/28.1)
2026-12-08 14:03:25.118 WARN [zulip.auth] ...
```

The parts of a request line are:

- The timestamp, and the level: `DEBG`, `INFO`, `WARN`, `ERR`, or
  `CRIT`.
- The logger, in brackets. `zr` is a request line; `zr:9800` is a
  request line from the Tornado process on port 9800. Other entries
  show the Python logger name, or nothing for the root logger.
- The client IP address, the HTTP method, and the HTTP status.
- The time to process the request, in `ms` or `s`.
- Optional timings, each `(name: time)` or `(name: time/count)`:
  - `db`: time in database queries, and the number of queries. This
    does not include the Python time to process the results.
  - `mem`: time in memcached requests.
  - `md`: time to render Markdown.
  - `ai`: time in requests to AI models.
  - `+start`: time to start the Django process, for its first request.
  - `lp`: for a long-polling request to `/json/events`, the total
    time, which includes the wait for events. The main time does not
    include the wait.
- The path, and optional extra data in brackets.
- `(requester via client)`. The requester is one of:
  - `<user ID>@<subdomain>`, with `root` for the root domain.
  - `unauth@<subdomain>`, when nobody is logged in.
  - `zulip-server:<UUID>`, for a self-hosted server that uses the
    push notification service.

  The client is the client name, with its version if it sent one.

After some 4xx responses (not 401, 404, or 405), a second line,
`status=400, data=..., uid=...`, gives the error message.

To analyze these files:

- `scripts/log-search` finds the requests for an IP address, user ID,
  organization, path, or status; see `docs/subsystems/logging.md`.
- For statistics, such as the slowest endpoints, write a script which
  reads the file one line at a time. The regular expressions in
  `puppet/kandra/templates/vector_loki.toml.template.erb` parse each
  part of the line. To group requests by endpoint, replace each
  numeric path segment with `{id}`.
- Read rotated files with `zcat`.

## PostgreSQL logs

```text
2026-12-08 14:05:41.207 UTC [6936d3a1.1f2c]: [12-1] LOG:  duration: 2051.338 ms  statement: SELECT ...
```

The prefix is the timestamp, the session ID, and the line number in
the session. A statement continues on lines which start with a tab.
To find the slowest kinds of queries, replace the constants in each
statement with `?`, and group the statements by the result.

## Zulip Cloud: logs in Loki

Loki keeps 30 days of the logs from Zulip Cloud's app frontends and
database servers, and the access logs of its load balancers (ALBs);
chat.zulip.org is not included. Lines arrive in Loki about 30 to 75
seconds after the server writes them. ALB lines arrive 5 to 10
minutes after the request, since each ALB writes a log file every 5
minutes.

To query Loki from Claude Code, connect to Grafana's MCP server; see
`puppet/kandra/manifests/grafana_mcp.pp`. Use `query_loki_logs`, with
the UID of the Loki data source from `list_datasources`. Always give
`startRfc3339` and `endRfc3339`; the default is only the last hour.

Each line has these labels:

- `host`: for ALB lines, the name of the ALB
- `service`: `server`, `slow_queries`, `postgresql`, or `alb`
- `level`: `debug`, `info`, `warning`, `error`, or `critical`. ALB
  lines are `error` for 5xx responses, and `info` otherwise.

Loki adds `service_name`, `detected_level`, and `__stream_shard__`;
ignore them.

Request lines also have these fields, as structured metadata:
`duration_ms`, `db_ms`, `db_queries`, `method`, `status`, `path`,
`endpoint` (the path with `{id}` for each numeric segment), `realm`,
`requester`, `client`, and `logger`. PostgreSQL lines have
`severity`, `session`, `duration_ms`, and, for statements,
`query_id`, which is the same for statements that differ only in
their constants. The database servers replace each string constant
with `'?'` before they upload the logs.

ALB lines have `duration_ms`, `method`, `status`, `target_status`,
`error_reason`, `path`, `endpoint`, `domain`, `client_ip`, `target`,
`user_agent`, `received_bytes`, and `sent_bytes`. `status` is the
ALB's response to the client, and `target_status` is the app
frontend's response to the ALB; it is missing if the app frontend
did not respond. `target` is the app frontend's IP address.
`duration_ms` is the time from when the ALB got the request to when
it started to send the response, and is missing if the ALB got no
response from the app frontend. Unlike in `server.log`, for
`/json/events` it includes the long-poll wait. The Prometheus host
removes the query strings from ALB lines, since they can contain API
keys.

A filter such as `| duration_ms > 1000` compares numbers as numbers.
Some useful queries:

```logql
# Slowest endpoints, by total time
topk(10, sum by (endpoint) (sum_over_time({service="server"} | endpoint != "" | unwrap duration_ms [1h])))

# 99th percentile time of one endpoint
quantile_over_time(0.99, {service="server"} | endpoint="/json/messages" | unwrap duration_ms [1h]) by (endpoint)

# 5xx responses, by endpoint
sum by (endpoint, status) (count_over_time({service="server"} | status=~"5.." [15m]))

# Organizations that use the most database time
topk(10, sum by (realm) (sum_over_time({service="server"} | db_ms != "" | unwrap db_ms [1h])))

# Slowest kinds of SQL queries; then get examples with | query_id="..."
topk(10, sum by (query_id) (sum_over_time({service="postgresql"} | query_id != "" | unwrap duration_ms [1h])))

# Requests on each host
sum by (host) (count_over_time({service="server"} [5m]))

# Errors and their tracebacks
{service="server", level=~"error|critical"}

# One user's failed requests
{service="server"} | requester="8@example" | status=~"5.."

# Requests that failed in the ALB, with no response from an app frontend
sum by (status, error_reason, target) (count_over_time({service="alb", level="error"} | target_status="" [15m]))

# 99th percentile time on each app frontend, as the ALB measures it
quantile_over_time(0.99, {service="alb"} | endpoint != "/json/events" | duration_ms != "" | unwrap duration_ms [5m]) by (target)
```

Avoid these problems:

- Aggregate every metric query with `sum by (...)` or `topk`.
  Without this, each combination of fields is a separate series, and
  the query fails at 20000 series.
- Loki does not index the text of lines. A query reads every line in
  the streams and time range that it selects, so select a `service`,
  and a `host` if you can, and keep the time range short.
- Loki drops a line which is an exact copy of the line before it in
  the same stream.
