import type {
  EventEnvelope,
  IdempotencyRecord,
  Order,
  RoutingResult,
  Shipment
} from '../domain/events.js';

export interface ClaimResult {
  isNew: boolean;
  record: IdempotencyRecord;
}

export interface IdempotencyRepositoryPort {
  claim(eventId: string): Promise<ClaimResult>;
  releaseClaim(eventId: string): Promise<void>;
  markProcessing(eventId: string, attemptCount: number): Promise<void>;
  markProcessed(eventId: string, result: RoutingResult): Promise<void>;
  markFailed(eventId: string, attemptCount: number, error: string): Promise<void>;
  markDlq(eventId: string, attemptCount: number, error: string): Promise<void>;
  findByEventId(eventId: string): Promise<IdempotencyRecord | null>;
  getStatusSummary(): Promise<Record<string, number>>;
}

export interface ShipmentOrderReaderPort {
  findShipment(shipmentId: string): Promise<Shipment | null>;
  findOrder(orderId: string): Promise<Order | null>;
}

export interface QueuePublisherPort {
  enqueue(event: EventEnvelope): Promise<void>;
}

export interface DlqPublisherPort {
  enqueue(event: EventEnvelope, error: string): Promise<void>;
}

export interface AuditRecord {
  eventId: string;
  stage: string;
  message: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

export interface AuditRepositoryPort {
  append(record: AuditRecord): Promise<void>;
}

export interface RoutingContext {
  shipment: Shipment;
  order: Order;
}

export interface RoutingServicePort {
  route(event: EventEnvelope, context: RoutingContext, attempt: number): Promise<RoutingResult>;
}
