import express from 'express';
import { pool } from './db';
import { authRouter } from './modules/auth/auth.routes';
import { invitationsRouter } from './modules/invitations/invitations.routes';
import './modules/members/members.routes';
import './modules/menu/menu.routes';
import './modules/tables/tables.routes';
import './modules/orders/orders.routes';
import './modules/payments/payments.routes';
import {
  platformRestaurantsRouter,
  publicRestaurantsRouter,
  restaurantsRouter,
} from './modules/restaurants/restaurants.routes';
import { errorHandler, notFound } from './shared/errors';
import { tenantRouter } from './shared/tenant';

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
app.use('/api/v1/restaurants', restaurantsRouter);
// La fiche publique T1 conserve exactement son comportement : on la monte avant le routeur tenant.
app.use('/api/v1/r', publicRestaurantsRouter);
app.use('/api/v1/r/:slug', tenantRouter);
app.use('/api/v1/invitations', invitationsRouter);
app.use('/api/v1/platform/restaurants', platformRestaurantsRouter);

app.use(notFound);
app.use(errorHandler);