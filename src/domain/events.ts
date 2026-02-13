export type IdempotencyStatus =
  | 'RECEIVED'
  | 'PROCESSING'
  | 'PROCESSED'
  | 'FAILED'
  | 'DLQ';

export interface EventBody {
  eventType: string;
  shipmentId: string;
  orderId: string;
  occurredAt: string;
  payload: Record<string, unknown>;
}

export interface EventEnvelope extends EventBody {
  eventId: string;
  receivedAt: string;
}

export interface RoutingResult {
  routeCode: string;
  reason: string;
}

export interface IdempotencyRecord {
  eventId: string;
  status: IdempotencyStatus;
  attemptCount: number;
  lastError?: string;
  processingResult?: RoutingResult;
  createdAt: Date;
  updatedAt: Date;
}

export interface Shipment {
  shipmentId: string;
  orderId: string;
  carrierRegion: string;
  state: string;
}

export interface Order {
  orderId: string;
  merchantId: string;
  status: string;
  totalAmount: number;
}

export interface QueueEventJob extends EventEnvelope {}
