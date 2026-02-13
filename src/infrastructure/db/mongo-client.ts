import { MongoClient } from 'mongodb';
import type { AppEnv } from '../../config/env.js';

export interface MongoCollections {
  idempotency: string;
  shipments: string;
  orders: string;
  audit: string;
}

export const COLLECTIONS: MongoCollections = {
  idempotency: 'idempotency_records',
  shipments: 'shipments',
  orders: 'orders',
  audit: 'event_processing_audit'
};

export const createMongoClient = async (env: AppEnv): Promise<MongoClient> => {
  const client = new MongoClient(env.MONGO_URL);
  await client.connect();
  return client;
};
