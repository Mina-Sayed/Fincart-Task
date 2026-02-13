import { config } from 'dotenv';
import { z } from 'zod';

config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3000),
  HMAC_SECRET: z.string().min(16),
  SIGNATURE_TOLERANCE_SECONDS: z.coerce.number().default(300),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  MONGO_URL: z.string().default('mongodb://localhost:27017'),
  MONGO_DB_NAME: z.string().default('fincart_gateway'),
  EVENT_QUEUE_NAME: z.string().default('events_process'),
  DLQ_QUEUE_NAME: z.string().default('events_dlq'),
  WORKER_CONCURRENCY: z.coerce.number().default(20),
  WORKER_ATTEMPTS: z.coerce.number().default(5),
  WORKER_BACKOFF_MS: z.coerce.number().default(1000),
  ROUTING_DELAY_MS: z.coerce.number().default(2000),
  ROUTING_RANDOM_FAILURE_RATE: z.coerce.number().min(0).max(1).default(0),
  APP_BASE_URL: z.string().default('http://localhost:3000')
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export const getEnv = (): AppEnv => {
  if (cachedEnv) {
    return cachedEnv;
  }

  cachedEnv = envSchema.parse(process.env);
  return cachedEnv;
};
