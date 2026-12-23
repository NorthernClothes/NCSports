// Nucleo do checkout NC Sports (Cloudflare Pages Functions).
// Segredos somente em variaveis/segredos do Cloudflare Pages. Nunca no GitHub.
import { PRECOS, productRule, calculateTotals, providerItems } from './regras.js';
import { createStore, hasDatabase } from './store.js';
import { MANUAL_ID_BASE, MAX_PHOTOS, decodePhotoDataUrl, manualPhotos, manualProductRule, publicManualProduct } from './produtos.js';
import { loadProntaState, prontaOwnPrice, prontaPhotos, publicProntaEntrega } from './pronta.js';
import { randomHex, sha256Hex } from './crypto.js';

export function configFromEnv(env = {}) {
  return {
    checkoutEnabled: env.CHECKOUT_ENABLED === 'true',
    testMode: env.CHECKOUT_TEST_MODE === 'true',
    siteUrl: (env.SITE_URL || 'https://ncsportsmg.com').replace(/\/+$/, ''),
    handle: (env.INFINITEPAY_HANDLE || '').replace(/^@/, ''),
    apiKey: env.INFINITEPAY_API_KEY || '',
    apiBase: (env.INFINITEPAY_API_BASE || 'https://api.checkout.infinitepay.io').replace(/\/+$/, ''),
    catalogUrl: env.CATALOG_URL || '',
    merchantEmail: env.MERCHANT_EMAIL || '',
    emailFrom: env.EMAIL_FROM || '',
    resendApiKey: env.RESEND_API_KEY || '',
    adminPassword: env.ADMIN_PASSWORD || '',
    adminPasswordHash: env.ADMIN_PASSWORD_HASH || '',
    adminSessionSecret: env.ADMIN_SESSION_SECRET || '',
    hasDatabase: hasDatabase(env),
  };
}

export function checkoutReady(cfg) {
  return !!(cfg.checkoutEnabled && cfg.handle && cfg.apiKey && cfg.hasDatabase);
}

export function cleanText(value, max) {
  return String(value == null ? '' : value).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
export const digits = (v) => String(v == null ? '' : v).replace(/\D+/g, '');
export const moneyBrl = (cents) => 'R$ ' + (Number(cents) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export class HttpError extends Error {
  constructor(message, status = 400, code = 'erro') {
    super(message); this.status = status; this.code = code;
  }
}

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
      ...extraHeaders,
    },
  });
}

export function requireMethod(req, method) {
  if (req.method !== method) throw new HttpError('Metodo nao permitido.', 405, 'metodo');
}

export function checkOrigin(req, cfg) {
  const origin = req.headers.get('origin');
  if (!origin) return;
  let originHost = '';
  try { originHost = new URL(origin).hostname.toLowerCase(); } catch (e) { throw new HttpError('Origem nao permitida.', 403, 'origem'); }
  const allowed = new Set();
  const host = req.headers.get('host');
  if (host) allowed.add(String(host).replace(/:\d+$/, '').toLowerCase());
  try { allowed.add(new URL(cfg.siteUrl).hostname.toLowerCase()); } catch (e) { /* ignora */ }
  if (!allowed.has(originHost)) throw new HttpError('Origem nao permitida.', 403, 'origem');
}

export async function readJsonBody(req, maxBytes = 65536) {
  const text = await req.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    throw new HttpError('Pedido muito grande ou invalido.', 413, 'payload_grande');
  }
  try { return JSON.parse(text); } catch (e) { throw new HttpError('Dados invalidos.', 400, 'json_invalido'); }
}

export function clientIp(req) {
  const cf = req.headers.get('cf-connecting-ip');
  if (cf) return cf.trim();
  const fwd = req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip');
  if (fwd) return String(fwd).split(',')[0].trim();
  return 'unknown';
}
export const ipHash = (req, prefix = '') => sha256Hex(prefix + clientIp(req));

// ---- Catalogo: busca do proprio site (CDN), com cache em memoria.
// Nao empacota os 13 MB do JSON dentro da Function.
let catalogCache = null; // { at, byId }
const CATALOG_TTL_MS = 10 * 60 * 1000;

