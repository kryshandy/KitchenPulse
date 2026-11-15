-- 001 : comptes globaux, restaurants, adhésions
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE restaurant_status AS ENUM ('draft', 'pending_review', 'active', 'suspended', 'closed');
CREATE TYPE member_role       AS ENUM ('owner', 'manager', 'waiter', 'cook', 'customer');

-- Met à jour la date et incrémente la version à chaque modification (utile à la synchronisation)
CREATE FUNCTION touch_row() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  NEW.version    := OLD.version + 1;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         citext UNIQUE,
  phone         text   UNIQUE,
  password_hash text   NOT NULL,
  first_name    text   NOT NULL,
  last_name     text   NOT NULL,
  platform_role text   NOT NULL DEFAULT 'user' CHECK (platform_role IN ('user', 'platform_admin')),
  is_active     boolean NOT NULL DEFAULT true,
  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

CREATE TABLE restaurants (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug              text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,40}$'),
  name              text NOT NULL,
  city              text,
  address           text,
  latitude          numeric(9,6),
  longitude         numeric(9,6),
  logo_key          text,
  theme             jsonb NOT NULL DEFAULT '{}',
  currency          char(3) NOT NULL DEFAULT 'XAF',
  offers_dine_in    boolean NOT NULL DEFAULT true,
  offers_takeaway   boolean NOT NULL DEFAULT false,
  offers_delivery   boolean NOT NULL DEFAULT false,
  status            restaurant_status NOT NULL DEFAULT 'draft',
  version           integer NOT NULL DEFAULT 1,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz
);

-- Lien entre un compte et un restaurant, avec le rôle de la personne LÀ-BAS
CREATE TABLE memberships (
  restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id)       ON DELETE CASCADE,
  role          member_role NOT NULL,
  is_active     boolean NOT NULL DEFAULT true,
  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  PRIMARY KEY (restaurant_id, user_id)
);
CREATE INDEX ON memberships (user_id);

-- Événements à envoyer vers le serveur central (synchronisation)
CREATE TABLE sync_outbox (
  id            bigserial PRIMARY KEY,
  restaurant_id uuid        NOT NULL,
  entity        text        NOT NULL,
  entity_id     uuid        NOT NULL,
  operation     text        NOT NULL CHECK (operation IN ('insert', 'update', 'delete')),
  payload       jsonb       NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  sent_at       timestamptz
);
CREATE INDEX ON sync_outbox (restaurant_id, id) WHERE sent_at IS NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['users', 'restaurants', 'memberships'] LOOP
    EXECUTE format('CREATE TRIGGER trg_touch BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION touch_row()', t);
  END LOOP;
END $$;