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
/**
 * Prisma allows an interactive transaction 5s to run and 2s to start. A serverless function
 * talking to a pooled database spends hundreds of milliseconds per statement, and a second
 * writer also waits on the first one's row lock, so those defaults failed ordinary concurrent
 * edits. Calls that need more still pass their own options.
 */
export const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 20_000 };

const prisma = new PrismaClient({ adapter, transactionOptions: TRANSACTION_OPTIONS });

export default prisma;
