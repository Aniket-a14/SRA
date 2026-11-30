process.env.SERVICE_ROLE ||= 'worker';
await import('../server.js');
