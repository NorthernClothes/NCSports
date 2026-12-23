// Painel de pedidos NC Sports (Cloudflare Pages Function em /admin).
// Senha somente em segredo do Pages: ADMIN_PASSWORD_HASH (scrypt
// "saltHex:hashHex") ou ADMIN_PASSWORD. Sessao: cookie assinado HMAC com
// ADMIN_SESSION_SECRET. Formularios protegidos por token CSRF.
import { configFromEnv, cleanText, moneyBrl, ipHash, formatDocument, loadCatalog } from './checkout.js';
import { createStore } from './store.js';
import { MANUAL_CATEGORIES, MANUAL_ID_BASE, collectPhotos, manualPhotos, parseSizes, validateManualProduct } from './produtos.js';
import { isBasePronta, loadProntaState, parseOwnPrice, prontaListItem, prontaPhotos, searchCatalog } from './pronta.js';
import { PRECOS, productRule } from './regras.js';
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
.plist{display:grid;gap:10px}.prow{display:flex;gap:12px;align-items:center;border:1px solid #2b2b2b;border-radius:12px;padding:10px;background:#101010}.prow .thumb{width:64px;height:64px;flex:none}.prow .info{flex:1;min-width:0}.prow .acts{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}.searchrow{display:flex;gap:10px}.searchrow input{flex:1}.warn{background:#3a2c17;color:#ffd9a8}.priceform{display:flex;gap:8px;flex-wrap:wrap;align-items:end;margin-top:8px}.priceform label{font-size:13px;color:#9b9b9b}.priceform input{width:130px}.priceform .pix{font-size:13px;color:#9b9b9b;padding-bottom:12px}
@media(max-width:760px){body{padding:14px}th:nth-child(3),td:nth-child(3){display:none}.prow{align-items:flex-start}.prow .acts{flex-direction:column;align-items:stretch}}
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

// Script de fotos dos formularios do painel: previa, selecao multipla nos
// 4 espacos e compressao no aparelho (canvas JPEG, max. 1000px, ~450 KB).
// prefix '' = cadastro manual; 'pronta-' = fotos proprias da pronta entrega.
function photoScript({ formId, prefix, statusId, allowZero = false }) {
  return `<script>
  (function(){
  var FORM_ID=${JSON.stringify(formId)},P=${JSON.stringify(prefix)},STATUS_ID=${JSON.stringify(statusId)},ALLOW_ZERO=${allowZero ? 'true' : 'false'};
  (function(){
    var form=document.getElementById(FORM_ID);
    var status=document.getElementById(STATUS_ID);
    if(!form)return;
    var chosen=[null,null,null,null];
    var inputs=[1,2,3,4].map(function(i){return document.getElementById(P+'foto-arquivo-'+i)});
    function preview(i,file){
      var el=document.getElementById(P+'foto-previa-'+i);
      if(!el)return;
      var img=document.createElement('img');
      img.className='thumb';img.id=P+'foto-previa-'+i;img.alt='Foto '+i+' escolhida';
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
          var rem=document.getElementById(P+'remover-foto-'+(idx+j+1));
          if(rem)rem.checked=false;
          var hid=document.getElementById(P+'foto-dados-'+(idx+j+1));
          if(hid)hid.value='';
        }
        status.textContent=files.length>placed
          ? 'Só cabem 4 fotos por camisa: usei as primeiras '+placed+' a partir da Foto '+(idx+1)+'.'
          : 'Foto(s) escolhida(s). Serão reduzidas automaticamente ao salvar.';
        input.value='';
      });
    });
    [1,2,3,4].forEach(function(i){
      var rem=document.getElementById(P+'remover-foto-'+i);
      if(rem)rem.addEventListener('change',function(){
        if(rem.checked){chosen[i-1]=null;var hid=document.getElementById(P+'foto-dados-'+i);if(hid)hid.value='';}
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
      var removidas=[1,2,3,4].filter(function(i){var r=document.getElementById(P+'remover-foto-'+i);return r&&r.checked}).length;
      var novas=chosen.filter(Boolean).length;
      if(!ALLOW_ZERO&&!atuais&&!novas){
        event.preventDefault();
        status.textContent='Escolha pelo menos 1 foto da camisa (a Foto 1 é a capa).';
        return;
      }
      if(!ALLOW_ZERO&&atuais&&removidas>=atuais&&!novas){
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
          document.getElementById(P+'foto-dados-'+(i+1)).value=await compress(chosen[i]);
        }
        status.textContent='Fotos prontas. Salvando...';
        sending=true;
        form.submit();
      }catch(e){
        status.textContent='Não consegui reduzir uma das fotos. Tente outra imagem.';
      }
    });
  })();
  })();
  </script>`;
}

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
    <p class="mut"><strong>Camisa que já está no site?</strong> Use <a href="#pronta-catalogo">Pronta entrega do catálogo</a> acima — não cadastre de novo aqui, senão ela duplica. O cadastro manual é só para camisa fora do catálogo; ela continua no site mesmo quando você atualizar o JSON pelo seu app.</p>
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
  ${photoScript({ formId: 'produto-manual-form', prefix: '', statusId: 'foto-status' })}`;
}


// Secao "Pronta entrega do catalogo": buscar camisa que ja esta no site e
// marcar/desmarcar pronta entrega + fotos proprias opcionais. Vale para a
// vitrine e para o pagamento de uma vez (fonte unica em _lib/pronta.js).
function prontaSection({ state, catalog, catalogError, busca, search, editingPhotosId, csrf }) {
  const catLabel = (key) => MANUAL_CATEGORIES[key] || key || '';
  const thumbHtml = (item) => {
    const own = item.own_photos > 0;
    const src = own
      ? '/api/pronta-foto?id=' + item.id + '&v=' + encodeURIComponent((state.byId.get(item.id) || {}).updated_at || '')
      : item.thumb;
    return src
      ? `<img class="thumb" src="${esc(src)}" alt="" loading="lazy">`
      : '<div class="thumb vazia" style="display:flex;align-items:center;justify-content:center;color:#777;font-size:12px">Sem foto</div>';
  };
  const metaHtml = (item) => `<span class="mut">Nº ${item.id}${item.category ? ' · ' + esc(catLabel(item.category)) : ''}${item.version ? ' · ' + esc(item.version) : ''}</span>`;
  const badgesHtml = (item) => [
    item.in_catalog ? '' : '<span class="badge warn">Não está no catálogo atual</span>',
    item.consult ? '<span class="badge warn">Valor a consultar</span>' : '',
    item.own_photos ? `<span class="badge paid">${item.own_photos} foto(s) própria(s)</span>` : '',
    item.own_price_cents != null ? `<span class="badge paid">Preço próprio: ${esc(moneyBrl(item.own_price_cents))}</span>` : '',
  ].filter(Boolean).join(' ');

  const currentIds = [...state.ids];
  const current = currentIds.map((id) =>
    prontaListItem(id, catalog ? catalog.get(id) : null, state.byId.get(id)));
  const pixPct = Number(PRECOS.pix_desconto_percentual ?? 5);
  const pixOf = (cents) => Math.round(Number(cents) * (100 - pixPct) / 100);
  const priceFormHtml = (item) => {
    const vigente = item.own_price_cents != null ? item.own_price_cents : item.price_cents;
    const vigenteHtml = vigente != null
      ? `Preço atual: <strong>${esc(moneyBrl(vigente))}</strong> no cartão · ${esc(moneyBrl(pixOf(vigente)))} no Pix${item.own_price_cents != null ? ' (preço próprio)' : ' (preço da tabela)'}`
      : 'Preço atual: — (camisa fora do catálogo atual)';
    return `<div class="mut" style="margin-top:6px">${vigenteHtml}</div>
      <form method="post" action="/admin#pronta-catalogo" class="priceform">
        <input type="hidden" name="acao" value="pronta_preco_salvar">
        <input type="hidden" name="csrf" value="${esc(csrf)}">
        <input type="hidden" name="produto_id" value="${item.id}">
        <input type="hidden" name="busca" value="${esc(busca)}">
        <label>Preço próprio (R$)<br><input name="preco_proprio" inputmode="decimal" autocomplete="off"
          value="${item.own_price_cents != null ? esc(priceInput(item.own_price_cents)) : ''}"
          placeholder="${item.price_cents != null ? esc(priceInput(item.price_cents)) : '179,90'}"
          data-pix-preview="pix-previa-${item.id}"></label>
        <span class="pix" id="pix-previa-${item.id}">${item.own_price_cents != null ? 'No Pix: ' + esc(moneyBrl(pixOf(item.own_price_cents))) : ''}</span>
        <button type="submit">Salvar preço</button>
        ${item.own_price_cents != null ? `<button class="ghost" type="submit" name="limpar" value="1">Voltar ao preço da tabela</button>` : ''}
      </form>`;
  };
  const currentHtml = current.length ? `<div class="plist">${current.map((item) => `
    <div class="prow">
      ${thumbHtml(item)}
      <div class="info"><strong>${esc(item.name || ('Camisa nº ' + item.id))}</strong><br>${metaHtml(item)}<br>${badgesHtml(item)}${priceFormHtml(item)}</div>
      <div class="acts">
        <a href="/admin?pronta_fotos=${item.id}${busca ? '&busca=' + encodeURIComponent(busca) : ''}#pronta-catalogo">Fotos próprias</a>
        <form method="post" action="/admin#pronta-catalogo">
          <input type="hidden" name="acao" value="pronta_tirar">
          <input type="hidden" name="csrf" value="${esc(csrf)}">
          <input type="hidden" name="produto_id" value="${item.id}">
          <input type="hidden" name="busca" value="${esc(busca)}">
          <button class="danger" type="submit">Tirar da pronta entrega</button>
        </form>
      </div>
    </div>`).join('')}
  </div>` : '<p class="mut">Nenhuma camisa em pronta entrega no momento.</p>';

  let editorHtml = '';
  const editingId = Number(editingPhotosId);
  if (Number.isInteger(editingId) && state.ids.has(editingId)) {
    const item = prontaListItem(editingId, catalog ? catalog.get(editingId) : null, state.byId.get(editingId));
    const ownPhotos = prontaPhotos(state.byId.get(editingId));
    const slots = [1, 2, 3, 4].map((i) => {
      const atual = ownPhotos[i - 1];
      return `<div class="foto-slot">
        ${atual
          ? `<img class="thumb" id="pronta-foto-previa-${i}" src="${esc(atual)}" alt="Foto própria ${i} atual">`
          : `<div class="thumb vazia" id="pronta-foto-previa-${i}">Sem foto própria</div>`}
        <label>Foto ${i}${i === 1 ? ' (capa)' : ''}${atual ? ' — escolha outra para trocar' : ''}
          <input id="pronta-foto-arquivo-${i}" type="file" accept="image/*" multiple>
        </label>
        <input type="hidden" name="foto_dados_${i}" id="pronta-foto-dados-${i}" value="">
        ${atual ? `<label class="check"><input type="checkbox" name="remover_foto_${i}" id="pronta-remover-foto-${i}" value="1"> Remover esta foto</label>` : ''}
      </div>`;
    }).join('');
    editorHtml = `
    <h3>Fotos próprias — ${esc(item.name || ('Camisa nº ' + item.id))}</h3>
    <p class="mut">Até 4 fotos suas (frente, costas, detalhes) que substituem as do fornecedor na vitrine e na página da camisa. Sem foto própria, o site usa as fotos do catálogo. Remover todas volta para as fotos do fornecedor — a camisa continua em pronta entrega.</p>
    <form id="pronta-fotos-form" method="post" action="/admin#pronta-catalogo" data-fotos-atuais="${ownPhotos.length}">
      <input type="hidden" name="acao" value="pronta_fotos_salvar">
      <input type="hidden" name="csrf" value="${esc(csrf)}">
      <input type="hidden" name="produto_id" value="${item.id}">
      <input type="hidden" name="busca" value="${esc(busca)}">
      <div class="fotos">${slots}</div>
      <p id="pronta-foto-status" class="mut">Cada foto é reduzida automaticamente antes de enviar (máx. 1000px e cerca de 450 KB por foto). No espaço da Foto 1 você pode selecionar várias de uma vez.</p>
      <p class="row"><button type="submit">Salvar fotos próprias</button><a href="/admin${busca ? '?busca=' + encodeURIComponent(busca) : ''}#pronta-catalogo">Fechar</a></p>
    </form>
    ${photoScript({ formId: 'pronta-fotos-form', prefix: 'pronta-', statusId: 'pronta-foto-status', allowZero: true })}`;
  }

  let searchHtml = '';
  if (busca) {
    if (catalogError) {
      searchHtml = '<p class="mut">Não consegui carregar o catálogo agora para buscar. Tente de novo em instantes.</p>';
    } else if (!search || !search.total) {
      searchHtml = `<p class="mut">Nenhuma camisa encontrada para “${esc(busca)}”. Confira o nome ou busque pelo número da camisa.</p>`;
    } else {
      const rows = search.results.map((r) => {
        const item = { ...r, in_catalog: true, own_photos: prontaPhotos(state.byId.get(r.id)).length, own_price_cents: state.ids.has(r.id) ? (state.byId.get(r.id) || {}).price_cents ?? null : null };
        const marcada = state.ids.has(r.id);
        let action;
        if (r.consult) {
          action = '<span class="mut">Valor a consultar: não entra no pagamento direto.</span>';
        } else if (marcada) {
          action = `<span class="badge paid">Já está em pronta entrega</span>
            <form method="post" action="/admin#pronta-catalogo">
              <input type="hidden" name="acao" value="pronta_tirar">
              <input type="hidden" name="csrf" value="${esc(csrf)}">
              <input type="hidden" name="produto_id" value="${r.id}">
              <input type="hidden" name="busca" value="${esc(busca)}">
              <button class="danger" type="submit">Tirar da pronta entrega</button>
            </form>`;
        } else {
          action = `<form method="post" action="/admin#pronta-catalogo">
              <input type="hidden" name="acao" value="pronta_marcar">
              <input type="hidden" name="csrf" value="${esc(csrf)}">
              <input type="hidden" name="produto_id" value="${r.id}">
              <input type="hidden" name="busca" value="${esc(busca)}">
              <button type="submit">Marcar pronta entrega</button>
            </form>`;
        }
        return `<div class="prow">
          ${thumbHtml(item)}
          <div class="info"><strong>${esc(r.name)}</strong><br>${metaHtml(item)}<br>${badgesHtml(item)}</div>
          <div class="acts">${action}</div>
        </div>`;
      }).join('');
      searchHtml = `<p class="mut">${search.total} camisa(s) encontrada(s)${search.total > search.results.length ? ' — mostrando as primeiras ' + search.results.length + '. Refine a busca para achar a certa.' : '.'}</p>
      <div class="plist">${rows}</div>`;
    }
  }

  return `<section class="card" id="pronta-catalogo">
    <h2>Pronta entrega do catálogo</h2>
    <p class="mut">Camisa que <strong>já está no site</strong> e você tem em estoque: busque aqui e marque pronta entrega. Vale na hora para a vitrine e para o pagamento, sem editar código e sem duplicar a camisa — é o mesmo produto do catálogo. Atualizar o JSON pelo seu app não apaga a marcação.</p>
    <p class="mut"><strong>Preço próprio:</strong> se uma camisa marcada vale um valor fora da tabela, digite em “Preço próprio (R$)” e salve — vale na vitrine e no pagamento, com Pix e parcelamento normais. O preço próprio só vale enquanto a camisa estiver em pronta entrega: se tirar da pronta entrega, ela volta ao preço da tabela (inclusive na encomenda); se marcar de novo, o preço próprio volta junto.</p>
    <form method="get" action="/admin#pronta-catalogo" class="searchrow">
      <input name="busca" value="${esc(busca)}" placeholder="Buscar por nome, time ou número da camisa" autocomplete="off">
      <button type="submit">Buscar</button>
    </form>
    ${searchHtml}
    ${editorHtml}
    <h3>Em pronta entrega agora (${current.length})</h3>
    ${catalogError ? '<p class="mut">Catálogo indisponível agora: nomes e fotos podem não aparecer, mas as marcações continuam valendo.</p>' : ''}
    ${currentHtml}
  </section>
  <script>
  (function(){
    var pct=${pixPct};
    document.querySelectorAll('[data-pix-preview]').forEach(function(input){
      var out=document.getElementById(input.getAttribute('data-pix-preview'));
      if(!out)return;
      input.addEventListener('input',function(){
        var t=input.value.trim().replace(/R\$\s*/gi,'').replace(/\s+/g,'');
        if(t.indexOf(',')>=0)t=t.replace(/\./g,'').replace(',','.');
        var v=Number(t);
        out.textContent=(isFinite(v)&&v>0)
          ? 'No Pix: R$ '+(Math.round(v*(100-pct))/100).toFixed(2).replace('.',',')
          : '';
      });
    });
  })();
  </script>`;
}

export async function handleAdmin(req, deps = {}) {
  const cfg = deps.cfg || configFromEnv(deps.env || {});
  const store = deps.store !== undefined ? deps.store : createStore(deps.env || {});
  const url = new URL(req.url);
  let message = '';
  let buscaPost = '';
  let editingPhotosPost = 0;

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
    } else if (['pronta_marcar', 'pronta_tirar', 'pronta_fotos_salvar', 'pronta_preco_salvar'].includes(form.acao) && session && store) {
      if (!(await csrfOk(cfg, session, form.csrf))) {
        return htmlResponse(page('<p class="card">Sessao expirada. Volte e tente de novo.</p>'), 403);
      }
      buscaPost = cleanText(form.busca, 120);
      const id = parseInt(form.produto_id, 10);
      try {
        if (!Number.isInteger(id) || id <= 0 || id > MANUAL_ID_BASE) {
          message = 'Camisa invalida.';
        } else if (form.acao === 'pronta_tirar') {
          await store.setProntaMarcada(id, false);
          message = 'Camisa tirada da pronta entrega. Ela continua no catalogo como encomenda.';
        } else if (form.acao === 'pronta_preco_salvar') {
          const state = await loadProntaState(store);
          if (!state.ids.has(id)) {
            message = 'Marque a camisa como pronta entrega antes de definir o preco proprio.';
          } else if (form.limpar === '1') {
            await store.setProntaPrice(id, null, isBasePronta(id) ? 1 : 0);
            message = 'Preco proprio removido. A camisa voltou ao preco da tabela.';
          } else if (!String(form.preco_proprio || '').trim()) {
            message = 'Digite o preco proprio (ex.: 179,90) ou use "Voltar ao preco da tabela".';
          } else {
            const parsed = parseOwnPrice(form.preco_proprio);
            if (parsed.error) {
              message = parsed.error;
            } else {
              let catalog = deps.catalog || null;
              if (!catalog) {
                try { catalog = await loadCatalog(cfg, deps.fetchFn || fetch); } catch (e) { catalog = null; }
              }
              const row = catalog ? catalog.get(id) : null;
              const rule = row ? productRule(row) : null;
              if (!catalog) message = 'Nao consegui carregar o catalogo agora. Tente de novo em instantes.';
              else if (!rule) message = 'Camisa nao encontrada no catalogo atual.';
              else if (rule.consult) message = 'Camisa com valor a consultar nao entra no pagamento direto.';
              else {
                await store.setProntaPrice(id, parsed.cents, isBasePronta(id) ? 1 : 0);
                message = 'Preco proprio salvo: ' + moneyBrl(parsed.cents) + ' no cartao. Ja vale na vitrine e no pagamento.';
              }
            }
          }
        } else if (form.acao === 'pronta_marcar') {
          let catalog = deps.catalog || null;
          if (!catalog) {
            try { catalog = await loadCatalog(cfg, deps.fetchFn || fetch); } catch (e) { catalog = null; }
          }
          const row = catalog ? catalog.get(id) : null;
          const rule = row ? productRule(row) : null;
          if (!catalog) message = 'Nao consegui carregar o catalogo agora. Tente de novo em instantes.';
          else if (!rule) message = 'Camisa nao encontrada no catalogo atual.';
          else if (rule.consult) message = 'Camisa com valor a consultar nao entra no pagamento direto.';
          else {
            await store.setProntaMarcada(id, true);
            message = 'Camisa marcada como pronta entrega: ja vale na vitrine e no pagamento.';
          }
        } else {
          editingPhotosPost = id;
          const existing = await store.getProntaOverride(id);
          const collected = collectPhotos(form, prontaPhotos(existing), { allowZero: true });
          if (collected.error) message = collected.error;
          else {
            await store.setProntaPhotos(id, collected.photos, isBasePronta(id) ? 1 : 0);
            message = collected.photos.length
              ? 'Fotos proprias salvas. Elas ja aparecem na vitrine e na pagina da camisa.'
              : 'Fotos proprias removidas. O site voltou a usar as fotos do fornecedor.';
          }
        }
      } catch (e) {
        message = 'Nao foi possivel salvar. Tente de novo.';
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
  let prontaState = await loadProntaState(store);
  let catalog = deps.catalog || null;
  let catalogError = false;
  const busca = buscaPost || cleanText(url.searchParams.get('busca'), 120);
  const editingPhotosId = editingPhotosPost || parseInt(url.searchParams.get('pronta_fotos'), 10) || 0;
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
      if (!catalog) {
        try { catalog = await loadCatalog(cfg, deps.fetchFn || fetch); }
        catch (e) { catalogError = true; }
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
    <p class="row"><a href="#pronta-catalogo">Pronta entrega do catálogo</a><a href="#camisas-manuais">Camisas cadastradas por você</a><a href="/admin">Todos os pedidos</a><a href="/admin?filtro=paid">Pagos</a><a href="/admin?filtro=awaiting_payment">Aguardando pagamento</a><a href="/admin?sair=1">Sair</a></p>
    ${detail}
    ${prontaSection({ state: prontaState, catalog, catalogError: catalogError || !catalog, busca, search: busca && catalog ? searchCatalog(catalog, busca) : null, editingPhotosId, csrf })}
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
