// Regras de produto/preco do servidor. Replica o index.html e a versao PHP.
// O navegador nunca define preco: tudo e recalculado aqui.
import { PRECOS } from './precos.js';

export { PRECOS };

const ENT = { amp: '&', quot: '"', apos: "'", lt: '', gt: '', nbsp: ' ' };
const dec = (t) => String(t == null ? '' : t)
  .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d))
  .replace(/&(amp|quot|apos|lt|gt|nbsp);/g, (m, n) => ENT[n]);

export function cleanName(t) {
  return dec(dec(t)).replace(/"([^"]*)"/g, '“$1”').replace(/"/g, '”')
    .replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
}

const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const CATS = ['pronta', 'selecoes', 'premier', 'laliga', 'portugal', 'ligue1', 'seriea', 'bundesliga', 'clubes', 'retro', 'outras', 'treino', 'nba'];
export function catKey(v) {
  if (!v) return 'outras';
  if (CATS.includes(v)) return v;
  const n = norm(v);
  if (/brasil|brazil/.test(n)) return 'clubes';
  if (/retro|vintage/.test(n)) return 'retro';
  if (/more club|other club|outros clubes|more team/.test(n)) return 'outras';
  if (/training|suit|tracksuit|jacket|agasalho|treino/.test(n)) return 'treino';
  if (/hockey|nba|nfl|mlb|nhl|basket|baseball|american football/.test(n)) return 'nba';
  if (/national|selec/.test(n)) return 'selecoes';
  if (/premier|england|english/.test(n)) return 'premier';
  if (/la ?liga|spain|spanish/.test(n)) return 'laliga';
  if (/portug|primeira/.test(n)) return 'portugal';
  if (/bundesliga|german/.test(n)) return 'bundesliga';
  if (/ligue|france|french/.test(n)) return 'ligue1';
  if (/serie a|italy|italian/.test(n)) return 'seriea';
  return 'outras';
}

const LGX = [['NBA', /\bnba\b|basket/], ['NFL', /\bnfl\b|american football/], ['MLB', /\bmlb\b|baseball/], ['NHL', /\bnhl\b|hockey/]];
export function leagueOf(t) {
  const f = LGX.find((x) => x[1].test(String(t || '').toLowerCase()));
  return f ? f[0] : '';
}