export async function loadCatalog(cfg, fetchFn = fetch) {
  if (catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.byId;
  const urls = [];
  if (cfg.catalogUrl) urls.push(cfg.catalogUrl);
  urls.push(cfg.siteUrl + '/catalogo_nc_sports.json');
  urls.push('https://raw.githubusercontent.com/NorthernClothes/NCSports/main/catalogo_nc_sports.json');
  let lastError = null;
  // Cache API do Cloudflare (quando disponivel): evita baixar 13 MB toda hora.
  const cacheKey = 'https://cache.ncsports.local/catalogo_nc_sports.json';
  try {
    if (typeof caches !== 'undefined' && caches.default) {
      const hit = await caches.default.match(cacheKey);
      if (hit) {
        const data = await hit.json();
        if (Array.isArray(data) && data.length >= 100) {
          const byId = new Map();
          for (const row of data) { const id = parseInt(row && row.id, 10); if (Number.isFinite(id)) byId.set(id, row); }
          if (byId.size >= 100) { catalogCache = { at: Date.now(), byId }; return byId; }
        }
      }
    }
  } catch (e) { /* cache e opcional */ }
  for (const url of urls) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const resp = await fetchFn(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
      clearTimeout(timer);
      if (!resp.ok) throw new Error('catalogo http ' + resp.status);
      const data = await resp.json();
      const list = Array.isArray(data) ? data : null;
      if (!list || list.length < 100) throw new Error('catalogo invalido');
      const byId = new Map();
      for (const row of list) {
        const id = parseInt(row && row.id, 10);
        if (Number.isFinite(id)) byId.set(id, row);
      }
      if (byId.size < 100) throw new Error('catalogo vazio');
      catalogCache = { at: Date.now(), byId };
      try {
        if (typeof caches !== 'undefined' && caches.default) {
          await caches.default.put(cacheKey, new Response(JSON.stringify(list), {
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600' },
          }));
        }
      } catch (e) { /* cache e opcional */ }
      return byId;
    } catch (e) { lastError = e; }
  }
  if (catalogCache) return catalogCache.byId; // cache vencido e melhor que nada
  throw lastError || new Error('Catalogo indisponivel.');
}
export function _resetCatalogCache() { catalogCache = null; }

// ---- InfinitePay ----
export async function infinitepayPost(cfg, path, payload, fetchFn = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const resp = await fetchFn(cfg.apiBase + path, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(cfg.apiKey ? { 'X-Api-Key': cfg.apiKey } : {}),
      },
      body: JSON.stringify(payload),
    });
    const text = await resp.text();
    let data;
    try { data = JSON.parse(text); } catch (e) { data = { raw: text.slice(0, 500) }; }
    return { status: resp.status, data };
  } finally { clearTimeout(timer); }
}

export function sanitizeProviderPayload(payload) {
  const copy = JSON.parse(JSON.stringify(payload));
  if (copy.customer) copy.customer = { name: String(copy.customer.name || '').slice(0, 2) + '***', email: '***', phone_number: '***' };
  if (copy.address) copy.address = { cep: '***' };
  return copy;
}
export function sanitizeProviderResponse(response) {
  const allowed = ['url', 'slug', 'invoice_slug', 'id', 'status', 'success', 'paid', 'amount', 'paid_amount', 'installments', 'capture_method', 'order_nsu', 'transaction_nsu'];
  const out = {};
  for (const key of allowed) if (response && Object.prototype.hasOwnProperty.call(response, key)) out[key] = response[key];
  if (response && response.error) out.error = String(response.error).slice(0, 300);
  if (response && response.message) out.message = String(response.message).slice(0, 300);
  return out;
}

export function validDocument(value) {
  const d = digits(value);
  if (/^(\d)\1+$/.test(d)) return false;
  if (d.length === 11) {
    for (let pos = 9; pos < 11; pos++) {
      let sum = 0;
      for (let i = 0; i < pos; i++) sum += Number(d[i]) * (pos + 1 - i);
      let check = (sum * 10) % 11;
      if (check === 10) check = 0;
      if (check !== Number(d[pos])) return false;
    }
    return true;
  }
  if (d.length === 14) {
    const calc = (len) => {
      let sum = 0; let weight = len - 7;
      for (let i = 0; i < len; i++) { sum += Number(d[i]) * weight--; if (weight < 2) weight = 9; }
      const rest = sum % 11;
      return rest < 2 ? 0 : 11 - rest;
    };
    return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
  }
  return false;
}
export function formatDocument(value) {
  const d = digits(value);
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return d;
}

