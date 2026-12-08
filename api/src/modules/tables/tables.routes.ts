import { defineTenantRoute } from '../../shared/tenant';
import { validateBody, validateParams } from '../../shared/validate';
import {
  createTableSchema,
  tableIdParamSchema,
  tableTokenParamSchema,
  updateTableSchema,
  type CreateTableInput,
  type UpdateTableInput,
} from './tables.schemas';
import {
  createTable,
  deleteTable,
  getTableByToken,
  listTables,
  regenerateTableToken,
  updateTable,
} from './tables.service';

// Le QR code (jeton) n'est visible que par owner et manager ; le waiter liste sans jamais le voir.
const canSeeQr = (role: string | undefined) => role === 'owner' || role === 'manager';

// GET /api/v1/r/:slug/tables — accès : owner, manager, waiter du restaurant
defineTenantRoute('get', '/tables', ['owner', 'manager', 'waiter'], async (req, res) => {
  res.json({ tables: await listTables(req.tenant!, canSeeQr(req.member?.role)) });
});

// POST /api/v1/r/:slug/tables — accès : owner ou manager du restaurant
defineTenantRoute('post', '/tables', ['owner', 'manager'], validateBody(createTableSchema), async (req, res) => {
  const table = await createTable(req.tenant!, req.body as CreateTableInput);
  res.status(201).json({ table });
});

// PATCH /api/v1/r/:slug/tables/:id — accès : owner ou manager du restaurant
defineTenantRoute(
  'patch',
  '/tables/:id',
  ['owner', 'manager'],
  validateParams(tableIdParamSchema),
  validateBody(updateTableSchema),
  async (req, res) => {
    const table = await updateTable(req.tenant!, String(req.params.id), req.body as UpdateTableInput);
    res.json({ table });
  },
);

// DELETE /api/v1/r/:slug/tables/:id — accès : owner ou manager du restaurant (suppression douce)
defineTenantRoute(
  'delete',
  '/tables/:id',
  ['owner', 'manager'],
  validateParams(tableIdParamSchema),
  async (req, res) => {
    const table = await deleteTable(req.tenant!, String(req.params.id));
    res.json({ table });
  },
);

// POST /api/v1/r/:slug/tables/:id/regenerate-token — accès : owner ou manager du restaurant
defineTenantRoute(
  'post',
  '/tables/:id/regenerate-token',
  ['owner', 'manager'],
  validateParams(tableIdParamSchema),
  async (req, res) => {
    const table = await regenerateTableToken(req.tenant!, String(req.params.id));
    res.json({ table });
  },
);

// GET /api/v1/r/:slug/tables/by-token/:token — accès : public, restaurant actif uniquement
defineTenantRoute('get', '/tables/by-token/:token', ['public'], validateParams(tableTokenParamSchema), async (req, res) => {
  res.json({ table: await getTableByToken(req.tenant!, String(req.params.token)) });
});
