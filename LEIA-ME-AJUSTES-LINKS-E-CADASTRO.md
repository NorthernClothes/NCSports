# Ajustes: links compartilháveis e cadastro de camisas

## Como instalar

Suba o conteúdo deste ZIP no GitHub `NorthernClothes/NCSports`, branch `main`,
em **Add file → Upload files**, substituindo os arquivos atuais.
Não apague `fotos/`, `catalogo_nc_sports.json` nem `favicon.jpg`.
O Cloudflare publica sozinho. Não precisa criar banco novo nem mudar variáveis:
a tabela das camisas cadastradas é criada automaticamente no D1 existente.

## Links que podem ser enviados ao cliente

- Início: `https://ncsportsmg.com/#inicio`
- Categorias: `https://ncsportsmg.com/#categorias`
- Valores: `https://ncsportsmg.com/#valores`
- Medidas / guia de tamanhos: `https://ncsportsmg.com/#medidas`
  (também aceita `#guia-de-tamanhos` e aba, ex. `#medidas/feminina`)
- Envio / prazo de entrega: `https://ncsportsmg.com/#envio`
  (também aceita `#prazo-de-entrega`)
- Quem somos: `https://ncsportsmg.com/#quem-somos`
- Pronta entrega: `https://ncsportsmg.com/#pronta-entrega`
- Categorias: `#todas`, `#selecoes`, `#premier-league`, `#la-liga`,
  `#primeira-liga`, `#ligue-1`, `#serie-a`, `#bundesliga`,
  `#clubes-brasileiros`, `#retro`, `#outros-clubes`,
  `#agasalhos-e-treino`, `#nba-nfl-mlb-nhl`
- Categoria + tipo + time também funciona, ex.:
  `https://ncsportsmg.com/#clubes-brasileiros/feminina/cruzeiro`

Clicar no menu, nos cards Guia de tamanhos/Prazo de entrega e nos chips muda a
URL na hora. Na loja há o botão **Copiar link** da categoria atual.
Links antigos (`#cats`, `#loja`, `#sobre`, `#p-<id>`) continuam funcionando.

## Cadastrar camisa fora do catálogo do fornecedor

1. Abra `https://ncsportsmg.com/admin` e entre com a senha do painel.
2. Na seção **Camisas cadastradas por você**, escolha a foto e preencha nome,
   time/marca, categoria, tipo/versão, preço no cartão, tamanhos e descrição.
3. Marque **Pronta-entrega**, **Sob encomenda** ou os dois, e deixe
   **Ativa no site** marcado.
4. Clique em **Cadastrar camisa**. Ela aparece na grade, na busca, nos
   contadores, no detalhe, na sacola, no WhatsApp e no pagamento online.
5. Para mudar, clique em **Editar** na lista. Editar sem escolher foto nova
   mantém a foto atual. Também dá para desativar/ativar e excluir.

Atualizar o JSON do fornecedor pelo seu app continua igual: as camisas
cadastradas no painel ficam guardadas no banco e não somem na troca do JSON.

## Limites

- Foto: reduzida no aparelho para no máximo 1000px e cerca de 450 KB
  (JPG/PNG/WebP; o servidor recusa foto maior ou inválida).
- As fotos ficam no D1 existente. Para dezenas de camisas cadastradas está
  ótimo; se um dia forem centenas, vale migrar as fotos para armazenamento
  de arquivos (R2).
- Preço, tamanhos e pronta-entrega/encomenda da camisa cadastrada são
  conferidos no servidor pelo banco na hora do pagamento.
