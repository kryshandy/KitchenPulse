import { emitRealtimeEvents } from '../../realtime/realtime';
import { AppError } from '../../shared/errors';
import { limitPaymentCreation } from '../../shared/rateLimit';
import { defineTenantRoute } from '../../shared/tenant';
import { validateBody, validateParams } from '../../shared/validate';
import {
  createPaymentSchema,
  orderIdParamSchema,
  paymentIdParamSchema,
  trackTokenParamSchema,
  type CreatePaymentInput,
} from './payments.schemas';
import {
  cancelPayment,
  confirmPayment,
  createPaymentByTrackToken,
  createPaymentForOrder,
  listPaymentsForOrder,
} from './payments.service';

// En-tête facultatif Idempotency-Key (1 à 100 caractères), relu tel quel — jamais inventé.
function readIdempotencyKey(req: { headers: Record<string, string | string[] | undefined> }): string | null {
  const raw = req.headers['idempotency-key'];
  if (raw === undefined) return null;
  if (typeof raw !== 'string' || raw.length < 1 || raw.length > 100) {
    throw new AppError(400, 'validation_error', 'Idempotency-Key doit faire entre 1 et 100 caractères');
  }
  return raw;
}

// POST /api/v1/r/:slug/orders/track/:token/payments — accès : public (jeton de suivi)
defineTenantRoute(
  'post',
  '/orders/track/:token/payments',
  ['public'],
  validateParams(trackTokenParamSchema),
  validateBody(createPaymentSchema),
  limitPaymentCreation,
  async (req, res) => {
    const result = await createPaymentByTrackToken(
      req.tenant!,
      String(req.params.token),
      (req.body as CreatePaymentInput).method,
    );
    emitRealtimeEvents(result.events);
    res.status(result.httpStatus).json({ payment: result.payment });
  },
);

// POST /api/v1/r/:slug/orders/:id/payments — accès : waiter, manager, owner du restaurant
defineTenantRoute(
  'post',
  '/orders/:id/payments',
  ['waiter', 'manager', 'owner'],
  validateParams(orderIdParamSchema),
  validateBody(createPaymentSchema),
  async (req, res) => {
    const result = await createPaymentForOrder(
      req.tenant!,
      String(req.params.id),
      (req.body as CreatePaymentInput).method,
      readIdempotencyKey(req),
    );
    emitRealtimeEvents(result.events);
    res.status(result.httpStatus).json({ payment: result.payment });
  },
);

// GET /api/v1/r/:slug/orders/:id/payments — accès : waiter, manager, owner du restaurant
defineTenantRoute(
  'get',
  '/orders/:id/payments',
  ['waiter', 'manager', 'owner'],
  validateParams(orderIdParamSchema),
  async (req, res) => {
    res.json({ payments: await listPaymentsForOrder(req.tenant!, String(req.params.id)) });
  },
);

// PATCH /api/v1/r/:slug/payments/:id/confirm — accès : waiter, manager, owner du restaurant
defineTenantRoute(
  'patch',
  '/payments/:id/confirm',
  ['waiter', 'manager', 'owner'],
  validateParams(paymentIdParamSchema),
  async (req, res) => {
    const result = await confirmPayment(req.tenant!, String(req.params.id), req.user!.id);
    emitRealtimeEvents(result.events);
    res.json({ payment: result.payment });
  },
);

// PATCH /api/v1/r/:slug/payments/:id/cancel — accès : waiter, manager, owner du restaurant
defineTenantRoute(
  'patch',
  '/payments/:id/cancel',
  ['waiter', 'manager', 'owner'],
  validateParams(paymentIdParamSchema),
  async (req, res) => {
    const result = await cancelPayment(req.tenant!, String(req.params.id));
    emitRealtimeEvents(result.events);
    res.json({ payment: result.payment });
  },
);
