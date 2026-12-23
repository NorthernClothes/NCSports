// Pronta entrega do catalogo do fornecedor, gerenciada pelo painel /admin.
//
// Fonte unica da verdade: lista base (PRECOS.pronta_entrega_ids, as 20
// camisas de hoje) + ajustes salvos no D1 (nc_pronta_entrega). A vitrine
// (index.html via /api/pronta-entrega) e o pagamento (checkout) leem daqui,
// entao marcar/desmarcar no painel vale para os dois de uma vez, sem editar
// HTML e sem duplicar a camisa: e o mesmo produto do catalogo, mesmo id,
// mesmo link e preco pela regra de sempre. Atualizar o JSON do fornecedor
// nao apaga a marcacao (fica no D1); se o id sumir do JSON, a marcacao fica
// dormente e volta se o id voltar.
import { PRECOS, productRule } from './regras.js';
import { MANUAL_ID_BASE, MAX_PHOTOS, parsePriceCents } from './produtos.js';

export const BASE_PRONTA_IDS = (PRECOS.pronta_entrega_ids || []).map(Number).filter((id) => id > 0);
const BASE_SET = new Set(BASE_PRONTA_IDS);

export const isBasePronta = (id) => BASE_SET.has(Number(id));

// Fotos proprias de uma linha de ajuste (array de data URLs, ate 4).
export function prontaPhotos(row) {
  if (!row) return [];
  try {
    const parsed = JSON.parse(row.photos_json || '[]');
    if (Array.isArray(parsed)) {
      return parsed.filter((p) => typeof p === 'string' && p.trim()).slice(0, MAX_PHOTOS);
    }
  } catch (e) { /* sem fotos proprias */ }
  return [];
}

// Preco proprio opcional (centavos) de uma linha de ajuste. So vale
// enquanto a camisa estiver marcada em pronta entrega: desmarcar volta
// ao preco da tabela (inclusive na encomenda) e remarcar restaura o
// preco proprio, igual as fotos proprias. Faixa sa: R$ 10 a R$ 2.000.
export const OWN_PRICE_MIN_CENTS = 1000;
export const OWN_PRICE_MAX_CENTS = 200000;

export function prontaOwnPrice(row) {
  const cents = row && row.price_cents != null ? Number(row.price_cents) : null;
  return Number.isInteger(cents) && cents >= OWN_PRICE_MIN_CENTS && cents <= OWN_PRICE_MAX_CENTS
    ? cents : null;
}

// Le o campo "Preco proprio (R$)" do painel. Aceita 179,90 / 179.90 /
// 1.179,90. Retorna { cents } ou { error } com mensagem clara.
export function parseOwnPrice(value) {
  const cents = parsePriceCents(value);
  if (cents == null) {
    return { error: 'Preco invalido. Digite so o valor, ex.: 179,90.' };
  }
  if (cents < OWN_PRICE_MIN_CENTS || cents > OWN_PRICE_MAX_CENTS) {
    return { error: 'Preco fora da faixa: use um valor entre R$ 10,00 e R$ 2.000,00.' };
  }
  return { cents };
}

// Ids finais de pronta entrega: base + ajustes do painel.
export function finalProntaIds(overrides = []) {
  const ids = new Set(BASE_PRONTA_IDS);
  for (const row of overrides || []) {
    const id = Number(row && row.product_id);
    if (!Number.isInteger(id) || id <= 0 || id > MANUAL_ID_BASE) continue;
    if (Number(row.marcada)) ids.add(id);
    else ids.delete(id);
  }
  return ids;
}

// Le os ajustes do D1. Sem banco (ou erro), vale so a lista base — o site
// nunca fica sem pronta entrega por causa disso.
export async function loadProntaState(store) {
  let overrides = [];
  if (store) {
    try { overrides = await store.listProntaOverrides(); } catch (e) { overrides = []; }
  }
  const ids = finalProntaIds(overrides);
  const byId = new Map();
  for (const row of overrides || []) {
    const id = Number(row && row.product_id);
    if (Number.isInteger(id) && id > 0) byId.set(id, row);
  }
  return { ids, overrides, byId };
}

