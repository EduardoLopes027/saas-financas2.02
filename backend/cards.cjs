'use strict';

const brands = /^[\p{L}\p{N}][\p{L}\p{N} .&+_-]{0,39}$/u;
const themes = new Set([
  'purple', 'navy', 'green', 'red', 'rose',
  'nubank', 'inter', 'itau', 'mercadopago', 'santander', 'caixa', 'picpay', 'c6',
]);
const inputKeys = ['name', 'brand', 'last4Digits', 'creditLimit', 'limitAlertPercent',
  'closingDay', 'dueDay', 'cardTheme', 'isLocked', 'active'];
const columns = ['name', 'brand', 'last_4_digits', 'credit_limit', 'limit_alert_percent',
  'closing_day', 'due_day', 'card_theme', 'is_locked', 'active'];
const inputNames = new Map(inputKeys.map(key => [key, key]));
columns.forEach((column, index) => inputNames.set(column, inputKeys[index]));
const projection = ['id', ...columns.map((column, index) => column + ' AS "' + inputKeys[index] + '"')].join(', ');

function money(cents) {
  const negative = cents < 0n;
  const digits = String(negative ? -cents : cents).padStart(3, '0');
  return (negative ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2);
}

function percent(used, limit) {
  if (!limit) return 0;
  return Number((used * 10000n + limit / 2n) / limit) / 100;
}

function cardFields(body, current) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const entries = Object.entries(body);
  if (!entries.length) return null;
  const changes = {};
  for (const [name, value] of entries) {
    const key = inputNames.get(name);
    if (!key || Object.hasOwn(changes, key)) return null;
    changes[key] = value;
  }
  const fields = { cardTheme: 'purple', isLocked: false, active: true, limitAlertPercent: 80, ...current, ...changes };
  const { name, brand, last4Digits, creditLimit, limitAlertPercent, closingDay, dueDay, cardTheme, isLocked, active } = fields;
  if (typeof name !== 'string' || !name.trim() || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)
    || typeof brand !== 'string' || !brands.test(brand.trim())
    || typeof last4Digits !== 'string' || !/^\d{4}$/.test(last4Digits)
    || typeof creditLimit !== 'string' || !/^\d{1,10}(?:\.\d{1,2})?$/.test(creditLimit)
    || !Number.isInteger(limitAlertPercent) || limitAlertPercent < 0 || limitAlertPercent > 100
    || ![closingDay, dueDay].every(day => Number.isInteger(day) && day >= 1 && day <= 31)
    || !themes.has(cardTheme) || typeof isLocked !== 'boolean' || typeof active !== 'boolean') return null;
  const [whole, fraction = ''] = creditLimit.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return [name.trim(), brand.trim(), last4Digits, Number(cents), limitAlertPercent,
    closingDay, dueDay, cardTheme, isLocked, active];
}

function cycle(today, closingDay, dueDay) {
  const [year, month] = today.split('-').map(Number);
  function day(offset, dayOfMonth) {
    const end = new Date(Date.UTC(year, month + offset, 0)).getUTCDate();
    return new Date(Date.UTC(year, month - 1 + offset, Math.min(dayOfMonth, end)))
      .toISOString().slice(0, 10);
  }
  const lastClosed = Number(today.slice(-2)) >= closingDay ? 0 : -1;
  const dueOffset = Number(dueDay < closingDay);
  const dueMonth = lastClosed + dueOffset;
  const closed = today <= day(dueMonth, dueDay);
  const endMonth = lastClosed + Number(!closed);
  return {
    start: day(endMonth - 1, closingDay), end: day(endMonth, closingDay),
    invoiceMonth: day(endMonth + dueOffset, dueDay).slice(0, 7), closed,
  };
}

