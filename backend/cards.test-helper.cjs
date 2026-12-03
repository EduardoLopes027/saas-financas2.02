'use strict';

const assert = require('node:assert/strict');
const { saoPauloDate } = require('./cards.cjs');

async function checkCardsApi(api, owner, other, checkUnscopedAccess, clearGroupId, materializeAt) {
  const today = saoPauloDate();
  const closingDay = Number(today.slice(-2));
  const fields = {
    name: 'Cartão de teste', brand: 'Visa', last4Digits: '0042', creditLimit: '40.20',
    limitAlertPercent: 85, closingDay, dueDay: closingDay, cardTheme: 'navy', isLocked: false, active: true,
  };
  const dayBeforeClosing = new Date(today + 'T00:00:00Z');
  dayBeforeClosing.setUTCDate(dayBeforeClosing.getUTCDate() - 1);
  const charge = { type: 'Despesa', category: 'Moradia', date: dayBeforeClosing.toISOString().slice(0, 10), amount: 1021,
    paymentMethod: 'Cartão de crédito', status: 'Pendente', installments: 3 };
  const call = (path, method, cookie, body) => api(path, { method, cookie, body });
  async function checked(response, status) {
    assert.equal(response.status, status);
    return response.json();
  }

  await checked(await call('cards', 'GET'), 401);
  await checked(await call('cards', 'POST', owner, { ...fields, creditLimit: '40.201' }), 400);
  const { item } = await checked(await call('cards', 'POST', owner, fields), 201);
  await checkUnscopedAccess?.();
  const cardId = item.id;
  const cardPath = 'cards/' + cardId;
  const { item: editable } = await checked(await call('cards', 'POST', owner, fields), 201);
  const editPath = 'cards/' + editable.id;
  const editFields = {
    name: ' Cartão atualizado ', brand: ' Elo ', last_4_digits: '0007', credit_limit: '1234.09',
    limit_alert_percent: 73, closing_day: 15, due_day: 21, card_theme: 'itau',
  };
  const { item: edited } = await checked(await call(editPath, 'PATCH', owner, editFields), 200);
  const expected = {
    name: 'Cartão atualizado', brand: 'Elo', last4Digits: '0007', creditLimit: '1234.09',
    limitAlertPercent: 73, closingDay: 15, dueDay: 21, cardTheme: 'itau',
    isLocked: false, active: true,
  };
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map(key => [key, edited[key]])), expected);
  const { item: saved } = await checked(await call(editPath, 'PATCH', owner, { ...expected, name: 'Novo nome' }), 200);
  const { items: persisted } = await checked(await call('cards', 'GET', owner), 200);
  assert.deepEqual(persisted.find(card => card.id === editable.id), saved);
  assert.equal(saved.name, 'Novo nome');
  await checked(await call(editPath, 'PATCH', owner, { last4Digits: '0007', last_4_digits: '1234' }), 400);
  await checked(await call(editPath, 'PATCH', owner, { credit_limit: '1234.091' }), 400);
  await checked(await call(editPath, 'DELETE', owner), 200);
  const bankThemes = ['nubank', 'inter', 'itau', 'mercadopago', 'santander', 'caixa', 'picpay', 'c6'];
  for (const [index, cardTheme] of bankThemes.entries()) {
    const { item: created } = await checked(await call('cards', 'POST', owner, { ...fields, cardTheme }), 201);
    assert.equal(created.cardTheme, cardTheme);
    const nextTheme = bankThemes[(index + 1) % bankThemes.length];
    const createdPath = 'cards/' + created.id;
    const { item: updated } = await checked(await call(createdPath, 'PATCH', owner, { cardTheme: nextTheme }), 200);
    assert.equal(updated.cardTheme, nextTheme);
    const { items } = await checked(await call('cards', 'GET', owner), 200);
    assert.equal(items.find(card => card.id === created.id).cardTheme, nextTheme);
    await checked(await call(createdPath, 'DELETE', owner), 200);
  }
  await checked(await call(cardPath, 'PATCH', owner, { cardTheme: 'unknown-bank' }), 400);
  assert.equal(item.creditLimit, '40.20');
  assert.equal(item.invoiceStatus, 'closed');
  assert.equal(item.last4Digits, '0042');
  assert.deepEqual((await checked(await call('cards', 'GET', other), 200)).items, []);
  await checked(await call(cardPath, 'PATCH', other, { isLocked: true }), 404);
  await checked(await call(cardPath, 'DELETE', other), 404);
  await checked(await call('transactions', 'POST', other, { ...charge, cardId }), 409);
  await checked(await call('transactions', 'POST', owner, { ...charge, cardId, paymentMethod: 'Pix' }), 400);
  const { item: first } = await checked(await call('transactions', 'POST', owner, { ...charge, cardId }), 201);
  assert.equal(first.cardId, cardId);
  assert.equal(first.date, today);
  const listed = await checked(await call('transactions', 'GET', owner), 200);
  assert.deepEqual(listed.items.filter(row => row.cardId === cardId).map(row => row.amount), [340, 340, 341]);
  const accounts = await checked(await call('cards', 'GET', owner), 200);
  assert.deepEqual(accounts.summary, {
    totalLimit: '40.20', availableLimit: '29.99', currentInvoice: '3.41', utilizedPercent: 25.4, activeCount: 1,
  });
  const transactionPath = 'transactions/' + first.id;
  await checked(await call(cardPath, 'PATCH', owner, { isLocked: true }), 200);
  await checked(await call('transactions', 'POST', owner, { ...charge, cardId }), 409);
  await checked(await call(transactionPath, 'PATCH', owner, { amount: 342 }), 409);
  const paid = await checked(await call(transactionPath, 'PATCH', owner, { status: 'Pago' }), 200);
  assert.equal(paid.item.cardId, cardId);
  const updated = await checked(await call(cardPath, 'PATCH', owner, { isLocked: false }), 200);
  assert.equal(updated.item.availableLimit, '33.40');
  assert.equal(updated.item.currentInvoice, '0.00');
  await checked(await call(cardPath, 'PATCH', owner, { active: false }), 200);
  assert.equal((await checked(await call('cards', 'GET', owner), 200)).summary.activeCount, 0);
  await checked(await call('transactions', 'POST', owner, { ...charge, cardId }), 409);
  const unlinked = await checked(await call(transactionPath, 'PATCH', owner, { cardId: null }), 200);
  assert.equal(unlinked.item.cardId, undefined);
  await checked(await call(cardPath, 'DELETE', owner), 200);
  const afterDelete = await checked(await call('transactions', 'GET', owner), 200);
  assert.equal(afterDelete.items.length, listed.items.length);
  assert.ok(afterDelete.items.every(row => row.cardId !== cardId));

  const { item: cycleCard } = await checked(await call('cards', 'POST', owner, {
    ...fields, closingDay: 30, dueDay: 8,
  }), 201);
  const purchase = { ...charge, cardId: cycleCard.id, date: '2028-01-31', amount: 1001 };
  await checked(await call('transactions', 'POST', owner, { ...purchase, installments: 121 }), 400);
  await checked(await call('transactions', 'POST', owner, { ...purchase, cardId: null, installments: 49 }), 400);
  const description = 'a'.repeat(80);
  const { item: anchored } = await checked(await call('transactions', 'POST', owner, { ...purchase, description }), 201);
  const { item: single } = await checked(await call('transactions', 'POST', owner, {
    ...purchase, date: '2028-01-30', description: 'À vista', installments: 1,
  }), 201);
  assert.equal(single.description, 'À vista');
  assert.equal(single.date, '2028-03-08');
  const { item: beforeClosing } = await checked(await call('transactions', 'POST', owner, {
    ...charge, card_id: cycleCard.id, date: '2028-01-29', installments: 1,
  }), 201);
  assert.equal(beforeClosing.date, '2028-02-08');
  const { items: purchases } = await checked(await call('transactions', 'GET', owner), 200);
  assert.deepEqual(purchases.filter(row => row.cardId === cycleCard.id && row.installments === 3)
    .reverse().map(({ date, amount, description }) => [date, amount, description]), [
    ['2028-03-08', 335, description + ' (1/3)'],
    ['2028-04-08', 333, description + ' (2/3)'],
    ['2028-05-08', 333, description + ' (3/3)'],
  ]);
  const { item: editedPurchase } = await checked(await call('transactions/' + anchored.id, 'PATCH', owner, { notes: 'Teste' }), 200);
  assert.equal(editedPurchase.description, description + ' (1/3)');
  const { item: twelve } = await checked(await call('transactions', 'POST', owner, {
    ...purchase, date: '2028-01-30', description: 'Compra no fechamento', installments: 12,
  }), 201);
  assert.equal(twelve.description, 'Compra no fechamento (1/12)');
  const { items: onClosing } = await checked(await call('transactions', 'GET', owner), 200);
  assert.deepEqual(onClosing.filter(row => row.cardId === cycleCard.id && row.installments === 12)
    .reverse().slice(0, 3).map(row => row.date), ['2028-03-08', '2028-04-08', '2028-05-08']);

  const { item: longPurchase } = await checked(await call('transactions', 'POST', owner, {
    ...purchase, date: '2028-12-31', description: 'Compra longa', installments: 120, amount: 12059,
  }), 201);
  assert.equal(longPurchase.amount, 159);
  const { items: allPurchases } = await checked(await call('transactions', 'GET', owner), 200);
  const longSeries = allPurchases.filter(row => row.cardId === cycleCard.id && row.installments === 120).reverse();
  assert.equal(longSeries.length, 120);
  assert.deepEqual(longSeries.map(row => row.installmentNumber), Array.from({ length: 120 }, (_, index) => index + 1));
  assert.equal(longSeries.reduce((sum, row) => sum + row.amount, 0), 12059);
  assert.ok(longSeries.slice(1).every(row => row.amount === 100));
  assert.deepEqual(longSeries.slice(0, 4).map(row => row.date),
    ['2029-02-08', '2029-03-08', '2029-04-08', '2029-05-08']);
  assert.equal(longSeries.at(-1).date, '2039-01-08');
  assert.equal(longSeries.at(-1).description, 'Compra longa (120/120)');
  await checked(await call('cards/' + cycleCard.id, 'DELETE', owner), 200);
  const { items: afterDetach } = await checked(await call('transactions', 'GET', owner), 200);
  assert.equal(afterDetach.filter(row => row.installments === 120 && row.cardId === undefined).length, 120);

  const { item: groupCard } = await checked(await call('cards', 'POST', owner, fields), 201);
  const groupCharge = { ...charge, cardId: groupCard.id, description: 'Mesmo nome', amount: 302 };
  const addPurchase = async changes => (await checked(await call('transactions', 'POST', owner, {
    ...groupCharge, ...changes,
  }), 201)).item;
  const readRows = async () => (await checked(await call('transactions', 'GET', owner), 200)).items;
  const readCard = async () => (await checked(await call('cards', 'GET', owner), 200)).items.find(card => card.id === groupCard.id);
  const remove = (row, scope, cookie = owner) => api('transactions/' + row.id, { method: 'DELETE', cookie, scope });
  const firstGroup = await addPurchase();
  const otherGroup = await addPurchase();
  const standalone = await addPurchase({ installments: 1 });
  assert.match(firstGroup.installmentGroupId, /^[a-f0-9-]{36}$/);
  assert.notEqual(otherGroup.installmentGroupId, firstGroup.installmentGroupId);
  assert.equal(standalone.installmentGroupId, undefined);
  const firstRows = (await readRows()).filter(row => row.installmentGroupId === firstGroup.installmentGroupId);
  assert.equal(firstRows.length, 3);
  const second = firstRows.find(row => row.installmentNumber === 2);
  assert.equal((await remove(second, 'upcoming', other)).status, 404);
  assert.equal((await remove(second, 'bad_scope')).status, 400);
  assert.equal((await remove(standalone, 'all')).status, 409);
  assert.equal((await readCard()).currentInvoice, '5.06');
  assert.equal((await remove(second, 'upcoming')).status, 204);
  assert.equal((await readCard()).currentInvoice, '5.06');
  assert.equal((await readCard()).availableLimit, '33.14');
  assert.equal((await remove(firstGroup, 'all')).status, 204);
  assert.equal((await readCard()).currentInvoice, '4.04');
  assert.equal((await remove(otherGroup)).status, 204);
  assert.equal((await readRows()).filter(row => row.installmentGroupId === otherGroup.installmentGroupId).length, 2);

  const legacy = await addPurchase({ installments: 120, amount: 12059 });
  const legacyRows = (await readRows()).filter(row => row.installmentGroupId === legacy.installmentGroupId);
  assert.equal((await remove(legacy, 'single')).status, 204);
  assert.equal((await remove(legacyRows.find(row => row.installmentNumber === 12), 'single')).status, 204);
  await clearGroupId(legacy.installmentGroupId);
  assert.equal((await remove(legacyRows.find(row => row.installmentNumber === 3), 'upcoming')).status, 204);
  const secondLegacy = legacyRows.find(row => row.installmentNumber === 2);
  assert.ok((await readRows()).some(row => row.id === secondLegacy.id));
  assert.equal((await remove(secondLegacy, 'all')).status, 204);
  const currentIds = new Set((await readRows()).map(row => row.id));
  assert.ok(legacyRows.every(row => !currentIds.has(row.id)));
  assert.ok(currentIds.has(standalone.id));
  assert.equal((await readRows()).filter(row => row.installmentGroupId === otherGroup.installmentGroupId).length, 2);

  for (const scope of [undefined, 'upcoming']) {
    const firstLegacy = await addPurchase();
    const originalRows = (await readRows()).filter(row => row.installmentGroupId === firstLegacy.installmentGroupId);
    const selected = originalRows.find(row => row.installmentNumber === 2);
    await clearGroupId(firstLegacy.installmentGroupId);
    assert.equal((await remove(selected, scope)).status, 204);
    const survivors = (await readRows()).filter(row => originalRows.some(original => original.id === row.id));
    assert.deepEqual(survivors.map(row => row.installmentNumber).sort(), scope === 'upcoming' ? [1] : [1, 3]);
    assert.match(survivors[0].installmentGroupId, /^[a-f0-9-]{36}$/);
    assert.ok(survivors.every(row => row.installmentGroupId === survivors[0].installmentGroupId));
    assert.equal((await remove(firstLegacy, 'all')).status, 204);
    assert.ok((await readRows()).every(row => originalRows.every(original => original.id !== row.id)));
  }

  const january = await addPurchase({ date: '2028-01-15', description: 'Compra repetida', amount: 301 });
  const february = await addPurchase({ date: '2028-02-15', description: 'Compra repetida', amount: 301 });
  const purchasesByDate = await readRows();
  const januaryRows = purchasesByDate.filter(row => row.installmentGroupId === january.installmentGroupId);
  const februaryRows = purchasesByDate.filter(row => row.installmentGroupId === february.installmentGroupId);
  await clearGroupId(january.installmentGroupId);
  await clearGroupId(february.installmentGroupId);
  assert.equal((await remove(januaryRows.find(row => row.installmentNumber === 2), 'all')).status, 204);
  const remainingIds = new Set((await readRows()).map(row => row.id));
  assert.ok(januaryRows.every(row => !remainingIds.has(row.id)));
  assert.ok(februaryRows.every(row => remainingIds.has(row.id)));
  assert.equal((await remove(februaryRows.find(row => row.installmentNumber === 2), 'upcoming')).status, 204);
  assert.equal((await remove(february, 'all')).status, 204);

  const detached = await addPurchase({ date: '2028-03-15', description: 'Compra sem cartão vinculado', amount: 301 });
  const ambiguous = await addPurchase({ installments: 4 });
  const duplicate = await addPurchase({ installments: 4 });
  const ambiguousRows = (await readRows()).filter(row => row.installmentGroupId === ambiguous.installmentGroupId);
  assert.equal((await remove(ambiguousRows.find(row => row.installmentNumber === 2), 'single')).status, 204);
  await clearGroupId(ambiguous.installmentGroupId);
  await clearGroupId(duplicate.installmentGroupId);
  assert.equal((await remove(ambiguousRows.find(row => row.installmentNumber === 3), 'single')).status, 204);
  assert.equal((await remove(ambiguous, 'all')).status, 409);
  assert.ok((await readRows()).some(row => row.id === ambiguous.id && row.installmentGroupId === undefined));
  await clearGroupId(detached.installmentGroupId);
  await checked(await call('cards/' + groupCard.id, 'DELETE', owner), 200);
  assert.equal((await remove(detached, 'all')).status, 204);
  assert.ok((await readRows()).some(row => row.id === ambiguous.id));

  const { item: subscriptionCard } = await checked(await call('cards', 'POST', owner, { ...fields, closingDay: 30, dueDay: 31 }), 201);
  const subscription = {
    ...charge, cardId: subscriptionCard.id, date: '2028-01-31', description: '  Streaming (mensal)  ',
    amount: 1599, is_recurring: true,
  };
  delete subscription.installments;
  await checked(await call('transactions', 'POST', owner, { ...subscription, installments: 2 }), 400);
  await checked(await call('transactions', 'POST', owner, { ...subscription, cardId: null }), 400);
  await checked(await call('transactions', 'POST', owner, { ...subscription, is_recurring: 'true' }), 400);
  await checked(await call('transactions', 'POST', other, subscription), 409);
  const { item: firstSubscription } = await checked(await call('transactions', 'POST', owner, subscription), 201);
  const { item: separateSubscription } = await checked(await call('transactions', 'POST', owner, subscription), 201);
  const { item: ordinary } = await checked(await call('transactions', 'POST', owner, { ...subscription, is_recurring: false }), 201);
  assert.equal(firstSubscription.isRecurring, true);
  assert.equal(firstSubscription.description, subscription.description);
  assert.equal(ordinary.isRecurring, undefined);
  assert.equal(ordinary.installmentGroupId, undefined);
  const subscriptionRows = (await readRows()).filter(row => row.installmentGroupId === firstSubscription.installmentGroupId).reverse();
  assert.equal(subscriptionRows.length, 24);
  assert.ok(subscriptionRows.every((row, index) => row.isRecurring === true && row.amount === 1599
    && row.description === subscription.description && row.installmentNumber === index + 1));
  assert.deepEqual(subscriptionRows.slice(0, 3).map(row => row.date), ['2028-02-29', '2028-03-31', '2028-04-30']);
  assert.equal(subscriptionRows.at(-1).date, '2030-01-31');
  assert.equal((await remove(subscriptionRows[1], 'upcoming', other)).status, 404);
  assert.equal((await remove(subscriptionRows[0])).status, 204);
  assert.equal((await readRows()).filter(row => row.installmentGroupId === firstSubscription.installmentGroupId).length, 23);
  assert.equal((await remove(subscriptionRows[2], 'upcoming')).status, 204);
  assert.equal((await readRows()).filter(row => row.installmentGroupId === firstSubscription.installmentGroupId).length, 1);
  assert.equal((await remove(subscriptionRows[1], 'all')).status, 204);
  const afterSubscription = await readRows();
  assert.ok(afterSubscription.every(row => row.installmentGroupId !== firstSubscription.installmentGroupId));
  assert.equal(afterSubscription.filter(row => row.installmentGroupId === separateSubscription.installmentGroupId).length, 24);
  assert.ok(afterSubscription.some(row => row.id === ordinary.id));

  const { item: cancelled } = await checked(await call('transactions', 'POST', owner, subscription), 201);
  assert.equal((await remove(cancelled, 'all')).status, 204);
  const { item: cancelledUpcoming } = await checked(await call('transactions', 'POST', owner, subscription), 201);
  const { item: continuing } = await checked(await call('transactions', 'POST', owner, subscription), 201);
  const inGroup = async item => (await readRows()).filter(row => row.installmentGroupId === item.installmentGroupId);
  const cutoff = (await inGroup(cancelledUpcoming)).find(row => row.installmentNumber === 2);
  assert.equal((await remove(cutoff, 'upcoming')).status, 204);
  for (const row of await inGroup(continuing)) assert.equal((await remove(row, 'single')).status, 204);
  assert.equal((await inGroup(continuing)).length, 0);
  await materializeAt('2030-03-31');
  await materializeAt('2030-03-31');
  const renewed = await inGroup(continuing);
  assert.deepEqual(renewed.map(row => [row.installmentNumber, row.date, row.amount, row.isRecurring]), [
    [26, '2030-03-31', 1599, true], [25, '2030-02-28', 1599, true],
  ]);
  assert.equal((await remove(renewed[0], 'single')).status, 204);
  await materializeAt('2030-04-30');
  assert.deepEqual((await inGroup(continuing)).map(row => row.installmentNumber), [27, 25]);
  assert.equal((await inGroup(firstSubscription)).length, 0);
  assert.equal((await inGroup(cancelled)).length, 0);
  assert.deepEqual((await inGroup(cancelledUpcoming)).map(row => row.installmentNumber), [1]);
  assert.equal((await inGroup(separateSubscription)).length, 27);

  // Reading the Cards invoice must materialize the due charge without first reading transactions.
  const invoiceStart = (dayBeforeClosing.getUTCFullYear() - 2)
    + dayBeforeClosing.toISOString().slice(4, 8) + '01';
  const { item: invoiceCard } = await checked(await call('cards', 'POST', owner, { ...fields, dueDay: closingDay }), 201);
  const invoiceSubscription = { ...subscription, cardId: invoiceCard.id, date: invoiceStart };
  await checked(await call('transactions', 'POST', owner, invoiceSubscription), 201);
  const invoice = (await checked(await call('cards', 'GET', owner), 200)).items.find(card => card.id === invoiceCard.id);
  assert.equal(invoice.availableLimit, '-359.55');
  await checked(await call('transactions', 'POST', owner, { ...invoiceSubscription, date: charge.date }), 201);
  const updatedInvoice = (await checked(await call('cards', 'GET', owner), 200)).items.find(card => card.id === invoiceCard.id);
  assert.equal(updatedInvoice.availableLimit, '-375.54');
  assert.equal(updatedInvoice.currentInvoice, '31.98');
}

module.exports = { checkCardsApi };