// Resposta publica de /api/pronta-entrega: so ids, URLs de foto propria
// e precos proprios (centavos) das camisas marcadas que tem um.
export function publicProntaEntrega(state) {
  const ids = [...state.ids].sort((a, b) => a - b);
  const photos = {};
  const prices = {};
  for (const id of ids) {
    const row = state.byId.get(id);
    const own = prontaOwnPrice(row);
    if (own != null) prices[String(id)] = own;
    const count = prontaPhotos(row).length;
    if (!count) continue;
    const base = '/api/pronta-foto?id=' + id + '&v=' + encodeURIComponent(row.updated_at || '');
    photos[String(id)] = Array.from({ length: count }, (_, i) => (i === 0 ? base : base + '&n=' + (i + 1)));
  }
  return { ok: true, ids, photos, prices };
}

// ---- Busca no catalogo do fornecedor (painel) ----
const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Primeira foto do fornecedor para miniatura no painel.
export function catalogThumb(row) {
  if (!row) return '';
  const urls = [];
  const push = (v) => {
    if (typeof v === 'string' && /^https?:\/\//i.test(v)) urls.push(v);
    else if (Array.isArray(v)) v.forEach(push);
  };
  push(row.todas_fotos);
  const fotos = row.fotos && typeof row.fotos === 'object' ? row.fotos : {};
  push(fotos.frente); push(fotos.front); push(fotos.todas); push(fotos.costa);
  push(row.frente); push(row.img); push(row.imagem); push(row.image); push(row.foto);
  return urls[0] || '';
}

// Busca por nome/time ou id. Retorna { total, results } com results
// limitado (padrao 30) para a tela do celular nao travar. Produtos que o
// site nao exibe (productRule null) ficam de fora.
export function searchCatalog(catalog, query, limit = 30) {
  const q = norm(query).trim();
  if (!q || !catalog) return { total: 0, results: [] };
  const tokens = q.split(/\s+/).filter(Boolean);
  const exactId = /^\d+$/.test(q) ? parseInt(q, 10) : null;
  const matches = [];
  for (const [id, row] of catalog.entries()) {
    const rule = productRule(row);
    if (!rule) continue;
    const hay = norm(rule.name + ' ' + rule.raw_name + ' ' + (row.categoria || row.category || '') + ' ' + id);
    const hit = (exactId !== null && id === exactId) || tokens.every((t) => hay.includes(t));
    if (!hit) continue;
    matches.push({
      id,
      name: rule.name,
      category: rule.category,
      version: rule.version,
      consult: rule.consult,
      price_cents: rule.price_cents,
      thumb: catalogThumb(row),
      exact: exactId !== null && id === exactId,
    });
  }
  matches.sort((a, b) => (b.exact ? 1 : 0) - (a.exact ? 1 : 0) || b.id - a.id);
  return { total: matches.length, results: matches.slice(0, limit) };
}

// Linha da lista atual do painel: junta catalogo + ajuste. catalogRow null
// = id nao esta no catalogo atual (marcacao dormente).
export function prontaListItem(id, catalogRow, overrideRow) {
  const rule = catalogRow ? productRule(catalogRow) : null;
  return {
    id,
    name: rule ? rule.name : '',
    category: rule ? rule.category : '',
    version: rule ? rule.version : '',
    consult: rule ? rule.consult : false,
    thumb: catalogRow ? catalogThumb(catalogRow) : '',
    in_catalog: !!catalogRow,
    own_photos: prontaPhotos(overrideRow).length,
    price_cents: rule ? rule.price_cents : null,
    own_price_cents: prontaOwnPrice(overrideRow),
    base: isBasePronta(id),
  };
}
