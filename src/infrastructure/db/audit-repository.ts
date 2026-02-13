import type { Collection, Db, OptionalId } from 'mongodb';
import type { AuditRecord, AuditRepositoryPort } from '../../application/ports.js';
import { COLLECTIONS } from './mongo-client.js';

interface AuditDocument extends OptionalId<AuditRecord> {}

export class MongoAuditRepository implements AuditRepositoryPort {
  private readonly collection: Collection<AuditDocument>;

  constructor(db: Db) {
    this.collection = db.collection<AuditDocument>(COLLECTIONS.audit);
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ eventId: 1 }, { background: true });
    await this.collection.createIndex({ createdAt: -1 }, { background: true });
  }

  async append(record: AuditRecord): Promise<void> {
    await this.collection.insertOne(record);
  }
}
