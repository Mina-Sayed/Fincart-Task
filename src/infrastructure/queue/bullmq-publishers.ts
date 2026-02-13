import type { Queue } from 'bullmq';
import type { DlqPublisherPort, QueuePublisherPort } from '../../application/ports.js';
import type { EventEnvelope } from '../../domain/events.js';

export class BullMqQueuePublisher implements QueuePublisherPort {
  constructor(
    private readonly queue: Queue<EventEnvelope>,
    private readonly attempts: number,
    private readonly backoffMs: number
  ) {}

  async enqueue(event: EventEnvelope): Promise<void> {
    await this.queue.add('event.process', event, {
      jobId: event.eventId,
      attempts: this.attempts,
      backoff: {
        type: 'exponential',
        delay: this.backoffMs
      },
      removeOnComplete: false,
      removeOnFail: false
    });
  }
}

export class BullMqDlqPublisher implements DlqPublisherPort {
  constructor(private readonly dlqQueue: Queue<EventEnvelope & { error: string }>) {}

  async enqueue(event: EventEnvelope, error: string): Promise<void> {
    await this.dlqQueue.add(
      'event.dlq',
      {
        ...event,
        error
      },
      {
        jobId: `${event.eventId}:dlq`,
        removeOnComplete: false,
        removeOnFail: false
      }
    );
  }
}