const SHORTS_RE = /\bshorts\b|\bshort\b(?![\s\u00a0-]*sleeve)/i;
const NOTFB_RE = /\b(casual|beach|swim\w*|board|sweat\w*|fleece|cycling|running|yoga|basketball|baseball|jogger|cargo|denim|pajama\w*|sleep\w*|boxer\w*|underwear|gym|fitness|knee|capri|bermuda|golf|tennis|rugby|hockey)\b/i;
const TOPS_RE = /\b(jersey|shirt|tee|top|polo|vest|tank|suit|set|kit)\b|\+|sleeve/i;
const KIDRE = /\bkids?\b|\bchild(ren)?\b|infantil|toddler|\bbaby\b|\byouth\b/i;
const WOMRE = /\b(women|womens|women's|ladies|lady|female|feminina)\b/i;
const LSRE = /long[\s\u00a0-]*sleeve/i;

const pick = (r, keys) => { for (const k of keys) if (r && r[k] != null && r[k] !== '') return r[k]; return ''; };

// Retorna null para produto que o site nao exibe; consult=true p/ WhatsApp.
export function productRule(row) {
  const P = PRECOS.precos_centavos;
  const name = cleanName(pick(row, ['titulo', 'name', 'nome', 'title', 'product_name', 'produto']));
  if (!name) return null;
  if (/\b(hoodies?|moletons?|moletom)\b/i.test(name)) return null;
  if (/\b(sweatshirts?|sweaters?|sweat)\b/i.test(name) && !/\bpants\b/i.test(name)) return null;

  const rawCat = String(pick(row, ['liga', 'cat', 'categoria', 'category', 'league']) || '');
  let cat = catKey(rawCat);
  const isShorts = SHORTS_RE.test(name);
  const notFootball = NOTFB_RE.test(name);
  if (isShorts && notFootball) return null;

  const kid = KIDRE.test(name);
  const feminine = WOMRE.test(name);
  const american = cat === 'nba' || /\b(nba|nfl|mlb|nhl|basketball|baseball|hockey)\b/i.test(rawCat + ' ' + name);
  if (american && (feminine || kid || isShorts)) return null;
  if (!american && /\bjacket\b/i.test(name)) cat = 'treino';
  const league = cat === 'nba' ? (leagueOf(name) || leagueOf(rawCat)) : '';
  const longSleeve = LSRE.test(name);

  let version = 'Torcedor';
  let price = P.torcedor;
  let sizes = ['P', 'M', 'G', 'GG', '2XG'];
  let range = null;

  if (kid) {
    version = 'Infantil'; price = P.infantil;
    if (/\bbaby\b/i.test(name)) {
      const m = name.match(/\b(\d{1,2}\/\d{1,2})\s*$/);
      sizes = m ? [m[1]] : ['3/6', '6/9', '9/12', '12/18'];
    } else sizes = ['16', '18', '20', '22', '24', '26', '28'];
  } else if (isShorts && !/\bjacket\b/i.test(name)) {
    version = TOPS_RE.test(name) ? 'Conjunto' : 'Shorts'; price = 10000; range = [10000, 25000];
  } else if (/half[\s-]*zip/i.test(name) && !/\bpants\b|\bjacket\b|windbreaker|windbraker|tracksuit|coat/i.test(name)) {
    version = 'Jaqueta'; price = 25000; range = [25000, 30000];
  } else if (/half[\s-]*zip/i.test(name) && !/\bpants\b|tracksuit|windbreaker|\bsweatshirts?\b/i.test(name)) {
    version = 'Jaqueta'; price = 25000; range = [25000, 30000];
  } else if (cat === 'treino') {
    version = 'Corta-Vento'; price = 32000;
  } else if (/windbreaker|jacket|tracksuit|coat|agasalho|\bpants\b|\bsweatshirts?\b/i.test(name)) {
    version = 'Corta-Vento'; price = 32000;
  } else if (cat === 'retro') {
    version = 'Retrô'; price = longSleeve ? P.retro_manga_longa : P.retro;
  } else if (cat === 'nba') {
    version = league || 'NBA';
    price = league === 'NFL' ? P.nfl : league === 'MLB' ? P.mlb : league === 'NHL' ? P.nhl : P.nba;
  } else if (/\bretro\b|vintage/i.test(name)) {
    version = 'Retrô'; price = longSleeve ? P.retro_manga_longa : P.retro;
  } else if (feminine) {
    version = 'Feminina'; price = P.feminina;
  } else if (/player|jogador/i.test(name)) {
    version = 'Jogador'; price = longSleeve ? P.jogador_manga_longa : P.jogador;
  } else {
    version = 'Torcedor'; price = longSleeve ? P.torcedor_manga_longa : P.torcedor;
  }

  const consult = cat === 'treino' || version === 'Corta-Vento' || range !== null;
  const id = Number.isFinite(parseInt(row.id, 10)) ? parseInt(row.id, 10) : 0;
  const custom = (PRECOS.nomes_personalizados || {})[String(id)];
  return {
    id,
    name: custom || name,
    raw_name: name,
    category: cat,
    version,
    price_cents: price,
    sizes,
    consult,
    pronta_entrega: (PRECOS.pronta_entrega_ids || []).map(Number).includes(id),
  };
}

export function progressivePercent(shirtCount) {
  let best = 0; let bestMin = -1;
  for (const rule of PRECOS.descontos_progressivos || []) {
    const min = Number(rule.quantidade_minima) || 0;
    const pct = Number(rule.percentual) || 0;
    if (shirtCount >= min && min > bestMin) { bestMin = min; best = pct; }
  }
  return best;
}

export function calculateTotals(items) {
  let shirtCount = 0; let shirtsSubtotal = 0; let personalization = 0;
  for (const item of items) {
    shirtCount += item.quantity;
    shirtsSubtotal += item.unit_price_cents * item.quantity;
    if (item.personalization && item.personalization.enabled) {
      personalization += PRECOS.precos_centavos.personalizacao * item.quantity;
    }
  }
  const percent = progressivePercent(shirtCount);
  const discount = Math.round(shirtsSubtotal * percent / 100);
  const total = shirtsSubtotal - discount + personalization;
  const pixPercent = Number(PRECOS.pix_desconto_percentual ?? 5);
  const pixTotal = Math.round(total * (100 - pixPercent) / 100);
  return {
    shirt_count: shirtCount,
    shirts_subtotal_cents: shirtsSubtotal,
    progressive_percent: percent,
    progressive_discount_cents: discount,
    personalization_cents: personalization,
    total_cents: total,
    pix_total_cents: pixTotal,
  };
}

// Expande unidades e distribui o desconto progressivo em centavos exatos.
export function providerItems(items, totals) {
  const units = [];
  for (const item of items) {
    for (let i = 0; i < item.quantity; i++) {
      units.push({
        description: `${item.name} — Tam. ${item.size} — ${item.shipping === 'nac' ? 'Pronta entrega' : 'Encomenda'}`.slice(0, 180),
        price: item.unit_price_cents, quantity: 1, _shirt: true,
      });
    }
    if (item.personalization && item.personalization.enabled) {
      for (let i = 0; i < item.quantity; i++) {
        units.push({
          description: `Personalização ${item.personalization.name} nº ${item.personalization.number} — ${item.name}`.slice(0, 180),
          price: PRECOS.precos_centavos.personalizacao, quantity: 1, _shirt: false,
        });
      }
    }
  }
  const discount = totals.progressive_discount_cents;
  const subtotal = totals.shirts_subtotal_cents;
  if (discount > 0 && subtotal > 0) {
    let allocated = 0;
    const remainders = [];
    units.forEach((unit, idx) => {
      if (!unit._shirt) return;
      const exact = discount * unit.price / subtotal;
      const floor = Math.floor(exact);
      unit.price -= floor;
      allocated += floor;
      remainders.push({ idx, rem: exact - floor });
    });
    remainders.sort((a, b) => b.rem - a.rem);
    let left = discount - allocated;
    for (let i = 0; i < left && i < remainders.length; i++) units[remainders[i].idx].price -= 1;
  }
  for (const u of units) delete u._shirt;
  return units;
}
