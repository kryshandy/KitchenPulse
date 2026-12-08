import { createServer } from 'node:http';
import { app } from './app';
import { config } from './config';
import { pool } from './db';
import { attachRealtime, closeRealtime } from './realtime/realtime';

const httpServer = createServer(app);
attachRealtime(httpServer);

httpServer.listen(config.PORT, () => {
  console.log(`KitchenPulse API → http://localhost:${config.PORT}`);
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Arrêt propre (${signal})…`);
  await closeRealtime();
  await new Promise<void>(resolve => httpServer.close(() => resolve()));
  await pool.end();
  process.exit(0);
}

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
