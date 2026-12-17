import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { Toaster } from '../../src/components/ui/sonner';
import assert from 'node:assert/strict';
import { beforeEach, it, mock } from 'node:test';

let guestOrder: Record<string, unknown> | null | undefined = null;

const mutation = mock.fn<(ref: unknown, args: unknown) => Promise<unknown>>(
 async () => ({}),
);

const I18N: Record<string, string> = {
 'orders.orderNumber': 'Comandă #',
 'orders.loadingOrder': 'Se încarcă comanda...',
 'orders.pending': 'În așteptare',
 'orders.paid': 'Plătită',
 'orders.shipped': 'Expediată',
 'orders.delivered': 'Livrată',
 'orders.cancelled': 'Anulată',
 'orders.returned': 'Returnată',
 'orders.cancelOrder': 'Anulează comanda',
 'orders.cancelDialogTitle': 'Anulează comanda',
 'orders.cancelExplain': 'Comanda va fi anulată și stocul eliberat.',
 'orders.cancelExplainRefund': 'Suma plătită va fi rambursată manual.',
 'orders.cancelReasonOptional': 'Motiv (opțional)',
 'orders.confirmCancel': 'Da, anulează comanda',
 'orders.cancelSuccess': 'Comanda a fost anulată.',
 'orders.cancelError': 'Anularea nu a reușit. Reîncearcă.',
 'orders.dismiss': 'Renunță',
 'orders.statusCancelledRefund':
 'Comanda a fost anulată. Suma plătită va fi rambursată manual, prin aceeași metodă de plată.',
 'orders.statusCancelledCod':
 'Comanda a fost anulată. Nu ai efectuat nicio plată.',
 'orders.shippingInfo': 'Informații livrare',
 'orders.name': 'Nume',
 'orders.shippingAddress': 'Adresa de livrare',
 'orders.orderedProducts': 'Produse comandate',
 'orders.product': 'Produs',
 'orders.price': 'Preț',
 'orders.quantity': 'Cant.',
 'orders.subtotal': 'Subtotal',
 'orders.total': 'Total',
 'orderLink.invalidTitle': 'Link invalid',
 'orderLink.invalidMessage':
 'Acest link nu este valid sau a expirat. Dacă ai nevoie de ajutor, contactează-ne.',
 'orderLink.backHome': 'Înapoi la pagina principală',
 'orderLink.packedMessage':
 'Comanda este deja ambalată pentru expediere și nu mai poate fi anulată online. Contactează-ne urgent dacă vrei să o modifici:',
 'orderLink.shipping': 'Transport',
 'orderLink.codFee': 'Taxă ramburs',
};

mock.module('react-i18next', {
 namedExports: {
 useTranslation: () => ({
 t: (key: string) => I18N[key] ?? key,
 i18n: { language: 'ro' },
 }),
 },
});
mock.module('convex/react', {
 namedExports: {
 useQuery: (ref: unknown) => {
 if (getFunctionName(ref as never) === 'orders:getByAccessToken')
 return guestOrder;
 return undefined;
 },
 useMutation: (ref: unknown) => (args: unknown) => mutation(ref, args),
 },
});

const { OrderStatus } = await import('../../src/pages/OrderStatus/OrderStatus.tsx');

const token = 'a'.repeat(43);

const dto = (overrides = {}) => ({
 number: 'ABC12345',
 status: 'paid',
 createdAt: Date.UTC(2026, 0, 10),
 items: [{ name: 'Magnet Sibiu', price: 25, quantity: 2 }],
 total: 75,
 shippingCost: 25,
 paymentMethod: 'card',
 paymentConfirmed: true,
 canCancel: true,
 shippingName: 'Prenume Nume',
 shippingCity: 'Sibiu',
 ...overrides,
});

const renderPage = () =>
 render(
 <MemoryRouter initialEntries={[`/order/${token}`]}>
 <Toaster />
 <Routes>
 <Route path="/order/:token" element={<OrderStatus />} />
 </Routes>
 </MemoryRouter>,
 );

beforeEach(() => {
 guestOrder = null;
 mutation.mock.resetCalls();
 mutation.mock.mockImplementation(async () => ({}));
});

it('afișează produsele, totalul și adresa de livrare', async () => {
 guestOrder = dto();
 renderPage();
 await screen.findByText('Comandă #ABC12345');
 screen.getByText('Magnet Sibiu');
 screen.getByText('75.00 RON');
 assert.ok(screen.getAllByText('25.00 RON').length >= 2);
 screen.getByText('50.00 RON');
 screen.getByText('Prenume Nume');
 screen.getByText('Sibiu');
 screen.getByText('Plătită');
});

it('link invalid: mesaj prietenos fără date de comandă', async () => {
 guestOrder = null;
 renderPage();
 await screen.findByText('Link invalid');
 screen.getByText(/nu este valid sau a expirat/);
 screen.getByRole('link', { name: 'Înapoi la pagina principală' });
 assert.equal(screen.queryByText('Magnet Sibiu'), null);
 assert.equal(
 screen.queryByRole('button', { name: 'Anulează comanda' }),
 null,
 );
});

it('confirmarea anulării trimite token și requestId și reutilizează requestId la eroare', async () => {
 const user = userEvent.setup();
 guestOrder = dto();
 renderPage();
 await user.click(
 await screen.findByRole('button', { name: 'Anulează comanda' }),
 );
 mutation.mock.mockImplementationOnce(async () => {
 throw new ConvexError('Comanda nu poate fi anulată online.');
 });
 await user.click(
 await screen.findByRole('button', { name: 'Da, anulează comanda' }),
 );
 await screen.findByText(/nu poate fi anulată online/);
 await waitFor(() => assert.equal(mutation.mock.callCount(), 1));
 assert.equal(
 getFunctionName(mutation.mock.calls[0].arguments[0] as never),
 'orders:cancelByAccessToken',
 );
 const args1 = mutation.mock.calls[0].arguments[1] as {
 token: string;
 requestId: string;
 };
 assert.equal(args1.token, token);

 await user.click(
 screen.getByRole('button', { name: 'Da, anulează comanda' }),
 );
 await waitFor(() => assert.equal(mutation.mock.callCount(), 2));
 const args2 = mutation.mock.calls[1].arguments[1] as {
 token: string;
 requestId: string;
 };
 assert.equal(args2.requestId, args1.requestId);
 await screen.findByText('Comanda a fost anulată.');
});

it('comanda ambalată: fără buton de anulare, afișează contactul', async () => {
 guestOrder = dto({ canCancel: false, fulfillmentStatus: 'packed' });
 renderPage();
 await screen.findByText(/deja ambalată pentru expediere/);
 assert.equal(
 screen.queryByRole('button', { name: 'Anulează comanda' }),
 null,
 );
 screen.getByRole('link', { name: /hawaiisibiu@gmail\.com/ });
});

it('comanda anulată afișează alerta de ramburs', async () => {
 guestOrder = dto({
 status: 'cancelled',
 canCancel: false,
 refundStatus: 'manual_required',
 });
 renderPage();
 await screen.findByText(/Suma plătită va fi rambursată manual/);
 screen.getByText('Anulată');
 assert.equal(
 screen.queryByRole('button', { name: 'Anulează comanda' }),
 null,
 );
});
