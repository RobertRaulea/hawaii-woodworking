import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStripePaymentUrl } from '../src/utils/stripeDashboard.utils.ts';

test('buildStripePaymentUrl builds the test dashboard URL', () => {
  assert.equal(
    buildStripePaymentUrl('pi_123', 'test'),
    'https://dashboard.stripe.com/acct_1RYni5I8gZB3b1Rz/test/payments/pi_123',
  );
});

test('buildStripePaymentUrl builds the production dashboard URL', () => {
  assert.equal(
    buildStripePaymentUrl('pi_123', 'production'),
    'https://dashboard.stripe.com/payments/pi_123',
  );
});

test('buildStripePaymentUrl returns null without a payment intent id', () => {
  assert.equal(buildStripePaymentUrl(undefined, 'test'), null);
  assert.equal(buildStripePaymentUrl('', 'test'), null);
});

test('buildStripePaymentUrl rejects non-payment-intent ids', () => {
  for (const id of ['cs_test_123', 'pi_../x', 'pi_1?x=y', 'pi_1 2', 'pi']) {
    assert.equal(buildStripePaymentUrl(id, 'test'), null, `id ${id}`);
  }
});

test('buildStripePaymentUrl returns null for unknown environments', () => {
  for (const env of ['staging', '', undefined]) {
    assert.equal(
      buildStripePaymentUrl('pi_123', env),
      null,
      `env ${String(env)}`,
    );
  }
});
