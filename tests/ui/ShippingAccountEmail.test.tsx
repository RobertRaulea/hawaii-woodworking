import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { getFunctionName } from 'convex/server';
import type { ShippingFormData } from '../../src/types/shipping.types';

let clerkSignedIn = false;
let saveCalls = 0;
let lookupRejects = false;
let signInFactorAvailable = true;
let signInCompletes = true;
let savedData: ShippingFormData | null = null;
let accountEmails = new Set<string>();
const lookupCalls: string[] = [];
const signInCalls = { create: 0, prepare: 0, attempt: 0 };
const signUpCalls = { create: 0 };
let setActiveCalls = 0;

const data: ShippingFormData = {
  email: 'oaspete@exemplu.ro', phone: '0712345678',
  firstName: 'Test', lastName: 'Client', password: '',
  shippingAddress: { street: 'Test Street 1', city: 'Sibiu', county: 'Sibiu', postalCode: '550000', country: 'România' },
  billingAddress: { street: 'Test Street 1', city: 'Sibiu', county: 'Sibiu', postalCode: '550000', country: 'România' },
  sameAsShipping: true, newsletter: false, acceptPolicy: true, createAccount: false,
};

mock.module('@clerk/clerk-react', { namedExports: {
  useAuth: () => ({ isLoaded: true, isSignedIn: clerkSignedIn }),
  useUser: () => ({ isLoaded: true, isSignedIn: clerkSignedIn, user: null }),
  useSignUp: () => ({
    isLoaded: true,
    setActive: async () => { setActiveCalls++; clerkSignedIn = true; },
    signUp: {
      create: async () => { signUpCalls.create++; },
      prepareEmailAddressVerification: async () => {},
      attemptEmailAddressVerification: async () => ({ status: 'complete', createdSessionId: 'session-signup' }),
    },
  }),
  useSignIn: () => ({
    isLoaded: true,
    signIn: {
      create: async () => {
        signInCalls.create++;
        return {
          supportedFirstFactors: signInFactorAvailable
            ? [{ strategy: 'email_code', emailAddressId: 'email-1' }]
            : [{ strategy: 'password' }],
        };
      },
      prepareFirstFactor: async () => { signInCalls.prepare++; },
      attemptFirstFactor: async () => {
        signInCalls.attempt++;
        return signInCompletes
          ? { status: 'complete', createdSessionId: 'session-signin' }
          : { status: 'needs_second_factor', createdSessionId: null };
      },
    },
  }),
} });
mock.module('convex/react', { namedExports: {
  useConvexAuth: () => ({ isAuthenticated: clerkSignedIn, isLoading: false }),
  useQuery: () => undefined,
  useMutation: (ref: unknown) => {
    if (getFunctionName(ref as never) === 'customers:checkEmailAccount') {
      return async ({ email }: { email: string }) => {
        lookupCalls.push(email);
        if (lookupRejects) throw new Error('rate limited');
        return { hasAccount: accountEmails.has(email) };
      };
    }
    return async () => { saveCalls++; };
  },
  useAction: () => async () => {},
} });
mock.module('../../src/context/CartContext.tsx', { namedExports: {
  useCart: () => ({ state: { items: [{ id: 'product-test', name: 'Demo', price: 25, quantity: 1 }] } }),
} });
mock.module('../../src/context/ShippingContext.tsx', { namedExports: {
  useShipping: () => ({
    shippingData: savedData ?? data,
    setShippingData: (value: ShippingFormData) => { savedData = value; },
  }),
} });
mock.module('../../src/hooks/useCustomerProfile.ts', { namedExports: {
  useCustomerProfile: () => ({ customer: null }),
} });

const { Shipping } = await import('../../src/pages/Shipping/Shipping');
const tree = (
  <MemoryRouter initialEntries={['/shipping']}>
    <Routes>
      <Route path="/shipping" element={<Shipping />} />
      <Route path="/checkout" element={<div>Pagina de plată</div>} />
    </Routes>
  </MemoryRouter>
);

