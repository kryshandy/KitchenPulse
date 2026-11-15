-- 002 : tables, carte, commandes, paiements
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TYPE order_status   AS ENUM ('received', 'preparing', 'ready', 'served', 'closed', 'cancelled');
CREATE TYPE service_type   AS ENUM ('dine_in', 'takeaway', 'delivery');
CREATE TYPE payment_status AS ENUM ('pending', 'succeeded', 'failed', 'cancelled', 'refunded');

CREATE TABLE dining_tables (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  number        integer NOT NULL,
  capacity      integer NOT NULL CHECK (capacity > 0),
  qr_token      text    NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(16), 'hex'),
  is_active     boolean NOT NULL DEFAULT true,
  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  UNIQUE (restaurant_id, number),
  UNIQUE (restaurant_id, id)
);

CREATE TABLE categories (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name          text NOT NULL,
  sort_order    integer NOT NULL DEFAULT 0,
  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  UNIQUE (restaurant_id, id)
);

CREATE TABLE dishes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  category_id   uuid NOT NULL,
  name          text NOT NULL,
  description   text,
  price_xaf     integer NOT NULL CHECK (price_xaf >= 0),
  image_key     text,
  prep_minutes  integer,
  is_available  boolean NOT NULL DEFAULT true,
  is_published  boolean NOT NULL DEFAULT false,
  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  UNIQUE (restaurant_id, id),
  FOREIGN KEY (restaurant_id, category_id) REFERENCES categories (restaurant_id, id)
);
CREATE INDEX ON dishes (restaurant_id, is_published);
CREATE INDEX dishes_name_trgm ON dishes USING gin (name gin_trgm_ops) WHERE is_published;

-- Compteur de numéros de commande, propre à chaque restaurant
CREATE TABLE order_counters (
  restaurant_id uuid PRIMARY KEY REFERENCES restaurants(id) ON DELETE CASCADE,
  last_number   integer NOT NULL DEFAULT 0
);

CREATE FUNCTION next_order_number(p_restaurant uuid) RETURNS text AS $$
  INSERT INTO order_counters (restaurant_id, last_number) VALUES (p_restaurant, 1)
  ON CONFLICT (restaurant_id) DO UPDATE SET last_number = order_counters.last_number + 1
  RETURNING 'KP-' || lpad(last_number::text, 4, '0');
$$ LANGUAGE sql;

CREATE TABLE orders (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id    uuid NOT NULL REFERENCES restaurants(id),
  number           text NOT NULL,
  service_type     service_type NOT NULL DEFAULT 'dine_in',
  table_id         uuid,
  customer_id      uuid REFERENCES users(id),
  guest_name       text,
  contact_phone    text,
  delivery_address text,
  track_token      text NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(16), 'hex'),
  status           order_status NOT NULL DEFAULT 'received',
  notes            text,
  total_xaf        integer NOT NULL CHECK (total_xaf >= 0),
  version          integer NOT NULL DEFAULT 1,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  UNIQUE (restaurant_id, number),
  UNIQUE (restaurant_id, id),
  FOREIGN KEY (restaurant_id, table_id) REFERENCES dining_tables (restaurant_id, id),
  CONSTRAINT orders_table_required CHECK (service_type <> 'dine_in' OR table_id IS NOT NULL)
);
CREATE INDEX ON orders (restaurant_id, status, created_at DESC);

CREATE TABLE order_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id  uuid NOT NULL,
  order_id       uuid NOT NULL,
  dish_id        uuid NOT NULL,
  quantity       integer NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  unit_price_xaf integer NOT NULL CHECK (unit_price_xaf >= 0),
  line_total_xaf integer GENERATED ALWAYS AS (quantity * unit_price_xaf) STORED,
  version        integer NOT NULL DEFAULT 1,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  FOREIGN KEY (restaurant_id, order_id) REFERENCES orders (restaurant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (restaurant_id, dish_id)  REFERENCES dishes (restaurant_id, id)
);
CREATE INDEX ON order_items (restaurant_id, order_id);

CREATE TABLE payments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id   uuid NOT NULL,
  order_id        uuid NOT NULL,
  method          text NOT NULL,
  provider        text,
  provider_ref    text,
  amount_xaf      integer NOT NULL CHECK (amount_xaf > 0),
  status          payment_status NOT NULL DEFAULT 'pending',
  idempotency_key text NOT NULL,
  paid_at         timestamptz,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,
  UNIQUE (restaurant_id, idempotency_key),
  UNIQUE (provider, provider_ref),
  FOREIGN KEY (restaurant_id, order_id) REFERENCES orders (restaurant_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['dining_tables', 'categories', 'dishes', 'orders', 'order_items', 'payments'] LOOP
    EXECUTE format('CREATE TRIGGER trg_touch BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION touch_row()', t);
  END LOOP;
END $$;