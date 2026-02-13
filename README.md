# Fincart Event Orchestration Gateway

A resilient asynchronous event-ingestion gateway for logistics events.

The service accepts signed HTTP events, acknowledges quickly, and processes events in the background with retries and DLQ handling.

## What This Project Solves

- Protects ingestion with HMAC signatures and replay-window validation.
- Handles bursts safely by decoupling ingress from processing using Redis + BullMQ.
- Guarantees idempotent behavior using `X-Event-Id` + MongoDB unique indexing + queue `jobId`.
- Tracks processing lifecycle (`RECEIVED`, `PROCESSING`, `PROCESSED`, `FAILED`, `DLQ`) for observability.

## High-Level Architecture

- **HTTP API (Fastify):** receives and validates events.
- **Queue (BullMQ on Redis):** buffers work and applies retry/backoff.
- **Worker:** executes business processing asynchronously.
- **MongoDB:** stores idempotency records, lookup state (`shipments`, `orders`), and audit entries.
- **Routing Adapter:** simulated dependency with latency and controllable transient/permanent failures.

## End-to-End Request Flow

1. Producer sends `POST /v1/events` with:
   - `X-Event-Id`
   - `X-Timestamp`
   - `X-Signature`
   - JSON body
2. API keeps the **exact raw request body** and verifies signature over:
   - `${timestamp}.${rawBody}`
3. API validates body fields with Zod.
4. API claims idempotency in Mongo (`eventId` unique).
5. If new event:
   - enqueue BullMQ job with `jobId = eventId`
   - return `202 Accepted` with `status: "queued"`
6. If duplicate event:
   - skip enqueue
   - return `202 Accepted` with `status: "duplicate"`
7. Worker consumes queued job:
   - mark status `PROCESSING`
   - load shipment/order context from Mongo
   - call routing service
8. On success:
   - mark `PROCESSED`
   - store routing result
   - append audit record
9. On transient failure:
   - BullMQ retries with exponential backoff
   - status may move through `FAILED` before succeeding
10. On terminal/permanent failure:
    - mark `DLQ`
    - push payload + error to DLQ queue

## Eventual Consistency Model

- `202 Accepted` means the event is durably admitted/enqueued, not fully processed.
- Final business result must be read from `GET /v1/events/:eventId`.

## API Contract

- OpenAPI: `docs/api/openapi.yaml`
- Postman collection: `docs/postman/Fincart-Gateway.postman_collection.json`
- Postman environment: `docs/postman/Fincart-Gateway.postman_environment.json`

### `POST /v1/events`

Required headers:
- `X-Event-Id`: idempotency key
- `X-Timestamp`: Unix timestamp in seconds
- `X-Signature`: hex HMAC SHA-256 of `${X-Timestamp}.${rawBody}`

Minimal body:

```json
{
  "eventType": "tracking_update",
  "shipmentId": "shipment-001",
  "orderId": "order-001",
  "occurredAt": "2026-02-11T22:00:00.000Z",
  "payload": {
    "status": "in_transit",
    "simulateTransientFailures": 2
  }
}
```

### `GET /v1/events/:eventId`
Returns latest status, attempt count, errors, and result.

### `GET /v1/events/summary`
Returns grouped status counts.

## Status Lifecycle

`RECEIVED -> PROCESSING -> PROCESSED`

Failure path:

`PROCESSING -> FAILED` (retryable) -> `PROCESSED` or `DLQ`

## Retry and DLQ Behavior

- Retry attempts: `WORKER_ATTEMPTS` (default 5)
- Backoff: exponential with base `WORKER_BACKOFF_MS` (default 1000ms)
- Permanent failures are marked unrecoverable and routed to DLQ directly
- DLQ queue name: `events_dlq`

## Security Model

- HMAC validation uses timing-safe comparison.
- Replay protection via `SIGNATURE_TOLERANCE_SECONDS` (default 300s).
- Signature verification uses the original raw JSON body bytes.
- Secrets are environment-driven and not stored in source code.

## Tech Stack

- Node.js 20+
- TypeScript
- Fastify
- Redis + BullMQ
- MongoDB
- Vitest + ESLint

## Project Structure

- `src/interfaces/http/` HTTP routes, validation, raw-body handling
- `src/application/` use-cases and ports
- `src/domain/` domain models and status types
- `src/infrastructure/` Mongo/Redis/BullMQ/HMAC/routing adapters
- `scripts/` seed and load-test utilities
- `test/` unit/integration-focused tests
- `docs/` OpenAPI and Postman assets

## Prerequisites

- Node.js >= 20
- npm
- Docker + Docker Compose

## Environment Setup

1. Install dependencies:

```bash
npm install
```

2. Create local env file:

```bash
cp .env.example .env
```

3. Ensure `HMAC_SECRET` is set to a strong value (minimum 16 chars).

## Running the Full Stack

Start infrastructure + app using Docker Compose:

```bash
docker compose up --build -d
```

Health check:

```bash
curl http://localhost:3000/health
```

## Seed Required Context Data

Seed shipment/order documents used by processing:

```bash
npm run seed
```

## Run Local Quality Checks (Required)

These are the official verification commands for this repository:

```bash
npm run lint
npm run typecheck
npm run test
npm run build
```

All four should pass before submission.

## Load Test (100 Concurrent Events)

Run:

```bash
npm run load:test
```

Expected output evidence is written to:

- `artifacts/load-proof.log`

Success indicators in log:

- `ack_success=100`
- `ack_failures=0`
- `processed=100`
- `dlq=0`
- `events_with_retries` may be > 0 (this is expected)

## Testing Guide for Evaluators (No-Mismatch Workflow)

Follow this exact order to avoid false failures:

1. `npm install`
2. `cp .env.example .env`
3. `docker compose up --build -d`
4. wait until `/health` returns `{"status":"ok"}`
5. `npm run seed`
6. `npm run lint`
7. `npm run typecheck`
8. `npm run test`
9. `npm run build`
10. `npm run load:test`
11. inspect `artifacts/load-proof.log`

If step 10 fails, check service health and container logs first:

```bash
docker compose ps
docker compose logs app --tail=200
```

## Notes on Duplicate Events

- Sending the same `X-Event-Id` more than once is handled idempotently.
- The system returns a duplicate acknowledgment and does not re-run business processing.

## Notes on Recent Correctness Fixes

- Signature verification now uses the exact raw request body bytes (not re-serialized JSON).
- Ingestion now releases idempotency claim if queue enqueue fails, so producer retries can re-enqueue successfully.
