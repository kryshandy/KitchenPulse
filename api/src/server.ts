import express from 'express';
import { config } from './config';
import { pool } from './db';

const app = express();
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

app.listen(config.PORT, () => {
  console.log(`KitchenPulse API → http://localhost:${config.PORT}`);
});