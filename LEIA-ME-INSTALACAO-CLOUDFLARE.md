# NC Sports — instalação do checkout no Cloudflare Pages

Este pacote adiciona pagamento pelo site com a **InfinitePay Checkout Integrado**:

- Pix com **5% de desconto**;
- cartão em **até 3x sem juros** (a loja assume a taxa);
- de **4x a 12x**, o acréscimo da operadora aparece para o comprador antes de confirmar;
- desconto progressivo de **4% (3 camisas), 7% (4) e 10% (5 ou mais)** sobre as camisas;
- compra direta em todo o catálogo com preço fechado, inclusive encomenda;
- produtos “a consultar”/faixa de preço continuam pelo WhatsApp;
- se o modelo/tamanho não estiver disponível depois do pagamento, troca ou **reembolso integral**.

> **Nada está publicado só por receber este ZIP.** O checkout nasce **desligado** e só deve ser ligado depois do teste de R$ 1.

A hospedagem real do site é **Cloudflare Pages** (projeto `ncsports`, endereço `ncsports.pages.dev`, domínio `ncsportsmg.com`). A Hostinger guarda só o domínio. Não use os pacotes antigos de PHP/Hostinger nem de Vercel.

## Tabela aplicada

Preços no cartão, centralizados em `precos.json`:

| Item | Cartão | Pix (-5%) |
|---|---:|---:|
| Torcedor / Feminina | R$ 159,90 | R$ 151,91 |
| Jogador | R$ 189,90 | R$ 180,41 |
| Retrô | R$ 219,90 | R$ 208,91 |
| Infantil | R$ 179,90 | R$ 170,91 |
| NBA | R$ 239,90 | R$ 227,91 |
| NFL / MLB | R$ 269,90 | R$ 256,41 |
| NHL | R$ 379,90 | R$ 360,91 |
| Torcedor manga longa | R$ 189,90 | R$ 180,41 |
| Jogador manga longa | R$ 219,90 | R$ 208,91 |
| Retrô manga longa | R$ 249,90 | R$ 237,41 |
| Personalização nome/número | R$ 29,90 | R$ 28,41 |
| Patch (somente tabela; sem seletor no site) | R$ 9,90 | R$ 9,41 |

Prazos exibidos mantidos: pronta entrega **4 a 7 dias úteis** e encomenda **20 a 30 dias úteis**.

## Arquivos do pacote

- `index.html` — site atualizado, com formulário de checkout na sacola.
- `precos.json` — fonte dos preços exibidos. Se mudar preço, mude também `functions/_lib/precos.js`.
- `pedido-confirmado.html` — página de retorno depois do pagamento.
- `functions/api/status.js` — informa ao site se o checkout está ligado (`/api/status`).
- `functions/api/criar-pedido.js` — valida itens/preços no servidor, salva o pedido e cria a cobrança (`/api/criar-pedido`).
- `functions/api/webhook.js` — recebe aviso da InfinitePay e confirma no servidor antes de marcar pago (`/api/webhook`).
- `functions/api/pedido-status.js` — consulta segura do status (`/api/pedido-status`).
- `functions/admin.js` — painel de pedidos em **`/admin`**.
- `functions/_lib/` — regras, checkout, banco D1, painel e criptografia (WebCrypto).
- `_headers` — `noindex`/`no-store` para `/admin` e `/api/*`.
- `.gitignore` — evita subir segredo por engano.

Não há `wrangler.toml` de propósito: o banco e as variáveis são configurados no painel do Cloudflare, sem nenhum segredo ou ID no GitHub.

## Passo 0 — confirmar o projeto e o backup

1. No painel do Cloudflare, abra **Workers & Pages** e confirme o projeto **ncsports** (Pages), com o domínio `ncsportsmg.com` e o endereço `ncsports.pages.dev`.
2. No GitHub, a branch de backup **`backup-antes-checkout`** já foi criada a partir da `main`. Não apague essa branch.
3. Se algo der errado, dá para voltar pelo deployment anterior no Cloudflare ou por essa branch (ver “Se der problema” no fim).

## Passo 1 — criar o banco D1 e ligar no projeto

1. No painel do Cloudflare, abra **Workers & Pages** → **D1 SQL Database** (ou **Storage & databases → D1**) → **Create database**.
2. Nome sugerido: `nc-sports-pedidos`. Crie o banco.
3. Volte em **Workers & Pages**, abra o projeto **ncsports** → **Settings** → **Bindings** → **Add** → **D1 database bindings**.
4. Em **Variable name**, escreva exatamente: `DB`
5. Em **D1 database**, selecione o banco `nc-sports-pedidos` e salve (ambiente **Production**; se pedir Preview também, pode repetir com o mesmo banco ou deixar só Production).

