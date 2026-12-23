// Camisas cadastradas manualmente pelo painel /admin.
// Ficam no D1 existente, separadas do catalogo JSON do fornecedor.
export const MANUAL_ID_BASE = 900000000;
export const MAX_PHOTO_BYTES = 450 * 1024;
export const MAX_PHOTOS = 4;
export const MAX_TOTAL_PHOTO_BYTES = MAX_PHOTOS * MAX_PHOTO_BYTES;

export const MANUAL_CATEGORIES = {
  pronta: 'Pronta entrega',
  selecoes: 'Seleções',
  premier: 'Premier League',
  laliga: 'La Liga',
  portugal: 'Primeira Liga',
  ligue1: 'Ligue 1',
  seriea: 'Serie A',
  bundesliga: 'Bundesliga',
  clubes: 'Clubes Brasileiros',
  retro: 'Retrô',
  outras: 'Outros Clubes',
  treino: 'Agasalhos e Treino',
  nba: 'NBA / NFL / MLB / NHL',
};

const clean = (value, max) => String(value == null ? '' : value)
  .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export function parsePriceCents(value) {
  let text = String(value == null ? '' : value).trim().replace(/R\$\s*/gi, '').replace(/\s+/g, '');
  if (!text) return null;
  if (text.includes(',')) text = text.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return Number.isSafeInteger(cents) && cents > 0 && cents <= 10000000 ? cents : null;
}

export function parseSizes(value) {
  const raw = Array.isArray(value) ? value : String(value || '').split(',');
  const sizes = [];
  for (const item of raw) {
    const size = clean(item, 12).toUpperCase();
    if (size && !sizes.includes(size)) sizes.push(size);
  }
  return sizes.slice(0, 12);
}

function photoBytes(dataUrl) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(dataUrl || ''));
  if (!match) return null;
  const b64 = match[2];
  if (b64.length % 4 === 1) return null;
  let binary;
  try { binary = atob(b64); } catch (e) { return null; }
  if (!binary.length || binary.length > MAX_PHOTO_BYTES) return null;
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const type = match[1];
  const magicOk = type === 'image/jpeg'
    ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    : type === 'image/png'
      ? bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      : bytes.length > 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
        && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  return magicOk ? { type, bytes } : null;
}

export function validatePhotoDataUrl(dataUrl) {
  return !!photoBytes(dataUrl);
}

export function decodePhotoDataUrl(dataUrl) {
  return photoBytes(dataUrl);
}

// Fotos de uma camisa manual: photos_json (array de data URLs, ate 4; a
// primeira e a capa). Camisas antigas, de 1 foto, so tem photo_data_url.
export function manualPhotos(row) {
  if (!row) return [];
  let photos = [];
  try {
    const parsed = JSON.parse(row.photos_json || '[]');
    if (Array.isArray(parsed)) photos = parsed.filter((p) => typeof p === 'string' && p.trim()).slice(0, MAX_PHOTOS);
  } catch (e) { photos = []; }
  if (!photos.length && row.photo_data_url) photos = [String(row.photo_data_url)];
  return photos;
}

export function manualPhotoCount(row) {
  if (!row) return 0;
  if (row.photos_json !== undefined || row.photo_data_url) return manualPhotos(row).length;
  const count = parseInt(row.photo_count, 10);
  return Number.isFinite(count) ? Math.min(MAX_PHOTOS, Math.max(0, count)) : 1;
}

// Coleta e valida as fotos de um formulario do admin (ate 4; a primeira e
// a capa). Formatos aceitos:
// - painel: foto_dados_1..4 (foto nova no espaco) + remover_foto_1..4;
//   espaco sem foto nova e sem remover mantem a foto atual daquele espaco.
// - lista: fotos_dados (array ou JSON). - legado: foto_dados (troca a capa).
// allowZero: fotos proprias da pronta entrega podem ser zero (volta a foto
// do fornecedor); camisa manual precisa de pelo menos 1.
export function collectPhotos(form = {}, existingPhotos = [], { allowZero = false } = {}) {
  let photos;
  const listInput = form.fotos_dados ?? form.photo_data_urls;
  const hasSlots = [1, 2, 3, 4].some((i) =>
    form['foto_dados_' + i] !== undefined || form['remover_foto_' + i] !== undefined);
  if (String(form.foto_dados_5 || '').trim()) {
    return { error: 'No máximo 4 fotos por camisa.' };
  }
  if (listInput !== undefined && listInput !== null && listInput !== '') {
    let arr = listInput;
    if (typeof arr === 'string') { try { arr = JSON.parse(arr); } catch (e) { arr = [arr]; } }
    if (!Array.isArray(arr)) arr = [arr];
    photos = arr.map((p) => String(p || '').trim()).filter(Boolean);
  } else if (hasSlots) {
    photos = [];
    for (let i = 1; i <= MAX_PHOTOS; i++) {
      const nova = String(form['foto_dados_' + i] || '').trim();
      const remover = form['remover_foto_' + i] === '1' || form['remover_foto_' + i] === true;
      if (nova) photos.push(nova);
      else if (!remover && existingPhotos[i - 1]) photos.push(existingPhotos[i - 1]);
    }
  } else {
    const single = String(form.foto_dados || form.photo_data_url || '').trim();
    photos = single ? [single, ...existingPhotos.slice(1)] : [...existingPhotos];
  }
  if (photos.length > MAX_PHOTOS) return { error: 'No máximo 4 fotos por camisa.' };
  if (!photos.length && !allowZero) {
    return { error: 'A camisa precisa de pelo menos 1 foto. Escolha uma foto para continuar.' };
  }
  let totalPhotoBytes = 0;
  for (let i = 0; i < photos.length; i++) {
    const decoded = photoBytes(photos[i]);
    if (!decoded) {
      return { error: 'A foto ' + (i + 1) + ' precisa ser JPG, PNG ou WebP com no máximo 450 KB depois da compressão.' };
    }
    totalPhotoBytes += decoded.bytes.length;
  }
  if (totalPhotoBytes > MAX_TOTAL_PHOTO_BYTES) {
    return { error: 'As fotos juntas passaram do limite. Reduza as imagens e tente de novo.' };
  }
  return { photos };
}

