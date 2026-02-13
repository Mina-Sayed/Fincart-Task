import { describe, expect, it } from 'vitest';
import { SimulatedRoutingService } from '../src/infrastructure/routing/simulated-routing-service.js';

describe('SimulatedRoutingService', () => {
  it('fails transiently until attempt exceeds configured threshold', async () => {
    const service = new SimulatedRoutingService({
      delayMs: 1,
      randomFailureRate: 0
    });

    const event = {
      eventId: 'event-1',
      eventType: 'tracking_update',
      shipmentId: 'shipment-001',
      orderId: 'order-001',
      occurredAt: new Date().toISOString(),
      receivedAt: new Date().toISOString(),
      payload: {
        simulateTransientFailures: 2
      }
    };

    await expect(
      service.route(
        event,
        {
          shipment: { carrierRegion: 'mena' },
          order: { merchantId: 'm1' }
        },
        1
      )
    ).rejects.toThrowError(/transient/i);

    await expect(
      service.route(
        event,
        {
          shipment: { carrierRegion: 'mena' },
          order: { merchantId: 'm1' }
        },
        2
      )
    ).rejects.toThrowError(/transient/i);

    await expect(
      service.route(
        event,
        {
          shipment: { carrierRegion: 'mena' },
          order: { merchantId: 'm1' }
        },
        3
      )
    ).resolves.toMatchObject({
      routeCode: 'MENA_TRACKING_UPDATE'
    });
  });
});
