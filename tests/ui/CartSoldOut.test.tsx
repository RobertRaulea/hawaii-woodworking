import assert from 'node:assert/strict';
import { beforeEach, it, mock } from 'node:test';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { CartItem, CartStockNotice } from '../../src/types/cart.types';

let cartItems: CartItem[] = [];
let stockNotices: CartStockNotice[] = [];
let hasUnavailableItems = false;
const dismissStockNotices = mock.fn();

mock.module('../../src/context/CartContext.tsx', { namedExports: {
  useCart: () => ({
    state: { items: cartItems },
    addItem: () => true,
    removeItem: () => {},
    updateQuantity: () => {},
    clearCart: () => {},
    syncStock: () => {},
    stockNotices,
    dismissStockNotices,
    hasUnavailableItems,
    totalItems: cartItems.reduce((sum, item) => sum + item.quantity, 0),
  }),
} });
mock.module('react-i18next', { namedExports: {
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars ? `${key}:${Object.values(vars).join(',')}` : key,
    i18n: { language: 'ro', resolvedLanguage: 'ro' },
  }),
} });
const analyticsStatus = { ready: false, epoch: 0 };
mock.module('../../src/utils/analytics.utils.ts', { namedExports: {
  getAnalyticsStatus: () => analyticsStatus,
  subscribeAnalytics: () => () => {},
  trackAnalytics: () => {},
} });
mock.module('../../src/hooks/useAdminQuery.ts', { namedExports: {
  useAdminQuery: () => ({ data: null, error: null }),
} });
mock.module('../../src/context/LanguageContext.tsx', { namedExports: {
  useLanguage: () => ({ language: 'ro' }),
} });
mock.module('../../src/components/ProductGallery/ProductGallery.tsx', { namedExports: {
  ProductGallery: () => <div data-testid="quick-view-gallery" />,
} });
mock.module('../../src/utils/flyToCart.utils.ts', { namedExports: {
  flyToCart: () => {},
} });

const { Cart } = await import('../../src/pages/Cart/Cart.tsx');

const wrapper = ({ children }: { children: ReactNode }) => (
  <MemoryRouter>{children}</MemoryRouter>
);

beforeEach(() => {
  cartItems = [
    {
      id: 'product-1',
      name: 'Wooden bowl',
      price: 50,
      image: '/bowl.jpg',
      quantity: 2,
      stock: 0,
      trackStock: true,
      unavailable: true,
    },
  ];
  stockNotices = [
    { id: 'product-1', name: 'Wooden bowl', kind: 'unavailable' },
  ];
  hasUnavailableItems = true;
  dismissStockNotices.mock.resetCalls();
});

it('shows the sold-out badge and blocks checkout with a helper', () => {
  render(<Cart />, { wrapper });

  assert.ok(screen.getByText('cart.soldOut'));

  const checkout = screen.getByRole('button', { name: 'cart.checkout' });
  assert.equal((checkout as HTMLButtonElement).disabled, true);
  assert.equal(
    checkout.getAttribute('aria-describedby'),
    'cart-unavailable-helper',
  );
  assert.ok(document.getElementById('cart-unavailable-helper'));
  assert.ok(screen.getByText('cart.removeUnavailable'));
});

it('renders the persistent stock notice and dismisses it', () => {
  render(<Cart />, { wrapper });

  const notice = screen.getByRole('status');
  assert.equal(notice.getAttribute('aria-live'), 'polite');
  assert.ok(notice.textContent?.includes('cart.stockUnavailable'));
  assert.ok(notice.textContent?.includes('Wooden bowl'));

  fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
  assert.equal(dismissStockNotices.mock.callCount(), 1);
});

it('disables increasing the quantity of a sold-out item', () => {
  render(<Cart />, { wrapper });

  const buttons = screen.getAllByRole('button', {
    name: 'cart.updateQuantity: Wooden bowl',
  });
  const plus = buttons[1] as HTMLButtonElement;
  assert.equal(plus.disabled, true);
});
