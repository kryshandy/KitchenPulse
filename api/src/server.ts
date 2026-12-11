import { createServer } from 'node:http';
import { app } from './app';
import { config } from './config';
import { checkDatabaseRoleSafety, pool } from './db';
import { attachRealtime, closeRealtime } from './realtime/realtime';
import { logger } from './shared/logger';

const httpServer = createServer(app);

async function start(): Promise<void> {
  // Garde de démarrage avant d'accepter le moindre trafic.
  await checkDatabaseRoleSafety(pool, config.NODE_ENV, message => logger.warn(message));
  attachRealtime(httpServer);
  httpServer.listen(config.PORT, () => {
    logger.info('KitchenPulse API ready', { port: config.PORT });
  });
}

void start().catch(async (err: unknown) => {
  logger.error('Démarrage refusé', { err });
  await pool.end().catch(() => undefined);
  process.exit(1);
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Arrêt propre', { signal });
  await closeRealtime();
  await new Promise<void>(resolve => httpServer.close(() => resolve()));
  await pool.end();
  process.exit(0);
}

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
