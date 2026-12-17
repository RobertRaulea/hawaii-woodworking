import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { getFunctionName } from 'convex/server';
import assert from 'node:assert/strict';
import { beforeEach, it, mock } from 'node:test';
import type { Id } from '../../convex/_generated/dataModel';

let adminDetail: Record<string, unknown> | null = null;
let adminRows: unknown[] = [];
let followUps: unknown[] = [];
let appEnv: string | undefined = 'test';

const mutation = mock.fn<(ref: unknown, args: unknown) => Promise<unknown>>(
  async () => ({}),
);
const convexQuery = mock.fn<(ref: unknown, args: unknown) => unknown>(
  async () => null,
);
const convexClient = { query: convexQuery, mutation };

mock.module('convex/react', {
  namedExports: {
    useQuery: () => undefined,
    useMutation: (ref: unknown) => (args: unknown) => mutation(ref, args),
    useConvex: () => convexClient,
    useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
    useQueries: () => ({}),
  },
});
mock.module(
  new URL('../../src/hooks/useAdminQuery.ts', import.meta.url).href,
  {
    namedExports: {
      useAdminQuery: (query: unknown) => {
        const name = getFunctionName(query as never);
        if (name === 'orders:getAdmin')
          return { data: adminDetail, error: null };
        if (name === 'orders:listAdmin')
          return { data: adminRows, error: null };
        if (name === 'orders:getFollowUps')
          return { data: followUps, error: null };
        if (name === 'orders:getInventoryIssues')
          return { data: [], error: null };
        return { data: null, error: null };
      },
    },
  },
);
mock.module(
  new URL('../../src/hooks/useStaffAccess.ts', import.meta.url).href,
  { namedExports: { useStaffAccess: () => ({ userId: 'admin-1' }) } },
);
mock.module(
  new URL('../../src/hooks/useStaffDirectory.ts', import.meta.url).href,
  { namedExports: { useStaffDirectory: () => (id: string) => id } },
);
mock.module(
  new URL('../../src/hooks/useProductThumbnails.ts', import.meta.url).href,
  { namedExports: { useProductThumbnails: () => ({ get: () => undefined }) } },
);
mock.module(
  new URL(
    '../../src/pages/Admin/Orders/OrderInventoryReview.tsx',
    import.meta.url,
  ).href,
  { namedExports: { OrderInventoryReview: () => null } },
);
mock.module(
  new URL('../../src/utils/environment.utils.ts', import.meta.url).href,
  { namedExports: { getAppEnvironment: () => appEnv } },
);

const { OrderDetail } =
  await import('../../src/pages/Admin/Orders/OrderDetail.tsx');
const { AdminOrders } =
  await import('../../src/pages/Admin/Orders/AdminOrders.tsx');

const orderId = 'order-00000001' as Id<'orders'>;

const adminDoc = (overrides = {}) => ({
  _id: orderId,
  _creationTime: 1,
  customerId: 'cust-1',
  stripeSessionId: 'cs_test_x',
  stripePaymentIntentId: 'pi_123',
  items: [
    { productId: 'magnet', name: 'Magnet Sibiu', price: 25, quantity: 2 },
  ],
  total: 50,
  status: 'cancelled',
  paymentMethod: 'card',
  paymentConfirmedAt: 1,
  inventoryStatus: 'released',
  refundStatus: 'manual_required',
  createdAt: 1,
  shortNumber: '00000001',
  paymentStatus: 'paid',
  fulfillmentState: 'cancelled',
  events: [],
  customer: {
    email: 'client@exemplu.ro',
    firstName: 'Prenume',
    lastName: 'Nume',
    shippingAddress: {
      street: 'Str. 1',
      city: 'Sibiu',
      county: 'SB',
      postalCode: '550001',
      country: 'RO',
    },
  },
  followUp: {
    money: {
      method: 'stripe',
      amount: 50,
      confirmation: null,
      pending: true,
    },
    invoice: {
      state: 'issued',
      invoiceId: 'FCT-0012',
      invoicePdfUrl: 'https://www.oblio.eu/invoice/12',
      attemptAt: null,
      resolution: null,
      pending: true,
    },
    pending: true,
  },
  ...overrides,
});

