import type { EventEnvelope, IdempotencyStatus } from '../domain/events.js';
import type { IdempotencyRepositoryPort, QueuePublisherPort } from './ports.js';

export interface IngestResult {
  eventId: string;
  status: 'queued' | 'duplicate';
  idempotencyStatus: IdempotencyStatus;
}

export class IngestEventUseCase {
  constructor(
    private readonly idempotencyRepository: IdempotencyRepositoryPort,
    private readonly queuePublisher: QueuePublisherPort
  ) {}

  async execute(event: EventEnvelope): Promise<IngestResult> {
    const claim = await this.idempotencyRepository.claim(event.eventId);

    if (!claim.isNew) {
      return {
        eventId: event.eventId,
        status: 'duplicate',
        idempotencyStatus: claim.record.status
      };
    }

    try {
      await this.queuePublisher.enqueue(event);
    } catch (enqueueError) {
      await this.idempotencyRepository.releaseClaim(event.eventId);
      throw enqueueError;
    }

    return {
      eventId: event.eventId,
      status: 'queued',
      idempotencyStatus: 'RECEIVED'
    };
  }
}