Você **não precisa criar tabelas na mão**: na primeira chamada, o código cria `nc_pedidos`, `nc_pedido_eventos` e `nc_rate_limit` automaticamente.

## Passo 2 — ativar o Checkout Integrado na InfinitePay

1. Abra o app/site da InfinitePay na conta da loja.
2. Ative o **Checkout Integrado**.
3. Crie a **API Key** do checkout. Ela aparece uma única vez; copie e guarde em local seguro.
4. Anote sua **InfiniteTag/handle**, sem o `@`.
5. Confira o plano de recebimento e as taxas no app. A tabela foi pensada para recebimento online em 1 dia útil, 3x com taxa assumida pela loja.

**Não mande a API Key nem senhas no chat, no GitHub ou em print.**

## Passo 3 — variáveis e segredos no Cloudflare Pages

No projeto **ncsports** → **Settings** → **Variables and Secrets** → **Add**, ambiente **Production**:

Variáveis comuns (texto):

| Nome | Valor |
|---|---|
| `CHECKOUT_ENABLED` | `false` (no começo) |
| `CHECKOUT_TEST_MODE` | `false` (no começo) |
| `SITE_URL` | `https://ncsportsmg.com` |
| `INFINITEPAY_HANDLE` | sua InfiniteTag, sem `@` |
| `MERCHANT_EMAIL` | e-mail que recebe aviso de pedido pago (opcional, ver e-mail abaixo) |
| `EMAIL_FROM` | remetente verificado no Resend (opcional) |

Segredos (marque **Encrypt** ao adicionar):

| Nome | Valor |
|---|---|
| `INFINITEPAY_API_KEY` | chave criada na InfinitePay |
| `ADMIN_PASSWORD_HASH` | hash scrypt da senha do painel (abaixo) |
| `ADMIN_SESSION_SECRET` | texto longo e aleatório, só seu |
| `RESEND_API_KEY` | chave do Resend (opcional) |

Alternativa ao hash: `ADMIN_PASSWORD` com a senha direta (também como segredo cifrado). Prefira o hash.

Para gerar o hash da senha do painel num computador com Node:

```bash
node -e "const c=require('crypto');const s=c.randomBytes(16);console.log(s.toString('hex')+':'+c.scryptSync('SUA_SENHA_FORTE',s,64).toString('hex'))"
```

Para gerar o `ADMIN_SESSION_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Opcionais avançadas: `CATALOG_URL` (endereço alternativo do catálogo) e `INFINITEPAY_API_BASE` (não mexer, salvo orientação da InfinitePay).

> Mudou variável/segredo/binding? Faça um **novo deployment** (push no GitHub ou **Deployments → Retry/Redeploy** do deployment atual) para valer.

## Passo 4 — subir os arquivos no GitHub

1. Extraia o ZIP e suba os arquivos para a branch **`main`** do repositório `NorthernClothes/NCSports`, **sem apagar** a pasta `fotos/`, o `catalogo_nc_sports.json` e o `favicon.jpg` que já estão lá.
2. Confira que chegaram: `index.html`, `precos.json`, `pedido-confirmado.html`, `_headers`, `.gitignore` e a pasta `functions/` completa.
3. Não suba nenhum arquivo com senha/chave. Segredo só existe no Cloudflare.
4. O Cloudflare Pages publica automaticamente a partir do GitHub. Acompanhe em **Workers & Pages → ncsports → Deployments** até o deployment de produção ficar verde.
5. Abra o site: ele deve funcionar normalmente, ainda **sem** pagamento online (checkout desligado), vendendo pelo WhatsApp como hoje.

## Passo 5 — teste real de R$ 1

1. Em **Settings → Variables and Secrets** (Production), mude:
   - `CHECKOUT_ENABLED` = `true`
   - `CHECKOUT_TEST_MODE` = `true`
2. Faça um novo deployment (push vazio/retry) para as variáveis valerem.
3. Abra o site, coloque uma camisa qualquer na sacola e preencha o checkout.
4. O botão deve avisar o modo de teste e a cobrança deve ser de **R$ 1,00**.
5. Pague de verdade (Pix ou cartão) e confira:
   - retorno para `pedido-confirmado.html` com status pago;
   - pedido como **Pago** em `https://ncsportsmg.com/admin`;
   - venda aparecendo na InfinitePay;
   - e-mail de pedido pago, se você configurou o Resend.
6. Faça o **estorno** dessa compra de teste no app da InfinitePay.
7. Volte imediatamente às variáveis e mude `CHECKOUT_TEST_MODE` = `false`, com novo deployment.
8. Só depois disso o checkout está liberado para clientes com os preços normais.

