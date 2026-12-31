# Measurements for your own monitoring tool

For people who already watch their systems in a tool such as Grafana Cloud, Honeycomb, Axiom or Sentry. 2mem can send it one line for each
request. **It is off until you switch it on**, and most people never need it: your 2mem page shows
[how much of the daily allowance is used](allowance.md), and your AI tells you when [something is wrong](regular-check.md).

## What is sent, and what is not

```
{"version":"2.0.0","what":"searches","result":"ok","ms":42,"rows_read":1871,"rows_written":1,"characters":5120}
```

| In the line | What it means |
|---|---|
| `what` | The kind of request: searches, lists, reading documents, saving, sign-ins, your 2mem page, connected AIs, or work in the background |
| `result` | ok, saved, suggested, asked, refused, failed, or paused |
| `agent` | The short name you gave an [agent](agents.md). Left out for your own AIs |
| `ms` | How long the answer took, in milliseconds |
| `rows_read`, `rows_written` | What it used of the database's daily allowance |
| `characters` | How long the answer was |

**Never sent:** titles, texts, file names, what you searched for, addresses, or who you are. Cloudflare adds the name of the
program, its version, the time, and which of its data centers answered, which is usually one near you. Cloudflare's own line for each request
would say much more, so 2mem switches that off here. While this is on, the messages about errors are cut down to a few fixed words, because an error can name a document. So
switch it off when you are looking for the cause of a problem.

## Switch it on

1. In your monitoring tool, look up its address for logs by **OpenTelemetry** (OTLP) and the key it wants.
   [Cloudflare lists them](https://developers.cloudflare.com/observability/export/opentelemetry/) for many tools.
2. In Cloudflare, open **Observability**, then **Destinations**, and press **Add destination**. Give it a name such as `my-tool`, choose
   **Logs** as the type, and fill in the address and the key. Do not make one for **Traces**: those would contain file names. 2mem keeps
   traces off.
3. Open **Workers & Pages**, then your 2mem, then **Settings** and **Build**. Under **Build variables and secrets**, add one with the name
   `MEASUREMENTS_TO` and, as its value, the name of your destination.
4. Go back to your 2mem there, open its latest build, and press **Retry**.

The first lines arrive a few minutes later. An update leaves this as it is.

To switch it off, delete the build variable and press **Retry** again.

## What it costs

At Cloudflare, nothing on the free plan: logs have a daily limit there, and when it is reached, no more are taken until the next day. Your
monitoring tool has its own prices.
