# MCP Events

Connect Inspector to `/mcp` and open **Events → company_info.changed**. Discovery works before credentials are configured.

## Configuration

Set these values in `apps/web/.env` locally and in the deployment environment for a hosted test.

| Variable | Value |
| --- | --- |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Upstash Redis REST endpoint and read/write credential |
| `QSTASH_TOKEN` | Publish token for the QStash instance |
| `QSTASH_URL` | Optional regional QStash API URL. Omit it to use the SDK’s default EU endpoint. For a US instance, set its regional URL. |
| `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` | That instance’s two signing keys for requests to the project |
| `MCP_EVENTS_SECRET_KEY` | Stable encryption key for stored subscriber secrets. Generate once with `openssl rand -base64 32`. Use the same value on every instance. |
| `MCP_EVENTS_DELIVERY_URL` | Overrides the Vercel default `https://<VERCEL_PROJECT_PRODUCTION_URL>/api/events`. Without a Vercel production domain, set the full public delivery URL, e.g. `https://your-app.example/api/events`. |
| `MCP_EVENTS_TOKEN` | Bearer credential for this single-principal demo. Generate with `openssl rand -hex 32`. |

## Subscribe and receive

1. After setting the variables, start or restart `pnpm run dev` from the repository root. This starts both Next.js and Inspector. In Inspector’s connection settings for `http://localhost:3000/mcp`, add the `Authorization` header with the value `Bearer <MCP_EVENTS_TOKEN>` (use the token from `apps/web/.env`), then connect or reconnect.
2. Subscribe to `company_info.changed` with arguments such as `{"symbol":"AAPL"}`. ChatGPT supplies its own callback and webhook signing secret in the subscription. In Inspector, enter a public HTTPS receiver that verifies the signature and echoes the verification challenge.
3. When a watched field changes, Supabase calls `/api/events/company-info`. QStash posts each matching delivery to `/api/events`, where the Toolkit verifies QStash’s signature and signs the event for the subscriber.
4. Wait for the subscription response before unsubscribing. With Toolkit 0.3.0, an unsubscribe sent while the verification challenge is pending can be followed by the earlier subscribe writing the record. If the two overlap, repeat the unsubscribe after the subscribe finishes. A queued delivery whose subscription has been removed is skipped.

## Company information updates

The event compares the same 18 fields selected by `get_company_info`. A single update can change multiple fields. Each change contains the field name and its old and new values. For `longBusinessSummary`, only the field name is sent. A symbol change reaches subscribers to either ticker with the same event ID.

Set `SUPABASE_WEBHOOK_SECRET` in `apps/web/.env` locally and in the deployment environment. Generate it with `openssl rand -hex 32`. In Supabase Database Webhooks, configure an `UPDATE` webhook for `public.company_info` pointing to `POST https://your-app.example/api/events/company-info`. Set the `Authorization` header to `Bearer <SUPABASE_WEBHOOK_SECRET>`. Supabase sends the old and new rows as `old_record` and `record`. The existing Redis and QStash delivery settings above apply.

The endpoint returns `204` when no watched field changed or neither row has a ticker. It returns `202` with an `eventId` after processing a change and queuing any matching deliveries. QStash retries keep that ID. Reposting the database webhook generates a new event ID.

## Verification

With Redis credentials configured and Next.js on port 3000, run `pnpm vitest run apps/web/tests/events apps/web/tests/transport-compatibility.test.ts`. The delivery test isolates its Redis keys, intercepts QStash publishes and exercises the delivery handler with signed requests.
