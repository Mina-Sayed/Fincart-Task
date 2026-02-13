import type { RoutingServicePort } from '../../application/ports.js';
import type { EventEnvelope, RoutingResult } from '../../domain/events.js';
import { PermanentProcessingError, TransientProcessingError } from '../../shared/errors.js';

interface SimulatedRoutingConfig {
  delayMs: number;
  randomFailureRate: number;
}

const sleep = async (ms: number): Promise<void> => {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
};

export class SimulatedRoutingService implements RoutingServicePort {
  constructor(private readonly config: SimulatedRoutingConfig) {}

  async route(
    event: EventEnvelope,
    context: {
      shipment: { carrierRegion: string };
      order: { merchantId: string };
    },
    attempt: number
  ): Promise<RoutingResult> {
    await sleep(this.config.delayMs);

    const requestedFailures = this.getRequestedTransientFailures(event.payload);
    if (attempt <= requestedFailures) {
      throw new TransientProcessingError(
        `Simulated transient routing error on attempt ${attempt}`
      );
    }

    if (this.getRequestedPermanentFailure(event.payload)) {
      throw new PermanentProcessingError('Simulated permanent routing error');
    }

    if (this.config.randomFailureRate > 0 && Math.random() < this.config.randomFailureRate) {
      throw new TransientProcessingError('Randomized transient routing error');
    }

    return {
      routeCode: `${context.shipment.carrierRegion.toUpperCase()}_${event.eventType.toUpperCase()}`,
      reason: `Routed for merchant ${context.order.merchantId}`
    };
  }

  private getRequestedTransientFailures(payload: Record<string, unknown>): number {
    const candidate = payload.simulateTransientFailures;
    if (typeof candidate !== 'number' || Number.isNaN(candidate)) {
      return 0;
    }

    return Math.max(0, Math.floor(candidate));
  }

  private getRequestedPermanentFailure(payload: Record<string, unknown>): boolean {
    return payload.simulatePermanentFailure === true;
  }
}