const renderAdmin = () =>
  render(
    <MemoryRouter initialEntries={[`/admin/orders/${orderId}`]}>
      <Routes>
        <Route path="/admin/orders/:id" element={<OrderDetail />} />
      </Routes>
    </MemoryRouter>,
  );

const renderList = () =>
  render(
    <MemoryRouter>
      <AdminOrders />
    </MemoryRouter>,
  );

beforeEach(() => {
  adminDetail = null;
  adminRows = [];
  followUps = [];
  appEnv = 'test';
  mutation.mock.resetCalls();
  mutation.mock.mockImplementation(async () => ({}));
  convexQuery.mock.resetCalls();
  convexQuery.mock.mockImplementation(async () => ({
    kind: 'invoice_resolved',
  }));
  localStorage.clear();
});

it('afișează secțiunile „Bani" și „Factură" ca acțiuni separate', async () => {
  adminDetail = adminDoc();
  renderAdmin();
  await screen.findByRole('heading', { name: 'Acțiuni rămase' });
  assert.ok(screen.getByRole('heading', { name: 'Bani' }));
  assert.ok(screen.getByRole('heading', { name: 'Factură' }));
  assert.ok(screen.getAllByText('De făcut').length >= 2);
  await screen.findByText('Rambursare manuală necesară: 50.00 RON, din Stripe.');
  await screen.findByText(/Factură emisă FCT-0012/);
});

it('linkul Stripe are href exact și target _blank; fără pi_ apare mesaj de rezervă', async () => {
  adminDetail = adminDoc();
  let view = renderAdmin();
  const link = await screen.findByRole('link', {
    name: 'Deschide plata în Stripe',
  });
  assert.equal(
    link.getAttribute('href'),
    'https://dashboard.stripe.com/acct_1RYni5I8gZB3b1Rz/test/payments/pi_123',
  );
  assert.equal(link.getAttribute('target'), '_blank');
  view.unmount();

  adminDetail = adminDoc({ stripePaymentIntentId: undefined });
  view = renderAdmin();
  await screen.findByText(
    /Lipsește Payment Intent ID: caută plata în Stripe după Session ID cs_test_x\./,
  );
  assert.equal(
    screen.queryByRole('link', { name: 'Deschide plata în Stripe' }),
    null,
  );
  view.unmount();
});

it('butonul Oblio are href/target/rel corecte; fără link apare mesaj de rezervă', async () => {
  adminDetail = adminDoc();
  let view = renderAdmin();
  const oblio = await screen.findByRole('link', {
    name: 'Deschide factura în Oblio',
  });
  assert.equal(oblio.getAttribute('href'), 'https://www.oblio.eu/invoice/12');
  assert.equal(oblio.getAttribute('target'), '_blank');
  assert.equal(oblio.getAttribute('rel'), 'noopener noreferrer');
  assert.ok(
    screen.getByRole('link', { name: /Raport facturi/ }),
  );
  assert.ok(screen.getByRole('link', { name: /Emite storno/ }));
  view.unmount();

  adminDetail = adminDoc({
    followUp: {
      ...adminDoc().followUp,
      invoice: {
        ...adminDoc().followUp.invoice,
        invoicePdfUrl: null,
      },
    },
  });
  view = renderAdmin();
  await screen.findByText(
    /Lipsește linkul facturii: caută FCT-0012 în Raport facturi\./,
  );
  assert.equal(
    screen.queryByRole('link', { name: 'Deschide factura în Oblio' }),
    null,
  );
  view.unmount();
});

it('factură simulată (TEST) nu afișează niciun link Oblio', async () => {
  adminDetail = adminDoc({
    followUp: {
      ...adminDoc().followUp,
      invoice: {
        ...adminDoc().followUp.invoice,
        state: 'simulated',
        invoiceId: null,
        invoicePdfUrl: null,
      },
    },
  });
  renderAdmin();
  await screen.findByText(/Factură simulată \(TEST\)/);
  assert.equal(
    screen.queryByRole('link', { name: 'Deschide factura în Oblio' }),
    null,
  );
  assert.equal(screen.queryByRole('link', { name: /Raport facturi/ }), null);
  assert.equal(screen.queryByRole('link', { name: /Emite storno/ }), null);
});

