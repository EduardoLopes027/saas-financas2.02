'use strict';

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
    destinationPaymentMethod, notes, recurrence, installments = 1, receipt, cardId,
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
      || !Number.isInteger(installments) || installments < 1 || installments > (cardId == null ? 48 : 12)
      || (cardId != null && (!Number.isInteger(cardId) || cardId < 1 || cardId > 2147483647
        || type !== 'Despesa' || paymentMethod !== 'Cartão de crédito' || recurrence != null))
      || amount < installments || (recurrence != null && installments > 1)
      || (installments > 1 && !occurrenceDate(date, 'Mensal', installments - 1))) {
    return null;
  }
  const fields = { type, category, amount, date, description: description.trim() || category };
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

function* transactionRows(fields, closingDay) {
  if (!(fields.installments > 1)) {
    yield fields;
    return;
  }
  const total = BigInt(fields.amount);
  const count = BigInt(fields.installments);
  const base = Number(total / count);
  const remainder = Number(total % count);
  const cardPurchase = fields.cardId != null;
  const afterClosing = cardPurchase && Number(fields.date.slice(-2)) > closingDay;
  for (let index = 0; index < fields.installments; index++) {
    let date = occurrenceDate(fields.date, 'Mensal', index);
    if (afterClosing && Number(date.slice(-2)) <= closingDay) {
      // A short month clamped the anchor to its closing date. Keep the installment in the following cycle.
      const nextDay = new Date(date);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      date = nextDay.toISOString().slice(0, 10);
    }
    yield {
      ...fields,
      amount: base + (cardPurchase ? (index === 0 ? remainder : 0) : Number(index < remainder)),
      date,
      description: cardPurchase ? fields.description + ` (${index + 1}/${fields.installments})` : fields.description,
      installmentNumber: index + 1,
    };
  }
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
  if (merged.description !== savedDescription) fields.description = savedDescription;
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
    db.exec(`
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
      destination_payment_method, notes, recurrence, installments, installment_number, card_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const remove = db.prepare('DELETE FROM transactions WHERE id = ? AND user_id = ?');
  const saveReceipt = db.prepare('INSERT INTO transaction_receipts VALUES (?, ?, ?, ?)');
  const findReceipt = db.prepare(`
    SELECT r.name, r.mime_type AS mimeType, r.bytes
    FROM transaction_receipts r JOIN transactions t ON t.id = r.transaction_id
    WHERE t.user_id = ? AND t.id = ?
  `);
  const saveRule = db.prepare(`
    INSERT INTO transaction_recurrences (user_id, fields, next_index, next_date) VALUES (?, ?, 1, ?)
  `);
  const dueRules = db.prepare(`
    SELECT id, fields, next_index, next_date FROM transaction_recurrences
    WHERE user_id = ? AND next_date <= ?
  `);
  const advanceRule = db.prepare('UPDATE transaction_recurrences SET next_index = ?, next_date = ? WHERE id = ?');

  const usableCard = db.prepare('SELECT closing_day FROM cards WHERE user_id = ? AND id = ? AND is_locked = 0 AND active = 1');
  function checkCard(userId, previous, fields) {
    if (!needsCardCheck(previous, fields)) return;
    const card = usableCard.get(userId, fields.cardId);
    if (!card) throw new CardUnavailableError();
    return card;
  }

  function insertItem(userId, fields) {
    const { type, category, amount, date, description, paymentMethod = null, status = null,
      destinationPaymentMethod = null, notes = null, recurrence = null, installments = null,
      installmentNumber = null, cardId = null } = fields;
    const { lastInsertRowid: id } = insert.run(userId, type, category, amount, date, description,
      paymentMethod, status, destinationPaymentMethod, notes, recurrence, installments, installmentNumber, cardId);
    return { id, ...fields };
  }

  function itemFromRow({ receiptName, receiptMimeType, receiptSize, ...row }) {
    const item = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
    if (receiptName !== null) item.receipt = { name: receiptName, mimeType: receiptMimeType, size: receiptSize };
    return item;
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
    remove(userId, id) {
      return remove.run(id, userId).changes > 0;
    },
    receipt(userId, id) {
      return findReceipt.get(userId, id);
    },
    list(userId, today = localDate()) {
      if (dueRules.get(userId, today)) atomic(() => {
        for (const rule of dueRules.all(userId, today)) {
          const fields = JSON.parse(rule.fields);
          let index = rule.next_index;
          let date = rule.next_date;
          while (date && date <= today) {
            insertItem(userId, { ...fields, date });
            date = occurrenceDate(fields.date, fields.recurrence, ++index);
          }
          advanceRule.run(index, date, rule.id);
        }
      });
      return list.all(userId).map(itemFromRow);
    },
    create(userId, { receipt, ...fields }) {
      return atomic(() => {
        const card = checkCard(userId, null, fields);
        let item;
        for (const row of transactionRows(fields, card?.closing_day)) {
          const inserted = insertItem(userId, row);
          item ??= inserted;
        }
        if (fields.recurrence) {
          saveRule.run(userId, JSON.stringify(fields), occurrenceDate(fields.date, fields.recurrence, 1));
        }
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

module.exports = { transactionFields, transactionStore, MAX_TRANSACTION_BODY, occurrenceDate, localDate, transactionRows, updateFields };
