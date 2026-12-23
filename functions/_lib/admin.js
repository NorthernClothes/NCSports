// Painel de pedidos NC Sports (Cloudflare Pages Function em /admin).
// Senha somente em segredo do Pages: ADMIN_PASSWORD_HASH (scrypt
// "saltHex:hashHex") ou ADMIN_PASSWORD. Sessao: cookie assinado HMAC com
// ADMIN_SESSION_SECRET. Formularios protegidos por token CSRF.
import { configFromEnv, cleanText, moneyBrl, ipHash, formatDocument } from './checkout.js';
import { createStore } from './store.js';
import { b64urlToText, hmacB64url, randomHex, safeEqual, scryptHex, textToB64url } from './crypto.js';

const COOKIE = 'nc_admin';
const SESSION_MS = 12 * 3600 * 1000;

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function passwordOk(cfg, password) {
  if (!password) return false;
  if (cfg.adminPasswordHash) {
    const [saltHex, hashHex] = cfg.adminPasswordHash.split(':');
    if (!saltHex || !hashHex) return false;
    try { return safeEqual(await scryptHex(password, saltHex), hashHex); }
    catch (e) { return false; }
  }
  if (cfg.adminPassword) return safeEqual(cfg.adminPassword, password);
  return false;
}

export async function makeSession(cfg) {
  const payload = textToB64url(JSON.stringify({ exp: Date.now() + SESSION_MS, sid: randomHex(16) }));
  return payload + '.' + await hmacB64url(cfg.adminSessionSecret, payload);
}

