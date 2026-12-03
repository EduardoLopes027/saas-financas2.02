'use strict';

const { randomUUID } = require('node:crypto');
const { needsCardCheck, sqliteCards, CardUnavailableError } = require('./cards.cjs');

const categories = new Map([
  ['Receita', ['Salário', 'Outras receitas']],
  ['Despesa', ['Moradia', 'Alimentação', 'Transporte', 'Lazer', 'Outras despesas']],
  ['Transferência', ['Transferência']],
]);
const paymentMethods = new Set([
  'Pix', 'Cartão de crédito', 'Cartão de débito', 'Débito automático',
  'Boleto bancário', 'Transferência', 'Crédito em conta',
]);
const transactionStatuses = new Set(['Pago', 'Pendente']);
const recurrences = new Set(['Semanal', 'Mensal', 'Anual']);
const CARD_SUBSCRIPTION_MONTHS = 24;
const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
const MAX_RECEIPT_BASE64 = 4 * Math.ceil(MAX_RECEIPT_BYTES / 3);
const MAX_TRANSACTION_BODY = MAX_RECEIPT_BASE64 + 32 * 1024;

function receiptFields(receipt) {
  const { name, mimeType, dataBase64 } = receipt ?? {};
  if (typeof name !== 'string' || !name.trim() || name.length > 255 || !name.isWellFormed()
      || /[\x00-\x1f\x7f/\\]/.test(name)
      || typeof dataBase64 !== 'string' || dataBase64.length > MAX_RECEIPT_BASE64) return null;
  const bytes = Buffer.from(dataBase64, 'base64');
  if (bytes.length > MAX_RECEIPT_BYTES || bytes.toString('base64') !== dataBase64) return null;
  const hex = (start, end) => bytes.subarray(start, end).toString('hex');
  const valid = {
    'application/pdf': () => /^%PDF-\d\.\d/.test(bytes.subarray(0, 8).toString('latin1'))
      && /%%EOF\s*$/.test(bytes.subarray(-1024).toString('latin1')),
    'image/png': () => hex(0, 16) === '89504e470d0a1a0a0000000d49484452'
      && hex(-12) === '0000000049454e44ae426082',
    'image/jpeg': () => hex(0, 3) === 'ffd8ff' && hex(-2) === 'ffd9',
  };
  if (typeof mimeType !== 'string' || !Object.hasOwn(valid, mimeType) || !valid[mimeType]()) return null;
  return { name: name.trim(), mimeType, bytes };
}

function isCalendarDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) {
    return false;
  }
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function transactionFields(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const {
    type, category, amount, date, description = '', paymentMethod, status,
    destinationPaymentMethod, notes, recurrence, installments = 1, receipt, cardId = body.card_id, is_recurring = false,
  } = body;
  if (!categories.get(type)?.includes(category) || !isCalendarDate(date)
      || !Number.isSafeInteger(amount) || amount <= 0
      || typeof description !== 'string' || description.length > 80
      || (paymentMethod != null && !paymentMethods.has(paymentMethod))
      || (status != null && !transactionStatuses.has(status))
      || (type === 'Transferência'
        ? !paymentMethods.has(paymentMethod) || !paymentMethods.has(destinationPaymentMethod)
          || paymentMethod === destinationPaymentMethod
        : destinationPaymentMethod != null)
      || (notes != null && (typeof notes !== 'string' || notes.length > 2000))
      || (recurrence != null && !recurrences.has(recurrence))
      || typeof is_recurring !== 'boolean'
      || (is_recurring && (cardId == null || installments !== 1 || !description.trim()
        || !occurrenceDate(date, 'Mensal', CARD_SUBSCRIPTION_MONTHS - 1)))
      || !Number.isInteger(installments) || installments < 1 || installments > (cardId == null ? 48 : 120)
      || (cardId != null && (!Number.isInteger(cardId) || cardId < 1 || cardId > 2147483647
        || type !== 'Despesa' || paymentMethod !== 'Cartão de crédito' || recurrence != null))
      || amount < installments || (recurrence != null && installments > 1)
      || (installments > 1 && !occurrenceDate(date, 'Mensal', installments - 1))) {
    return null;
  }
  const fields = { type, category, amount, date, description: is_recurring ? description : description.trim() || category };
  if (is_recurring) fields.isRecurring = true;
  if (paymentMethod != null) fields.paymentMethod = paymentMethod;
  if (status != null) fields.status = status;
  if (cardId != null) fields.cardId = cardId;
  if (destinationPaymentMethod != null) fields.destinationPaymentMethod = destinationPaymentMethod;
  if (notes != null) fields.notes = notes;
  if (recurrence != null) fields.recurrence = recurrence;
  if (installments > 1) fields.installments = installments;
  if (receipt != null) {
    fields.receipt = receiptFields(receipt);
    if (!fields.receipt) return null;
  }
  return fields;
}

