
  ## Resilient Event Orchestration Gateway (Greenfield) — Decision-Complete Build Plan

  ### Summary

  Build a greenfield Node.js + TypeScript modular monolith that exposes a thin, secure ingestion API, immediately enqueues jobs in BullMQ (Redis), and processes events asynchronously with
  controlled worker concurrency. Use MongoDB for shipment/order state lookups and idempotency records. Include retries with exponential backoff, DLQ handling, Docker Compose infra, and
  reproducible load-proof artifacts for 100 concurrent requests with zero ingestion failures.

  ### Architecture and Module Boundaries

  1. API Layer (src/interfaces/http)
      - Fastify server (chosen for low-latency request handling).
      - POST /v1/events endpoint only.
      - Responsibilities: HMAC auth, minimal schema validation, idempotency pre-check/claim, enqueue, immediate ACK.
      - No business logic beyond admission control and enqueue.
  2. Application Layer (src/application)
      - IngestEventUseCase: verifies admissibility and pushes queue job.
      - ProcessEventUseCase: executes orchestration flow in worker.
      - RoutingDecisionService: abstraction over simulated high-latency routing dependency.
  3. Domain Layer (src/domain)
      - Entities/value objects for EventEnvelope, Shipment, Order, ProcessingResult.
      - Domain errors (InvalidSignatureError, DuplicateEventError, TransientRoutingError, etc.).
  4. Infrastructure Layer (src/infrastructure)
      - Redis/BullMQ queue + worker + queue events.
      - Mongo repositories:
          - Shipment/Order read models.
          - Idempotency store.
          - Processing log/audit store.
      - Simulated routing adapter with 2s delay + controlled transient failure toggle.
      - Logger + metrics hooks.

  ### Public Interfaces / Contracts

  1. HTTP Ingestion
      - POST /v1/events
      - Required headers:
          - X-Event-Id (idempotency key; unique per producer event)
          - X-Signature (HMAC SHA-256 signature)
          - X-Timestamp (unix seconds, replay window check)
  - Body (minimal required fields):
          - eventType: string
          - shipmentId: string
          - orderId: string
          - occurredAt: string (ISO)
          - payload: object
      - Responses:
          - 202 Accepted with { eventId, status: "queued" }
          - 401 Unauthorized invalid/expired signature
          - 400 Bad Request malformed request
          - 409 Conflict duplicate already finalized (optional; otherwise return 202 idempotent ack, see assumption below)
  2. Queue Job Shape (event.process)
      - { eventId, eventType, shipmentId, orderId, occurredAt, payload, receivedAt }
  3. Internal Persistence Collections
      - idempotency_records
          - eventId (unique index), status (RECEIVED|PROCESSING|PROCESSED|FAILED|DLQ), attemptCount, lastError, timestamps.
      - shipments, orders (read-model lookup).
      - event_processing_audit for observability trail.

  ### Processing and Flow Control

  1. Ingestion path:
      - Verify HMAC + timestamp replay window.
      - Validate minimal payload shape.
      - Upsert idempotency claim on eventId (atomic unique constraint).
      - Enqueue BullMQ job with jobId = eventId.
      - Return 202 quickly (target <150ms).
  2. Worker path:
      - Concurrency fixed by env (default WORKER_CONCURRENCY=20).
      - Load shipment/order from Mongo.
      - Call simulated routing service (~2s latency).
      - Persist processing result + mark idempotency PROCESSED.
      - If transient failure: throw to BullMQ retry pipeline.
      - If retries exhausted: move to failed queue/DLQ and mark idempotency DLQ.
  3. Backpressure controls:
      - Queue absorbs bursts.
      - Worker concurrency bounded.
      - Optional rate limiter in BullMQ for routing dependency protection.

    ### Retry, Backoff, DLQ Strategy

  1. BullMQ job options:
      - attempts: 5
      - Backoff exponential: base delay 1000ms, jitter enabled.
  2. Classify errors:
      - Transient (routing timeout/5xx simulation) => retry.
      - Permanent (schema/state not found) => fail fast to DLQ.
  3. DLQ:
      - Separate queue events:dlq.
      - Include metadata: original payload, error stack, attempt history.
      - README section to explain replay policy: manual replay script reading DLQ and re-enqueueing with same eventId safeguards.

  ### Eventual Consistency Model

  1. API acknowledges only durable enqueue, not business completion.
  2. Processing state observable through idempotency/audit records.
  3. Duplicate arrivals return consistent idempotent behavior without re-running business logic.
  4. README explains consistency guarantees and expected delay under backlog.

  ### Idempotency Design

  1. Primary key: X-Event-Id.
  2. Guarantees:
      - Enqueue once via deterministic jobId=eventId.
      - Process once via Mongo idempotency_records state machine + unique index.
  3. Duplicate behavior:
      - If already PROCESSED/PROCESSING, skip business execution and return prior state/ack.

  ### Repo and Infra Deliverables

  1. Docker Compose
      - Services: app, redis, mongo.
      - Healthchecks for redis/mongo before app worker boot.
      - .env.example with required vars (HMAC_SECRET, Mongo/Redis URLs, concurrency, retry settings).
  2. Scripts in package.json
      - dev, build, start
      - lint, typecheck, test
      - load:test (100 concurrent requests runner)
      - seed (insert sample shipment/order state)
  3. Load proof artifacts
   - scripts/load-test.js (or k6 script) issues 100 concurrent signed events.
      - Capture output/log excerpt showing:
          - 100/100 HTTP success acknowledgments
          - queued count = 100
          - retries occurred and eventually succeeded (or explicitly DLQ’d as expected)
      - Save evidence path in README (and optional artifacts/load-proof.log).

  ### Testing Plan (Acceptance Scenarios)

  1. Unit tests
      - HMAC verifier success/failure/replay window.
      - Idempotency state transitions.
      - Retry policy classification (transient vs permanent).
  2. Integration tests
      - POST /v1/events returns 202 under valid signature.
      - Duplicate X-Event-Id does not re-run processing logic.
      - Worker performs Mongo lookup + routing call + success persistence.
      - Transient routing failures trigger exponential retries and eventual success.
      - Exhausted attempts send job to DLQ and mark record DLQ.
  3. Performance-oriented check
      - Ingestion p95 under 150ms in local compose conditions for 100 concurrent requests (ack path only).

  ### Documentation Deliverables

  1. README.md sections:
      - Architecture overview and request lifecycle.
      - Runbook (docker compose up, seed, test, load proof).
      - DLQ strategy and replay approach.
      - Eventual consistency guarantees.
      - Failure modes and observability.
  2. PROMPTS.md:
      - Record AI prompts used for architecture/code decisions, as required.

  ### Assumptions and Defaults (Locked)

  1. Repository is greenfield; full scaffold is in scope.
  2. Runtime: Node.js + TypeScript, HTTP framework: Fastify.
  3. Queue: BullMQ with Redis.
  4. DB: MongoDB for state lookup and idempotency persistence.
  5. Idempotency key: X-Event-Id header.
  6. Validation mode: minimal required fields (not strict full JSON schema).
  7. Load-proof format: scripted run + log excerpt prioritized over screenshots.
  8. Duplicate ingestion default: return 202 idempotent acknowledgment unless a hard conflict policy is explicitly required later.