beforeEach(() => {
  clerkSignedIn = false;
  saveCalls = 0;
  lookupRejects = false;
  signInFactorAvailable = true;
  signInCompletes = true;
  savedData = null;
  accountEmails = new Set(['cont@exemplu.ro']);
  lookupCalls.length = 0;
  signInCalls.create = 0;
  signInCalls.prepare = 0;
  signInCalls.attempt = 0;
  signUpCalls.create = 0;
  setActiveCalls = 0;
});

const emailInput = () => screen.getByLabelText(/^Email/) as HTMLInputElement;
const setEmail = (value: string) => {
  fireEvent.change(emailInput(), { target: { value } });
  fireEvent.blur(emailInput());
};

test('blurring an account email flags the field and offers a code', async () => {
  render(tree);
  setEmail('cont@exemplu.ro');
  await screen.findByText(/Emailul aparține unui cont/);
  assert.ok(screen.getByRole('button', { name: 'Trimite cod' }));
  assert.deepEqual(lookupCalls, ['cont@exemplu.ro']);
});

test('submitting an account email stays on the form and never calls signUp', async () => {
  render(tree);
  setEmail('cont@exemplu.ro');
  await screen.findByText(/Emailul aparține unui cont/);
  fireEvent.click(screen.getByRole('button', { name: 'Continuă spre plată' }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(signUpCalls.create, 0);
  assert.equal(saveCalls, 0);
  assert.ok(screen.queryByText('Pagina de plată') === null);
});

test('Trimite cod starts the sign-in email code flow', async () => {
  render(tree);
  setEmail('cont@exemplu.ro');
  fireEvent.click(await screen.findByRole('button', { name: 'Trimite cod' }));
  await screen.findByRole('textbox', { name: 'Cod de verificare email' });
  assert.equal(signInCalls.create, 1);
  assert.equal(signInCalls.prepare, 1);
  assert.ok(screen.getByText(/pentru a te autentifica și a continua comanda/));
});

test('a correct sign-in code activates the session and reaches checkout', async () => {
  render(tree);
  setEmail('cont@exemplu.ro');
  fireEvent.click(await screen.findByRole('button', { name: 'Trimite cod' }));
  fireEvent.change(await screen.findByRole('textbox', { name: 'Cod de verificare email' }), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verifică și continuă' }));
  await screen.findByText('Pagina de plată');
  assert.equal(signInCalls.attempt, 1);
  assert.equal(setActiveCalls, 1);
  assert.equal(savedData?.email, 'cont@exemplu.ro');
});

test('an email without an account navigates straight to checkout', async () => {
  render(tree);
  setEmail('nou@exemplu.ro');
  await waitFor(() => assert.deepEqual(lookupCalls, ['nou@exemplu.ro']));
  fireEvent.click(screen.getByRole('button', { name: 'Continuă spre plată' }));
  await screen.findByText('Pagina de plată');
  assert.equal(signInCalls.create, 0);
  assert.equal(savedData?.email, 'nou@exemplu.ro');
});

test('a failed lookup falls back to the old flow and proceeds', async () => {
  lookupRejects = true;
  render(tree);
  setEmail('orice@exemplu.ro');
  fireEvent.click(screen.getByRole('button', { name: 'Continuă spre plată' }));
  await screen.findByText('Pagina de plată');
  assert.equal(saveCalls, 1);
});

test('createAccount with an account email blocks before signUp.create', async () => {
  render(tree);
  setEmail('cont@exemplu.ro');
  await screen.findByText(/Emailul aparține unui cont/);
  fireEvent.click(screen.getByRole('checkbox', { name: /creez un cont/ }));
  fireEvent.change(screen.getByLabelText(/^Parolă/), { target: { value: 'Parola-puternica-9!' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continuă spre plată' }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(signUpCalls.create, 0);
  assert.ok(screen.queryByText('Pagina de plată') === null);
});
