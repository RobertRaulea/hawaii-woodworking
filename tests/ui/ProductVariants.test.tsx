import assert from 'node:assert/strict';
import { beforeEach, it, mock } from 'node:test';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { getFunctionName } from 'convex/server';
import * as helmetEsm from 'react-helmet-async/lib/index.esm.js';
const { HelmetProvider } = helmetEsm;
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { readFileSync } from 'node:fs';

const ro = JSON.parse(
  readFileSync(new URL('../../src/i18n/locales/ro.json', import.meta.url), 'utf8'),
);
await i18n.use(initReactI18next).init({
  resources: { ro: { translation: ro } },
  lng: 'ro',
  fallbackLng: 'ro',
  interpolation: { escapeValue: false },
});

const v1 = {
  _id: 'v1',
  _creationTime: 1,
  name: 'Icoană 15x20 cm',
  name_ro: 'Icoană 15x20 cm',
  price: 100,
  sku: 'I15-01',
  trackStock: true,
  stock: 5,
  availableStock: 5,
  variantGroupId: 'v1',
  variantOptions: [{ key: 'size', value: '15x20 cm' }],
  variantPosition: 0,
  imageUrls: [],
};
const v2 = {
  _id: 'v2',
  _creationTime: 2,
  name: 'Icoană 36x38 cm',
  name_ro: 'Icoană 36x38 cm',
  price: 180,
  sku: 'I36-01',
  trackStock: true,
  stock: 3,
  availableStock: 3,
  variantGroupId: 'v1',
  variantOptions: [{ key: 'size', value: '36x38 cm' }],
  variantPosition: 1,
  imageUrls: [],
};
const v3 = {
  _id: 'v3',
  _creationTime: 3,
  name: 'Icoană 50x70 cm',
  name_ro: 'Icoană 50x70 cm',
  price: 250,
  sku: 'I50-01',
  trackStock: true,
  stock: 0,
  availableStock: 0,
  variantGroupId: 'v1',
  variantOptions: [{ key: 'size', value: '50x70 cm' }],
  variantPosition: 2,
  imageUrls: [],
};

const groupedProduct = { ...v1, variants: [v1, v2, v3] };
const simpleProduct = {
  _id: 's1',
  _creationTime: 1,
  name: 'Tocător',
  name_ro: 'Tocător',
  price: 90,
  sku: 'TCS-01',
  trackStock: true,
  stock: 4,
  availableStock: 4,
  imageUrls: [],
  variants: [],
};

let detailData: unknown = groupedProduct;
let catalogData: unknown[] = [];
let storefrontData: unknown[] = [];
let groupData: unknown[] = [];
const addItem = mock.fn<(item: {
  id: string;
  name: string;
  price: number;
}) => boolean>(() => true);
const flyToCart = mock.fn();
const mutation = mock.fn<(ref: unknown, args: unknown) => Promise<unknown>>(
  async () => 'new-id',
);
const query = mock.fn((reference: unknown, args: unknown) => {
  if (args === 'skip') return undefined;
  const name = getFunctionName(reference as never);
  if (name === 'products:getAll') return storefrontData;
  if (name === 'products:listAdmin') return catalogData;
  if (name === 'products:listVariantGroup') return groupData;
  if (name === 'categories:getAll') return [];
  return [];
});

mock.module('convex/react', {
  namedExports: {
    useQuery: query,
    useMutation: (reference: unknown) => (args: unknown) =>
      mutation(reference, args),
    useQueries: () => ({}),
    usePaginatedQuery: () => ({
      results: [],
      status: 'Exhausted',
      loadMore: () => {},
    }),
    useConvex: () => ({ mutation, query: async () => null }),
  },
});
mock.module(new URL('../../src/hooks/useAdminQuery.ts', import.meta.url).href, {
  namedExports: {
    useAdminQuery: () => ({ data: detailData, error: null }),
  },
});
mock.module(new URL('../../src/context/CartContext.tsx', import.meta.url).href, {
  namedExports: {
    useCart: () => ({ addItem, state: { items: [] } }),
  },
});
mock.module(new URL('../../src/utils/flyToCart.utils.ts', import.meta.url).href, {
  namedExports: { flyToCart },
});
mock.module('react-helmet-async', { namedExports: helmetEsm });

import { LanguageProvider } from '../../src/context/LanguageContext';
const { ProductDetailPage } = await import(
  '../../src/pages/ProductDetail/ProductDetailPage.tsx'
);
const { Products } = await import('../../src/pages/Products/Products.tsx');
const { ProductForm } = await import(
  '../../src/pages/Admin/Products/ProductForm.tsx'
);

const wrapper = (element: ReactNode, entries: string[], path: string) =>
  render(
    <HelmetProvider>
      <LanguageProvider>
        <MemoryRouter initialEntries={entries}>
          <Routes>
            <Route path={path} element={element} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>
    </HelmetProvider>,
  );

beforeEach(() => {
  detailData = groupedProduct;
  catalogData = [];
  storefrontData = [];
  groupData = [];
  addItem.mock.resetCalls();
  flyToCart.mock.resetCalls();
  mutation.mock.resetCalls();
  query.mock.resetCalls();
});