// Valida o formulario do admin. existing permite editar sem trocar a foto.
export function validateManualProduct(form = {}, existing = null) {
  const name = clean(form.nome || form.name, 180);
  const team = clean(form.time || form.team, 100);
  const category = clean(form.categoria || form.category, 40);
  const versionChoice = clean(form.tipo || form.version, 60);
  const versionCustom = clean(form.tipo_outro || form.version_custom, 60);
  const version = versionChoice === 'Outro' ? versionCustom : (versionCustom || versionChoice);
  const priceCents = parsePriceCents(form.preco ?? form.price);
  const pronta = form.pronta_entrega === '1' || form.pronta_entrega === true || form.pronta === true;
  const encomenda = form.encomenda === '1' || form.encomenda === true;
  const sizes = parseSizes(form.tamanhos || form.sizes || 'P,M,G,GG,2XG');
  const description = clean(form.descricao || form.description, 1200);
  const active = !(form.ativa === '0' || form.ativa === false || form.active === false);

  const existingPhotos = existing ? manualPhotos(existing) : [];
  const collected = collectPhotos(form, existingPhotos);
  const photos = collected.photos || [];

  if (name.length < 3) return { error: 'Informe o nome da camisa.' };
  if (team.length < 2) return { error: 'Informe o time ou marca exibido.' };
  if (!Object.prototype.hasOwnProperty.call(MANUAL_CATEGORIES, category)) return { error: 'Escolha uma categoria válida.' };
  if (!version) return { error: 'Informe o tipo/versão da camisa.' };
  if (!priceCents) return { error: 'Informe um preço válido em reais, por exemplo 159,90.' };
  if (!pronta && !encomenda) return { error: 'Marque pronta-entrega, encomenda ou os dois.' };
  if (!sizes.length) return { error: 'Informe pelo menos um tamanho, separado por vírgula.' };
  if (collected.error) return { error: collected.error };

  return {
    product: {
      name,
      team,
      category,
      version,
      price_cents: priceCents,
      pronta_entrega: category === 'pronta' ? 1 : (pronta ? 1 : 0),
      encomenda: encomenda ? 1 : 0,
      sizes_json: JSON.stringify(sizes),
      description,
      active: active ? 1 : 0,
      photo_data_url: photos[0],
      photos_json: JSON.stringify(photos),
      photo_count: photos.length,
    },
  };
}

export function publicManualProduct(row) {
  const dbId = Number(row.id);
  const updated = String(row.updated_at || '');
  const photoUrl = '/api/produto-foto?id=' + (MANUAL_ID_BASE + dbId) + '&v=' + encodeURIComponent(updated);
  const count = Math.max(1, manualPhotoCount(row));
  const photoUrls = Array.from({ length: count }, (_, i) => (i === 0 ? photoUrl : photoUrl + '&n=' + (i + 1)));
  return {
    id: MANUAL_ID_BASE + dbId,
    manual_id: dbId,
    name: row.name,
    team: row.team,
    category: row.category,
    version: row.version,
    price_cents: Number(row.price_cents),
    pronta_entrega: !!Number(row.pronta_entrega),
    encomenda: !!Number(row.encomenda),
    sizes: parseSizes(JSON.parse(row.sizes_json || '[]')),
    description: row.description || '',
    photo_url: photoUrl,
    photo_urls: photoUrls,
    updated_at: updated,
  };
}

export function manualProductRule(row) {
  if (!row || !Number(row.active)) return null;
  return {
    id: MANUAL_ID_BASE + Number(row.id),
    name: row.name,
    raw_name: row.name,
    category: row.category,
    version: row.version,
    price_cents: Number(row.price_cents),
    sizes: parseSizes(JSON.parse(row.sizes_json || '[]')),
    consult: false,
    pronta_entrega: !!Number(row.pronta_entrega),
    encomenda: !!Number(row.encomenda),
    manual: true,
  };
}
