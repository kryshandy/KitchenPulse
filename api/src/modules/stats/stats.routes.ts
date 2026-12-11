import { defineTenantRoute } from '../../shared/tenant';
import { validateQuery } from '../../shared/validate';
import { type StatsQuery } from './stats.schemas';
import { statsQuerySchema } from './stats.schemas';
import { getRestaurantStats } from './stats.service';

// GET /api/v1/r/:slug/stats?from=YYYY-MM-DD&to=YYYY-MM-DD — owner, manager
defineTenantRoute('get', '/stats', ['owner', 'manager'], validateQuery(statsQuerySchema), async (req, res) => {
  const query = req.query as unknown as StatsQuery;
  res.json(await getRestaurantStats(req.tenant!, query));
});