function occurrenceDate(anchor, frequency, index) {
  const date = new Date(anchor);
  if (frequency === 'Semanal') {
    date.setUTCDate(date.getUTCDate() + 7 * index);
  } else {
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + index * (frequency === 'Anual' ? 12 : 1));
    const monthEnd = new Date(date);
    monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
    date.setUTCDate(Math.min(day, monthEnd.getUTCDate()));
  }
  return date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 10) : null;
}

function localDate() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('-');
}

function cardInstallmentDate(anchor, index, closingDay) {
  const date = occurrenceDate(anchor, 'Mensal', index);
  if (!date || Number(anchor.slice(-2)) <= closingDay || Number(date.slice(-2)) > closingDay) return date;
  // A short month clamped the anchor to closing. Keep the installment in the following cycle.
  const nextDay = new Date(date);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  return nextDay.toISOString().slice(0, 10);
}

function cardDueDate(anchor, index, closingDay, dueDay) {
  const offset = Number(Number(anchor.slice(-2)) >= closingDay) + Number(dueDay < closingDay);
  const nominalDate = new Date(anchor.slice(0, 8) + '01');
  nominalDate.setUTCMonth(nominalDate.getUTCMonth() + offset + index);
  const lastDay = new Date(nominalDate);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  nominalDate.setUTCDate(Math.min(dueDay, lastDay.getUTCDate()));
  return nominalDate.getUTCFullYear() <= 9999 ? nominalDate.toISOString().slice(0, 10) : null;
}

class CardDueDateUnavailableError extends Error {}

function subscriptionRow(fields, groupId, index, date) {
  return { ...fields, date, installments: CARD_SUBSCRIPTION_MONTHS, installmentNumber: index + 1, installmentGroupId: groupId };
}

function nextTransactionRule(fields, first, card) {
  if (fields.isRecurring) {
    const nextIndex = CARD_SUBSCRIPTION_MONTHS;
    const ruleFields = { ...fields, installmentGroupId: first.installmentGroupId, subscriptionClosingDay: card.closing_day,
      subscriptionDueDay: card.due_day, dateIsCardDue: true };
    return { fields: ruleFields, index: nextIndex, date: ruleDate(ruleFields, nextIndex) };
  }
  if (fields.recurrence) return { fields, index: 1, date: ruleDate(fields, 1) };
}

function ruleDate(fields, index) {
  if (!fields.isRecurring) return occurrenceDate(fields.date, fields.recurrence, index);
  if (fields.dateIsCardDue) {
    return cardDueDate(fields.date, index, fields.subscriptionClosingDay, fields.subscriptionDueDay);
  }
  return cardInstallmentDate(fields.date, index, fields.subscriptionClosingDay);
}

function ruleRow(fields, index, date) {
  return fields.isRecurring ? subscriptionRow(fields, fields.installmentGroupId, index, date)
    : { ...fields, date };
}

function* transactionRows(fields, card) {
  const dueDate = index => cardDueDate(fields.date, index, card.closing_day, card.due_day);
  const dateFields = index => ({ date: dueDate(index), dateIsCardDue: true });
  if (card && !dueDate((fields.isRecurring ? CARD_SUBSCRIPTION_MONTHS : fields.installments ?? 1) - 1)) {
    throw new CardDueDateUnavailableError();
  }
  if (fields.isRecurring) {
    const installmentGroupId = randomUUID();
    for (let index = 0; index < CARD_SUBSCRIPTION_MONTHS; index++) {
      yield subscriptionRow({ ...fields, dateIsCardDue: true }, installmentGroupId, index, dueDate(index));
    }
    return;
  }
  if (!(fields.installments > 1)) {
    yield card ? { ...fields, ...dateFields(0) } : fields;
    return;
  }
  const total = BigInt(fields.amount);
  const count = BigInt(fields.installments);
  const base = Number(total / count);
  const remainder = Number(total % count);
  const cardPurchase = fields.cardId != null;
  const installmentGroupId = cardPurchase ? randomUUID() : null;
  for (let index = 0; index < fields.installments; index++) {
    yield {
      ...fields,
      amount: base + (cardPurchase ? (index === 0 ? remainder : 0) : Number(index < remainder)),
      ...(cardPurchase ? dateFields(index) : { date: occurrenceDate(fields.date, 'Mensal', index) }),
      description: cardPurchase ? fields.description + ` (${index + 1}/${fields.installments})` : fields.description,
      installmentNumber: index + 1,
      ...(installmentGroupId && { installmentGroupId }),
    };
  }
}

