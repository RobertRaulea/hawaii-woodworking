import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as products from '../convex/products.ts';
import { fixture } from './helpers/convexFixture.mjs';

const get = (db, id) => db.all('products').find((p) => p._id === id);

test('first addVariant groups the source and creates the sibling', async () => {
  const db = fixture();
  await db.ctx.db.patch('magnet', { description: 'Desc', category: 'Magneti' });
  const newId = await db.run(products.addVariant, {
    sourceId: 'magnet',
    sourceSizeLabel: '15x20 cm',
    sizeLabel: '36x38 cm',
    price: 180,
  });
  const source = get(db, 'magnet');
  assert.equal(source.variantGroupId, 'magnet');
  assert.equal(source.variantPosition, 0);
  assert.deepEqual(source.variantOptions, [{ key: 'size', value: '15x20 cm' }]);
  assert.equal(source.name, 'Magnet Sibiu 15x20 cm');

  const sibling = get(db, newId);
  assert.equal(sibling.variantGroupId, 'magnet');
  assert.equal(sibling.variantPosition, 1);
  assert.deepEqual(sibling.variantOptions, [{ key: 'size', value: '36x38 cm' }]);
  assert.equal(sibling.name, 'Magnet Sibiu 36x38 cm');
  assert.equal(sibling.price, 180);
  assert.equal(sibling.stock, 0);
  assert.equal(sibling.description, 'Desc');
  assert.equal(sibling.category, 'Magneti');
  assert.ok(sibling.sku);
  assert.notEqual(sibling.sku, source.sku);
  assert.equal(db.all('stockMovements').length, 0);
});

test('second addVariant gets the next position', async () => {
  const db = fixture();
  const second = await db.run(products.addVariant, {
    sourceId: 'magnet',
    sourceSizeLabel: 'S',
    sizeLabel: 'M',
    price: 50,
  });
  const third = await db.run(products.addVariant, {
    sourceId: 'magnet',
    sizeLabel: 'L',
    price: 70,
  });
  assert.equal(get(db, second).variantPosition, 1);
  assert.equal(get(db, third).variantPosition, 2);
});

test('addVariant rejects duplicate labels, bad prices and missing source label', async () => {
  const db = fixture();
  await assert.rejects(
    db.run(products.addVariant, { sourceId: 'magnet', sizeLabel: 'M', price: 50 }),
    /mărimea produsului existent/i,
  );
  await assert.rejects(
    db.run(products.addVariant, { sourceId: 'magnet', sourceSizeLabel: 'S', sizeLabel: 'M', price: 0 }),
    /Prețul trebuie să fie mai mare decât 0/,
  );
  await assert.rejects(
    db.run(products.addVariant, { sourceId: 'magnet', sourceSizeLabel: 'S', sizeLabel: 'M', price: Number.NaN }),
    /Prețul trebuie să fie mai mare decât 0/,
  );
  await db.run(products.addVariant, {
    sourceId: 'magnet',
    sourceSizeLabel: 'S',
    sizeLabel: 'M',
    price: 50,
  });
  await assert.rejects(
    db.run(products.addVariant, { sourceId: 'magnet', sizeLabel: ' m ', price: 9 }),
    /Există deja/,
  );
  await assert.rejects(
    db.run(products.addVariant, { sourceId: 'magnet', sizeLabel: 'x'.repeat(41), price: 9 }),
  );
  await assert.rejects(
    db.run(products.addVariant, { sourceId: 'gone', sizeLabel: 'S', price: 1 }),
  );
});

test('updateVariant changes price and renames the suffix', async () => {
  const db = fixture();
  const sibling = await db.run(products.addVariant, {
    sourceId: 'magnet',
    sourceSizeLabel: 'S',
    sizeLabel: 'M',
    price: 50,
  });
  await db.run(products.updateVariant, { id: sibling, sizeLabel: 'XL', price: 99.999 });
  const doc = get(db, sibling);
  assert.equal(doc.price, 100);
  assert.equal(doc.name, 'Magnet Sibiu XL');
  assert.deepEqual(doc.variantOptions, [{ key: 'size', value: 'XL' }]);
  await assert.rejects(
    db.run(products.updateVariant, { id: sibling, sizeLabel: ' s ' }),
    /Există deja/,
  );
  await assert.rejects(
    db.run(products.updateVariant, { id: 'brad', price: 10 }),
    /grup de mărimi/,
  );
});

test('updateProduct propagates description and category but not price', async () => {
  const db = fixture();
  const sibling = await db.run(products.addVariant, {
    sourceId: 'magnet',
    sourceSizeLabel: 'S',
    sizeLabel: 'M',
    price: 50,
  });
  await db.run(products.updateProduct, {
    id: 'magnet',
    price: 31,
    description: 'Noua descriere',
    category: 'Noua categorie',
  });
  const doc = get(db, sibling);
  assert.equal(doc.description, 'Noua descriere');
  assert.equal(doc.category, 'Noua categorie');
  assert.equal(doc.price, 50);
});

