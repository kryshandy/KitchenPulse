import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../shared/auth';
import { defineTenantRoute } from '../../shared/tenant';
import { validateBody, validateParams } from '../../shared/validate';
import {
  createInvitationSchema,
  invitationCodeSchema,
  type CreateInvitationInput,
} from './invitations.schemas';
import { acceptInvitation, createInvitation } from './invitations.service';

export const invitationsRouter = Router();

// POST /api/v1/r/:slug/invitations — accès : owner ou manager du restaurant
defineTenantRoute(
  'post',
  '/invitations',
  ['owner', 'manager'],
  validateBody(createInvitationSchema),
  async (req, res) => {
    const invitation = await createInvitation(
      req.tenant!,
      req.member!.role,
      req.user!.id,
      req.body as CreateInvitationInput,
    );
    res.status(201).json({ invitation });
  },
);

// POST /api/v1/invitations/:code/accept — accès : utilisateur connecté
invitationsRouter.post(
  '/:code/accept',
  authenticate,
  validateParams(z.object({ code: invitationCodeSchema })),
  async (req, res) => {
    // validateParams garantit une chaîne ; Express 5 type les paramètres comme string | string[].
    const membership = await acceptInvitation(String(req.params.code), req.user!.id);
    res.status(201).json({ membership });
  },
);
