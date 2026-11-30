import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/index.js';

/**
 * Budget database connections per deployable role instead of letting every
 * serverless replica default to 10 connections against the Postgres pooler.
 */
export function resolveDbPoolMax() {
    const explicit = parseInt(process.env.DB_POOL_MAX || '', 10);
    if (Number.isInteger(explicit) && explicit > 0) return explicit;

    if (process.env.VERCEL === '1') return 2;

    switch (process.env.SERVICE_ROLE) {
        case 'api':
            return 8;
        case 'worker':
            return 5;
        case 'relay':
            return 3;
        default:
            return 10;
    }
}

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: resolveDbPoolMax(),
    idleTimeoutMillis: 30000, // Close idle connections after 30s
    connectionTimeoutMillis: 10000, // Fail connection attempt after 10s
});
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

export default prisma;