class InstallmentGroupUnavailableError extends Error {}

function legacyInstallmentBase(item) {
  const suffix = /^(.*) \(([1-9]\d*)\/([1-9]\d*)\)$/s.exec(item.description);
  if (suffix) {
    const [, base, number, total] = suffix;
    if (Number(total) < 2 || Number(total) > 120 || Number(number) > Number(total) || item.recurrence) return null;
    return { base, labeled: true, total: Number(total), number: Number(number) };
  }
  if (!Number.isInteger(item.installments) || item.installments < 2 || item.installments > 120
      || !Number.isInteger(item.installmentNumber) || item.installmentNumber < 1 || item.installmentNumber > item.installments) {
    return null;
  }
  return item.cardId ? { base: item.description, labeled: false, total: item.installments, number: item.installmentNumber } : null;
}

function resolveLegacyInstallments(item, rows, { base, labeled, total, number }, closingDay) {
  const matchingRows = [];
  for (const row of rows) {
    if (!labeled) {
      if (row.description === base) matchingRows.push(row);
      continue;
    }
    const label = legacyInstallmentBase(row);
    if (label?.labeled && label.base === base && label.total === total) {
      matchingRows.push({ ...row, installmentNumber: label.number });
    }
  }
  if (!matchingRows.some(row => row.id === item.id)) return null;
  if (labeled && new Set(matchingRows.map(row => row.installmentNumber)).size === matchingRows.length) {
    return { id: randomUUID(), rows: matchingRows };
  }
  // When purchases reuse a label and ordinal, only group a unique, complete date sequence.
  const slots = new Map();
  for (const row of matchingRows) {
    const key = row.installmentNumber + ':' + row.date;
    if (!slots.has(key)) slots.set(key, []);
    slots.get(key).push(row);
  }
  const matches = new Map();
  for (const first of matchingRows.filter(row => row.installmentNumber === 1)) {
    const schedules = [(date, index) => occurrenceDate(date, 'Mensal', index)];
    if (labeled && closingDay) schedules.push((date, index) => cardInstallmentDate(date, index, closingDay));
    for (const dateAt of schedules) {
      if (dateAt(first.date, number - 1) !== item.date) continue;
      const candidates = Array.from({ length: total }, (_, index) =>
        slots.get((index + 1) + ':' + dateAt(first.date, index)) ?? []);
      if (!candidates[number - 1].some(row => row.id === item.id) || candidates.some(slot => slot.length === 0)) continue;
      if (candidates.some(slot => slot.length > 1)) return null;
      const series = candidates.map(([row]) => row);
      matches.set(series.map(row => row.id).join(','), series);
      if (matches.size > 1) return null;
    }
  }
  if (matches.size === 1) return { id: randomUUID(), rows: matches.values().next().value };
  return null;
}

const editable = [
  'type', 'category', 'amount', 'date', 'description', 'paymentMethod', 'status',
  'destinationPaymentMethod', 'notes', 'receipt', 'cardId',
];

