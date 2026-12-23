// Painel de pedidos NC Sports (Cloudflare Pages Function em /admin).
// Senha somente em segredo do Pages: ADMIN_PASSWORD_HASH (scrypt
// "saltHex:hashHex") ou ADMIN_PASSWORD. Sessao: cookie assinado HMAC com
// ADMIN_SESSION_SECRET. Formularios protegidos por token CSRF.
import { configFromEnv, cleanText, moneyBrl, ipHash, formatDocument } from './checkout.js';
import { createStore } from './store.js';
import { MANUAL_CATEGORIES, MANUAL_ID_BASE, manualPhotos, parseSizes, validateManualProduct } from './produtos.js';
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
input,select,textarea,button{font:inherit;border-radius:8px;padding:11px 13px}input,select,textarea{background:#0d0d0d;color:#f3f1ed;border:1px solid #3a3a3a;width:100%;box-sizing:border-box}textarea{min-height:84px;resize:vertical}label{display:block}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:14px}.check{display:flex;gap:9px;align-items:center}.check input{width:20px;height:20px;accent-color:#e8832f}.thumb{width:76px;height:76px;object-fit:cover;border-radius:10px;background:#222}.fotos{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px;margin:6px 0 14px}.foto-slot{border:1px solid #2b2b2b;border-radius:12px;padding:12px;background:#101010}.foto-slot .thumb{width:100%;height:130px;margin-bottom:8px}.foto-slot .vazia{display:flex;align-items:center;justify-content:center;color:#777;font-size:13px}.danger{background:#3a1717;color:#ffb4a8;border:1px solid #74302a}.ghost{background:#242424;color:#f3f1ed;border:1px solid #3a3a3a}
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
  // 4 fotos de ate 450 KB viram ~2,4 MB em base64 (+ codificacao do form).
  if (new TextEncoder().encode(raw).length > 4200000) throw new Error('formulario_grande');
  return Object.fromEntries(new URLSearchParams(raw));
}

const priceInput = (cents) => (Number(cents || 0) / 100).toFixed(2).replace('.', ',');
const sizesInput = (row) => {
  if (!row) return 'P,M,G,GG,2XG';
  try { return parseSizes(JSON.parse(row.sizes_json || '[]')).join(','); } catch (e) { return 'P,M,G,GG,2XG'; }
};