it('confirmarea storno e blocată fără referință și trimite kind + referință', async () => {
  const user = userEvent.setup();
  adminDetail = adminDoc();
  renderAdmin();
  await user.click(
    await screen.findByRole('button', {
      name: 'Confirm rezolvarea facturii',
    }),
  );
  const submit = await screen.findByRole('button', {
    name: 'Confirm manual',
  });
  assert.equal(submit.hasAttribute('disabled'), true);
  await user.click(screen.getByLabelText('Stornată (factură storno emisă)'));
  assert.equal(submit.hasAttribute('disabled'), true);
  await user.type(
    screen.getByLabelText('Referința facturii storno (ex. FCT-0013)'),
    'FCT-0013',
  );
  assert.equal(submit.hasAttribute('disabled'), false);
  await user.click(submit);
  await waitFor(() => assert.equal(mutation.mock.callCount(), 1));
  assert.equal(
    getFunctionName(mutation.mock.calls[0].arguments[0] as never),
    'orders:confirmInvoiceResolution',
  );
  const args = mutation.mock.calls[0].arguments[1] as {
    kind: string;
    stornoReference: string;
  };
  assert.equal(args.kind, 'storno');
  assert.equal(args.stornoReference, 'FCT-0013');
});

it('starea confirmată afișează „Confirmat manual" fără „Verificat"', async () => {
  adminDetail = adminDoc({
    followUp: {
      money: {
        method: 'stripe',
        amount: 50,
        confirmation: {
          reference: 're_123',
          confirmedBy: 'admin-1',
          confirmedAt: 1,
        },
        pending: false,
      },
      invoice: {
        state: 'issued',
        invoiceId: 'FCT-0012',
        invoicePdfUrl: 'https://www.oblio.eu/invoice/12',
        attemptAt: null,
        resolution: {
          kind: 'storno',
          stornoReference: 'FCT-0013',
          confirmedBy: 'admin-1',
          confirmedAt: 1,
        },
        pending: false,
      },
      pending: false,
    },
  });
  renderAdmin();
  await screen.findByRole('heading', { name: 'Acțiuni rămase' });
  assert.ok(screen.getAllByText(/Confirmat manual/).length >= 2);
  await screen.findByText(/Stornată \(FCT-0013\)/);
  assert.equal(screen.queryByText(/Verificat/), null);
  assert.equal(
    screen.queryByRole('button', { name: 'Confirm rambursarea făcută' }),
    null,
  );
  assert.equal(
    screen.queryByRole('button', { name: 'Confirm rezolvarea facturii' }),
    null,
  );
});

it('bannerul din listă anunță comenzile cu acțiuni rămase și filtrează lista', async () => {
  const user = userEvent.setup();
  adminRows = [
    {
      _id: orderId,
      shortNumber: '00000001',
      createdAt: 1,
      customer: { firstName: 'Prenume', lastName: 'Nume' },
      itemCount: 2,
      total: 50,
      status: 'cancelled',
      paymentStatus: 'paid',
      fulfillmentState: 'cancelled',
      stripeSessionId: 'cs_test_x',
    },
    {
      _id: 'order-00000002' as Id<'orders'>,
      shortNumber: '00000002',
      createdAt: 2,
      customer: { firstName: 'Alt', lastName: 'Client' },
      itemCount: 1,
      total: 30,
      status: 'delivered',
      paymentStatus: 'paid',
      fulfillmentState: 'delivered',
      stripeSessionId: 'cs_test_y',
    },
  ];
  followUps = [
    {
      orderId,
      shortNumber: '00000001',
      createdAt: 1,
      moneyPending: true,
      invoicePending: true,
      invoiceState: 'issued',
    },
  ];
  renderList();
  await screen.findByText(
    '1 comenzi anulate sau returnate au acțiuni rămase',
  );
  assert.ok(screen.getByText('De rezolvat'));
  assert.ok(screen.getByText('#00000002'));
  await user.click(
    screen.getByRole('button', { name: 'Arată doar acestea' }),
  );
  assert.ok(screen.getByText('#00000001'));
  assert.equal(screen.queryByText('#00000002'), null);
  await user.click(
    screen.getByRole('button', { name: 'Arată toate comenzile' }),
  );
  assert.ok(screen.getByText('#00000002'));
});
