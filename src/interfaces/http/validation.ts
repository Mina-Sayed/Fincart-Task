import { z } from 'zod';

export const eventBodySchema = z.object({
  eventType: z.string().min(1),
  shipmentId: z.string().min(1),
  orderId: z.string().min(1),
  occurredAt: z.string().datetime(),
  payload: z.record(z.unknown())
});

export type EventBodyInput = z.infer<typeof eventBodySchema>;