it('grouped product renders the size radios and selects another size', async () => {
  wrapper(<ProductDetailPage />, ['/product/v1'], '/product/:productId');
  await screen.findAllByText('Icoană');
  const radios = screen.getAllByRole('radio');
  assert.equal(radios.length, 3);
  assert.ok(screen.getByText('100.00 RON'));

  fireEvent.click(screen.getByRole('radio', { name: /36x38 cm/ }));
  await waitFor(() => screen.getByText('180.00 RON'));

  fireEvent.click(screen.getByRole('button', { name: 'Adaugă în coș' }));
  assert.equal(addItem.mock.callCount(), 1);
  const [item] = addItem.mock.calls[0].arguments;
  assert.equal(item.id, 'v2');
  assert.equal(item.name, 'Icoană 36x38 cm');
  assert.equal(item.price, 180);
});

it('out-of-stock size stays selectable but disables add to cart', async () => {
  wrapper(<ProductDetailPage />, ['/product/v1'], '/product/:productId');
  await waitFor(() => screen.getAllByRole('radio'));

  fireEvent.click(screen.getByRole('radio', { name: /50x70 cm/ }));
  await waitFor(() => screen.getByText('250.00 RON'));

  const button = screen.getByRole('button', { name: 'Stoc epuizat' });
  assert.equal((button as HTMLButtonElement).disabled, true);
  fireEvent.click(button);
  assert.equal(addItem.mock.callCount(), 0);
});

it('ungrouped product renders no size selector', async () => {
  detailData = simpleProduct;
  wrapper(<ProductDetailPage />, ['/product/s1'], '/product/:productId');
  await waitFor(() => screen.getByText('90.00 RON'));
  assert.equal(screen.queryAllByRole('radio').length, 0);
  assert.equal(screen.queryByText('Dimensiune'), null);
});

it('products page shows a group once with from-price and a choose-size link', async () => {
  storefrontData = [v1, v2, v3];
  wrapper(<Products />, ['/products'], '*');
  await waitFor(() => screen.getByText('Icoană'));
  const cards = screen.getAllByText('Icoană');
  assert.equal(cards.length, 1);
  assert.ok(screen.getByText(/de la/));
  assert.ok(screen.getByText(/100\.00 RON/));
  assert.ok(screen.getByRole('link', { name: 'Alege dimensiunea' }));
  assert.equal(screen.queryByRole('button', { name: 'Adaugă în coș' }), null);
});

const adminCatalog = [
  {
    _id: 'v1',
    _creationTime: 1,
    name: 'Icoană 15x20 cm',
    price: 100,
    sku: 'I15-01',
    trackStock: true,
    stock: 5,
    status: 'active',
    variantGroupId: 'v1',
    variantOptions: [{ key: 'size', value: '15x20 cm' }],
    variantPosition: 0,
    imageUrls: [],
  },
];

it('ungrouped product form adds the first size pair via addVariant', async () => {
  detailData = null;
  catalogData = [
    {
      _id: 'p1',
      _creationTime: 1,
      name: 'Icoană',
      price: 100,
      sku: 'ICO-01',
      trackStock: true,
      stock: 5,
      status: 'active',
      imageUrls: [],
    },
  ];
  groupData = [];
  wrapper(<ProductForm />, ['/admin/products/p1'], '/admin/products/:id');
  const sourceInput = await screen.findByLabelText('Mărimea acestui produs');
  fireEvent.change(sourceInput, { target: { value: '15x20 cm' } });
  fireEvent.change(screen.getByLabelText('Mărime nouă'), {
    target: { value: '36x38 cm' },
  });
  fireEvent.change(document.getElementById('newPrice')!, {
    target: { value: '180' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Adaugă mărime' }));
  await waitFor(() => assert.equal(mutation.mock.callCount(), 1));
  const [reference, args] = mutation.mock.calls[0].arguments;
  assert.equal(getFunctionName(reference as never), 'products:addVariant');
  assert.deepEqual(args, {
    sourceId: 'p1',
    sourceSizeLabel: '15x20 cm',
    sizeLabel: '36x38 cm',
    price: 180,
  });
});

it('grouped product form edits a row price via updateVariant', async () => {
  catalogData = adminCatalog;
  groupData = [
    { _id: 'v1', name: 'Icoană 15x20 cm', sku: 'I15-01', price: 100, stock: 5, trackStock: true, status: 'active', sizeLabel: '15x20 cm', variantPosition: 0 },
    { _id: 'v2', name: 'Icoană 36x38 cm', sku: 'I36-01', price: 180, stock: 0, trackStock: true, status: 'active', sizeLabel: '36x38 cm', variantPosition: 1 },
  ];
  wrapper(<ProductForm />, ['/admin/products/v1'], '/admin/products/:id');
  const priceInput = await screen.findByDisplayValue('180');
  fireEvent.change(priceInput, { target: { value: '200' } });
  const saveButtons = await screen.findAllByRole('button', { name: 'Salvează' });
  fireEvent.click(saveButtons[1]);
  await waitFor(() => assert.equal(mutation.mock.callCount(), 1));
  const [reference, args] = mutation.mock.calls[0].arguments;
  assert.equal(getFunctionName(reference as never), 'products:updateVariant');
  assert.deepEqual(args, { id: 'v2', sizeLabel: '36x38 cm', price: 200 });
});