// ---- E-mail opcional via Resend (nunca trava o pagamento) ----
export function orderEmailBody(order, merchant) {
  const items = Array.isArray(order.items_json) ? order.items_json : JSON.parse(order.items_json || '[]');
  const lines = [];
  lines.push(merchant ? 'Novo pedido pago no site NC Sports.' : 'Recebemos o pagamento do seu pedido na NC Sports.');
  lines.push('', 'Pedido: ' + order.order_nsu);
  if (merchant) {
    lines.push('Cliente: ' + order.customer_name, 'CPF/CNPJ: ' + formatDocument(order.customer_document || ''), 'E-mail: ' + order.customer_email, 'WhatsApp: ' + order.customer_phone);
    lines.push('Endereco: ' + order.street + ', ' + order.number + (order.complement ? ' - ' + order.complement : '') +
      ' - ' + order.neighborhood + ' - ' + order.city + '/' + order.state + ' - CEP ' + order.cep);
  }
  lines.push('', 'Itens:');
  for (const item of items) {
    let line = '- ' + item.quantity + 'x ' + item.name + ' | Tam. ' + item.size + ' | ' +
      (item.shipping === 'nac' ? 'Pronta entrega (4 a 7 dias uteis)' : 'Encomenda (20 a 30 dias uteis)');
    if (item.personalization && item.personalization.enabled) {
      line += ' | Personalizacao: ' + item.personalization.name + ' nº ' + item.personalization.number;
    }
    lines.push(line);
  }
  lines.push('', 'Total do pedido: ' + moneyBrl(order.total_cents));
  if (order.paid_amount_cents != null) lines.push('Valor pago: ' + moneyBrl(order.paid_amount_cents));
  lines.push('', 'A disponibilidade do modelo/tamanho sera confirmada. Se nao houver, combinaremos troca ou reembolso integral.');
  lines.push('Qualquer duvida, chame a NC Sports no WhatsApp.');
  return lines.join('\n');
}

export async function sendEmail(cfg, to, subject, body, fetchFn = fetch) {
  if (!cfg.resendApiKey || !cfg.emailFrom || !to) return false;
  try {
    const resp = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + cfg.resendApiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: cfg.emailFrom, to: [to], subject, text: body }),
    });
    return resp.ok;
  } catch (e) { return false; }
}

export async function notifyPaid(store, cfg, order, fetchFn = fetch) {
  const updates = {};
  if (!order.merchant_email_sent_at && cfg.merchantEmail) {
    if (await sendEmail(cfg, cfg.merchantEmail, 'Pedido pago ' + order.order_nsu + ' — NC Sports', orderEmailBody(order, true), fetchFn)) {
      updates.merchant_email_sent_at = new Date().toISOString();
    }
  }
  if (!order.customer_email_sent_at && order.customer_email) {
    if (await sendEmail(cfg, order.customer_email, 'Pagamento recebido — pedido ' + order.order_nsu, orderEmailBody(order, false), fetchFn)) {
      updates.customer_email_sent_at = new Date().toISOString();
    }
  }
  if (Object.keys(updates).length) await store.updateOrder(order.order_nsu, updates);
}

// Confirma na InfinitePay e marca pago uma unica vez.
export async function verifyAndMarkPaid(store, cfg, orderNsu, transactionNsu, slug, fetchFn = fetch) {
  const order = await store.getOrderByNsu(orderNsu);
  if (!order) return { verified: false, order: null };
  if (!transactionNsu || !slug) return { verified: false, order };
  const result = await infinitepayPost(cfg, '/payment_check', {
    handle: cfg.handle, order_nsu: orderNsu, transaction_nsu: transactionNsu, slug,
  }, fetchFn);
  const data = result.data || {};
  await store.recordEvent(orderNsu, 'payment_check', sanitizeProviderResponse(data));
  const amountOk = data.amount != null && Number(data.amount) === Number(order.charge_total_cents);
  const paid = data.success === true && data.paid === true && amountOk;
  if (!paid) return { verified: false, order };
  const { order: fresh, wasPaid } = await store.markPaid(orderNsu, {
    transaction_nsu: transactionNsu,
    slug,
    paid_amount_cents: data.paid_amount != null ? Number(data.paid_amount) : null,
    installments: data.installments != null ? Number(data.installments) : null,
    capture_method: data.capture_method ? cleanText(data.capture_method, 60) : null,
  });
  if (!wasPaid && fresh) {
    try { await notifyPaid(store, cfg, fresh, fetchFn); } catch (e) { /* e-mail nao desfaz pagamento */ }
  }
  return { verified: true, order: await store.getOrderByNsu(orderNsu) };
}

