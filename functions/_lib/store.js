// Banco de pedidos: Cloudflare D1 (SQLite), binding "DB" no Pages.
// Tabelas criadas automaticamente no primeiro uso (SQL tambem esta no guia).
const nowIso = () => new Date().toISOString();
let schemaReady = null;

export class D1Store {
  constructor(db) { this.db = db; }

  async ensureSchema() {
    if (!schemaReady) {
      schemaReady = (async () => {
        await this.db.batch([
          this.db.prepare(`CREATE TABLE IF NOT EXISTS nc_pedidos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_nsu TEXT NOT NULL UNIQUE,
            request_id TEXT NOT NULL UNIQUE,
            status TEXT NOT NULL,
            operational_status TEXT NOT NULL DEFAULT 'novo',
            customer_name TEXT NOT NULL,
            customer_email TEXT NOT NULL,
            customer_phone TEXT NOT NULL,
            customer_document TEXT NOT NULL DEFAULT '',
            cep TEXT NOT NULL, street TEXT NOT NULL, number TEXT NOT NULL,
            complement TEXT NOT NULL DEFAULT '', neighborhood TEXT NOT NULL,
            city TEXT NOT NULL, state TEXT NOT NULL,
            items_json TEXT NOT NULL,
            shirts_subtotal_cents INTEGER NOT NULL,
            progressive_discount_cents INTEGER NOT NULL DEFAULT 0,
            personalization_cents INTEGER NOT NULL DEFAULT 0,
            total_cents INTEGER NOT NULL,
            charge_total_cents INTEGER NOT NULL,
            pix_total_cents INTEGER NOT NULL,
            checkout_url TEXT,
            invoice_slug TEXT,
            transaction_nsu TEXT,
            paid_amount_cents INTEGER,
            installments INTEGER,
            capture_method TEXT,
            provider_payload_json TEXT,
            provider_response_json TEXT,
            merchant_email_sent_at TEXT,
            customer_email_sent_at TEXT,
            paid_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          )`),
          this.db.prepare(`CREATE TABLE IF NOT EXISTS nc_pedido_eventos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_nsu TEXT, event TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL
          )`),
          this.db.prepare(`CREATE TABLE IF NOT EXISTS nc_rate_limit (
            ip_hash TEXT PRIMARY KEY, window_start INTEGER NOT NULL, attempts INTEGER NOT NULL
          )`),
        ]);
        try { await this.db.prepare("ALTER TABLE nc_pedidos ADD COLUMN customer_document TEXT NOT NULL DEFAULT ''").run(); } catch (e) { /* coluna ja existe */ }
      })().catch((e) => { schemaReady = null; throw e; });
    }
    return schemaReady;
  }

  async rateLimit(key, limit = 10, windowSeconds = 600) {
    await this.ensureSchema();
    const now = Math.floor(Date.now() / 1000);
    const row = await this.db.prepare(
      `INSERT INTO nc_rate_limit (ip_hash, window_start, attempts) VALUES (?1, ?2, 1)
       ON CONFLICT(ip_hash) DO UPDATE SET
         attempts = CASE WHEN ?2 - nc_rate_limit.window_start >= ?3 THEN 1 ELSE nc_rate_limit.attempts + 1 END,
         window_start = CASE WHEN ?2 - nc_rate_limit.window_start >= ?3 THEN ?2 ELSE nc_rate_limit.window_start END
       RETURNING attempts`,
    ).bind(key, now, windowSeconds).first();
    return row && Number(row.attempts) <= limit;
  }

  async getOrderByRequest(requestId) {
    await this.ensureSchema();
    return this.db.prepare('SELECT * FROM nc_pedidos WHERE request_id = ?1 LIMIT 1').bind(requestId).first();
  }

  async getOrderByNsu(orderNsu) {
    await this.ensureSchema();
    return this.db.prepare('SELECT * FROM nc_pedidos WHERE order_nsu = ?1 LIMIT 1').bind(orderNsu).first();
  }

