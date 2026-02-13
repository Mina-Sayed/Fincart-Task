import { createHmac, timingSafeEqual } from 'node:crypto';
import { UnauthorizedError } from '../../shared/errors.js';

const ALGORITHM = 'sha256';

export const signPayload = (rawPayload: string, timestamp: number, secret: string): string => {
  const signed = `${timestamp}.${rawPayload}`;
  return createHmac(ALGORITHM, secret).update(signed).digest('hex');
};

export const verifyPayloadSignature = (params: {
  rawPayload: string;
  timestamp: number;
  signature: string;
  secret: string;
  toleranceSeconds: number;
}): void => {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const skew = Math.abs(nowSeconds - params.timestamp);
  if (skew > params.toleranceSeconds) {
    throw new UnauthorizedError('Signature timestamp is outside the accepted replay window');
  }

  const expected = signPayload(params.rawPayload, params.timestamp, params.secret);
  const providedBuffer = Buffer.from(params.signature, 'hex');
  const expectedBuffer = Buffer.from(expected, 'hex');

  if (
    providedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(providedBuffer, expectedBuffer)
  ) {
    throw new UnauthorizedError('Invalid payload signature');
  }
};
