import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './helpers/convexFixture.mjs';
import {
  checkEmailAccount,
  syncMyProfile,
  upsertFromShipping,
  updateCustomer,
} from '../convex/customers.ts';

const address = {
  street: 'Str. Test 1',
  city: 'Sibiu',
  county: 'Sibiu',
  postalCode: '550000',
  country: 'România',
};
const profile = {
  email: 'buyer@example.test',
  phone: '+40712345678',
  firstName: 'Buyer',
  lastName: 'Example',
  shippingAddress: address,
  billingAddress: address,
  newsletter: false,
};
const guestRow = { ...profile, isRegistered: false, createdAt: 1 };

test('syncMyProfile links a guest row by verified email and marks it registered', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', { ...guestRow });
  db.identity({ subject: 'user-1', email: 'Buyer@example.test', emailVerified: true });
  const linked = await db.run(syncMyProfile);
  assert.equal(linked._id, 'customer-1');
  const row = await db.ctx.db.get('customer-1');
  assert.equal(row.clerkUserId, 'user-1');
  assert.equal(row.isRegistered, true);
});

test('syncMyProfile falls back to the raw stored email casing', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', { ...guestRow, email: 'Mixed@example.test' });
  db.identity({ subject: 'user-1', email: 'Mixed@example.test', emailVerified: true });
  const linked = await db.run(syncMyProfile);
  assert.equal(linked._id, 'customer-1');
});

test('syncMyProfile returns the already-linked row without touching it', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', {
    ...guestRow,
    clerkUserId: 'user-1',
    isRegistered: true,
  });
  db.seed('customers', 'customer-2', {
    ...guestRow,
    email: 'other@example.test',
    clerkUserId: 'user-2',
  });
  db.identity({ subject: 'user-1', email: 'Buyer@example.test', emailVerified: true });
  const linked = await db.run(syncMyProfile);
  assert.equal(linked._id, 'customer-1');
  assert.equal((await db.ctx.db.get('customer-2')).clerkUserId, 'user-2');
});

test('syncMyProfile does not link when the email is not verified', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', { ...guestRow });
  db.identity({ subject: 'user-1', email: 'buyer@example.test', emailVerified: false });
  assert.equal(await db.run(syncMyProfile), null);
  assert.equal((await db.ctx.db.get('customer-1')).clerkUserId, undefined);
});

test('syncMyProfile never steals a row linked to a different account', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', { ...guestRow, clerkUserId: 'user-2' });
  db.identity({ subject: 'user-1', email: 'buyer@example.test', emailVerified: true });
  assert.equal(await db.run(syncMyProfile), null);
  const row = await db.ctx.db.get('customer-1');
  assert.equal(row.clerkUserId, 'user-2');
  assert.equal(row.isRegistered, false);
});

test('syncMyProfile is idempotent and needs an identity', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', { ...guestRow });
  db.identity({ subject: 'user-1', email: 'buyer@example.test', emailVerified: true });
  await db.run(syncMyProfile);
  const second = await db.run(syncMyProfile);
  assert.equal(second._id, 'customer-1');
  assert.equal((await db.ctx.db.get('customer-1')).clerkUserId, 'user-1');
  db.identity(null);
  assert.equal(await db.run(syncMyProfile), null);
});

test('shipping upsert lets the verified email owner reclaim a stale link', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', { ...guestRow, clerkUserId: 'user-2', isRegistered: true });
  db.identity({ subject: 'user-1', email: 'Buyer@example.test', emailVerified: true });
  assert.equal(await db.run(upsertFromShipping, profile), 'customer-1');
  assert.equal((await db.ctx.db.get('customer-1')).clerkUserId, 'user-1');
});

test('shipping upsert rejects a linked email for guests and unverified callers', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', { ...guestRow, clerkUserId: 'user-2', isRegistered: true });
  await assert.rejects(db.run(upsertFromShipping, profile), /cont existent/);
  db.identity({ subject: 'user-1', email: 'buyer@example.test', emailVerified: false });
  await assert.rejects(db.run(upsertFromShipping, profile), /cont existent/);
  db.identity({ subject: 'user-1', email: 'other@example.test', emailVerified: true });
  await assert.rejects(db.run(upsertFromShipping, profile), /cont existent/);
  assert.equal((await db.ctx.db.get('customer-1')).clerkUserId, 'user-2');
});

test('shipping upsert stamps, keeps, then clears newsletterConsentAt', async () => {
  const db = fixture();
  db.identity({ subject: 'user-1', email: 'buyer@example.test', emailVerified: true });
  const id = await db.run(upsertFromShipping, { ...profile, newsletter: true });
  const stamped = (await db.ctx.db.get(id)).newsletterConsentAt;
  assert.equal(typeof stamped, 'number');
  await db.run(upsertFromShipping, { ...profile, newsletter: true });
  assert.equal((await db.ctx.db.get(id)).newsletterConsentAt, stamped);
  await db.run(upsertFromShipping, { ...profile, newsletter: false });
  assert.equal((await db.ctx.db.get(id)).newsletterConsentAt, undefined);
  await db.run(upsertFromShipping, { ...profile, newsletter: true });
  assert.equal(typeof (await db.ctx.db.get(id)).newsletterConsentAt, 'number');
});

