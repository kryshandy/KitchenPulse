-- 007 : sécurité par ligne PostgreSQL (RLS), second rempart derrière les contrôles applicatifs.
-- Les migrations restent exécutées par le propriétaire des tables ; l'API tourne sous kp_app.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kp_app') THEN
    CREATE ROLE kp_app
      LOGIN
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOBYPASSRLS;
  END IF;
END
$$;

DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO kp_app', current_database());
END
$$;

GRANT USAGE ON SCHEMA public TO kp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO kp_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO kp_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO kp_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO kp_app;

REVOKE CREATE ON SCHEMA public FROM kp_app;
REVOKE ALL ON TABLE schema_migrations FROM kp_app;

DO $$
DECLARE
  t text;
  tenant_condition constant text :=
    'restaurant_id = nullif(current_setting(''app.restaurant_id'', true), '''')::uuid';
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'dining_tables',
    'categories',
    'dishes',
    'orders',
    'order_items',
    'payments',
    'order_status_history',
    'order_counters',
    'sync_outbox'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY kp_app_tenant_isolation ON %I FOR ALL TO kp_app USING (%s) WITH CHECK (%s)',
      t,
      tenant_condition,
      tenant_condition
    );
  END LOOP;
END
$$;
