import Fastify from 'fastify';
import type pino from 'pino';
import { ZodError } from 'zod';
import type { IngestEventUseCase } from '../../application/ingest-event.js';
import type { IdempotencyRepositoryPort } from '../../application/ports.js';
import { type AppEnv } from '../../config/env.js';
import { UnauthorizedError } from '../../shared/errors.js';
import { verifyPayloadSignature } from '../../infrastructure/security/hmac.js';
import { eventBodySchema } from './validation.js';

interface ServerDependencies {
  env: AppEnv;
  logger: pino.Logger;
  ingestEventUseCase: IngestEventUseCase;
  idempotencyRepository: IdempotencyRepositoryPort;
}

const getHeader = (value: string | string[] | undefined): string | undefined => {
  if (Array.isArray(value)) {
    return value[0];
  }

  return value;
};

export const buildServer = async (dependencies: ServerDependencies) => {
  const app = Fastify({
    loggerInstance: dependencies.logger,
    disableRequestLogging: true
  });

  app.removeContentTypeParser('application/json');

  const parseJsonBody = (
    request: { rawBody?: string },
    body: string | Buffer,
    done: (err: Error | null, body?: unknown) => void
  ) => {
    const rawBody = typeof body === 'string' ? body : body.toString('utf8');
    request.rawBody = rawBody;

    try {
      done(null, JSON.parse(rawBody));
    } catch (error) {
      done(error as Error, undefined);
    }
  };

  app.addContentTypeParser('application/json', { parseAs: 'string' }, parseJsonBody);
  app.addContentTypeParser(
    /^application\/json(?:;.*)?$/u,
    { parseAs: 'string' },
    parseJsonBody
  );

  app.get('/health', async () => {
    return {
      status: 'ok'
    };
  });

  app.post('/v1/events', async (request, reply) => {
    const start = Date.now();

    const eventId = getHeader(request.headers['x-event-id']);
    const signature = getHeader(request.headers['x-signature']);
    const timestampHeader = getHeader(request.headers['x-timestamp']);

    if (!eventId || !signature || !timestampHeader) {
      return reply.code(400).send({
        message: 'Missing required headers: X-Event-Id, X-Signature, X-Timestamp'
      });
    }

    const timestamp = Number(timestampHeader);
    if (Number.isNaN(timestamp)) {
      return reply.code(400).send({
        message: 'X-Timestamp must be a unix timestamp in seconds'
      });
    }

    try {
      verifyPayloadSignature({
        rawPayload: request.rawBody ?? '',
        timestamp,
        signature,
        secret: dependencies.env.HMAC_SECRET,
        toleranceSeconds: dependencies.env.SIGNATURE_TOLERANCE_SECONDS
      });

      const body = eventBodySchema.parse(request.body);
      const outcome = await dependencies.ingestEventUseCase.execute({
        ...body,
        eventId,
        receivedAt: new Date().toISOString()
      });

      return reply.code(202).send({
        eventId,
        status: outcome.status,
        idempotencyStatus: outcome.idempotencyStatus,
        ingestionLatencyMs: Date.now() - start
      });
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        return reply.code(401).send({ message: error.message });
      }

      if (error instanceof ZodError) {
        return reply.code(400).send({
          message: 'Invalid payload',
          issues: error.issues
        });
      }

      request.log.error({ error, eventId }, 'Failed to ingest event');
      return reply.code(500).send({ message: 'Internal server error' });
    }
  });

  app.get('/v1/events/:eventId', async (request, reply) => {
    const params = request.params as { eventId: string };
    const record = await dependencies.idempotencyRepository.findByEventId(params.eventId);
    if (!record) {
      return reply.code(404).send({ message: 'Event not found' });
    }

    return reply.send({
      eventId: record.eventId,
      status: record.status,
      attemptCount: record.attemptCount,
      lastError: record.lastError,
      result: record.processingResult,
      updatedAt: record.updatedAt
    });
  });

  app.get('/v1/events/summary', async () => {
    return dependencies.idempotencyRepository.getStatusSummary();
  });

  return app;
};
