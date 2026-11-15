import express from 'express';
import { pool } from './db';
import { authRouter } from './modules/auth/auth.routes';
import { errorHandler, notFound } from './shared/errors';

export const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, db: 'up' });
  } catch (err) {
    console.error('Health check DB error:', err);
    res.status(503).json({ ok: false, db: 'down' });
  }
});

app.use('/api/v1/auth', authRouter);

app.use(notFound);
app.use(errorHandler);