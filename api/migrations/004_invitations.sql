-- 004 : invitations à usage unique (code stocké haché, jamais en clair en base)
CREATE TABLE invitations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  role          member_role NOT NULL CHECK (role IN ('manager', 'waiter', 'cook')),
  token_hash    text NOT NULL UNIQUE,
  invited_by    uuid NOT NULL REFERENCES users(id),
  expires_at    timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  used_at       timestamptz,
  revoked_at    timestamptz,
  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  UNIQUE (restaurant_id, id)
);

CREATE INDEX invitations_pending_idx ON invitations (restaurant_id, token_hash)
  WHERE used_at IS NULL AND revoked_at IS NULL;

CREATE TRIGGER trg_touch BEFORE UPDATE ON invitations
  FOR EACH ROW EXECUTE FUNCTION touch_row();
