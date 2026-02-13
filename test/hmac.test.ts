import { describe, expect, it } from 'vitest';
import {
  signPayload,
  verifyPayloadSignature
} from '../src/infrastructure/security/hmac.js';

describe('hmac signature verification', () => {
  const secret = 'supersecretkey-supersecretkey';
  const rawPayload = JSON.stringify({ eventType: 'tracking_update' });

  it('accepts valid signature inside replay window', () => {
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = signPayload(rawPayload, timestamp, secret);

    expect(() => {
      verifyPayloadSignature({
        rawPayload,
        timestamp,
        signature,
        secret,
        toleranceSeconds: 300
      });
    }).not.toThrow();
  });

  it('rejects invalid signature', () => {
    const timestamp = Math.floor(Date.now() / 1000);

    expect(() => {
      verifyPayloadSignature({
        rawPayload,
        timestamp,
        signature: 'deadbeef',
        secret,
        toleranceSeconds: 300
      });
    }).toThrowError(/Invalid payload signature/);
  });
});
