import { buildApp } from './app.js';
import { env } from './config/env.js';

process.on('unhandledRejection', (reason) => {
  console.error('[ApplyPilot unhandledRejection]', reason);
});

async function main() {
  const { app, store } = await buildApp({ enableScheduler: true });
  await app.listen({ port: env.PORT, host: '0.0.0.0' });
  app.log.info(`ApplyPilot API listening on http://localhost:${env.PORT} (mode: ${store.mode})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