function calculate(cards, charges, today) {
  const totals = { limit: 0n, invoice: 0n, used: 0n, activeCount: 0 };
  const balances = new Map(cards.map(card => [card.id, {
    ...cycle(today, card.closingDay, card.dueDay), used: 0n, invoice: 0n,
  }]));
  for (const charge of charges) {
    const balance = balances.get(charge.card_id);
    if (!balance) continue;
    const amount = BigInt(charge.cents);
    const chargeMonth = charge.date.slice(0, 7);
    const throughCurrentCycle = charge.date_is_card_due
      ? chargeMonth <= balance.invoiceMonth
      : charge.date <= balance.end;
    if (!charge.is_recurring || throughCurrentCycle) balance.used += amount;
    const belongsToInvoice = charge.date_is_card_due
      ? chargeMonth === balance.invoiceMonth
      : charge.date > balance.start && charge.date <= balance.end;
    if (belongsToInvoice) balance.invoice += amount;
  }
  const items = cards.map(card => {
    const limit = BigInt(card.creditLimit);
    const { used, invoice, closed } = balances.get(card.id);
    if (card.active) {
      totals.limit += limit;
      totals.used += used;
      totals.invoice += invoice;
      totals.activeCount++;
    }
    return {
      ...card, creditLimit: money(limit), isLocked: Boolean(card.isLocked), active: Boolean(card.active),
      currentInvoice: money(invoice), availableLimit: money(limit - used),
      utilizedPercent: percent(used, limit), invoiceStatus: closed ? 'closed' : 'open',
    };
  });
  return { items, summary: {
    totalLimit: money(totals.limit), currentInvoice: money(totals.invoice),
    availableLimit: money(totals.limit - totals.used),
    utilizedPercent: percent(totals.used, totals.limit), activeCount: totals.activeCount,
  } };
}

function cardsStore(run, prefix, amountExpression, today) {
  const table = prefix + 'cards';
  function* snapshot(userId, id) {
    const cards = yield ['SELECT ' + projection + ' FROM ' + table
      + ' WHERE user_id = ?' + (id ? ' AND id = ?' : '') + ' ORDER BY id', id ? [userId, id] : [userId]];
    const charges = cards.length ? (yield ['SELECT card_id, CAST(date AS text) AS date, date_is_card_due, is_recurring, '
      + amountExpression + ' AS cents FROM ' + prefix + "transactions WHERE user_id = ?"
      + " AND card_id IS NOT NULL AND (status IS NULL OR status <> 'Pago')"
      + (id ? ' AND card_id = ?' : ''), id ? [userId, id] : [userId]]) : [];
    return calculate(cards, charges, today());
  }

  return {
    list: userId => run(userId, () => snapshot(userId)),
    create: (userId, body) => run(userId, function* () {
      const values = cardFields(body);
      if (!values) return null;
      const [{ id }] = yield ['INSERT INTO ' + table + ' (user_id, ' + columns.join(', ')
        + ') VALUES (' + Array(columns.length + 1).fill('?').join(', ') + ') RETURNING id', [userId, ...values]];
      return (yield* snapshot(userId, id)).items[0];
    }),
    update: (userId, id, body) => run(userId, function* () {
      const [row] = yield ['SELECT ' + projection + ' FROM ' + table
        + ' WHERE user_id = ? AND id = ?' + (prefix ? ' FOR UPDATE' : ''), [userId, id]];
      if (!row) return undefined;
      const { id: unused, ...current } = row;
      current.creditLimit = money(BigInt(current.creditLimit));
      current.isLocked = Boolean(current.isLocked);
      current.active = Boolean(current.active);
      const values = cardFields(body, current);
      if (!values) return null;
      yield ['UPDATE ' + table + ' SET ' + columns.map(column => column + ' = ?').join(', ')
        + ' WHERE user_id = ? AND id = ? RETURNING id', [...values, userId, id]];
      return (yield* snapshot(userId, id)).items[0];
    }),
    remove: (userId, id) => run(userId, function* () {
      const rows = yield ['DELETE FROM ' + table + ' WHERE user_id = ? AND id = ? RETURNING id', [userId, id]];
      return rows.length > 0;
    }),
  };
}

function needsCardCheck(previous, fields) {
  return fields.cardId != null && (!previous || previous.cardId !== fields.cardId
    || previous.amount !== fields.amount || previous.date !== fields.date
    || (previous.status === 'Pago' && fields.status !== 'Pago'));
}

function sqliteCards(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, brand TEXT NOT NULL, last_4_digits TEXT NOT NULL,
      credit_limit INTEGER NOT NULL, limit_alert_percent INTEGER NOT NULL,
      closing_day INTEGER NOT NULL, due_day INTEGER NOT NULL, card_theme TEXT NOT NULL,
      is_locked INTEGER NOT NULL, active INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS cards_user ON cards(user_id, id);
  `);
  return cardsStore((_userId, operation) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const steps = operation();
      let next = steps.next();
      while (!next.done) {
        const [statement, values] = next.value;
        next = steps.next(db.prepare(statement).all(...values.map(value =>
          typeof value === 'boolean' ? Number(value) : value)));
      }
      db.exec('COMMIT');
      return next.value;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }, '', 'amount', saoPauloDate);
}

function saoPauloDate() {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts();
  const { year, month, day } = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return year + '-' + month + '-' + day;
}

class CardUnavailableError extends Error {}

module.exports = { cardsStore, needsCardCheck, sqliteCards, saoPauloDate, CardUnavailableError };
