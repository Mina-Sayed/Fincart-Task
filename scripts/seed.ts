import { getEnv } from '../src/config/env.js';
import { createMongoClient } from '../src/infrastructure/db/mongo-client.js';

const seed = async (): Promise<void> => {
  const env = getEnv();
  const client = await createMongoClient(env);
  const db = client.db(env.MONGO_DB_NAME);

  const shipments = db.collection('shipments');
  const orders = db.collection('orders');

  await Promise.all([
    shipments.updateOne(
      { shipmentId: 'shipment-001' },
      {
        $set: {
          shipmentId: 'shipment-001',
          orderId: 'order-001',
          carrierRegion: 'mena',
          state: 'active'
        }
      },
      { upsert: true }
    ),
    orders.updateOne(
      { orderId: 'order-001' },
      {
        $set: {
          orderId: 'order-001',
          merchantId: 'merchant-101',
          status: 'active',
          totalAmount: 199.99
        }
      },
      { upsert: true }
    )
  ]);

  await client.close();
  console.log('Seeded shipment-001 and order-001');
};

seed().catch((error) => {
  console.error('Seed failed', error);
  process.exit(1);
});