function updateFields(current, body, maxAmount) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
      || !Object.keys(body).length || Object.keys(body).some(key => !editable.includes(key))) return null;
  const merged = Object.fromEntries(editable.filter(key => key !== 'receipt').map(key => [key, current[key]]));
  Object.assign(merged, body);
  if (!Object.hasOwn(body, 'destinationPaymentMethod') && merged.type !== current.type) {
    merged.destinationPaymentMethod = undefined;
  }
  if (!Object.hasOwn(body, 'cardId') && (merged.type !== 'Despesa' || merged.paymentMethod !== 'Cartão de crédito')) {
    merged.cardId = null;
  }
  if (merged.cardId != null && current.recurrence) return null;
  const savedDescription = merged.description;
  if (savedDescription === current.description && savedDescription?.length > 80 && current.installmentNumber != null) {
    const suffix = ` (${current.installmentNumber}/${current.installments})`;
    if (savedDescription.endsWith(suffix)) merged.description = savedDescription.slice(0, -suffix.length);
  }
  const fields = transactionFields(merged);
  if (!fields || fields.amount > maxAmount) return null;
  if (merged.description !== savedDescription || (current.isRecurring && !Object.hasOwn(body, 'description'))) {
    fields.description = savedDescription;
  }
  if (body.receipt === null) fields.receipt = null;
  return fields;
}

