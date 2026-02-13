import { describe, expect, it, vi } from 'vitest';
import { IngestEventUseCase } from '../src/application/ingest-event.js';
import type {
  ClaimResult,
  IdempotencyRepositoryPort,
  QueuePublisherPort
} from '../src/application/ports.js';
import type { EventEnvelope } from '../src/domain/events.js';

const buildEvent = (): EventEnvelope => ({
  eventId: 'event-1',
  eventType: 'tracking_update',
  shipmentId: 'shipment-001',
  orderId: 'order-001',
  occurredAt: new Date().toISOString(),
  receivedAt: new Date().toISOString(),
  payload: {}
});

describe('IngestEventUseCase', () => {
  it('enqueues a newly claimed event', async () => {
    const claimResult: ClaimResult = {
      isNew: true,
      record: {
        eventId: 'event-1',
        status: 'RECEIVED',
        attemptCount: 0,
        createdAt: new Date(),
        updatedAt: new Date()
      }
    };

    const idempotencyRepo: IdempotencyRepositoryPort = {
      claim: vi.fn().mockResolvedValue(claimResult),
      releaseClaim: vi.fn().mockResolvedValue(undefined),
      markProcessing: vi.fn(),
      markProcessed: vi.fn(),
      markFailed: vi.fn(),
      markDlq: vi.fn(),
      findByEventId: vi.fn(),
      getStatusSummary: vi.fn()
    };

    const queue: QueuePublisherPort = {
      enqueue: vi.fn().mockResolvedValue(undefined)
    };

    const useCase = new IngestEventUseCase(idempotencyRepo, queue);
    const result = await useCase.execute(buildEvent());

    expect(result.status).toBe('queued');
    expect(queue.enqueue).toHaveBeenCalledTimes(1);
  });

  it('short-circuits duplicates without enqueueing', async () => {
    const claimResult: ClaimResult = {
      isNew: false,
      record: {
        eventId: 'event-1',
        status: 'PROCESSED',
        attemptCount: 1,
        createdAt: new Date(),
        updatedAt: new Date()
      }
    };

    const idempotencyRepo: IdempotencyRepositoryPort = {
      claim: vi.fn().mockResolvedValue(claimResult),
      releaseClaim: vi.fn().mockResolvedValue(undefined),
      markProcessing: vi.fn(),
      markProcessed: vi.fn(),
      markFailed: vi.fn(),
      markDlq: vi.fn(),
      findByEventId: vi.fn(),
      getStatusSummary: vi.fn()
    };

    const queue: QueuePublisherPort = {
      enqueue: vi.fn().mockResolvedValue(undefined)
    };

    const useCase = new IngestEventUseCase(idempotencyRepo, queue);
    const result = await useCase.execute(buildEvent());

    expect(result.status).toBe('duplicate');
    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  it('releases claim when enqueue fails so retries can recover', async () => {
    const claimResult: ClaimResult = {
      isNew: true,
      record: {
        eventId: 'event-1',
        status: 'RECEIVED',
        attemptCount: 0,
        createdAt: new Date(),
        updatedAt: new Date()
      }
    };

    const idempotencyRepo: IdempotencyRepositoryPort = {
      claim: vi.fn().mockResolvedValue(claimResult),
      releaseClaim: vi.fn().mockResolvedValue(undefined),
      markProcessing: vi.fn(),
      markProcessed: vi.fn(),
      markFailed: vi.fn(),
      markDlq: vi.fn(),
      findByEventId: vi.fn(),
      getStatusSummary: vi.fn()
    };

    const queue: QueuePublisherPort = {
      enqueue: vi.fn().mockRejectedValue(new Error('redis unavailable'))
    };

    const useCase = new IngestEventUseCase(idempotencyRepo, queue);

    await expect(useCase.execute(buildEvent())).rejects.toThrow('redis unavailable');
    expect(idempotencyRepo.releaseClaim).toHaveBeenCalledWith('event-1');
  });
});
