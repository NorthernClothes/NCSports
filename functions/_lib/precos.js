// Espelho de precos.json para as Cloudflare Pages Functions (sem empacotar o catalogo).
// Se mudar preco, mude nos dois arquivos.
export const PRECOS = {
  "descontos_progressivos": [
    {
      "percentual": 10,
      "quantidade_minima": 5
    },
    {
      "percentual": 7,
      "quantidade_minima": 4
    },
    {
      "percentual": 4,
      "quantidade_minima": 3
    }
  ],
  "moeda": "BRL",
  "nomes_personalizados": {
    "1131864": "Atlético Mineiro - 2025/26 | Edição Especial · All Black",
    "1170642": "Cruzeiro - 2026/27 | Terceira",
    "1171211": "Atlético Mineiro - 2026/27 | Terceira",
    "1173159": "Palmeiras - 2026/27 | Edição Especial · All Green"
  },
  "parcelas_sem_juros": 3,
  "pix_desconto_percentual": 5,
  "precos_centavos": {
    "torcedor": 15990,
    "feminina": 15990,
    "jogador": 18990,
    "retro": 21990,
    "infantil": 17990,
    "nba": 23990,
    "nfl": 26990,
    "mlb": 26990,
    "nhl": 37990,
    "torcedor_manga_longa": 18990,
    "jogador_manga_longa": 21990,
    "retro_manga_longa": 24990,
    "personalizacao": 2990,
    "patch": 990
  },
  "pronta_entrega_ids": [
    1173159,
    1131864,
    1159137,
    1161608,
    1158763,
    1170642,
    1171211,
    1174196,
    1174195,
    1174194,
    1173090,
    1173091,
    1173201,
    1126353,
    1125233,
    1162766,
    1161267,
    1161266,
    1128165,
    1125986
  ],
  "versao": "2026-12-23-3x-sem-juros-final"
};
