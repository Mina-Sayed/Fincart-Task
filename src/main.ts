import { Queue, QueueEvents, UnrecoverableError, Worker } from 'bullmq';
import type { Job } from 'bullmq';
import { IngestEventUseCase } from './application/ingest-event.js';
import { ProcessEventUseCase } from './application/process-event.js';
import { getEnv } from './config/env.js';
import type { EventEnvelope } from './domain/events.js';
import { MongoAuditRepository } from './infrastructure/db/audit-repository.js';
import { MongoIdempotencyRepository } from './infrastructure/db/idempotency-repository.js';
import { createMongoClient } from './infrastructure/db/mongo-client.js';
import { MongoShipmentOrderRepository } from './infrastructure/db/shipment-order-repository.js';
import { createLogger } from './infrastructure/logging/logger.js';
import {
  BullMqDlqPublisher,
  BullMqQueuePublisher
} from './infrastructure/queue/bullmq-publishers.js';
import { createRedisConnection } from './infrastructure/queue/redis.js';
import { SimulatedRoutingService } from './infrastructure/routing/simulated-routing-service.js';
import { buildServer } from './interfaces/http/server.js';
import { PermanentProcessingError } from './shared/errors.js';

const env = getEnv();
const logger = createLogger(env.NODE_ENV);

const start = async (): Promise<void> => {
  const mongoClient = await createMongoClient(env);
  const db = mongoClient.db(env.MONGO_DB_NAME);

  const idempotencyRepository = new MongoIdempotencyRepository(db);
  const shipmentOrderRepository = new MongoShipmentOrderRepository(db);
  const auditRepository = new MongoAuditRepository(db);

  await Promise.all([
    idempotencyRepository.ensureIndexes(),
    shipmentOrderRepository.ensureIndexes(),
    auditRepository.ensureIndexes()
  ]);

  const redis = createRedisConnection(env.REDIS_URL);
  const workerRedis = createRedisConnection(env.REDIS_URL);
  const queueEventsRedis = createRedisConnection(env.REDIS_URL);

  const eventQueue = new Queue<EventEnvelope>(env.EVENT_QUEUE_NAME, {
    connection: redis
  });

  const dlqQueue = new Queue<EventEnvelope & { error: string }>(env.DLQ_QUEUE_NAME, {
    connection: redis
  });

  const queuePublisher = new BullMqQueuePublisher(
    eventQueue,
    env.WORKER_ATTEMPTS,
    env.WORKER_BACKOFF_MS
  );
  const dlqPublisher = new BullMqDlqPublisher(dlqQueue);

  const routingService = new SimulatedRoutingService({
    delayMs: env.ROUTING_DELAY_MS,
    randomFailureRate: env.ROUTING_RANDOM_FAILURE_RATE
  });

  const processEventUseCase = new ProcessEventUseCase(
    idempotencyRepository,
    shipmentOrderRepository,
    routingService,
    auditRepository
  );

  const worker = new Worker<EventEnvelope>(
    env.EVENT_QUEUE_NAME,
    async (job: Job<EventEnvelope>) => {
      try {
        await processEventUseCase.execute(job.data, job.attemptsMade + 1);
      } catch (error) {
        if (error instanceof PermanentProcessingError) {
          throw new UnrecoverableError(error.message);
        }

        throw error;
      }
    },
    {
      connection: workerRedis,
      concurrency: env.WORKER_CONCURRENCY
    }
  );

  const queueEvents = new QueueEvents(env.EVENT_QUEUE_NAME, {
    connection: queueEventsRedis
  });
  await queueEvents.waitUntilReady();

  worker.on('completed', (job) => {
    logger.info({ eventId: job.id }, 'Event processed');
  });

  worker.on('failed', async (job, error) => {
    if (!job) {
      return;
    }

    const attempts =
      typeof job.opts.attempts === 'number' ? job.opts.attempts : env.WORKER_ATTEMPTS;
    const isTerminalFailure =
      job.attemptsMade >= attempts || error.name === 'UnrecoverableError';

    if (isTerminalFailure) {
      await Promise.all([
        idempotencyRepository.markDlq(job.data.eventId, job.attemptsMade, error.message),
        dlqPublisher.enqueue(job.data, error.message)
      ]);

      logger.error(
        {
          eventId: job.data.eventId,
          attemptsMade: job.attemptsMade,
          error: error.message
        },
        'Event moved to DLQ'
      );

      return;
    }

    await idempotencyRepository.markFailed(job.data.eventId, job.attemptsMade, error.message);

    logger.warn(
      {
        eventId: job.data.eventId,
        attemptsMade: job.attemptsMade,
        error: error.message
      },
      'Event processing failed; retry scheduled'
    );
  });

  worker.on('error', (error) => {
    logger.error({ error }, 'Worker runtime error');
  });

  const ingestEventUseCase = new IngestEventUseCase(idempotencyRepository, queuePublisher);
  const app = await buildServer({
    env,
    logger,
    ingestEventUseCase,
    idempotencyRepository
  });

  const closeAll = async (server: { close: () => Promise<void> }): Promise<void> => {
    await Promise.allSettled([
      server.close(),
      worker.close(),
      queueEvents.close(),
      eventQueue.close(),
      dlqQueue.close(),
      redis.quit(),
      workerRedis.quit(),
      queueEventsRedis.quit(),
      mongoClient.close()
    ]);
  };

  const signalHandler = async (): Promise<void> => {
    logger.info('Shutdown signal received');
    await closeAll(app);
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void signalHandler();
  });

  process.on('SIGTERM', () => {
    void signalHandler();
  });

  await app.listen({
    host: '0.0.0.0',
    port: env.PORT
  });

  logger.info({ port: env.PORT }, 'Gateway started');
};

start().catch((error) => {
  logger.fatal(
    {
      err: error,
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined
    },
    'Failed to boot gateway'
  );
  process.exit(1);
});
