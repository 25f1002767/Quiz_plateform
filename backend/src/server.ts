import { config } from './config.js';
import { createApp } from './app.js';

async function main() {
  const instance = await createApp();
  instance.httpServer.listen(config.port, () => {
    console.log(
      `[Margazhi'27 Quiz Server] Listening on http://localhost:${config.port} (env=${config.nodeEnv}, db=${instance.db.client})`
    );
  });

  const shutdown = async () => {
    console.log('[Margazhi\'27 Quiz Server] Shutting down gracefully...');
    await instance.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[Server Startup Error]', err);
  process.exit(1);
});