  async insertOrder(o) {
    await this.ensureSchema();
    const ts = nowIso();
    return this.db.prepare(
      `INSERT INTO nc_pedidos (
        order_nsu, request_id, status, operational_status,
        customer_name, customer_email, customer_phone, customer_document,
        cep, street, number, complement, neighborhood, city, state,
        items_json, shirts_subtotal_cents, progressive_discount_cents,
        personalization_cents, total_cents, charge_total_cents, pix_total_cents,
        created_at, updated_at
      ) VALUES (?1,?2,'awaiting_payment','novo',?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22)
      RETURNING *`,
    ).bind(o.order_nsu, o.request_id, o.customer_name, o.customer_email, o.customer_phone, o.customer_document || '',
      o.cep, o.street, o.number, o.complement, o.neighborhood, o.city, o.state,
      JSON.stringify(o.items), o.shirts_subtotal_cents, o.progressive_discount_cents,
      o.personalization_cents, o.total_cents, o.charge_total_cents, o.pix_total_cents, ts, ts).first();
  }

  async updateOrder(orderNsu, fields) {
    await this.ensureSchema();
    const allowed = ['customer_name', 'customer_email', 'customer_phone', 'customer_document', 'cep', 'street', 'number',
      'complement', 'neighborhood', 'city', 'state', 'items_json', 'shirts_subtotal_cents',
      'progressive_discount_cents', 'personalization_cents', 'total_cents', 'charge_total_cents',
      'pix_total_cents', 'checkout_url', 'invoice_slug', 'provider_payload_json',
      'provider_response_json', 'operational_status', 'merchant_email_sent_at', 'customer_email_sent_at'];
    const sets = [];
    const params = [];
    for (const key of allowed) {
      if (Object.prototype.hasOwnProperty.call(fields, key)) {
        params.push(key.endsWith('_json') && fields[key] != null && typeof fields[key] !== 'string'
          ? JSON.stringify(fields[key]) : fields[key]);
        sets.push(`${key} = ?${params.length}`);
      }
    }
    if (!sets.length) return this.getOrderByNsu(orderNsu);
    params.push(nowIso(), orderNsu);
    return this.db.prepare(
      `UPDATE nc_pedidos SET ${sets.join(', ')}, updated_at = ?${params.length - 1} WHERE order_nsu = ?${params.length} RETURNING *`,
    ).bind(...params).first();
  }

  // Marca pago uma unica vez (UPDATE condicional = atomico no D1).
  async markPaid(orderNsu, data) {
    await this.ensureSchema();
    const row = await this.db.prepare(
      `UPDATE nc_pedidos SET
        status = 'paid',
        operational_status = CASE WHEN operational_status = 'novo' THEN 'confirmar_disponibilidade' ELSE operational_status END,
        transaction_nsu = ?2, invoice_slug = ?3,
        paid_amount_cents = ?4, installments = ?5, capture_method = ?6,
        paid_at = COALESCE(paid_at, ?7), updated_at = ?7
       WHERE order_nsu = ?1 AND status <> 'paid'
       RETURNING *`,
    ).bind(orderNsu, data.transaction_nsu, data.slug, data.paid_amount_cents,
      data.installments, data.capture_method, nowIso()).first();
    if (row) return { order: row, wasPaid: false };
    return { order: await this.getOrderByNsu(orderNsu), wasPaid: true };
  }

  async recordEvent(orderNsu, event, payload) {
    try {
      await this.ensureSchema();
      await this.db.prepare(
        'INSERT INTO nc_pedido_eventos (order_nsu, event, payload_json, created_at) VALUES (?1, ?2, ?3, ?4)',
      ).bind(orderNsu || null, String(event).slice(0, 80), JSON.stringify(payload), nowIso()).run();
    } catch (e) { /* evento nunca derruba o fluxo */ }
  }

  async listOrders(filter) {
    await this.ensureSchema();
    if (filter === 'paid' || filter === 'awaiting_payment') {
      const { results } = await this.db.prepare(
        'SELECT * FROM nc_pedidos WHERE status = ?1 ORDER BY created_at DESC LIMIT 100').bind(filter).all();
      return results;
    }
    const { results } = await this.db.prepare(
      'SELECT * FROM nc_pedidos ORDER BY created_at DESC LIMIT 100').all();
    return results;
  }
}

export function createStore(env = {}) {
  return env && env.DB ? new D1Store(env.DB) : null;
}
export const hasDatabase = (env = {}) => !!(env && env.DB);