export async function readSession(cfg, req) {
  if (!cfg.adminSessionSecret) return null;
  const cookie = req.headers.get('cookie') || '';
  const match = cookie.split(';').map((s) => s.trim()).find((s) => s.startsWith(COOKIE + '='));
  if (!match) return null;
  const value = decodeURIComponent(match.slice(COOKIE.length + 1));
  const [payload, sig] = value.split('.');
  if (!payload || !sig || !safeEqual(await hmacB64url(cfg.adminSessionSecret, payload), sig)) return null;
  try {
    const data = JSON.parse(b64urlToText(payload));
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch (e) { return null; }
}

export const csrfToken = (cfg, session) => hmacB64url(cfg.adminSessionSecret, 'csrf:' + session.sid);
export async function csrfOk(cfg, session, token) { return !!token && safeEqual(await csrfToken(cfg, session), token); }

function sessionCookie(value, clear = false) {
  return [
    `${COOKIE}=${clear ? '' : encodeURIComponent(value)}`,
    'Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax',
    clear ? 'Max-Age=0' : `Max-Age=${Math.floor(SESSION_MS / 1000)}`,
  ].join('; ');
}

const STATUS_LABEL = {
  awaiting_payment: 'Aguardando pagamento', paid: 'Pago',
  payment_failed: 'Pagamento falhou', canceled: 'Cancelado', refunded: 'Reembolsado',
};
const OP_LABEL = {
  novo: 'Novo', confirmar_disponibilidade: 'Confirmar disponibilidade',
  pedido_fornecedor: 'Pedido ao fornecedor', separando: 'Separando',
  enviado: 'Enviado', entregue: 'Entregue', troca: 'Troca combinada',
  reembolso_pendente: 'Reembolso pendente', reembolsado: 'Reembolsado', cancelado: 'Cancelado',
};
const OP_ALLOWED = Object.keys(OP_LABEL);

function page(body) {
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Pedidos — NC Sports</title>
<style>
body{font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;background:#0a0a0a;color:#f3f1ed;margin:0;padding:24px}
a{color:#e8832f}.wrap{max-width:1100px;margin:auto}.card{background:#151515;border:1px solid #2b2b2b;border-radius:14px;padding:20px;margin:16px 0}
input,select,button{font:inherit;border-radius:8px;padding:11px 13px}input,select{background:#0d0d0d;color:#f3f1ed;border:1px solid #3a3a3a}
button{background:#e8832f;color:#111;border:0;font-weight:800;cursor:pointer}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:10px;border-bottom:1px solid #2b2b2b;vertical-align:top}
.mut{color:#9b9b9b}.badge{display:inline-block;padding:3px 8px;border-radius:99px;background:#2b2b2b}.paid{background:#173d22}.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
@media(max-width:760px){body{padding:14px}th:nth-child(3),td:nth-child(3){display:none}}
</style></head><body><main class="wrap">
<h1>Pedidos NC Sports</h1>
${body}
</main></body></html>`;
}

function htmlResponse(html, status = 200, extraHeaders = {}) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}
const redirectAdmin = (cookie) => new Response(null, {
  status: 302,
  headers: { Location: '/admin', 'Cache-Control': 'no-store', ...(cookie ? { 'Set-Cookie': cookie } : {}) },
});

async function readForm(req) {
  const raw = await req.text();
  return Object.fromEntries(new URLSearchParams(raw));
}

export async function handleAdmin(req, deps = {}) {
  const cfg = deps.cfg || configFromEnv(deps.env || {});
  const store = deps.store !== undefined ? deps.store : createStore(deps.env || {});
  const url = new URL(req.url);
  let message = '';

  if (!cfg.adminSessionSecret || (!cfg.adminPassword && !cfg.adminPasswordHash)) {
    return htmlResponse(page('<p class="card">Painel ainda nao configurado. Defina ADMIN_PASSWORD_HASH e ADMIN_SESSION_SECRET nos segredos do Cloudflare Pages.</p>'), 503);
  }

  if (url.searchParams.get('sair') === '1') {
    return redirectAdmin(sessionCookie('', true));
  }

  let session = await readSession(cfg, req);

  if (req.method === 'POST') {
    const form = await readForm(req);
    if (form.acao === 'login') {
      let allowed = true;
      if (store) { try { allowed = await store.rateLimit(await ipHash(req, 'admin:'), 10, 600); } catch (e) { allowed = true; } }
      if (!allowed) {
        message = 'Muitas tentativas. Aguarde alguns minutos.';
      } else if (await passwordOk(cfg, String(form.senha || ''))) {
        return redirectAdmin(sessionCookie(await makeSession(cfg)));
      } else {
        message = 'Senha incorreta.';
      }
    } else if (form.acao === 'status' && session && store) {
      if (!(await csrfOk(cfg, session, form.csrf))) {
        return htmlResponse(page('<p class="card">Sessao expirada. Volte e tente de novo.</p>'), 403);
      }
      const orderNsu = cleanText(form.order_nsu, 80);
      const op = cleanText(form.operational_status, 40);
      if (OP_ALLOWED.includes(op)) {
        await store.updateOrder(orderNsu, { operational_status: op });
        message = 'Status atualizado.';
      }
    }
  }

  session = session || await readSession(cfg, req);
  if (!session) {
    return htmlResponse(page(`
      ${message ? `<p class="card">${esc(message)}</p>` : ''}
      <form class="card" method="post" action="/admin">
        <input type="hidden" name="acao" value="login">
        <p><label>Senha do painel<br><input type="password" name="senha" autocomplete="current-password" required></label></p>
        <p><button type="submit">Entrar</button></p>
        <p class="mut">A senha fica somente nos segredos do Cloudflare Pages.</p>
      </form>`));
  }

  let orders = [];
  let selected = null;
  if (store) {
    try {
      const filter = cleanText(url.searchParams.get('filtro'), 40);
      orders = await store.listOrders(filter);
      const selectedNsu = cleanText(url.searchParams.get('pedido'), 80);
      if (selectedNsu) selected = await store.getOrderByNsu(selectedNsu);
    } catch (e) {
      message = 'Banco de dados indisponivel ou nao configurado.';
    }
  } else {
    message = 'Banco de dados nao configurado (binding DB do D1).';
  }

  const csrf = await csrfToken(cfg, session);
  let detail = '';
  if (selected) {
    const items = Array.isArray(selected.items_json) ? selected.items_json : JSON.parse(selected.items_json || '[]');
    detail = `<section class="card">
      <h2>${esc(selected.order_nsu)}</h2>
      <p><span class="badge ${selected.status === 'paid' ? 'paid' : ''}">${esc(STATUS_LABEL[selected.status] || selected.status)}</span>
      <strong>${esc(moneyBrl(selected.total_cents))}</strong>
      ${selected.paid_amount_cents != null ? ' · pago ' + esc(moneyBrl(selected.paid_amount_cents)) : ''}</p>
      <p>${esc(selected.customer_name)}<br>CPF/CNPJ: ${esc(formatDocument(selected.customer_document || ''))}<br>${esc(selected.customer_email)}<br>WhatsApp: ${esc(selected.customer_phone)}</p>
      <p>${esc(selected.street)}, ${esc(selected.number)}${selected.complement ? ' - ' + esc(selected.complement) : ''}<br>
      ${esc(selected.neighborhood)} — ${esc(selected.city)}/${esc(selected.state)} — CEP ${esc(selected.cep)}</p>
      <ul>${items.map((item) => `<li>${esc(item.quantity)}x ${esc(item.name)} — Tam. ${esc(item.size)} — ${item.shipping === 'nac' ? 'Pronta entrega' : 'Encomenda'}${item.personalization && item.personalization.enabled ? ' — Personalizacao ' + esc(item.personalization.name) + ' nº ' + esc(item.personalization.number) : ''}</li>`).join('')}</ul>
      <form method="post" action="/admin" class="row">
        <input type="hidden" name="acao" value="status">
        <input type="hidden" name="csrf" value="${esc(csrf)}">
        <input type="hidden" name="order_nsu" value="${esc(selected.order_nsu)}">
        <label>Status operacional
          <select name="operational_status">
          ${OP_ALLOWED.map((op) => `<option value="${esc(op)}" ${selected.operational_status === op ? 'selected' : ''}>${esc(OP_LABEL[op])}</option>`).join('')}
          </select>
        </label>
        <button type="submit">Salvar</button>
      </form>
      <p class="mut">Estorno continua sendo feito no app da InfinitePay. Depois, marque aqui como reembolsado.</p>
    </section>`;
  }

  const rows = orders.map((order) => `<tr>
        <td><a href="/admin?pedido=${encodeURIComponent(order.order_nsu)}">${esc(order.order_nsu)}</a></td>
        <td>${esc(order.customer_name)}<br><span class="mut">${esc(order.customer_phone)}</span></td>
        <td>${esc(order.created_at instanceof Date ? order.created_at.toISOString() : order.created_at)}</td>
        <td>${esc(moneyBrl(order.total_cents))}</td>
        <td><span class="badge ${order.status === 'paid' ? 'paid' : ''}">${esc(STATUS_LABEL[order.status] || order.status)}</span></td>
        <td>${esc(OP_LABEL[order.operational_status] || order.operational_status)}</td>
      </tr>`).join('');

  return htmlResponse(page(`
    ${message ? `<p class="card">${esc(message)}</p>` : ''}
    <p class="row"><a href="/admin">Todos</a><a href="/admin?filtro=paid">Pagos</a><a href="/admin?filtro=awaiting_payment">Aguardando pagamento</a><a href="/admin?sair=1">Sair</a></p>
    ${detail}
    <section class="card">
      ${orders.length ? `<table><thead><tr><th>Pedido</th><th>Cliente</th><th>Data</th><th>Total</th><th>Pagamento</th><th>Operacao</th></tr></thead><tbody>${rows}</tbody></table>` : '<p>Nenhum pedido encontrado.</p>'}
    </section>`));
}

// Entrada da Pages Function /admin (testes podem injetar deps).
export function wrapAdmin(injectedDeps) {
  return async (context) => {
    const request = context && context.request ? context.request : context;
    const deps = injectedDeps || { env: (context && context.env) || {} };
    try { return await handleAdmin(request, deps); }
    catch (e) {
      console.error('NC Sports admin: erro interno.');
      return htmlResponse(page('<p class="card">Erro interno. Tente de novo.</p>'), 500);
    }
  };
}
