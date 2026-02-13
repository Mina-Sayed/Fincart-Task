import type { EventEnvelope, RoutingResult } from '../domain/events.js';
import {
  PermanentProcessingError,
  TransientProcessingError
} from '../shared/errors.js';
import type {
  AuditRepositoryPort,
  IdempotencyRepositoryPort,
  RoutingServicePort,
  ShipmentOrderReaderPort
} from './ports.js';

export class ProcessEventUseCase {
  constructor(
    private readonly idempotencyRepository: IdempotencyRepositoryPort,
    private readonly shipmentOrderReader: ShipmentOrderReaderPort,
    private readonly routingService: RoutingServicePort,
    private readonly auditRepository: AuditRepositoryPort
  ) {}

  async execute(event: EventEnvelope, attemptCount: number): Promise<RoutingResult> {
    const current = await this.idempotencyRepository.findByEventId(event.eventId);
    if (current?.status === 'PROCESSED' && current.processingResult) {
      return current.processingResult;
    }

    await this.idempotencyRepository.markProcessing(event.eventId, attemptCount);

    const [shipment, order] = await Promise.all([
      this.shipmentOrderReader.findShipment(event.shipmentId),
      this.shipmentOrderReader.findOrder(event.orderId)
    ]);

    if (!shipment || !order) {
      throw new PermanentProcessingError(
        `Missing state for shipment=${event.shipmentId} order=${event.orderId}`
      );
    }

    try {
      const decision = await this.routingService.route(event, { shipment, order }, attemptCount);
      await this.idempotencyRepository.markProcessed(event.eventId, decision);
      await this.auditRepository.append({
        eventId: event.eventId,
        stage: 'processed',
        message: 'Event processed successfully',
        metadata: {
          attemptCount,
          routeCode: decision.routeCode
        },
        createdAt: new Date()
      });

      return decision;
    } catch (error) {
      if (error instanceof PermanentProcessingError) {
        throw error;
      }

      throw new TransientProcessingError(
        error instanceof Error ? error.message : 'Routing service transient failure'
      );
    }
  }
}
