import { MongoServerError, type Collection, type Db, type OptionalId } from 'mongodb';
import type {
  ClaimResult,
  IdempotencyRepositoryPort
} from '../../application/ports.js';
import type {
  IdempotencyRecord,
  IdempotencyStatus,
  RoutingResult
} from '../../domain/events.js';
import { COLLECTIONS } from './mongo-client.js';

interface IdempotencyDocument extends OptionalId<IdempotencyRecord> {}

export class MongoIdempotencyRepository implements IdempotencyRepositoryPort {
  private readonly collection: Collection<IdempotencyDocument>;

  constructor(db: Db) {
    this.collection = db.collection<IdempotencyDocument>(COLLECTIONS.idempotency);
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ eventId: 1 }, { unique: true, background: true });
    await this.collection.createIndex({ status: 1 }, { background: true });
    await this.collection.createIndex({ updatedAt: 1 }, { background: true });
  }

  async claim(eventId: string): Promise<ClaimResult> {
    const now = new Date();
    const newRecord: IdempotencyRecord = {
      eventId,
      status: 'RECEIVED' satisfies IdempotencyStatus,
      attemptCount: 0,
      createdAt: now,
      updatedAt: now
    };

    try {
      await this.collection.insertOne(newRecord);
      return {
        isNew: true,
        record: newRecord
      };
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) {
        const existing = await this.collection.findOne({ eventId });
        if (!existing) {
          throw new Error(`Failed to resolve duplicate record for eventId=${eventId}`);
        }

        return {
          isNew: false,
          record: this.normalize(existing)
        };
      }

      throw error;
    }
  }

  async releaseClaim(eventId: string): Promise<void> {
    await this.collection.deleteOne({
      eventId,
      status: 'RECEIVED'
    });
  }

  async markProcessing(eventId: string, attemptCount: number): Promise<void> {
    await this.collection.updateOne(
      { eventId },
      {
        $set: {
          status: 'PROCESSING',
          attemptCount,
          updatedAt: new Date()
        },
        $unset: {
          lastError: ''
        }
      }
    );
  }

  async markProcessed(eventId: string, result: RoutingResult): Promise<void> {
    await this.collection.updateOne(
      { eventId },
      {
        $set: {
          status: 'PROCESSED',
          processingResult: result,
          updatedAt: new Date()
        },
        $unset: {
          lastError: ''
        }
      }
    );
  }

  async markFailed(eventId: string, attemptCount: number, error: string): Promise<void> {
    await this.collection.updateOne(
      { eventId },
      {
        $set: {
          status: 'FAILED',
          attemptCount,
          lastError: error,
          updatedAt: new Date()
        }
      }
    );
  }

  async markDlq(eventId: string, attemptCount: number, error: string): Promise<void> {
    await this.collection.updateOne(
      { eventId },
      {
        $set: {
          status: 'DLQ',
          attemptCount,
          lastError: error,
          updatedAt: new Date()
        }
      }
    );
  }

  async findByEventId(eventId: string): Promise<IdempotencyRecord | null> {
    const document = await this.collection.findOne({ eventId });
    return document ? this.normalize(document) : null;
  }

  async getStatusSummary(): Promise<Record<string, number>> {
    const grouped = await this.collection
      .aggregate<{ _id: string; count: number }>([
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 }
          }
        }
      ])
      .toArray();

    return grouped.reduce<Record<string, number>>((accumulator, entry) => {
      accumulator[entry._id] = entry.count;
      return accumulator;
    }, {});
  }

  private normalize(document: IdempotencyDocument): IdempotencyRecord {
    return {
      eventId: document.eventId,
      status: document.status,
      attemptCount: document.attemptCount,
      lastError: document.lastError,
      processingResult: document.processingResult,
      createdAt: document.createdAt,
      updatedAt: document.updatedAt
    };
  }
}
