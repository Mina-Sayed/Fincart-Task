import pino from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IngestEventUseCase } from '../src/application/ingest-event.js';
import type { IdempotencyRepositoryPort } from '../src/application/ports.js';
import type { AppEnv } from '../src/config/env.js';
import { signPayload } from '../src/infrastructure/security/hmac.js';
import { buildServer } from '../src/interfaces/http/server.js';

const env: AppEnv = {
  NODE_ENV: 'test',
  PORT: 3000,
  HMAC_SECRET: 'supersecretkey-supersecretkey',
  SIGNATURE_TOLERANCE_SECONDS: 300,
  REDIS_URL: 'redis://localhost:6379',
  MONGO_URL: 'mongodb://localhost:27017',
  MONGO_DB_NAME: 'fincart_gateway',
  EVENT_QUEUE_NAME: 'events_process',
  DLQ_QUEUE_NAME: 'events_dlq',
  WORKER_CONCURRENCY: 20,
  WORKER_ATTEMPTS: 5,
  WORKER_BACKOFF_MS: 1000,
  ROUTING_DELAY_MS: 2000,
  ROUTING_RANDOM_FAILURE_RATE: 0,
  APP_BASE_URL: 'http://localhost:3000'
};

const logger = pino({ level: 'silent' });

describe('server signature verification', () => {
  const serversToClose: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    await Promise.all(serversToClose.map((server) => server.close()));
    serversToClose.length = 0;
  });

  it('accepts signatures built from the exact raw JSON payload formatting', async () => {
    const execute = vi.fn().mockResolvedValue({
      eventId: 'evt-raw-1',
      status: 'queued',
      idempotencyStatus: 'RECEIVED'
    });

    const ingestEventUseCase = {
      execute
    } as unknown as IngestEventUseCase;

    const idempotencyRepository: IdempotencyRepositoryPort = {
      claim: vi.fn(),
      releaseClaim: vi.fn(),
      markProcessing: vi.fn(),
      markProcessed: vi.fn(),
      markFailed: vi.fn(),
      markDlq: vi.fn(),
      findByEventId: vi.fn(),
      getStatusSummary: vi.fn()
    };

    const app = await buildServer({
      env,
      logger,
      ingestEventUseCase,
      idempotencyRepository
    });
    serversToClose.push(app);

    const rawBody = JSON.stringify(
      {
        eventType: 'tracking_update',
        shipmentId: 'shipment-001',
        orderId: 'order-001',
        occurredAt: new Date().toISOString(),
        payload: {
          status: 'in_transit'
        }
      },
      null,
      2
    );
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = signPayload(rawBody, timestamp, env.HMAC_SECRET);

    const response = await app.inject({
      method: 'POST',
      url: '/v1/events',
      headers: {
        'content-type': 'application/json',
        'x-event-id': 'evt-raw-1',
        'x-timestamp': String(timestamp),
        'x-signature': signature
      },
      payload: rawBody
    });

    expect(response.statusCode).toBe(202);
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