const changedProfile = {
  ...profile,
  phone: '+40799999999',
  firstName: 'Changed',
  lastName: 'Names',
  shippingAddress: { ...address, street: 'New Street 9' },
  billingAddress: { ...address, street: 'New Billing 9' },
  newsletter: true,
};

test('guest upsert on an existing guest row returns its id and changes nothing', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', { ...guestRow });
  const before = await db.ctx.db.get('customer-1');
  db.identity(null);
  assert.equal(await db.run(upsertFromShipping, changedProfile), 'customer-1');
  assert.deepEqual(await db.ctx.db.get('customer-1'), before);
});

test('guest upsert cannot unsubscribe or resubscribe an existing row', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', {
    ...guestRow,
    newsletter: true,
    newsletterConsentAt: 123,
  });
  const before = await db.ctx.db.get('customer-1');
  db.identity(null);
  assert.equal(
    await db.run(upsertFromShipping, { ...changedProfile, newsletter: false }),
    'customer-1',
  );
  assert.deepEqual(await db.ctx.db.get('customer-1'), before);
});

test('verified caller with a different email cannot modify an existing guest row', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', { ...guestRow });
  const before = await db.ctx.db.get('customer-1');
  db.identity({ subject: 'user-9', email: 'other@example.test', emailVerified: true });
  assert.equal(await db.run(upsertFromShipping, changedProfile), 'customer-1');
  assert.deepEqual(await db.ctx.db.get('customer-1'), before);
});

test('unverified caller with a matching email cannot modify an existing guest row', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', { ...guestRow });
  const before = await db.ctx.db.get('customer-1');
  db.identity({ subject: 'user-9', email: 'buyer@example.test', emailVerified: false });
  assert.equal(await db.run(upsertFromShipping, changedProfile), 'customer-1');
  assert.deepEqual(await db.ctx.db.get('customer-1'), before);
});

test('verified owner updates the profile and links clerkUserId', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', { ...guestRow });
  db.identity({ subject: 'user-1', email: 'Buyer@example.test', emailVerified: true });
  assert.equal(await db.run(upsertFromShipping, changedProfile), 'customer-1');
  const row = await db.ctx.db.get('customer-1');
  assert.equal(row.firstName, 'Changed');
  assert.equal(row.phone, '+40799999999');
  assert.equal(row.clerkUserId, 'user-1');
  assert.equal(row.newsletter, true);
  assert.equal(typeof row.newsletterConsentAt, 'number');
});

test('new guest email creates a customer row as before', async () => {
  const db = fixture();
  db.identity(null);
  const id = await db.run(upsertFromShipping, profile);
  const row = await db.ctx.db.get(id);
  assert.equal(row.email, 'buyer@example.test');
  assert.equal(row.firstName, 'Buyer');
  assert.equal(row.clerkUserId, undefined);
  assert.equal(row.isRegistered, false);
});

test('admin updateCustomer follows the same consent transitions', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', { ...guestRow });
  await db.run(updateCustomer, { customerId: 'customer-1', ...profile, newsletter: true });
  const stamped = (await db.ctx.db.get('customer-1')).newsletterConsentAt;
  assert.equal(typeof stamped, 'number');
  await db.run(updateCustomer, { customerId: 'customer-1', ...profile, newsletter: true });
  assert.equal((await db.ctx.db.get('customer-1')).newsletterConsentAt, stamped);
  await db.run(updateCustomer, { customerId: 'customer-1', ...profile, newsletter: false });
  assert.equal((await db.ctx.db.get('customer-1')).newsletterConsentAt, undefined);
});

test('checkEmailAccount reports true only for a Clerk-linked customer', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', { ...guestRow, clerkUserId: 'user-2', isRegistered: true });
  db.seed('customers', 'customer-2', { ...guestRow, email: 'guest@example.test' });
  assert.deepEqual(await db.run(checkEmailAccount, { email: 'buyer@example.test' }), {
    hasAccount: true,
  });
  assert.deepEqual(await db.run(checkEmailAccount, { email: 'guest@example.test' }), {
    hasAccount: false,
  });
  assert.deepEqual(await db.run(checkEmailAccount, { email: 'unknown@example.test' }), {
    hasAccount: false,
  });
});

test('checkEmailAccount normalizes case and whitespace', async () => {
  const db = fixture();
  db.seed('customers', 'customer-1', { ...guestRow, clerkUserId: 'user-2' });
  const result = await db.run(checkEmailAccount, { email: '  Buyer@Example.TEST  ' });
  assert.deepEqual(result, { hasAccount: true });
});

test('checkEmailAccount limits repeated lookups for the same email', async () => {
  const db = fixture();
  for (let i = 0; i < 10; i++) {
    await db.run(checkEmailAccount, { email: 'probe@example.test' });
  }
  await assert.rejects(
    db.run(checkEmailAccount, { email: 'probe@example.test' }),
    /Prea multe încercări/,
  );
});

test('checkEmailAccount caps the global lookup rate', async () => {
  const db = fixture();
  for (let i = 0; i < 60; i++) {
    await db.run(checkEmailAccount, { email: `probe-${i}@example.test` });
  }
  await assert.rejects(
    db.run(checkEmailAccount, { email: 'one-more@example.test' }),
    /Prea multe încercări/,
  );
});
