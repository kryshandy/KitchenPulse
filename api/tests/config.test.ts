import './setup';
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseConfig } from '../src/config';

const JWT_ACCESS_SECRET = 'x'.repeat(32);
const APP_URL = 'postgresql://kp_app@localhost:5433/kitchenpulse_test';
const OWNER_URL = 'postgresql://kp@localhost:5433/kitchenpulse_test';
const PROD_OWNER_URL = 'postgresql://kp@localhost:5433/kitchenpulse';

function base(extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return { JWT_ACCESS_SECRET, ...extra };
}

test('config test : DATABASE_URL vient de TEST_APP_DATABASE_URL et MIGRATION_DATABASE_URL de TEST_DATABASE_URL', () => {
  const config = parseConfig(
    base({
      NODE_ENV: 'test',
      DATABASE_URL: PROD_OWNER_URL,
      MIGRATION_DATABASE_URL: PROD_OWNER_URL,
      TEST_APP_DATABASE_URL: APP_URL,
      TEST_DATABASE_URL: OWNER_URL,
    }),
  );
  assert.equal(config.DATABASE_URL, APP_URL);
  assert.equal(config.MIGRATION_DATABASE_URL, OWNER_URL);
});

test('config test : TEST_APP_DATABASE_URL manquant = erreur claire, jamais repli propriétaire', () => {
  assert.throws(
    () =>
      parseConfig(
        base({
          NODE_ENV: 'test',
          DATABASE_URL: OWNER_URL,
          MIGRATION_DATABASE_URL: OWNER_URL,
          TEST_DATABASE_URL: OWNER_URL,
        }),
      ),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /TEST_APP_DATABASE_URL/);
      assert.match(err.message, /aucun repli silencieux/);
      return true;
    },
  );
});

test('config test : TEST_DATABASE_URL manquant = erreur claire pour les migrations propriétaire', () => {
  assert.throws(
    () =>
      parseConfig(
        base({
          NODE_ENV: 'test',
          TEST_APP_DATABASE_URL: APP_URL,
          MIGRATION_DATABASE_URL: PROD_OWNER_URL,
        }),
      ),
    /TEST_DATABASE_URL.*aucun repli silencieux/s,
  );
});

test('config : MIGRATION_DATABASE_URL facultative, par défaut DATABASE_URL', () => {
  const config = parseConfig(
    base({
      NODE_ENV: 'development',
      DATABASE_URL: PROD_OWNER_URL,
    }),
  );
  assert.equal(config.MIGRATION_DATABASE_URL, PROD_OWNER_URL);
});

test('config : MIGRATION_DATABASE_URL explicite et APP_DB_PASSWORD facultative respectées hors test', () => {
  const withOwner = parseConfig(
    base({
      NODE_ENV: 'development',
      DATABASE_URL: APP_URL,
      MIGRATION_DATABASE_URL: PROD_OWNER_URL,
      APP_DB_PASSWORD: 'secret-de-test-non-journalise',
    }),
  );
  assert.equal(withOwner.DATABASE_URL, APP_URL);
  assert.equal(withOwner.MIGRATION_DATABASE_URL, PROD_OWNER_URL);
  assert.equal(withOwner.APP_DB_PASSWORD, 'secret-de-test-non-journalise');

  const withoutPassword = parseConfig(base({ NODE_ENV: 'development', DATABASE_URL: APP_URL }));
  assert.equal(withoutPassword.APP_DB_PASSWORD, undefined);
});