export function publicOrder(order) {
  const items = Array.isArray(order.items_json) ? order.items_json : JSON.parse(order.items_json || '[]');
  return {
    order_nsu: order.order_nsu,
    status: order.status,
    operational_status: order.operational_status,
    total_cents: Number(order.total_cents),
    pix_total_cents: Number(order.pix_total_cents),
    paid_amount_cents: order.paid_amount_cents != null ? Number(order.paid_amount_cents) : null,
    installments: order.installments != null ? Number(order.installments) : null,
    capture_method: order.capture_method || null,
    items: items.map((item) => ({
      name: item.name, size: item.size, quantity: item.quantity, shipping: item.shipping,
      personalization: item.personalization && item.personalization.enabled
        ? { name: item.personalization.name, number: item.personalization.number } : null,
    })),
    customer_name: order.customer_name,
    customer_phone: order.customer_phone,
    address: {
      cep: order.cep, street: order.street, number: order.number,
      complement: order.complement || '', neighborhood: order.neighborhood,
      city: order.city, state: order.state,
    },
    created_at: order.created_at,
    paid_at: order.paid_at || null,
  };
}

// ---- Handlers (deps injetaveis para teste com mocks) ----
export function makeDeps(overrides = {}) {
  const env = overrides.env || {};
  const cfg = overrides.cfg || configFromEnv(env);
  return {
    cfg,
    store: overrides.store !== undefined ? overrides.store : createStore(env),
    fetchFn: overrides.fetchFn || fetch,
    catalog: overrides.catalog || null, // Map id->row (teste)
  };
}

export async function handleStatus(req, deps = makeDeps()) {
  requireMethod(req, 'GET');
  const ready = checkoutReady(deps.cfg);
  return jsonResponse({
    ok: true,
    checkout_enabled: ready,
    test_mode: ready && deps.cfg.testMode,
    pix_discount_percent: Number(PRECOS.pix_desconto_percentual ?? 5),
    interest_free_installments: Number(PRECOS.parcelas_sem_juros ?? 3),
  });
}

export async function handleManualProducts(req, deps = makeDeps()) {
  requireMethod(req, 'GET');
  if (!deps.store) return jsonResponse({ ok: true, products: [] }, 200, { 'Cache-Control': 'public, max-age=30' });
  try {
    const rows = await deps.store.listManualProducts(true);
    return jsonResponse(
      { ok: true, products: rows.map(publicManualProduct) },
      200,
      { 'Cache-Control': 'public, max-age=30' },
    );
  } catch (e) {
    return jsonResponse({ ok: true, products: [] }, 200, { 'Cache-Control': 'no-store' });
  }
}

