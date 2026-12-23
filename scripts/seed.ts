import { db, initDb, seedCatalogue } from '../backend/src/database/db.js';

await initDb();
console.log('Seeded:', await seedCatalogue());
await db.close();
