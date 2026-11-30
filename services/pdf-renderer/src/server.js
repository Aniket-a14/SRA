import { createApp } from './app.js';

const PORT = Number(process.env.PORT) || 3010;
const app = createApp();

const server = app.listen(PORT, () => {
    console.log(JSON.stringify({
        level: 'info',
        service: 'sra-pdf-renderer',
        msg: `PDF renderer listening on port ${PORT}`
    }));
});

const shutdown = (signal) => {
    console.log(JSON.stringify({ level: 'info', service: 'sra-pdf-renderer', msg: `Received ${signal}, draining...` }));
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 20_000).unref();
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