export async function handleManualPhoto(req, deps = makeDeps()) {
  requireMethod(req, 'GET');
  const url = new URL(req.url);
  const publicId = parseInt(url.searchParams.get('id'), 10);
  if (!deps.store || !Number.isFinite(publicId) || publicId <= MANUAL_ID_BASE) {
    return new Response('Foto nao encontrada.', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  const row = await deps.store.getManualProductByPublicId(publicId).catch(() => null);
  if (!row || !Number(row.active)) {
    return new Response('Foto nao encontrada.', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  const nParam = url.searchParams.get('n');
  const n = nParam === null ? 1 : parseInt(nParam, 10);
  const photos = manualPhotos(row);
  if (!Number.isInteger(n) || n < 1 || n > MAX_PHOTOS || !photos[n - 1]) {
    return new Response('Foto nao encontrada.', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  const photo = decodePhotoDataUrl(photos[n - 1]);
  if (!photo) return new Response('Foto invalida.', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return new Response(photo.bytes, {
    headers: {
      'Content-Type': photo.type,
      'Content-Length': String(photo.bytes.length),
      'Cache-Control': 'public, max-age=86400, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

// Pronta entrega do catalogo: ids finais (base + painel) e fotos proprias.
// A vitrine e o pagamento leem a mesma fonte (ver _lib/pronta.js).
export async function handleProntaEntrega(req, deps = makeDeps()) {
  requireMethod(req, 'GET');
  const state = await loadProntaState(deps.store);
  return jsonResponse(publicProntaEntrega(state), 200, { 'Cache-Control': 'public, max-age=30' });
}

export async function handleProntaPhoto(req, deps = makeDeps()) {
  requireMethod(req, 'GET');
  const url = new URL(req.url);
  const id = parseInt(url.searchParams.get('id'), 10);
  const notFound = () => new Response('Foto nao encontrada.', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (!deps.store || !Number.isFinite(id) || id <= 0 || id > MANUAL_ID_BASE) return notFound();
  const state = await loadProntaState(deps.store);
  if (!state.ids.has(id)) return notFound();
  const photos = prontaPhotos(state.byId.get(id));
  const nParam = url.searchParams.get('n');
  const n = nParam === null ? 1 : parseInt(nParam, 10);
  if (!Number.isInteger(n) || n < 1 || n > MAX_PHOTOS || !photos[n - 1]) return notFound();
  const photo = decodePhotoDataUrl(photos[n - 1]);
  if (!photo) return notFound();
  return new Response(photo.bytes, {
    headers: {
      'Content-Type': photo.type,
      'Content-Length': String(photo.bytes.length),
      'Cache-Control': 'public, max-age=86400, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

export async function handleCreateOrder(req, deps = makeDeps()) {
  const { cfg, store, fetchFn } = deps;
  requireMethod(req, 'POST');
  if (!checkoutReady(cfg) || !store) {
    throw new HttpError('Pagamento online indisponivel no momento. Finalize pelo WhatsApp.', 503, 'checkout_desligado');
  }
  checkOrigin(req, cfg);
  const data = await readJsonBody(req, 65536);
  const requestId = cleanText(data.request_id, 100);
  if (!/^[A-Za-z0-9_-]{16,100}$/.test(requestId)) {
    throw new HttpError('Identificacao do pedido invalida. Atualize a pagina e tente de novo.', 400, 'request_id');
  }

  let existing = null;
  try { existing = await store.getOrderByRequest(requestId); }
  catch (e) { throw new HttpError('Pagamento online indisponivel no momento. Finalize pelo WhatsApp.', 503, 'banco'); }
  if (existing && existing.checkout_url) {
    return jsonResponse({
      ok: true, order_nsu: existing.order_nsu, checkout_url: existing.checkout_url,
      total_cents: Number(existing.total_cents), pix_total_cents: Number(existing.pix_total_cents), reused: true,
    });
  }
  if (!existing && !(await store.rateLimit(await ipHash(req), 10, 600))) {
    throw new HttpError('Muitas tentativas em pouco tempo. Aguarde alguns minutos ou finalize pelo WhatsApp.', 429, 'rate_limit');
  }

  const customer = data.customer && typeof data.customer === 'object' ? data.customer : {};
  const address = data.address && typeof data.address === 'object' ? data.address : {};
  const name = cleanText(customer.name, 160);
  const email = cleanText(customer.email, 190).toLowerCase();
  let phoneDigits = digits(customer.phone || customer.whatsapp);
  if (phoneDigits.length === 10 || phoneDigits.length === 11) phoneDigits = '55' + phoneDigits;
  const documentDigits = digits(customer.document || customer.cpf || customer.cnpj);
  const cep = digits(address.cep);
  const street = cleanText(address.street, 190);
  const number = cleanText(address.number, 30);
  const complement = cleanText(address.complement, 120);
  const neighborhood = cleanText(address.neighborhood, 120);
  const city = cleanText(address.city, 120);
  const state = cleanText(address.state, 2).toUpperCase();
  const accepted = data.availability_accepted === true;

  if (name.length < 3) throw new HttpError('Informe seu nome completo.', 422, 'nome');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError('Informe um e-mail valido.', 422, 'email');
  if (!/^55\d{10,11}$/.test(phoneDigits)) throw new HttpError('Informe um WhatsApp valido com DDD.', 422, 'whatsapp');
  if (!validDocument(documentDigits)) throw new HttpError('Informe um CPF ou CNPJ valido para o envio.', 422, 'cpf');
  if (!/^\d{8}$/.test(cep)) throw new HttpError('Informe um CEP valido com 8 numeros.', 422, 'cep');
  if (!street || !number || !neighborhood || !city) throw new HttpError('Complete o endereco de entrega.', 422, 'endereco');
  if (!UFS.includes(state)) throw new HttpError('Informe a UF do endereco.', 422, 'uf');
  if (!accepted) throw new HttpError('Confirme que entendeu a confirmacao de disponibilidade, troca ou reembolso integral.', 422, 'aceite');

  const rawItems = data.items;
  if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 30) {
    throw new HttpError('Sua sacola esta vazia ou tem itens demais.', 422, 'itens');
  }

  let catalog = deps.catalog || null;
  const getCatalog = async () => {
    if (!catalog) {
      try { catalog = await loadCatalog(cfg, fetchFn); }
      catch (e) { throw new HttpError('Pagamento online indisponivel no momento. Finalize pelo WhatsApp.', 503, 'catalogo'); }
    }
    return catalog;
  };

  const items = [];
  let totalQty = 0;
  let prontaState = null;
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') throw new HttpError('Item invalido na sacola.', 422, 'item');
    const id = parseInt(raw.id, 10);
    const shipping = cleanText(raw.shipping, 10);
    const size = cleanText(raw.size, 20);
    const qty = parseInt(raw.quantity, 10);
    if (!Number.isFinite(id) || id <= 0) throw new HttpError('Uma camisa da sacola nao foi encontrada. Atualize a pagina.', 422, 'produto');
    if (!['nac', 'int'].includes(shipping)) throw new HttpError('Tipo de envio invalido.', 422, 'envio');
    if (!Number.isFinite(qty) || qty < 1 || qty > 20) throw new HttpError('Quantidade invalida.', 422, 'quantidade');
    totalQty += qty;
    if (totalQty > 50) throw new HttpError('Quantidade total acima do limite do checkout.', 422, 'quantidade_total');

    let rule;
    if (id > MANUAL_ID_BASE) {
      const manual = await store.getManualProductByPublicId(id).catch(() => null);
      if (!manual || !Number(manual.active)) {
        throw new HttpError('Esta camisa nao esta mais disponivel para compra online. Atualize a pagina ou chame no WhatsApp.', 422, 'produto_manual_indisponivel');
      }
      rule = manualProductRule(manual);
    } else {
      const supplierCatalog = await getCatalog();
      if (!supplierCatalog.has(id)) throw new HttpError('Uma camisa da sacola nao foi encontrada. Atualize a pagina.', 422, 'produto');
      rule = productRule(supplierCatalog.get(id));
      // Pronta entrega vale pela lista base + ajustes do painel (mesma
      // fonte da vitrine), nao so pela lista fixa de precos. Preco
      // proprio do painel, se houver, substitui o da tabela so na
      // pronta entrega; na encomenda vale sempre o preco da tabela.
      if (rule && shipping === 'nac') {
        if (!prontaState) prontaState = await loadProntaState(store);
        rule.pronta_entrega = prontaState.ids.has(id);
        if (rule.pronta_entrega) {
          const own = prontaOwnPrice(prontaState.byId.get(id));
          if (own != null) rule.price_cents = own;
        }
      }
    }
    if (!rule) throw new HttpError('Uma camisa da sacola nao esta disponivel para compra online.', 422, 'produto_indisponivel');
    if (rule.consult) throw new HttpError('Produto com valor a consultar deve ser fechado pelo WhatsApp: ' + rule.name, 422, 'consultar');
    if (!rule.sizes.includes(size)) throw new HttpError('Tamanho invalido para ' + rule.name + '.', 422, 'tamanho');
    if (shipping === 'nac' && !rule.pronta_entrega) throw new HttpError('Esta camisa nao esta em pronta entrega: ' + rule.name, 422, 'pronta_entrega');
    if (shipping === 'int' && rule.manual && !rule.encomenda) throw new HttpError('Esta camisa esta disponivel somente em pronta entrega: ' + rule.name, 422, 'somente_pronta_entrega');

    const persRaw = raw.personalization && typeof raw.personalization === 'object' ? raw.personalization : {};
    const persEnabled = persRaw.enabled === true;
    let persName = ''; let persNumber = '';
    if (persEnabled) {
      if (shipping === 'nac') throw new HttpError('Personalizacao so esta disponivel em encomenda.', 422, 'personalizacao_pronta');
      persName = cleanText(persRaw.name, 15).toUpperCase();
      persNumber = digits(persRaw.number);
      if (!/^[\p{L} .'-]{1,15}$/u.test(persName)) throw new HttpError('Informe o nome da personalizacao.', 422, 'personalizacao_nome');
      if (!/^\d{1,2}$/.test(persNumber)) throw new HttpError('Informe o numero da personalizacao.', 422, 'personalizacao_numero');
    }

    // Preco, nome e total do navegador sao ignorados de proposito.
    items.push({
      id, name: rule.name, version: rule.version, category: rule.category,
      shipping, size, quantity: qty, unit_price_cents: rule.price_cents,
      personalization: { enabled: persEnabled, name: persName, number: persNumber },
    });
  }
  const totals = calculateTotals(items);
  const testMode = cfg.testMode;
  const chargeTotal = testMode ? 100 : totals.total_cents;

  const orderFields = {
    customer_name: name, customer_email: email, customer_phone: phoneDigits, customer_document: documentDigits,
    cep, street, number, complement, neighborhood, city, state,
    items_json: items,
    shirts_subtotal_cents: totals.shirts_subtotal_cents,
    progressive_discount_cents: totals.progressive_discount_cents,
    personalization_cents: totals.personalization_cents,
    total_cents: totals.total_cents, charge_total_cents: chargeTotal,
    pix_total_cents: totals.pix_total_cents,
  };

  let orderNsu;
  if (existing) {
    orderNsu = existing.order_nsu;
    await store.updateOrder(orderNsu, orderFields);
  } else {
    orderNsu = 'NC-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' +
      randomHex(6).toUpperCase();
    try {
      await store.insertOrder({ order_nsu: orderNsu, request_id: requestId, items, ...orderFields });
    } catch (e) {
      const again = await store.getOrderByRequest(requestId).catch(() => null);
      if (again && again.checkout_url) {
        return jsonResponse({
          ok: true, order_nsu: again.order_nsu, checkout_url: again.checkout_url,
          total_cents: Number(again.total_cents), pix_total_cents: Number(again.pix_total_cents), reused: true,
        });
      }
      if (!again) throw new HttpError('Nao foi possivel salvar o pedido. Tente de novo ou finalize pelo WhatsApp.', 500, 'salvar');
      orderNsu = again.order_nsu;
    }
  }

  const itemsForProvider = testMode
    ? [{ description: 'TESTE checkout NC Sports — pedido ' + orderNsu, price: 100, quantity: 1 }]
    : providerItems(items, totals);
  const itemsSum = itemsForProvider.reduce((s, i) => s + i.price * i.quantity, 0);
  if (itemsSum !== chargeTotal) {
    throw new HttpError('Nao foi possivel montar a cobranca. Finalize pelo WhatsApp.', 500, 'total');
  }

  const payload = {
    handle: cfg.handle,
    items: itemsForProvider,
    order_nsu: orderNsu,
    redirect_url: cfg.siteUrl + '/pedido-confirmado.html?pedido=' + encodeURIComponent(orderNsu),
    webhook_url: cfg.siteUrl + '/api/webhook',
    customer: { name, email, phone_number: '+' + phoneDigits },
    address: { cep, street, neighborhood, number, complement },
    options: {
      assured_installments: Number(PRECOS.parcelas_sem_juros ?? 3),
      single_payment: true,
      valid_until: new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      require_delivery_address: true,
      payment_methods_enabled: ['credit_card', 'pix'],
      ...(!testMode ? { discounts: { pix: Number(PRECOS.pix_desconto_percentual ?? 5) } } : {}),
    },
  };

  let result;
  try { result = await infinitepayPost(cfg, '/links', payload, fetchFn); }
  catch (e) { throw new HttpError('Nao foi possivel abrir o pagamento agora. Tente de novo ou finalize pelo WhatsApp.', 502, 'infinitepay_rede'); }
  const response = result.data || {};
  const url = typeof response.url === 'string' ? response.url : '';
  const slug = cleanText(response.invoice_slug || response.slug, 190);
  await store.updateOrder(orderNsu, {
    checkout_url: url || null,
    invoice_slug: slug || null,
    provider_payload_json: sanitizeProviderPayload(payload),
    provider_response_json: sanitizeProviderResponse(response),
  });
  if (result.status < 200 || result.status >= 300 || !/^https:\/\//i.test(url)) {
    throw new HttpError('Nao foi possivel abrir o pagamento agora. Tente de novo ou finalize pelo WhatsApp.', 502, 'infinitepay_link');
  }
  return jsonResponse({
    ok: true, order_nsu: orderNsu, checkout_url: url,
    total_cents: totals.total_cents, pix_total_cents: totals.pix_total_cents,
    progressive_percent: totals.progressive_percent,
    progressive_discount_cents: totals.progressive_discount_cents,
    test_mode: testMode,
  });
}

export async function handleWebhook(req, deps = makeDeps()) {
  const { cfg, store, fetchFn } = deps;
  requireMethod(req, 'POST');
  if (!store) return jsonResponse({ ok: false }, 503);
  const data = await readJsonBody(req, 131072);
  let payload = data && typeof data === 'object' ? data : {};
  for (const key of ['data', 'object', 'payment', 'invoice']) {
    if (payload[key] && typeof payload[key] === 'object') { payload = { ...payload, ...payload[key] }; break; }
  }
  const orderNsu = cleanText(payload.order_nsu, 80);
  const transactionNsu = cleanText(payload.transaction_nsu || payload.transaction_id, 190);
  const slug = cleanText(payload.invoice_slug || payload.slug, 190);
  const event = cleanText(payload.event || payload.type || payload.status || 'webhook', 80);
  try {
    await store.recordEvent(orderNsu || null, event, {
      event, order_nsu: orderNsu, transaction_nsu: transactionNsu, invoice_slug: slug,
      amount: payload.amount != null ? Number(payload.amount) : null,
      paid_amount: payload.paid_amount != null ? Number(payload.paid_amount) : null,
      installments: payload.installments != null ? Number(payload.installments) : null,
      capture_method: payload.capture_method ? cleanText(payload.capture_method, 60) : null,
    });
    let verified = false;
    // Webhook nao tem assinatura: so marca pago depois do payment_check.
    // Cancelamento/estorno/falha ficam registrados, sem alterar o pedido.
    if (orderNsu && transactionNsu && slug) {
      ({ verified } = await verifyAndMarkPaid(store, cfg, orderNsu, transactionNsu, slug, fetchFn));
    }
    return jsonResponse({ ok: true, verified_paid: verified });
  } catch (e) {
    return jsonResponse({ ok: true, verified_paid: false });
  }
}

export async function handleOrderStatus(req, deps = makeDeps()) {
  const { cfg, store, fetchFn } = deps;
  requireMethod(req, 'POST');
  if (!store) throw new HttpError('Checkout indisponivel no momento.', 503, 'indisponivel');
  checkOrigin(req, cfg);
  const data = await readJsonBody(req, 16384);
  const orderNsu = cleanText(data.order_nsu, 80);
  const transactionNsu = cleanText(data.transaction_nsu, 190);
  const slug = cleanText(data.slug || data.invoice_slug, 190);
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(orderNsu)) throw new HttpError('Pedido invalido.', 400, 'pedido');
  let order = await store.getOrderByNsu(orderNsu);
  if (!order) throw new HttpError('Pedido nao encontrado.', 404, 'nao_encontrado');
  if (order.status !== 'paid' && transactionNsu && slug) {
    const { order: fresh } = await verifyAndMarkPaid(store, cfg, orderNsu, transactionNsu, slug, fetchFn);
    if (fresh) order = fresh;
  }
  return jsonResponse({ ok: true, order: publicOrder(order) });
}

// Wrapper padrao das Pages Functions: recebe o context do Cloudflare
// ({ request, env }) e traduz HttpError em JSON. Testes podem injetar deps.
export function wrap(handler) {
  return async (context, injectedDeps) => {
    const request = context && context.request ? context.request : context;
    const deps = injectedDeps ? makeDeps(injectedDeps) : makeDeps({ env: (context && context.env) || {} });
    try { return await handler(request, deps); }
    catch (e) {
      if (e instanceof HttpError) {
        return jsonResponse({ ok: false, code: e.code, error: e.message }, e.status,
          e.status === 405 ? { Allow: 'POST, GET' } : {});
      }
      console.error('NC Sports checkout: erro interno.');
      return jsonResponse({ ok: false, code: 'interno', error: 'Nao foi possivel concluir agora. Finalize pelo WhatsApp.' }, 500);
    }
  };
}