function transactionStore(db) {
  const cards = sqliteCards(db);
  function atomic(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function createTable() {
    db.exec(`
      CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type TEXT NOT NULL CHECK (type IN ('Receita', 'Despesa', 'Transferência')),
        category TEXT NOT NULL,
        amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 9007199254740991),
        date TEXT NOT NULL,
        description TEXT NOT NULL,
        payment_method TEXT,
        status TEXT,
        destination_payment_method TEXT,
        notes TEXT,
        recurrence TEXT,
        installments INTEGER,
        installment_number INTEGER
      ) STRICT;
    `);
  }
  atomic(() => {
    createTable();
    const columns = db.prepare('PRAGMA table_info(transactions)').all();
    const has = name => columns.some(column => column.name === name);
    if (!has('destination_payment_method')) {
      db.exec('ALTER TABLE transactions RENAME TO legacy_transactions');
      createTable();
      db.exec(`
        INSERT INTO transactions (id, user_id, type, category, amount, date, description, payment_method, status)
        SELECT id, user_id, type, category, amount, date, description,
          ${has('payment_method') ? 'payment_method' : 'NULL'}, ${has('status') ? 'status' : 'NULL'}
        FROM legacy_transactions;
        DROP TABLE legacy_transactions;
      `);
    }
    if (!has('card_id')) db.exec('ALTER TABLE transactions ADD COLUMN card_id INTEGER REFERENCES cards(id) ON DELETE SET NULL');
    if (!has('installment_group_id')) db.exec('ALTER TABLE transactions ADD COLUMN installment_group_id TEXT');
    if (!has('is_recurring')) db.exec('ALTER TABLE transactions ADD COLUMN is_recurring INTEGER NOT NULL DEFAULT 0 CHECK (is_recurring IN (0, 1))');
    if (!has('date_is_card_due')) db.exec('ALTER TABLE transactions ADD COLUMN date_is_card_due INTEGER NOT NULL DEFAULT 0');
    db.exec(`
      CREATE INDEX IF NOT EXISTS transactions_user_installment_group
        ON transactions(user_id, installment_group_id, installment_number) WHERE installment_group_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS transactions_user_card_date
        ON transactions(user_id, card_id, date) WHERE card_id IS NOT NULL;
      CREATE TRIGGER IF NOT EXISTS transactions_card_owner_insert BEFORE INSERT ON transactions
        WHEN NEW.card_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM cards WHERE id = NEW.card_id AND user_id = NEW.user_id
        ) BEGIN SELECT RAISE(ABORT, 'invalid card owner'); END;
      CREATE TRIGGER IF NOT EXISTS transactions_card_owner_update BEFORE UPDATE OF card_id, user_id ON transactions
        WHEN NEW.card_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM cards WHERE id = NEW.card_id AND user_id = NEW.user_id
        ) BEGIN SELECT RAISE(ABORT, 'invalid card owner'); END;
      CREATE INDEX IF NOT EXISTS transactions_user_date ON transactions(user_id, date DESC, id DESC);
      CREATE TABLE IF NOT EXISTS transaction_receipts (
        transaction_id INTEGER PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
        name TEXT NOT NULL, mime_type TEXT NOT NULL, bytes BLOB NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS transaction_recurrences (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        fields TEXT NOT NULL,
        next_index INTEGER NOT NULL,
        next_date TEXT
      ) STRICT;
      CREATE INDEX IF NOT EXISTS transaction_recurrences_due ON transaction_recurrences(user_id, next_date);
    `);
  });
  const selectItems = `
    SELECT t.id, type, category, amount, date, description, payment_method AS paymentMethod, status,
      destination_payment_method AS destinationPaymentMethod, notes, recurrence,
      installments, installment_number AS installmentNumber, t.card_id AS cardId,
      installment_group_id AS installmentGroupId, NULLIF(t.is_recurring, 0) AS isRecurring,
      r.name AS receiptName, r.mime_type AS receiptMimeType, length(r.bytes) AS receiptSize
    FROM transactions t LEFT JOIN transaction_receipts r ON r.transaction_id = t.id
    `;
  const list = db.prepare(selectItems + ' WHERE t.user_id = ? ORDER BY date DESC, t.id DESC');
  const find = db.prepare(selectItems + ' WHERE t.user_id = ? AND t.id = ?');
  const update = db.prepare(`
    UPDATE transactions SET type=?, category=?, amount=?, date=?, description=?,
      payment_method=?, status=?, destination_payment_method=?, notes=?, card_id=? WHERE user_id=? AND id=?
  `);
  const deleteReceipt = db.prepare('DELETE FROM transaction_receipts WHERE transaction_id = ?');
  const insert = db.prepare(`
    INSERT INTO transactions (user_id, type, category, amount, date, description, payment_method, status,
      destination_payment_method, notes, recurrence, installments, installment_number, card_id, installment_group_id, is_recurring, date_is_card_due)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const remove = db.prepare('DELETE FROM transactions WHERE id = ? AND user_id = ?');
  const removeGroup = db.prepare(`DELETE FROM transactions
    WHERE user_id = ? AND installment_group_id = ? AND installment_number >= ?`);
  const legacySeries = db.prepare(selectItems + ` WHERE t.user_id = ? AND installment_group_id IS NULL
    AND recurrence IS NULL AND substr(description, 1, length(?)) = ?`);
  const unlabeledSeries = db.prepare(selectItems + ` WHERE t.user_id = ? AND t.card_id = ?
    AND installments = ? AND installment_group_id IS NULL AND description = ?`);
  const groupLegacy = db.prepare(`UPDATE transactions SET installment_group_id = ?, installments = ?, installment_number = ?
    WHERE user_id = ? AND id = ? AND installment_group_id IS NULL`);
  const cardClosing = db.prepare('SELECT closing_day FROM cards WHERE user_id = ? AND id = ?');
  const saveReceipt = db.prepare('INSERT INTO transaction_receipts VALUES (?, ?, ?, ?)');
  const findReceipt = db.prepare(`
    SELECT r.name, r.mime_type AS mimeType, r.bytes
    FROM transaction_receipts r JOIN transactions t ON t.id = r.transaction_id
    WHERE t.user_id = ? AND t.id = ?
  `);
  const saveRule = db.prepare(`
    INSERT INTO transaction_recurrences (user_id, fields, next_index, next_date) VALUES (?, ?, ?, ?)
  `);
  const dueRules = db.prepare(`
    SELECT id, fields, next_index, next_date FROM transaction_recurrences
    WHERE user_id = ? AND next_date <= ?
  `);
  const advanceRule = db.prepare('UPDATE transaction_recurrences SET next_index = ?, next_date = ? WHERE id = ?');
  const stopSubscription = db.prepare(`UPDATE transaction_recurrences SET next_date = NULL
    WHERE user_id = ? AND json_extract(fields, '$.installmentGroupId') = ?`);

  const usableCard = db.prepare('SELECT closing_day, due_day FROM cards WHERE user_id = ? AND id = ? AND is_locked = 0 AND active = 1');
  function checkCard(userId, previous, fields) {
    if (!needsCardCheck(previous, fields)) return;
    const card = usableCard.get(userId, fields.cardId);
    if (!card) throw new CardUnavailableError();
    return card;
  }

  function insertItem(userId, fields) {
    const { type, category, amount, date, description, paymentMethod = null, status = null,
      destinationPaymentMethod = null, notes = null, recurrence = null, installments = null,
      installmentNumber = null, cardId = null, installmentGroupId = null, isRecurring = false, dateIsCardDue = false } = fields;
    const { lastInsertRowid: id } = insert.run(userId, type, category, amount, date, description,
      paymentMethod, status, destinationPaymentMethod, notes, recurrence, installments, installmentNumber, cardId, installmentGroupId,
      Number(isRecurring), Number(dateIsCardDue));
    const { dateIsCardDue: storedDateKind, ...item } = fields;
    return { id, ...item };
  }

  function itemFromRow({ receiptName, receiptMimeType, receiptSize, ...row }) {
    const item = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
    if (item.isRecurring) item.isRecurring = true;
    if (receiptName !== null) item.receipt = { name: receiptName, mimeType: receiptMimeType, size: receiptSize };
    return item;
  }

  function materialize(userId, today = localDate()) {
    if (dueRules.get(userId, today)) atomic(() => {
      for (const rule of dueRules.all(userId, today)) {
        const fields = JSON.parse(rule.fields);
        let index = rule.next_index;
        let date = rule.next_date;
        if (fields.isRecurring && !cardClosing.get(userId, fields.cardId)) date = null;
        while (date && date <= today) {
          insertItem(userId, ruleRow(fields, index, date));
          date = ruleDate(fields, ++index);
        }
        advanceRule.run(index, date, rule.id);
      }
    });
  }

  return {
    cards,
    update(userId, id, body, maxAmount) {
      return atomic(() => {
        const row = find.get(userId, id);
        if (!row) return undefined;
        const current = itemFromRow(row);
        const fields = updateFields(current, body, maxAmount);
        if (!fields) return null;
        checkCard(userId, current, fields);
        const { type, category, amount, date, description, paymentMethod = null, status = null,
          destinationPaymentMethod = null, notes = null, receipt, cardId = null } = fields;
        update.run(type, category, amount, date, description, paymentMethod, status,
          destinationPaymentMethod, notes, cardId, userId, id);
        if (receipt !== undefined) {
          deleteReceipt.run(id);
          if (receipt) saveReceipt.run(id, receipt.name, receipt.mimeType, receipt.bytes);
        }
        return itemFromRow(find.get(userId, id));
      });
    },
    remove(userId, id, scope = 'single') {
      return atomic(() => {
        const item = find.get(userId, id);
        if (!item) return false;
        let groupId = item.installmentGroupId;
        const legacy = groupId ? null : legacyInstallmentBase(item);
        if (legacy) {
          const prefix = legacy.base + ' (';
          const rows = legacy.labeled ? legacySeries.all(userId, prefix, prefix)
            : unlabeledSeries.all(userId, item.cardId, legacy.total, legacy.base);
          const group = resolveLegacyInstallments(item, rows, legacy, cardClosing.get(userId, item.cardId)?.closing_day);
          if (group) {
            groupId = group.id;
            for (const row of group.rows) groupLegacy.run(groupId, legacy.total, row.installmentNumber, userId, row.id);
          }
        }
        if (scope === 'single') return remove.run(id, userId).changes > 0;
        if (!groupId) throw new InstallmentGroupUnavailableError();
        if (item.isRecurring) stopSubscription.run(userId, groupId);
        const from = scope === 'upcoming' ? (legacy?.number ?? item.installmentNumber) : 1;
        return removeGroup.run(userId, groupId, from).changes > 0;
      });
    },
    receipt(userId, id) {
      return findReceipt.get(userId, id);
    },
    materialize,
    list(userId, today) {
      materialize(userId, today);
      return list.all(userId).map(itemFromRow);
    },
    create(userId, { receipt, ...fields }) {
      return atomic(() => {
        const card = checkCard(userId, null, fields);
        let item;
        for (const row of transactionRows(fields, card)) {
          const inserted = insertItem(userId, row);
          item ??= inserted;
        }
        const rule = nextTransactionRule(fields, item, card);
        if (rule) saveRule.run(userId, JSON.stringify(rule.fields), rule.index, rule.date);
        if (receipt) {
          const { name, mimeType, bytes } = receipt;
          saveReceipt.run(item.id, name, mimeType, bytes);
          item.receipt = { name, mimeType, size: bytes.length };
        }
        return item;
      });
    },
  };
}

module.exports = { CardDueDateUnavailableError, transactionFields, transactionStore, MAX_TRANSACTION_BODY, occurrenceDate, localDate, transactionRows,
  updateFields, legacyInstallmentBase, resolveLegacyInstallments, InstallmentGroupUnavailableError,
  nextTransactionRule, ruleDate, ruleRow };
