import type { Collection, Db, OptionalId } from 'mongodb';
import type { ShipmentOrderReaderPort } from '../../application/ports.js';
import type { Order, Shipment } from '../../domain/events.js';
import { COLLECTIONS } from './mongo-client.js';

interface ShipmentDocument extends OptionalId<Shipment> {}
interface OrderDocument extends OptionalId<Order> {}

export class MongoShipmentOrderRepository implements ShipmentOrderReaderPort {
  private readonly shipmentCollection: Collection<ShipmentDocument>;
  private readonly orderCollection: Collection<OrderDocument>;

  constructor(db: Db) {
    this.shipmentCollection = db.collection<ShipmentDocument>(COLLECTIONS.shipments);
    this.orderCollection = db.collection<OrderDocument>(COLLECTIONS.orders);
  }

  async ensureIndexes(): Promise<void> {
    await this.shipmentCollection.createIndex({ shipmentId: 1 }, { unique: true, background: true });
    await this.orderCollection.createIndex({ orderId: 1 }, { unique: true, background: true });
  }

  async findShipment(shipmentId: string): Promise<Shipment | null> {
    return this.shipmentCollection.findOne({ shipmentId });
  }

  async findOrder(orderId: string): Promise<Order | null> {
    return this.orderCollection.findOne({ orderId });
  }
}
