import app from '../src/app.js';
import { validateEnv } from '../src/config/env.js';

if (process.env.NODE_ENV !== 'test') {
    validateEnv();
}

export default app;
