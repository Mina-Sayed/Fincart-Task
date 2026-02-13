import { mkdir, writeFile } from 'node:fs/promises';
import { getEnv } from '../src/config/env.js';
import { signPayload } from '../src/infrastructure/security/hmac.js';

interface LoadEvent {
  eventId: string;
  body: {
    eventType: string;
    shipmentId: string;
    orderId: string;
    occurredAt: string;
    payload: Record<string, unknown>;
  };
}

const TOTAL_EVENTS = 100;
const POLL_INTERVAL_MS = 1000;
const POLL_TIMEOUT_MS = 120_000;

const env = getEnv();

const createEvents = (): LoadEvent[] => {
  const base = Date.now();

  return Array.from({ length: TOTAL_EVENTS }, (_, index) => {
    const eventId = `load-${base}-${index.toString().padStart(3, '0')}`;
    const simulateTransientFailures = index % 15 === 0 ? 2 : 0;

    return {
      eventId,
      body: {
        eventType: 'tracking_update',
        shipmentId: 'shipment-001',
        orderId: 'order-001',
        occurredAt: new Date().toISOString(),
        payload: {
          status: 'in_transit',
          checkpoint: index,
          simulateTransientFailures
        }
      }
    };
  });
};

const sendEvent = async (event: LoadEvent): Promise<{ ok: boolean; status: number; latency: number }> => {
  const timestamp = Math.floor(Date.now() / 1000);
  const rawBody = JSON.stringify(event.body);
  const signature = signPayload(rawBody, timestamp, env.HMAC_SECRET);

  const start = Date.now();
  const response = await fetch(`${env.APP_BASE_URL}/v1/events`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-event-id': event.eventId,
      'x-signature': signature,
      'x-timestamp': String(timestamp)
    },
    body: rawBody
  });

  return {
    ok: response.ok,
    status: response.status,
    latency: Date.now() - start
  };
};

interface EventStatusSnapshot {
  status: string;
  attemptCount: number;
}

const fetchStatus = async (eventId: string): Promise<EventStatusSnapshot> => {
  const response = await fetch(`${env.APP_BASE_URL}/v1/events/${eventId}`);
  if (!response.ok) {
    return { status: 'UNKNOWN', attemptCount: 0 };
  }

  const body = (await response.json()) as { status: string; attemptCount: number };
  return {
    status: body.status,
    attemptCount: body.attemptCount
  };
};

const waitForCompletion = async (
  eventIds: string[]
): Promise<{
  counts: Record<string, number>;
  maxAttemptCount: number;
  eventsWithRetries: number;
}> => {
  const start = Date.now();

  while (Date.now() - start <= POLL_TIMEOUT_MS) {
    const snapshots = await Promise.all(eventIds.map((eventId) => fetchStatus(eventId)));
    const counts = snapshots.reduce<Record<string, number>>((acc, snapshot) => {
      acc[snapshot.status] = (acc[snapshot.status] ?? 0) + 1;
      return acc;
    }, {});
    const maxAttemptCount = snapshots.reduce(
      (maxValue, snapshot) => Math.max(maxValue, snapshot.attemptCount),
      0
    );
    const eventsWithRetries = snapshots.filter((snapshot) => snapshot.attemptCount > 1).length;

    const completed = (counts.PROCESSED ?? 0) + (counts.DLQ ?? 0);
    if (completed === eventIds.length) {
      return {
        counts,
        maxAttemptCount,
        eventsWithRetries
      };
    }

    await new Promise((resolve) => {
      setTimeout(resolve, POLL_INTERVAL_MS);
    });
  }

  throw new Error(`Timed out waiting for completion after ${POLL_TIMEOUT_MS}ms`);
};

const run = async (): Promise<void> => {
  const events = createEvents();
  const start = Date.now();

  const responses = await Promise.all(events.map((event) => sendEvent(event)));
  const successfulAcks = responses.filter((response) => response.ok).length;
  const failedAcks = responses.length - successfulAcks;
  const maxLatency = Math.max(...responses.map((response) => response.latency));
  const avgLatency =
    responses.reduce((sum, response) => sum + response.latency, 0) / responses.length;

  if (failedAcks > 0) {
    throw new Error(`Ingress failures detected: ${failedAcks}`);
  }

  const completion = await waitForCompletion(events.map((event) => event.eventId));
  const processed = completion.counts.PROCESSED ?? 0;
  const dlq = completion.counts.DLQ ?? 0;

  const lines = [
    `timestamp=${new Date().toISOString()}`,
    `total_events=${events.length}`,
    `ack_success=${successfulAcks}`,
    `ack_failures=${failedAcks}`,
    `processed=${processed}`,
    `dlq=${dlq}`,
    `events_with_retries=${completion.eventsWithRetries}`,
    `max_attempt_count=${completion.maxAttemptCount}`,
    `max_ingestion_latency_ms=${maxLatency}`,
    `avg_ingestion_latency_ms=${avgLatency.toFixed(2)}`,
    `total_runtime_ms=${Date.now() - start}`,
    `status_breakdown=${JSON.stringify(completion.counts)}`
  ];

  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/load-proof.log', `${lines.join('\n')}\n`, 'utf8');

  console.log(lines.join('\n'));

  if (processed !== TOTAL_EVENTS || dlq !== 0) {
    throw new Error('Load test did not finish with 100 processed and 0 DLQ');
  }
};

run().catch((error) => {
  console.error('Load test failed', error);
  process.exit(1);
});