test('getById returns sellable variants sorted with image fallback', async () => {
  const db = fixture();
  await db.ctx.db.patch('magnet', { imageStorageIds: ['store-1'] });
  db.ctx.storage.getUrl = async (id) => (id === 'store-1' ? 'https://img/m.png' : null);
  const second = await db.run(products.addVariant, {
    sourceId: 'magnet',
    sourceSizeLabel: 'S',
    sizeLabel: 'M',
    price: 50,
  });
  const third = await db.run(products.addVariant, {
    sourceId: 'magnet',
    sizeLabel: 'L',
    price: 70,
  });
  await db.ctx.db.patch(third, { active: false });
  const result = await db.run(products.getById, { id: second });
  assert.equal(result.variants.length, 2);
  assert.deepEqual(
    result.variants.map((variant) => variant._id),
    ['magnet', second],
  );
  assert.deepEqual(result.variants[0].imageUrls, ['https://img/m.png']);
  assert.deepEqual(result.variants[1].imageUrls, ['https://img/m.png']);
  assert.deepEqual(result.imageUrls, ['https://img/m.png']);
});

test('getById returns empty variants for ungrouped products', async () => {
  const db = fixture();
  const result = await db.run(products.getById, { id: 'brad' });
  assert.deepEqual(result.variants, []);
});

test('variant mutations require admin', async () => {
  const db = fixture();
  db.identity({ subject: 'seller-1', role: 'seller' });
  await assert.rejects(
    db.run(products.addVariant, {
      sourceId: 'magnet',
      sourceSizeLabel: 'S',
      sizeLabel: 'M',
      price: 50,
    }),
  );
  await assert.rejects(
    db.run(products.updateVariant, { id: 'magnet', price: 1 }),
  );
});

test('linkVariant groups the source and preserves the linked product', async () => {
  const db = fixture();
  await db.ctx.db.patch('brad', {
    name: 'Ornament Brad - 36x38 cm',
    sku: 'OBR-77',
    description: 'Istoric propriu',
    stock: 42,
  });
  await db.run(products.linkVariant, {
    sourceId: 'magnet',
    productId: 'brad',
    sourceSizeLabel: '15x20 cm',
    sizeLabel: '36x38 cm',
  });
  const source = get(db, 'magnet');
  assert.equal(source.variantGroupId, 'magnet');
  assert.equal(source.variantPosition, 0);
  assert.equal(source.name, 'Magnet Sibiu 15x20 cm');

  const linked = get(db, 'brad');
  assert.equal(linked.variantGroupId, 'magnet');
  assert.equal(linked.variantPosition, 1);
  assert.deepEqual(linked.variantOptions, [
    { key: 'size', value: '36x38 cm' },
  ]);
  assert.equal(linked.name, 'Ornament Brad - 36x38 cm');
  assert.equal(linked.price, 30);
  assert.equal(linked.stock, 42);
  assert.equal(linked.sku, 'OBR-77');
  assert.equal(linked.description, 'Istoric propriu');
});

test('linkVariant rejects self-links, duplicates and already-grouped products', async () => {
  const db = fixture();
  await assert.rejects(
    db.run(products.linkVariant, {
      sourceId: 'magnet',
      productId: 'magnet',
      sourceSizeLabel: 'S',
      sizeLabel: 'M',
    }),
    /alt produs/,
  );
  await assert.rejects(
    db.run(products.linkVariant, {
      sourceId: 'magnet',
      productId: 'brad',
      sourceSizeLabel: 'S',
      sizeLabel: ' s ',
    }),
    /Există deja/,
  );
  await db.run(products.linkVariant, {
    sourceId: 'magnet',
    productId: 'brad',
    sourceSizeLabel: 'S',
    sizeLabel: 'M',
  });
  await assert.rejects(
    db.run(products.linkVariant, {
      sourceId: 'stea',
      productId: 'brad',
      sourceSizeLabel: 'X',
      sizeLabel: 'L',
    }),
    /face deja parte dintr-un grup/,
  );
});

test('unlinkVariant removes the member and ungroups a lone survivor', async () => {
  const db = fixture();
  const sibling = await db.run(products.addVariant, {
    sourceId: 'magnet',
    sourceSizeLabel: 'S',
    sizeLabel: 'M',
    price: 50,
  });
  const third = await db.run(products.addVariant, {
    sourceId: 'magnet',
    sizeLabel: 'L',
    price: 70,
  });
  await db.run(products.unlinkVariant, { id: third });
  assert.equal(get(db, third).variantGroupId, undefined);
  assert.equal(get(db, 'magnet').variantGroupId, 'magnet');

  await db.run(products.unlinkVariant, { id: sibling });
  assert.equal(get(db, sibling).variantGroupId, undefined);
  const source = get(db, 'magnet');
  assert.equal(source.variantGroupId, undefined);
  assert.equal(source.variantOptions, undefined);
  assert.equal(source.variantPosition, undefined);
  assert.equal(source.name, 'Magnet Sibiu S');

  await assert.rejects(
    db.run(products.unlinkVariant, { id: 'magnet' }),
    /nu face parte/,
  );
});

test('link and unlink require admin', async () => {
  const db = fixture();
  db.identity({ subject: 'seller-1', role: 'seller' });
  await assert.rejects(
    db.run(products.linkVariant, {
      sourceId: 'magnet',
      productId: 'brad',
      sourceSizeLabel: 'S',
      sizeLabel: 'M',
    }),
  );
  await assert.rejects(db.run(products.unlinkVariant, { id: 'magnet' }));
});
