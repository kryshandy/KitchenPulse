import { randomBytes } from 'node:crypto';
import { pool } from '../../db';
import { AppError } from '../../shared/errors';
import { withTenant } from '../../shared/tenant';
import type { LocalRole, Tenant } from '../../shared/tenant';
import { hashToken } from '../auth/tokens';
import type { CreateInvitationInput, InvitationRole } from './invitations.schemas';

export interface CreatedInvitation {
  id: string;
  code: string;
  role: InvitationRole;
  expiresAt: Date;
}

export interface AcceptedInvitation {
  restaurantId: string;
  slug: string;
  role: InvitationRole;
}

export async function createInvitation(
  tenant: Tenant,
  actorRole: LocalRole,
  actorUserId: string,
  input: CreateInvitationInput,
): Promise<CreatedInvitation> {
  const allowed: readonly InvitationRole[] =
    actorRole === 'owner'
      ? ['manager', 'waiter', 'cook']
      : actorRole === 'manager'
        ? ['waiter', 'cook']
        : [];
  if (!allowed.includes(input.role)) {
    throw new AppError(403, 'forbidden', 'Ce rôle ne peut pas être invité');
  }

  // Le code clair ne quitte jamais cette fonction : la base ne reçoit que son empreinte.
  const code = randomBytes(32).toString('base64url');
  const tokenHash = hashToken(code);

  return withTenant(tenant.id, async client => {
    const { rows } = await client.query<{ id: string; role: InvitationRole; expires_at: Date }>(
      `INSERT INTO invitations (restaurant_id, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '7 days')
       RETURNING id, role, expires_at`,
      [tenant.id, input.role, tokenHash, actorUserId],
    );
    return { id: rows[0].id, code, role: rows[0].role, expiresAt: rows[0].expires_at };
  });
}

export async function acceptInvitation(code: string, userId: string): Promise<AcceptedInvitation> {
  const tokenHash = hashToken(code);

  // Résolution du restaurant avant la transaction : l'UPDATE conditionnel ci-dessous reste atomique.
  const { rows: found } = await pool.query<{ restaurant_id: string }>(
    `SELECT restaurant_id FROM invitations WHERE token_hash = $1 AND deleted_at IS NULL`,
    [tokenHash],
  );
  if (!found[0]) throw new AppError(404, 'invitation_not_found', 'Invitation invalide');
  const restaurantId = found[0].restaurant_id;

  return withTenant(restaurantId, async client => {
    // On vérifie d'abord l'adhésion pour ne pas consommer une invitation inutilement.
    const existing = await client.query(
      'SELECT role FROM memberships WHERE restaurant_id = $1 AND user_id = $2 FOR UPDATE',
      [restaurantId, userId],
    );
    if (existing.rowCount) {
      throw new AppError(409, 'already_member', 'Vous êtes déjà membre de ce restaurant');
    }

    // Un seul UPDATE gagne : les autres transactions voient used_at posé et ne retournent aucune ligne.
    const updated = await client.query<{
      id: string;
      restaurant_id: string;
      role: InvitationRole;
    }>(
      `UPDATE invitations
          SET used_at = now()
        WHERE token_hash = $1
          AND used_at IS NULL
          AND revoked_at IS NULL
          AND expires_at > now()
          AND deleted_at IS NULL
        RETURNING id, restaurant_id, role`,
      [tokenHash],
    );
    const invitation = updated.rows[0];
    if (!invitation) {
      const state = await client.query<{
        used_at: Date | null;
        revoked_at: Date | null;
        expires_at: Date;
      }>('SELECT used_at, revoked_at, expires_at FROM invitations WHERE token_hash = $1', [tokenHash]);
      const s = state.rows[0];
      const errorCode = s?.used_at
        ? 'invitation_used'
        : s?.revoked_at
          ? 'invitation_revoked'
          : s && new Date(s.expires_at) <= new Date()
            ? 'invitation_expired'
            : 'invitation_unavailable';
      throw new AppError(409, errorCode, 'Invitation invalide, expirée ou déjà utilisée');
    }

    const restaurant = await client.query<{ slug: string }>(
      'SELECT slug FROM restaurants WHERE id = $1 AND deleted_at IS NULL',
      [restaurantId],
    );
    if (!restaurant.rows[0]) throw new AppError(404, 'not_found', 'Restaurant introuvable');

    try {
      await client.query(
        `INSERT INTO memberships (restaurant_id, user_id, role)
         VALUES ($1, $2, $3)`,
        [invitation.restaurant_id, userId, invitation.role],
      );
    } catch (err) {
      // Concurrence entre deux invitations différentes acceptées par le même compte.
      if ((err as { code?: string }).code === '23505') {
        throw new AppError(409, 'already_member', 'Vous êtes déjà membre de ce restaurant');
      }
      throw err;
    }

    return {
      restaurantId: invitation.restaurant_id,
      slug: restaurant.rows[0].slug,
      role: invitation.role,
    };
  });
}
