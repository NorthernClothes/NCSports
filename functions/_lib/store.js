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
          this.db.prepare(`CREATE TABLE IF NOT EXISTS nc_produtos_manuais (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            team TEXT NOT NULL,
            category TEXT NOT NULL,
            version TEXT NOT NULL,
            price_cents INTEGER NOT NULL,
            pronta_entrega INTEGER NOT NULL DEFAULT 0,
            encomenda INTEGER NOT NULL DEFAULT 1,
            sizes_json TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            active INTEGER NOT NULL DEFAULT 1,
            photo_data_url TEXT NOT NULL,
            photos_json TEXT NOT NULL DEFAULT '[]',
            photo_count INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          )`),
          // Pronta entrega do catalogo: ajustes do painel sobre a lista
          // base (precos). marcada 1/0 + fotos proprias opcionais (ate 4).
          this.db.prepare(`CREATE TABLE IF NOT EXISTS nc_pronta_entrega (
            product_id INTEGER PRIMARY KEY,
            marcada INTEGER NOT NULL DEFAULT 1,
            photos_json TEXT NOT NULL DEFAULT '[]',
            photo_count INTEGER NOT NULL DEFAULT 0,
            price_cents INTEGER,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          )`),
        ]);
        try { await this.db.prepare("ALTER TABLE nc_pedidos ADD COLUMN customer_document TEXT NOT NULL DEFAULT ''").run(); } catch (e) { /* coluna ja existe */ }
        // Ate 4 fotos por camisa manual: photos_json guarda o array de data
        // URLs (a primeira e a capa, tambem em photo_data_url p/ compat).
        try { await this.db.prepare("ALTER TABLE nc_produtos_manuais ADD COLUMN photos_json TEXT NOT NULL DEFAULT '[]'").run(); } catch (e) { /* coluna ja existe */ }
        try { await this.db.prepare('ALTER TABLE nc_produtos_manuais ADD COLUMN photo_count INTEGER NOT NULL DEFAULT 1').run(); } catch (e) { /* coluna ja existe */ }
        // Preco proprio opcional da pronta entrega (NULL = preco da tabela).
        try { await this.db.prepare('ALTER TABLE nc_pronta_entrega ADD COLUMN price_cents INTEGER').run(); } catch (e) { /* coluna ja existe */ }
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

  async listManualProducts(activeOnly = false) {
    await this.ensureSchema();
    const sql = activeOnly
      ? `SELECT id, name, team, category, version, price_cents, pronta_entrega, encomenda,
           sizes_json, description, active, photo_count, created_at, updated_at
         FROM nc_produtos_manuais WHERE active = 1 ORDER BY updated_at DESC, id DESC LIMIT 500`
      : 'SELECT * FROM nc_produtos_manuais ORDER BY updated_at DESC, id DESC LIMIT 500';
    const { results } = await this.db.prepare(sql).all();
    return results;
  }

  async getManualProduct(id) {
    await this.ensureSchema();
    return this.db.prepare('SELECT * FROM nc_produtos_manuais WHERE id = ?1 LIMIT 1').bind(Number(id)).first();
  }

  async getManualProductByPublicId(publicId) {
    const id = Number(publicId) - 900000000;
    if (!Number.isInteger(id) || id <= 0) return null;
    return this.getManualProduct(id);
  }

  async saveManualProduct(product, id = null) {
    await this.ensureSchema();
    const ts = nowIso();
    const photosJson = product.photos_json || JSON.stringify([product.photo_data_url].filter(Boolean));
    let photoCount = parseInt(product.photo_count, 10);
    if (!Number.isFinite(photoCount) || photoCount < 1) {
      try { photoCount = Math.max(1, JSON.parse(photosJson).length); } catch (e) { photoCount = 1; }
    }
    if (id) {
      return this.db.prepare(
        `UPDATE nc_produtos_manuais SET
          name = ?2, team = ?3, category = ?4, version = ?5, price_cents = ?6,
          pronta_entrega = ?7, encomenda = ?8, sizes_json = ?9, description = ?10,
          active = ?11, photo_data_url = ?12, photos_json = ?13, photo_count = ?14,
          updated_at = ?15
         WHERE id = ?1 RETURNING *`,
      ).bind(Number(id), product.name, product.team, product.category, product.version,
        product.price_cents, product.pronta_entrega, product.encomenda, product.sizes_json,
        product.description, product.active, product.photo_data_url, photosJson, photoCount, ts).first();
    }
    return this.db.prepare(
      `INSERT INTO nc_produtos_manuais (
        name, team, category, version, price_cents, pronta_entrega, encomenda,
        sizes_json, description, active, photo_data_url, photos_json, photo_count,
        created_at, updated_at
      ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?14) RETURNING *`,
    ).bind(product.name, product.team, product.category, product.version, product.price_cents,
      product.pronta_entrega, product.encomenda, product.sizes_json, product.description,
      product.active, product.photo_data_url, photosJson, photoCount, ts).first();
  }

  async setManualProductActive(id, active) {
    await this.ensureSchema();
    return this.db.prepare(
      'UPDATE nc_produtos_manuais SET active = ?2, updated_at = ?3 WHERE id = ?1 RETURNING *',
    ).bind(Number(id), active ? 1 : 0, nowIso()).first();
  }

  async deleteManualProduct(id) {
    await this.ensureSchema();
    const row = await this.db.prepare(
      'DELETE FROM nc_produtos_manuais WHERE id = ?1 RETURNING id',
    ).bind(Number(id)).first();
    return !!row;
  }

  async listProntaOverrides() {
    await this.ensureSchema();
    const { results } = await this.db.prepare(
      'SELECT * FROM nc_pronta_entrega ORDER BY product_id LIMIT 2000').all();
    return results;
  }

  async getProntaOverride(productId) {
    await this.ensureSchema();
    return this.db.prepare(
      'SELECT * FROM nc_pronta_entrega WHERE product_id = ?1 LIMIT 1').bind(Number(productId)).first();
  }

  // Marca/desmarca preservando as fotos proprias ja salvas.
  async setProntaMarcada(productId, marcada) {
    await this.ensureSchema();
    const ts = nowIso();
    return this.db.prepare(
      `INSERT INTO nc_pronta_entrega (product_id, marcada, photos_json, photo_count, created_at, updated_at)
       VALUES (?1, ?2, '[]', 0, ?3, ?3)
       ON CONFLICT(product_id) DO UPDATE SET marcada = ?2, updated_at = ?3
       RETURNING *`,
    ).bind(Number(productId), marcada ? 1 : 0, ts).first();
  }

  // Salva as fotos proprias preservando a marcacao. Se ainda nao houver
  // linha, marcadaIfNew diz o estado inicial (base = marcada).
  async setProntaPhotos(productId, photos, marcadaIfNew = 1) {
    await this.ensureSchema();
    const ts = nowIso();
    const list = Array.isArray(photos) ? photos : [];
    return this.db.prepare(
      `INSERT INTO nc_pronta_entrega (product_id, marcada, photos_json, photo_count, created_at, updated_at)
       VALUES (?1, ?4, ?2, ?3, ?5, ?5)
       ON CONFLICT(product_id) DO UPDATE SET photos_json = ?2, photo_count = ?3, updated_at = ?5
       RETURNING *`,
    ).bind(Number(productId), JSON.stringify(list), list.length, marcadaIfNew ? 1 : 0, ts).first();
  }

  // Salva/limpa o preco proprio preservando marcacao e fotos. cents null
  // = voltar ao preco da tabela. O preco fica guardado mesmo desmarcando;
  // so vale enquanto a camisa estiver marcada (ver _lib/pronta.js).
  async setProntaPrice(productId, cents, marcadaIfNew = 1) {
    await this.ensureSchema();
    const ts = nowIso();
    return this.db.prepare(
      `INSERT INTO nc_pronta_entrega (product_id, marcada, photos_json, photo_count, price_cents, created_at, updated_at)
       VALUES (?1, ?3, '[]', 0, ?2, ?4, ?4)
       ON CONFLICT(product_id) DO UPDATE SET price_cents = ?2, updated_at = ?4
       RETURNING *`,
    ).bind(Number(productId), cents == null ? null : Number(cents), marcadaIfNew ? 1 : 0, ts).first();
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