function manualSection({ products, editing, csrf }) {
  const thumbSrc = (product, n = 1) => Number(product.active)
    ? '/api/produto-foto?id=' + (MANUAL_ID_BASE + Number(product.id)) + '&v=' + encodeURIComponent(product.updated_at || '') + (n > 1 ? '&n=' + n : '')
    : (manualPhotos(product)[n - 1] || '');
  const row = editing || null;
  const rowPhotos = row ? manualPhotos(row) : [];
  const fotoSlots = [1, 2, 3, 4].map((i) => {
    const atual = rowPhotos[i - 1];
    return `<div class="foto-slot">
      ${atual
        ? `<img class="thumb" id="foto-previa-${i}" src="${esc(thumbSrc(row, i))}" alt="Foto ${i} atual">`
        : `<div class="thumb vazia" id="foto-previa-${i}">Sem foto</div>`}
      <label>Foto ${i}${i === 1 ? ' (capa)' : ''}${atual ? ' — escolha outra para trocar' : ''}
        <input id="foto-arquivo-${i}" type="file" accept="image/*" multiple>
      </label>
      <input type="hidden" name="foto_dados_${i}" id="foto-dados-${i}" value="">
      ${atual ? `<label class="check"><input type="checkbox" name="remover_foto_${i}" id="remover-foto-${i}" value="1"> Remover esta foto</label>` : ''}
    </div>`;
  }).join('');
  const categoryOptions = Object.entries(MANUAL_CATEGORIES).map(([key, label]) =>
    `<option value="${esc(key)}"${row && row.category === key ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const versions = ['Torcedor', 'Jogador', 'Retrô', 'Feminina', 'Infantil', 'Outro'];
  const versionKnown = row && versions.includes(row.version);
  const versionOptions = versions.map((version) =>
    `<option value="${esc(version)}"${row && ((versionKnown && row.version === version) || (!versionKnown && version === 'Outro')) ? ' selected' : ''}>${esc(version)}</option>`).join('');
  const list = products.length ? `<table><thead><tr><th>Foto</th><th>Camisa</th><th>Preço</th><th>Status</th><th>Ações</th></tr></thead><tbody>
    ${products.map((product) => `<tr>
      <td><img class="thumb" src="${esc(thumbSrc(product))}" alt="">${manualPhotos(product).length > 1 ? `<br><span class="mut">${manualPhotos(product).length} fotos</span>` : ''}</td>
      <td><strong>${esc(product.name)}</strong><br><span class="mut">${esc(product.team)} · ${esc(MANUAL_CATEGORIES[product.category] || product.category)} · ${esc(product.version)}<br>${Number(product.pronta_entrega) ? 'Pronta entrega' : ''}${Number(product.pronta_entrega) && Number(product.encomenda) ? ' + ' : ''}${Number(product.encomenda) ? 'Encomenda' : ''} · Tam. ${esc(sizesInput(product))}</span></td>
      <td>${esc(moneyBrl(product.price_cents))}</td>
      <td><span class="badge ${Number(product.active) ? 'paid' : ''}">${Number(product.active) ? 'Ativa' : 'Inativa'}</span></td>
      <td><div class="row">
        <a href="/admin?produto=${Number(product.id)}#camisas-manuais">Editar</a>
        <form method="post" action="/admin"><input type="hidden" name="acao" value="produto_toggle"><input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="produto_id" value="${Number(product.id)}"><button class="ghost" type="submit">${Number(product.active) ? 'Desativar' : 'Ativar'}</button></form>
        <form method="post" action="/admin" onsubmit="return confirm('Excluir esta camisa cadastrada?')"><input type="hidden" name="acao" value="produto_excluir"><input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="produto_id" value="${Number(product.id)}"><button class="danger" type="submit">Excluir</button></form>
      </div></td>
    </tr>`).join('')}
  </tbody></table>` : '<p class="mut">Nenhuma camisa cadastrada por você ainda.</p>';

  return `<section class="card" id="camisas-manuais">
    <h2>Camisas cadastradas por você</h2>
    <p class="mut">Use para camisa que não está no catálogo do fornecedor. Ela continua no site mesmo quando você atualizar o JSON pelo seu app.</p>
    <h3>${row ? 'Editar camisa' : 'Cadastrar nova camisa'}</h3>
    <form id="produto-manual-form" method="post" action="/admin" data-fotos-atuais="${rowPhotos.length}">
      <input type="hidden" name="acao" value="produto_salvar">
      <input type="hidden" name="csrf" value="${esc(csrf)}">
      <input type="hidden" name="produto_id" value="${row ? Number(row.id) : ''}">
      <p class="mut" style="margin:4px 0 8px">Até 4 fotos por camisa — a Foto 1 é a capa que aparece na grade. No espaço da Foto 1 você pode selecionar várias de uma vez que elas se espalham pelos espaços. ${row ? 'Espaço sem foto nova mantém a foto atual; marque "Remover" para tirar uma foto.' : 'Pelo menos 1 foto é obrigatória.'}</p>
      <div class="fotos">${fotoSlots}</div>
      <div class="grid">
        <label>Nome da camisa<input name="nome" maxlength="180" required value="${esc(row ? row.name : '')}" placeholder="Ex.: Cruzeiro - 2026 | Casa · Azul"></label>
        <label>Time ou marca exibido<input name="time" maxlength="100" required value="${esc(row ? row.team : '')}" placeholder="Ex.: Cruzeiro"></label>
        <label>Categoria<select name="categoria" required>${categoryOptions}</select></label>
        <label>Tipo/versão<select name="tipo" required>${versionOptions}</select></label>
        <label>Outro tipo (se escolheu Outro)<input name="tipo_outro" maxlength="60" value="${esc(row && !versionKnown ? row.version : '')}" placeholder="Ex.: Polo"></label>
        <label>Preço no cartão (R$)<input name="preco" inputmode="decimal" required value="${esc(row ? priceInput(row.price_cents) : '')}" placeholder="159,90"></label>
        <label>Tamanhos disponíveis<input name="tamanhos" required value="${esc(sizesInput(row))}" placeholder="P,M,G,GG,2XG"></label>
        <label>Descrição opcional<textarea name="descricao" maxlength="1200" placeholder="Detalhes que aparecem na página da camisa">${esc(row ? row.description : '')}</textarea></label>
        <div>
          <label class="check"><input type="checkbox" name="pronta_entrega" value="1"${!row || Number(row.pronta_entrega) ? ' checked' : ''}> Pronta-entrega</label>
          <label class="check"><input type="checkbox" name="encomenda" value="1"${row && Number(row.encomenda) ? ' checked' : ''}> Sob encomenda</label>
          <input type="hidden" name="ativa" value="0"><label class="check"><input type="checkbox" name="ativa" value="1"${!row || Number(row.active) ? ' checked' : ''}> Ativa no site</label>
        </div>
      </div>
      <p id="foto-status" class="mut">Cada foto é reduzida automaticamente antes de enviar (máx. 1000px e cerca de 450 KB por foto).</p>
      <p class="row"><button type="submit">${row ? 'Salvar alterações' : 'Cadastrar camisa'}</button>${row ? '<a href="/admin#camisas-manuais">Cancelar edição</a>' : ''}</p>
    </form>
    <h3>Cadastradas</h3>
    ${list}
  </section>
  <script>
  (function(){
    var form=document.getElementById('produto-manual-form');
    var status=document.getElementById('foto-status');
    if(!form)return;
    var chosen=[null,null,null,null];
    var inputs=[1,2,3,4].map(function(i){return document.getElementById('foto-arquivo-'+i)});
    function preview(i,file){
      var el=document.getElementById('foto-previa-'+i);
      if(!el)return;
      var img=document.createElement('img');
      img.className='thumb';img.id='foto-previa-'+i;img.alt='Foto '+i+' escolhida';
      img.src=URL.createObjectURL(file);
      el.replaceWith(img);
    }
    inputs.forEach(function(input,idx){
      if(!input)return;
      input.addEventListener('change',function(){
        var files=Array.prototype.slice.call(input.files||[]);
        if(!files.length)return;
        var placed=0;
        for(var j=0;j<files.length&&idx+j<4;j++){
          chosen[idx+j]=files[j];placed++;
          preview(idx+j+1,files[j]);
          var rem=document.getElementById('remover-foto-'+(idx+j+1));
          if(rem)rem.checked=false;
          var hid=document.getElementById('foto-dados-'+(idx+j+1));
          if(hid)hid.value='';
        }
        status.textContent=files.length>placed
          ? 'Só cabem 4 fotos por camisa: usei as primeiras '+placed+' a partir da Foto '+(idx+1)+'.'
          : 'Foto(s) escolhida(s). Serão reduzidas automaticamente ao salvar.';
        input.value='';
      });
    });
    [1,2,3,4].forEach(function(i){
      var rem=document.getElementById('remover-foto-'+i);
      if(rem)rem.addEventListener('change',function(){
        if(rem.checked){chosen[i-1]=null;var hid=document.getElementById('foto-dados-'+i);if(hid)hid.value='';}
      });
    });
    function loadImage(blob){
      if(window.createImageBitmap)return createImageBitmap(blob);
      return new Promise(function(resolve,reject){
        var img=new Image();var url=URL.createObjectURL(blob);
        img.onload=function(){URL.revokeObjectURL(url);resolve(img)};
        img.onerror=function(){URL.revokeObjectURL(url);reject(new Error('foto'))};
        img.src=url;
      });
    }
    async function compress(blob){
      var img=await loadImage(blob);
      var width=img.width,height=img.height;
      var scale=Math.min(1,1000/Math.max(width,height));
      for(var attempt=0;attempt<8;attempt++){
        var canvas=document.createElement('canvas');
        canvas.width=Math.max(1,Math.round(width*scale));
        canvas.height=Math.max(1,Math.round(height*scale));
        var ctx=canvas.getContext('2d');
        ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(img,0,0,canvas.width,canvas.height);
        var qualities=[0.82,0.72,0.62,0.52];
        for(var i=0;i<qualities.length;i++){
          var data=canvas.toDataURL('image/jpeg',qualities[i]);
          var bytes=Math.floor((data.length-data.indexOf(',')-1)*3/4);
          if(bytes<=430*1024)return data;
        }
        scale*=0.8;
      }
      throw new Error('foto_grande');
    }
    var sending=false;
    form.addEventListener('submit',async function(event){
      if(sending)return;
      var atuais=parseInt(form.getAttribute('data-fotos-atuais')||'0',10);
      var removidas=[1,2,3,4].filter(function(i){var r=document.getElementById('remover-foto-'+i);return r&&r.checked}).length;
      var novas=chosen.filter(Boolean).length;
      if(!atuais&&!novas){
        event.preventDefault();
        status.textContent='Escolha pelo menos 1 foto da camisa (a Foto 1 é a capa).';
        return;
      }
      if(atuais&&removidas>=atuais&&!novas){
        event.preventDefault();
        status.textContent='A camisa precisa de pelo menos 1 foto: desmarque uma remoção ou escolha uma foto nova.';
        return;
      }
      if(!novas)return;
      event.preventDefault();
      status.textContent='Reduzindo as fotos...';
      try{
        for(var i=0;i<4;i++){
          if(!chosen[i])continue;
          document.getElementById('foto-dados-'+(i+1)).value=await compress(chosen[i]);
        }
        status.textContent='Fotos prontas. Salvando...';
        sending=true;
        form.submit();
      }catch(e){
        status.textContent='Não consegui reduzir uma das fotos. Tente outra imagem.';
      }
    });
  })();
  </script>`;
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
    let form;
    try { form = await readForm(req); }
    catch (e) { return htmlResponse(page('<p class="card">Formulario muito grande. Reduza a foto e tente de novo.</p>'), 413); }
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
    } else if (['produto_salvar', 'produto_toggle', 'produto_excluir'].includes(form.acao) && session && store) {
      if (!(await csrfOk(cfg, session, form.csrf))) {
        return htmlResponse(page('<p class="card">Sessao expirada. Volte e tente de novo.</p>'), 403);
      }
      try {
        if (form.acao === 'produto_salvar') {
          const id = parseInt(form.produto_id, 10);
          const existing = Number.isFinite(id) && id > 0 ? await store.getManualProduct(id) : null;
          if (Number.isFinite(id) && id > 0 && !existing) {
            message = 'Camisa cadastrada nao encontrada.';
          } else {
            const result = validateManualProduct(form, existing);
            if (result.error) message = result.error;
            else {
              await store.saveManualProduct(result.product, existing ? existing.id : null);
              message = existing ? 'Camisa atualizada.' : 'Camisa cadastrada.';
            }
          }
        } else if (form.acao === 'produto_toggle') {
          const product = await store.getManualProduct(parseInt(form.produto_id, 10));
          if (product) {
            await store.setManualProductActive(product.id, !Number(product.active));
            message = Number(product.active) ? 'Camisa desativada.' : 'Camisa ativada.';
          }
        } else if (form.acao === 'produto_excluir') {
          message = await store.deleteManualProduct(parseInt(form.produto_id, 10))
            ? 'Camisa excluida.' : 'Camisa cadastrada nao encontrada.';
        }
      } catch (e) {
        message = 'Nao foi possivel salvar a camisa. Tente de novo.';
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
  let manualProducts = [];
  let editingManual = null;
  if (store) {
    try {
      const filter = cleanText(url.searchParams.get('filtro'), 40);
      orders = await store.listOrders(filter);
      const selectedNsu = cleanText(url.searchParams.get('pedido'), 80);
      if (selectedNsu) selected = await store.getOrderByNsu(selectedNsu);
      manualProducts = await store.listManualProducts(false);
      const editingId = parseInt(url.searchParams.get('produto'), 10);
      if (Number.isFinite(editingId) && editingId > 0) {
        editingManual = manualProducts.find((product) => Number(product.id) === editingId) || null;
      }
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
    ${manualSection({ products: manualProducts, editing: editingManual, csrf })}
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
