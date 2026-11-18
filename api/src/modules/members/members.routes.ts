import { defineTenantRoute } from '../../shared/tenant';
import { validateBody, validateParams } from '../../shared/validate';
import {
  memberUserIdParamSchema,
  updateMemberSchema,
  type UpdateMemberInput,
} from './members.schemas';
import { joinRestaurant, listMembers, updateMember } from './members.service';

// POST /api/v1/r/:slug/join — accès : utilisateur connecté, restaurant actif uniquement
defineTenantRoute('post', '/join', ['authenticated'], async (req, res) => {
  const membership = await joinRestaurant(req.tenant!, req.user!.id);
  res.status(200).json({ membership });
});

// GET /api/v1/r/:slug/members — accès : owner ou manager du restaurant
defineTenantRoute('get', '/members', ['owner', 'manager'], async (req, res) => {
  res.json({ members: await listMembers(req.tenant!.id) });
});

// PATCH /api/v1/r/:slug/members/:userId — accès : owner ou manager du restaurant
defineTenantRoute(
  'patch',
  '/members/:userId',
  ['owner', 'manager'],
  validateParams(memberUserIdParamSchema),
  validateBody(updateMemberSchema),
  async (req, res) => {
    const member = await updateMember(
      req.tenant!.id,
      req.member!.role,
      String(req.params.userId),
      req.body as UpdateMemberInput,
    );
    res.json({ member });
  },
);
