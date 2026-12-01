'use strict';

const assert = require('node:assert/strict');
const { saoPauloDate } = require('./cards.cjs');

async function checkCardsApi(api, owner, other, checkUnscopedAccess) {
  const today = saoPauloDate();
  const closingDay = Number(today.slice(-2));
  const fields = {
    name: 'Cartão de teste', brand: 'Visa', last4Digits: '0042', creditLimit: '40.20',
    limitAlertPercent: 85, closingDay, dueDay: closingDay, cardTheme: 'navy', isLocked: false, active: true,
  };
  const charge = { type: 'Despesa', category: 'Moradia', date: today, amount: 1021,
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
  await checked(await call('transactions', 'POST', owner, { ...purchase, installments: 13 }), 400);
  const description = 'a'.repeat(80);
  const { item: anchored } = await checked(await call('transactions', 'POST', owner, { ...purchase, description }), 201);
  const { item: single } = await checked(await call('transactions', 'POST', owner, {
    ...purchase, date: '2028-01-30', description: 'À vista', installments: 1,
  }), 201);
  assert.equal(single.description, 'À vista');
  assert.equal(single.date, '2028-01-30');
  const { items: purchases } = await checked(await call('transactions', 'GET', owner), 200);
  assert.deepEqual(purchases.filter(row => row.cardId === cycleCard.id && row.installments === 3)
    .reverse().map(({ date, amount, description }) => [date, amount, description]), [
    ['2028-01-31', 335, description + ' (1/3)'],
    ['2028-03-01', 333, description + ' (2/3)'],
    ['2028-03-31', 333, description + ' (3/3)'],
  ]);
  const { item: editedPurchase } = await checked(await call('transactions/' + anchored.id, 'PATCH', owner, { notes: 'Teste' }), 200);
  assert.equal(editedPurchase.description, description + ' (1/3)');
  const { item: twelve } = await checked(await call('transactions', 'POST', owner, {
    ...purchase, date: '2028-01-30', description: 'Compra no fechamento', installments: 12,
  }), 201);
  assert.equal(twelve.description, 'Compra no fechamento (1/12)');
  const { items: onClosing } = await checked(await call('transactions', 'GET', owner), 200);
  assert.deepEqual(onClosing.filter(row => row.cardId === cycleCard.id && row.installments === 12)
    .reverse().slice(0, 3).map(row => row.date), ['2028-01-30', '2028-02-29', '2028-03-30']);
}

module.exports = { checkCardsApi };
