import { revokeRestaurantMembership } from '../../realtime/realtime';
import { AppError } from '../../shared/errors';
import { withTenant } from '../../shared/tenant';
import type { LocalRole, Tenant } from '../../shared/tenant';
import type { UpdateMemberInput } from './members.schemas';

export interface MemberView {
  id: string;
  firstName: string;
  lastName: string;
  role: LocalRole;
  isActive: boolean;
}

interface MemberRow {
  id: string;
  first_name: string;
  last_name: string;
  role: LocalRole;
  is_active: boolean;
}

function toMemberView(row: MemberRow): MemberView {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    role: row.role,
    isActive: row.is_active,
  };
}

// Champs volontairement limités : aucun e-mail, téléphone ou hash n'est exposé.
export async function listMembers(restaurantId: string): Promise<MemberView[]> {
  return withTenant(restaurantId, async client => {
    const { rows } = await client.query<MemberRow>(
      `SELECT u.id, u.first_name, u.last_name, m.role, m.is_active
         FROM memberships m
         JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL
        WHERE m.restaurant_id = $1 AND m.deleted_at IS NULL
        ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, u.created_at`,
      [restaurantId],
    );
    return rows.map(toMemberView);
  });
}

export async function updateMember(
  restaurantId: string,
  actorRole: LocalRole,
  targetUserId: string,
  input: UpdateMemberInput,
): Promise<MemberView> {
  const updated = await withTenant(restaurantId, async client => {
    // Verrou des propriétaires actifs : deux dégradations concurrentes ne peuvent pas laisser 0 owner.
    const owners = await client.query<{ user_id: string }>(
      `SELECT user_id
         FROM memberships
        WHERE restaurant_id = $1 AND role = 'owner' AND is_active AND deleted_at IS NULL
        ORDER BY user_id
          FOR UPDATE`,
      [restaurantId],
    );

    const target = await client.query<MemberRow>(
      `SELECT u.id, u.first_name, u.last_name, m.role, m.is_active
         FROM memberships m
         JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL
        WHERE m.restaurant_id = $1 AND m.user_id = $2 AND m.deleted_at IS NULL
          FOR UPDATE OF m`,
      [restaurantId, targetUserId],
    );
    if (!target.rows[0]) throw new AppError(404, 'member_not_found', 'Membre introuvable');

    if (actorRole === 'manager' && (target.rows[0].role === 'owner' || target.rows[0].role === 'manager')) {
      throw new AppError(403, 'forbidden', 'Un gérant ne peut pas modifier un propriétaire ou un gérant');
    }

    // Le schéma interdit déjà 'owner' ; cette garde protège aussi les appels internes.
    const demotesOrDisablesOwner =
      target.rows[0].role === 'owner' && (input.role !== undefined || input.isActive === false);
    if (demotesOrDisablesOwner && owners.rows.length <= 1) {
      throw new AppError(409, 'last_owner', 'Un restaurant doit conserver au moins un propriétaire actif');
    }

    const nextRole = input.role ?? target.rows[0].role;
    const nextActive = input.isActive ?? target.rows[0].is_active;
    const { rows } = await client.query<MemberRow>(
      `UPDATE memberships
          SET role = $3, is_active = $4
        WHERE restaurant_id = $1 AND user_id = $2
        RETURNING
          (SELECT id FROM users WHERE id = $2) AS id,
          (SELECT first_name FROM users WHERE id = $2) AS first_name,
          (SELECT last_name FROM users WHERE id = $2) AS last_name,
          role,
          is_active`,
      [restaurantId, targetUserId, nextRole, nextActive],
    );
    return toMemberView(rows[0]);
  });
  // Après le commit : les connexions temps réel de l'utilisateur quittent les salles du restaurant.
  revokeRestaurantMembership(targetUserId, restaurantId);
  return updated;
}

// Adhésion customer libre dans un restaurant actif : idempotente et sans élévation de rôle.
export async function joinRestaurant(tenant: Tenant, userId: string): Promise<MemberView> {
  if (tenant.status !== 'active') throw new AppError(404, 'not_found', 'Restaurant introuvable');

  return withTenant(tenant.id, async client => {
    await client.query(
      `INSERT INTO memberships (restaurant_id, user_id, role)
       VALUES ($1, $2, 'customer')
       ON CONFLICT (restaurant_id, user_id) DO NOTHING`,
      [tenant.id, userId],
    );
    const { rows } = await client.query<MemberRow>(
      `SELECT u.id, u.first_name, u.last_name, m.role, m.is_active
         FROM memberships m
         JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL
        WHERE m.restaurant_id = $1 AND m.user_id = $2 AND m.deleted_at IS NULL`,
      [tenant.id, userId],
    );
    return toMemberView(rows[0]);
  });
}