Se algo falhar no teste, volte `CHECKOUT_ENABLED` = `false` e faça novo deployment. O site continua vendendo pelo WhatsApp.

## Painel de pedidos

Acesse `https://ncsportsmg.com/admin` e entre com a senha do painel. Lá você vê pedidos pagos e aguardando pagamento, dados de entrega, itens, tamanho e personalização, e pode mudar o status operacional:

`Confirmar disponibilidade → Pedido ao fornecedor / Separando → Enviado → Entregue`

Também há status para troca, reembolso pendente, reembolsado e cancelado.

## E-mail de pedido pago (opcional)

O aviso por e-mail usa o **Resend** e é opcional: sem ele, o pagamento e o painel funcionam do mesmo jeito. Para ativar: crie conta no Resend, verifique um domínio/remetente seu, gere a API Key e preencha `RESEND_API_KEY`, `EMAIL_FROM` e `MERCHANT_EMAIL`. Falha de e-mail nunca desfaz um pagamento.

## Se não tiver a camisa depois do pagamento

1. Chame o cliente no WhatsApp o quanto antes.
2. Ofereça outra camisa/tamanho ou **reembolso integral**.
3. Se for reembolso:
   - **Pix:** use “Devolver este Pix” no comprovante/app.
   - **Cartão:** cancele/estorne a venda no app da InfinitePay. Não mande Pix separado, para o cliente não receber duas vezes.
4. No painel, marque o pedido como **Reembolsado**.
5. Avise o cliente que, no cartão, o crédito pode aparecer na fatura atual ou na próxima, conforme o banco dele.

Lembrete: no cartão, a taxa da venda cancelada pode não voltar para a loja. Ofereça troca primeiro quando fizer sentido, sem atrasar o reembolso se o cliente preferir o dinheiro de volta.

## Se der problema (rollback)

Do mais rápido para o mais completo:

1. **Desligar só o pagamento:** `CHECKOUT_ENABLED` = `false` + novo deployment. O site volta a vender só pelo WhatsApp, sem mexer no resto.
2. **Voltar o site inteiro:** **Workers & Pages → ncsports → Deployments**, abra o menu **...** do deployment anterior que estava bom e escolha **Rollback to this deployment**. Isso não apaga os pedidos do D1.
3. **Restaurar o código:** volte a `main` para a branch `backup-antes-checkout` no GitHub e deixe o Cloudflare publicar de novo.

## Segurança e comportamento do checkout

- O navegador **não define preço**. O servidor relê o catálogo, recalcula categoria/tipo/liga/manga longa/infantil e ignora preço/total adulterados.
- O catálogo de 13 MB não vai dentro da Function: ele é buscado do próprio site, com cache, e tem o GitHub como reserva.
- Produto “a consultar”, tamanho inválido, pronta entrega fora da lista e personalização em pronta entrega são recusados pelo servidor.
- Clique duplo com o mesmo identificador reaproveita o pedido/link, sem duplicar cobrança.
- O webhook da InfinitePay não tem assinatura; por isso o sistema **nunca marca pago só pelo aviso**. Ele confirma com `payment_check`, exigindo sucesso, pago e valor igual ao total cobrado.
- Cancelamento/estorno/falha vindos por webhook ficam registrados, mas **não alteram o pedido automaticamente**. Confira no app e ajuste no painel.
- Há limite simples de tentativas por IP, inclusive no login do painel.
- Segredos não são mostrados em erro, status ou página de retorno. A página de retorno não expõe dados pessoais.

## Limitações conhecidas

- **Estoque por tamanho:** o site sabe quais 19 produtos são pronta entrega, mas não sabe quantos de cada tamanho existem. Por isso o cliente aceita, antes de pagar, a confirmação posterior com troca ou reembolso integral.
- **Patch:** continua só na tabela de valores. Não foi criado seletor de patch porque ele não existia no site.
- **Produtos a consultar:** agasalho/treino/corta-vento, shorts/conjunto e jaquetas em faixa de preço continuam pelo WhatsApp.
- **E-mail:** depende de Resend com remetente verificado; é opcional.
- **Planos gratuitos:** Cloudflare Pages + D1 atendem o volume atual da loja; crescimento grande pode exigir plano pago no futuro.

## Checklist legal/comercial ainda pendente

Antes de divulgar amplamente, complete no site/rodapé, com dados reais da loja:

- [ ] Nome ou razão social do vendedor;
- [ ] CPF ou CNPJ;
- [ ] Endereço físico e/ou eletrônico de contato;
- [ ] Política clara de troca, devolução, reembolso e arrependimento;
- [ ] Regra de personalização e produtos sob encomenda;
- [ ] Prazos finais de pronta entrega e encomenda conferidos.

Esses dados **não foram inventados** neste pacote.
