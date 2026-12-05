# HANDOFF — orium-app (mapa para não precisar ler o código todo)

> Regra permanente: **toda entrega relevante atualiza este arquivo** (seção "Mapa por assunto" + "Registro de entregas").
> Registre o que foi feito, quando, e com qual resultado; o que não foi verificado fica escrito como "não verificado".

## 1. O que é (e o que não é)

- **orium-app** (este repositório, `oriumperfumes/orium-app`) = loja + Admin + CRM da Orium Perfumes. Produção em `oriumperfumes.com`.
- **Não é** o `App-orium` (PWA da loja, banco `swayqdawanmanbyqmeyh`, Worker `app-orium`) **nem** o `orium-os` (outro sistema, Worker `orium-os`).
  Nunca copie identificadores, chaves ou bancos de um para o outro.

## 2. Como está conectado hoje (verificado em 25/11/2026)

| Peça | Onde | Observação |
|---|---|---|
| Código | GitHub `oriumperfumes/orium-app`, branch `main` | Conectado ao Lovable: **nunca reescrever histórico publicado** (sem force push/rebase/amend). |
| Frontend + servidor | Worker Cloudflare `orium-app` (existe também `orium-app-homolog`, parado desde 14/11) | TanStack Start + Nitro (alvo Cloudflare). **Deploy é manual** (conferido no painel em 25/11/2026): todas as versões do Worker vêm de `wrangler deploy` pela CLI (usuário `oriumperfumesrj`); Settings › Builds **não tem repositório Git conectado**, então merge na `main` **não** publica sozinho. Não há `wrangler.jsonc` no repositório: o build (`bun run build`) gera `.output/server/wrangler.json` (nome `oriumperfumes-orium-app`, por isso publicar com `--name orium-app` ou via Workers Builds, que força o nome do Worker) e `.wrangler/deploy/config.json` aponta para ele. Build precisa de `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` no ambiente; segredos do servidor ficam no Worker (usar `--keep-vars`). |
| Domínio | `oriumperfumes.com` | `oriumperfum.lovable.app` ainda aparece no README/código (URL antiga do Lovable). |
| Banco / Auth / Storage | Supabase **OriumProducao**, ref `onazmlxfrstrdefbekle`, `sa-east-1`, Postgres 17 | Login por e-mail e Google. Buckets privados: `negociacao`, `produtos`, `wa-media`. |
| Banco antigo | Supabase **OriumApp**, ref `zvlspnavxpxltolvmlfj` | Cópia congelada em 14/11 (último login 14/11). **Não é usado.** Pausar antes de apagar. |
| `supabase/config.toml` | `project_id = "rfafnlhsddnsfdlvucuh"` | **Desatualizado** (não é nenhum dos dois acima). O certo seria `onazmlxfrstrdefbekle`. |
| Funções de borda | Supabase: `sync-suppliers`, `enrich-fragrances` | Código em `supabase/functions/*` (gerado de `supabase/edge-src/*` por `scripts/build-edge-sync.mjs`). |
| Tarefas agendadas | `pg_cron` no Supabase (7 jobs) | Fornecedores 05h/08h, fichas 03h20/04h20, consulta 07h35, análise de conversas a cada 15 min, `orium-db-guard` (5 min), `orium-housekeeping` (diário). Algumas chamam `https://oriumperfumes.com/api/public/hooks/*`. |
| Ponte do WhatsApp | `bridge/` (Baileys), roda num servidor Oracle Cloud Always Free | Fala com o banco por `wa_bridge_*` + token. Não verificado se está no ar. |
| Widgets Android | `apps/android-widget`, build no GitHub Actions (`android-widget.yml`) | APK na release `android-widgets`. |
| IA | OpenAI, sempre por `src/lib/ai/engine.server.ts` | Nunca chamar outro provedor direto. |

Segredos: nada de `service_role`/tokens no código ou em docs. O servidor usa `SUPABASE_SERVICE_ROLE_KEY` do ambiente; o navegador usa só a chave publicável (`VITE_SUPABASE_*`).

## 3. Quem entra no Admin

- `/admin/*` exige `isStaff` (`src/lib/auth.tsx`, guarda em `src/routes/_authenticated/admin.tsx`): papel `owner` ou `admin` em `user_roles`.
- O papel nasce no login: a função `ensure_profile()` lê `admin_allowlist` pelo e-mail e grava o papel em `user_roles` (senão, `client`).
- Só o **Dono** adiciona/remove admins (Configurações › Equipe, `owner_add_admin`/`owner_remove_admin`). Servidor confere com `is_staff(uid)` e `has_role(uid,'owner')`.
- Nenhuma política de RLS usa e-mail fixo (conferido: 0 de 156).

## 4. Mapa por assunto

### 4.1 Negociação (Admin → Negociação, rota `/admin/negociacao`)

Perfumes da própria Orium, deslacrados, negociados um a um. Vitrine pública em `/negociacao`.

| O quê | Onde |
|---|---|
| Tela do Admin (cartões, filtros, painel do item, menu "⋯") | `src/routes/_authenticated/admin.negociacao.tsx` |
| Funções do servidor (listar, salvar item, foto, vender, **pagamento**) | `src/lib/negotiation.functions.ts` |
| Tipos/rótulos/estado do frasco | `src/lib/negotiation.ts` |
| Tabelas | `negotiation_items` (vitrine, leitura pública só AVAILABLE/NEGOTIATING), `negotiation_interests` (quem demonstrou interesse), **`negotiation_sales`** (venda e pagamento, só equipe) |
| Situações do item | `AVAILABLE` (Disponível), `NEGOTIATING` (Negociando), `SOLD` (Vendido), `HIDDEN` (Oculto) |

**Venda e controle de pagamento** (entregue em 25/11/2026, branch `feat/negociacao-pagamento`):

- Ao escolher **Vendido** (no painel do item **ou** no menu "⋯" do cartão), aparece o cartão **"Venda e pagamento"** (`src/components/orium/admin/negotiation/SaleCard.tsx`):
  para quem (cliente do CRM ou nome livre), por quanto, quanto já pagou (`PayAmount`: Nada ainda · Metade · Tudo ou valor livre; `+50` soma ao já pago), forma de pagamento (Pix/Cartão/Dinheiro), até quando o restante vence e observação.
- Salvar = `saveNegotiationSale` (grava/atualiza `negotiation_sales` **e** põe o item em `SOLD`). Pode ser chamado de novo a cada recebimento: `amount_paid` é o **total acumulado**.
- A conta de pagamento é uma só: `src/lib/negotiation-sale.ts` (`saleSummary`, `salePayload`, `saleToDraft`, `saleStatusText`). Painel, cartão da vitrine e "A receber" usam estas funções — não recalcular em outro lugar.
- Cartão da vitrine mostra "Vendido · Nome" + "R$ valor · Pago / Falta R$ x / Não pagou"; o número "Vendidos" mostra **A receber R$ …** quando há saldo.
- Regras: valor > 0; pago nunca passa do valor (também em constraint do banco); pago por completo zera o vencimento; ficha do CRM manda no nome (nome livre só sem ficha).
- Escolher "Vendido" no menu abre o painel já na venda (não troca a situação sem registrar a venda). Outras situações continuam trocando direto.
- **Não** gera venda em "Vendas da loja", **não** mexe em estoque, preço nem catálogo. Isso é diferente de `sellNegotiationItem` (botão "Vendi uma peça do mostruário" em Vendas da loja, `store-sales/ShowcaseSale.tsx`), que registra faturamento via `store_sale_commit` e também põe o item em `SOLD`, mas **sem** controle de parcelas. Se a mesma peça passar pelos dois caminhos, o faturamento vem só do segundo; o caderno de pagamento é só do primeiro.
- Segurança: `negotiation_sales` fica **fora** de `negotiation_items` de propósito (essa tabela tem leitura pública da vitrine; nome de cliente e valores não podem ficar ao alcance de `anon`). RLS ligado, política só `is_staff`, `anon` sem acesso. Se o item voltar para Disponível, a linha de venda é mantida (histórico) mas só aparece quando o item está `SOLD`.
- Migration: `supabase/migrations/20261125120000_negociacao_vendas.sql` (**já aplicada em produção em 25/11/2026**, tabela vazia). Teste: `supabase/tests/20261125_negotiation_sales.test.sql`.

### 4.2 Pedidos (pagamento por valor)

`PayAmount`, `DateChips`, `resolvePaid`, `draftFrom` em `src/components/orium/admin/orders/controls.tsx` — reaproveitados pela Negociação. Detalhes de fases e pagamento por perfume estão em `AGENTS.md`.

### 4.3 Vendas (Admin → Pedidos › Vendas, rota `/admin/vendas-loja`)

Um só livro de **todas** as vendas: balcão (frascos e decants, por voz ou catálogo), WhatsApp, site, encomendas e Negociação.

| O quê | Onde |
|---|---|
| Tela | `src/routes/_authenticated/admin.vendas-loja.tsx` (nome da aba no menu: "Vendas") |
| Leitura (só lê, nada é copiado) | RPC `sales_ledger(p_from, p_to)` → `src/lib/sales-ledger.functions.ts` |
| Rótulos, filtros, somas (testado) | `src/lib/sales-ledger.ts` + `sales-ledger.test.ts` |
| Migration / teste | `supabase/migrations/20261126120000_vendas_unificadas.sql` · `supabase/tests/20261126_sales_ledger.test.sql` |

- De onde vem cada linha: `catalog_orders` (canal `site`, `whatsapp` ou `manual` = Encomenda), `store_sales` (canal `balcao`; mostruário = `negociacao`), `negotiation_sales` (canal `negociacao`).
- Cada venda continua sendo **gravada no lugar dela**: balcão → `store_sale_commit` (janelas da própria tela); WhatsApp/encomenda → `OrderComposer` (abre na tela, grava em Pedidos); Negociação → `ShowcaseSale` (balcão, com lucro) ou painel da peça (`SaleCard`, com parcelas).
- Não contar duas vezes: pedido cancelado/lixeira e venda de balcão excluída/cancelada ficam fora; pedido `pendente` sem confirmação aparece esmaecido ("A confirmar") e não soma; peça vendida pelos dois caminhos aparece uma vez (vale a do balcão).
- "A receber" = saldo de pedidos + Negociação, de qualquer época. "Peças marcadas como vendidas sem valor" = itens `SOLD` da Negociação sem venda em lugar nenhum; tocar abre `/admin/negociacao?item=<id>&vender=1` (painel já em "Venda e pagamento").
- Tocar numa venda abre o detalhe certo: balcão → `SaleDetailSheet`; pedido → `/admin/pedidos?pedido=<id>`; Negociação → `/admin/negociacao?item=<id>`. Editar/excluir na lista só para balcão (pedidos e Negociação se editam no lugar deles).
- Lucro mostrado só onde há custo (balcão com `cost_complete`, pedido com `cost_total` > 0 = "lucro estimado" igual ao do painel do pedido).

### 4.4 Precificação automática dos lacrados (Admin → Precificação › Preços, cartão "Lacrados: preço automático")

Preço do **frasco lacrado** (`products.retail_price`, que é o preço no Pix) acompanha sozinho o custo do fornecedor. Entregue em 02/12/2026. **Nasce desligado** (`pricing_settings.sealed_pricing_active = false`): desligado, todo preço fica exatamente como era (conferido: 769/769 iguais).

| O quê | Onde |
|---|---|
| A fórmula (única, pura) | SQL `sealed_price_quote(custo, tipo, fixo, acréscimo, estratégico, custo_ref, settings jsonb)` |
| Custo + preço de um produto (sem gravar) | SQL `pricing_compute(product_id)` — usado também pelo TS `calculateProductPricing` (`src/lib/pricing.server.ts`), então tela, Copilot e pedido mostram o mesmo número |
| Gravação | `recompute_product_pricing` (gatilho `supplier_products_pricing` a cada oferta lida), `bulk_reprice_from_cached_costs` (mudou regra), `reprice_all_products` (ligar/desligar: o custo muda) |
| Configuração | colunas novas em `pricing_settings`: `price_tiers` (jsonb `[{max_cost, price}]`), `above_table_markup`, `min_table_cost`, `min_gross_profit`, `min_contribution`, `card_fee_percent`, `pix_fee_percent`, `variable_costs` (jsonb `[{label, amount}]`), `price_step` |
| Estratégicos | `pricing_overrides`: `strategic=true` + `retail_markup` (= acréscimo fixo) + `reference_cost`/`reference_price` |
| Retrato do último cálculo | `product_costs`: `pricing_rule`, `table_price`, `gross_profit`, `contribution`, `pricing_flags` |
| Histórico | `product_price_history` (custo/preço antes e depois, lucro, sobra, regra, origem `auto`/`regra`/`manual`); gatilho `products_price_history` pega mudança feita à mão |
| Painel | `src/components/orium/admin/SealedPricing.tsx` + `src/lib/sealed-pricing.functions.ts` (`getSealedPricing`, `previewSealedPricing`, `saveSealedPricing`, `saveStrategicProduct`, `productPriceHistory`); SQL `sealed_pricing_board()` e `sealed_pricing_preview(jsonb)` |
| Migration | `supabase/migrations/20261202120000_precificacao_lacrados.sql` (**aplicada em produção em 02/12/2026**, desligada) |

Regra (com a chave ligada, só `product_type = 'PERFUME'`):
0. **Lucro bruto mínimo (`min_gross_profit`, R$ 130) vale para TODO preço com a chave ligada** — fixo, estratégico, margem própria e outros tipos também sobem até custo + mínimo (aviso `protegido`). Só a sobra depois das taxas continua apenas sinalizando nos estratégicos e no fixo. (Pedido do dono, 02/12/2026; migration `20261202130000_lucro_minimo_sempre.sql`.)
1. **Custo**: fornecedor com prioridade **Preferido** (MRX, preço no Pix já lido pelo adapter `mrx`) com estoque → menor preço dele. Sem estoque nele → mediana dos outros em estoque (como antes). Rasha e outros "só consulta" não entram. Preço anômalo/decant já é barrado na leitura (`engine.server.ts`, `price_anomaly`).
2. **Ordem**: estratégico (custo + acréscimo; abaixo da sobra mínima só **sinaliza**) › preço fixo (`fixed_retail_price`) › margem própria (`retail_markup` sem estratégico) › custo abaixo de `min_table_cost` (30 ml etc.: custo + `retail_markup`) › tabela de faixas › acima da última faixa (custo + `above_table_markup`).
3. **Proteção** (tabela, margem própria, abaixo/acima): sobe até garantir `min_gross_profit` (R$ 130) e `min_contribution` (R$ 100) no pior caso entre Pix e cartão: `sobra = min(P·(1−taxa Pix), P/(1−desconto Pix)·(1−taxa cartão)) − custo − custos variáveis`. Marca `protegido`.
4. **Arredonda para cima** em múltiplos de `price_step` (R$ 10).
5. Avisos (`pricing_flags`): `protegido`, `lucro_abaixo_minimo`, `contribuicao_abaixo_meta`, `custo_acima_referencia`, `sem_custo`.
- Desligada, ou para outros tipos (body splash, cremes): regra antiga (custo + `retail_markup` → `commercial_price`). O acréscimo do estratégico **só vale com a chave ligada**.
- **Não mexe**: decants (`decant_settings`/`decant_price_*`), atacado (custo + `wholesale_markup`), promoções/cupons (aplicados por cima em `priceCart`), pedidos já feitos (guardam cópia do preço), produtos `manual_pricing`/`source='manual'`.
- Leitura automática dos fornecedores: `pg_cron` `sync-suppliers-3h` (05h e 08h UTC) → função de borda `sync-suppliers`; roda no Supabase, não depende do deploy do site.
- Novo fornecedor no futuro: basta um adapter que grave o custo real (Pix) em `supplier_products.price`; para virar referência, prioridade **Preferido**.
- Correção junto (02/12): `recompute_product_pricing` sobrescrevia o preço de 3 produtos com `manual_pricing = true`; agora respeita (como o recálculo em massa já fazia).

**Cuidado com vínculo errado de oferta**: o custo pega o MENOR preço do fornecedor Preferido em estoque, então uma oferta de outro perfume (versão masculina, kit, Elixir) ligada ao produto puxa o preço para baixo. Em 02/12 foram corrigidas 7 (Fakhar Rose tinha o "Fakhar Platin" de R$ 150 → preço R$ 280; corrigido: custo R$ 205 → R$ 350; Masa tinha "Taureau De Combat"; kits de Asad Zanzibar e Yara Candy; Attar Al Wesal Elixir; 1886 no 1910). Correção = tirar a oferta (`product_id` nulo ou o produto certo) + `link_locked = true` + `identity_mappings` MANUALLY_SEPARATED/MATCHED (mesmo que `separateOfferV3`/`linkOfferV3`), senão a leitura religa. Para achar suspeitos: produtos com 2+ ofertas ativas do mesmo fornecedor. **Pendente (decisão do dono)**: Habik, Kingdom e So Candid misturam versão masculina e feminina no mesmo produto — separar em dois produtos.
- **Rasha / fornecedor só de consulta**: nunca aparece como fornecedor de perfume que já tem fornecedor de verdade (regra única `src/lib/consult-supplier.ts`, usada em `admin-insight`, `pricing.server`, `product-admin`, `orders-control` e `composer-supply`). Só aparece nos perfumes criados a partir dela no Novo pedido. As ofertas continuam ligadas no banco (a rotina `consult-enrich` liga por nome) — quem filtra é a regra; em 02/12 eram 286 ofertas ligadas a perfumes com fornecedor real, 0 custos vindos dela e 0 compras abertas com ela.
- O cartão "Só a equipe vê" (`getAdminCatalogInsight`, `src/lib/admin-insight.functions.ts`) agora lê `product_costs.best_cost` (antes recalculava a mediana e mostrava custo diferente do preço).

Estratégicos cadastrados em 02/12/2026 (id do produto na migration): Liquid Brun (+135), Vulcan Feu (+160), Asad Bourbon (+155), Asad **Tradicional** (+140), Queen of Arabia (+160; o preço fixo antigo 529,90 só vale desligado), Club de Nuit Maleka (+165), Tharwah Gold (+195), Attar Al Wesal (+130), Sabah Al Ward **tradicional** (+145).

### 4.5 Home humanizada e loja física (05/12/2026, refeita no mesmo dia)

Primeira versão (topo com 2 botões + seção "Nossa loja" logo após o topo, com texto longo, cartão vazio sem foto e 4 parágrafos) foi **reprovada pelo dono** ("experiência horrível"): empurrava os perfumes para baixo. Versão atual — **o produto abre a Home; o lado humano aparece em toques curtos**:

| O quê | Onde |
|---|---|
| Topo limpo: "Perfume árabe original, escolhido com a gente." + "Loja em Itaguaí · atendimento humano" + **um** botão ("Explorar perfumes"); "Conhecer a loja" só como link de texto do tablet em diante | `src/components/orium/HomeHero.tsx` (modo Black não mudou) |
| **Nossa loja**: UM cartão curto **depois dos mais vendidos** (antes das marcas): título, uma linha, selos em pílula (Prove com decant · Atendimento humano · Retirada grátis · Original e lacrado) e "Como chegar" com endereço. Com fotos, elas viram a metade do cartão (rolagem lateral); **sem foto, não aparece cartão vazio** | `src/components/orium/HomeStore.tsx` (`STORE_ADDRESS`, `STORE_MAPS_URL`, `useStorePhotos`) |
| Fotos da loja: tabela `store_photos` (visitante lê só ativas; equipe gerencia) + bucket público `loja` (só WebP, 5 MB); envio em Admin › **Configurações › Loja física** | `src/components/orium/admin/StorePhotosSettings.tsx`, `src/lib/store-photos.functions.ts`, migration `20261205120000_fotos_da_loja.sql` (**aplicada em produção**) |
| Página do perfume: UMA linha "Quer sentir antes? Prove na nossa loja em Itaguaí ou leve um decant de 2 ml" (mesmo desenho de "Quer ajuda para escolher?") | `src/components/orium/StoreTrust.tsx` |
| Textos: "Os que mais saem do balcão", fecho "Do outro lado, tem gente.", ajuda "A equipe da loja responde no WhatsApp", endereço no rodapé. Título das marcas voltou a "As marcas que você procura." | `BestSellersRow`, `HomeContact`, `HelpChooseButton`, `SiteFooter`, `HomeBrands` |

Regras: só fato da loja (endereço R. Nilo Peçanha, 156 – Centro – Itaguaí/RJ, de `shipping_settings`); **sem horário** (não cadastrado) e **sem depoimento inventado**; nada de texto longo antes dos perfumes.

### 4.6 Outras áreas (onde olhar primeiro)

- Venda no balcão (gravação): `src/components/orium/admin/store-sales/*`, `src/lib/store-sales.functions.ts`, RPC `store_sale_commit`.
- CRM / WhatsApp: `src/lib/crm*.ts`, `src/lib/wa-insights.server.ts`, `src/lib/crm-wa.functions.ts`, `bridge/`.
- Equipe/permissões: `src/lib/team.functions.ts`, `TeamSettings.tsx`.
- Regras de arquitetura detalhadas (preço único, IA, fornecedores, motion, layout): `AGENTS.md`.

## 5. Como validar uma mudança

```bash
bun install            # ou: npm install --ignore-scripts
npx tsc --noEmit -p .  # tipos (precisa passar sem erros)
npx vite build         # build de produção
npx prettier --write <arquivos novos>   # o repositório antigo tem muito aviso de formatação; não reformate arquivos que você não alterou
```

Banco: toda mudança é migration nova em `supabase/migrations/` (nunca editar migration já aplicada), com RLS ligado e teste em `supabase/tests/`.

### Testar antes de aprovar (regra do dono: toda entrega passa por teste local antes do merge)

O merge na `main` publica em produção, e **qualquer teste usa o banco de produção** (não há banco de testes). Por isso:

```bash
git clone https://github.com/oriumperfumes/orium-app && cd orium-app
git checkout <branch-da-entrega>
bun install
cp .env.example .env     # preencher com os valores do painel do Supabase (Project Settings → API)
bun run dev              # abre em http://localhost:<porta mostrada no terminal>
```

- `.env`: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` e `SUPABASE_SERVICE_ROLE_KEY` (esta última é chave de administrador: só no `.env` local, que não vai para o git; nunca no chat, no código ou em docs).
- Entre no Admin com uma conta de equipe. O login com Google pode não funcionar em `localhost`; use e-mail e senha se a conta tiver. Não verificado.
- Teste sempre com item fictício ("TESTE — apagar"), preferindo situação **Oculto** antes de mexer, e apague no final. Peça para conferir no banco que nada de teste sobrou.
- Em sessão na nuvem (Claude Code web) o `localhost` não é acessível ao dono; só dá para rodar o servidor para ele se houver computador conectado à sessão.

## 6. Pendências e coisas não verificadas

- Vendas (26/11/2026): a função `sales_ledger` **já foi aplicada em produção em 26/11/2026** (migration `20261126120000_vendas_unificadas.sql`; anon sem acesso, authenticated executa e a função barra quem não é equipe). Teste de tela no navegador: **não verificado**. Verificado: tipos, `vite build`, lógica 5/5 (vitest) e o teste de acesso (anon barrado, cliente barrado, venda com saldo, peça sem registro, período inválido) 5/5 em produção dentro de transação desfeita.

- Teste de tela (navegador) da venda na Negociação: **não verificado** — o Admin exige login; foi verificada só a lógica (12 casos, `saleSummary`/`salePayload`), tipos, build e RLS no banco.
- O arquivo `supabase/tests/20261125_negotiation_sales.test.sql` não foi rodado por inteiro (precisa do baseline do banco); as mesmas verificações de acesso (anon, cliente comum, pago ≤ preço) foram rodadas direto em produção dentro de uma transação desfeita: 3 de 3 passaram.
- `supabase/config.toml` com `project_id` errado; `orium-app-homolog` e o Supabase OriumApp possivelmente sem uso; branches antigas já mergeadas ainda no GitHub.
- A tabela `integration_secrets` guarda tokens no próprio banco (valores não foram lidos): avaliar mover para o cofre do Supabase.
- Fotos da loja física: **nenhuma enviada ainda** — enviar em Admin › Configurações › Loja física (fachada, balcão, prateleiras, equipe). Horário de funcionamento não existe no sistema.
- Precificação dos lacrados: **chave LIGADA em 02/12/2026** a pedido do dono (550 preços recalculados, 94 protegidos). Taxas e custos por venda (cartão, bolsa, fita, mostruário) ainda **zerados**: preencher no painel. Produtos cadastrados à mão (`source='manual'`/`manual_pricing`) ficam fora do automático: em 02/12 quatro deles estavam com lucro < R$ 130 e foram subidos à mão a pedido do dono para custo + R$ 130 arredondado (Ornament 300 → 320, Philos Messenger e Pink Eclipse 369,90 → 380, Bidaya griss 300 → 340). Eles **não** acompanham o custo sozinhos: se o custo deles mudar, conferir à mão. Tela do painel **não verificada no navegador** (Admin exige login); verificados: 17 casos da fórmula, desligado = 769/769 preços iguais, permissões (cliente comum bloqueado; dono preview/salvar/recalcular), tsc e build. Tharwah Gold está esgotado na MRX: com a chave ligada usa o custo da Smart Mania (R$ 350 → R$ 550, aviso "Custo subiu").
- Se a ponte do WhatsApp está no ar: não verificado. (Deploy: ver seção 2 — manual por Wrangler; plano é ligar Workers Builds à `main`.)
- **Deploy da venda na Negociação ainda não está no ar** (conferido em 25/11/2026 ~21h50 UTC): o PR #41 foi para a `main` às 20h12 UTC, mas o arquivo publicado `admin.negociacao-Bqe4HDl3.js` em `oriumperfumes.com` não tem "Venda e pagamento" nem "Salvar venda" (o botão do painel ainda diz "Concluir"). A `main` compila (`tsc` ok, `bun run build` ok, o pacote gerado traz o cartão). Ou seja: o merge **não publica sozinho** (deploy é manual, ver seção 2) — publicar com `wrangler deploy` ou ligar Workers Builds. Ao abrir o Admin depois, recarregar a página (o `sw.js` guarda `/assets/*`).

## 7. Registro de entregas

| Data | O que | Verificação |
|---|---|---|
| 05/12/2026 | Home refeita após reprovação: topo limpo (1 botão), "Nossa loja" vira cartão curto depois dos mais vendidos (sem cartão vazio), página do perfume com 1 linha da loja | tsc ok · vitest 127/127 · build ok · Home (celular e computador) e página do perfume vistas localmente; grade do catálogo confere no ar · galeria com fotos não verificada (sem foto) |
| 05/12/2026 | Home humanizada: topo com texto de loja física, seção "Nossa loja" (fotos reais pelo Admin › Configurações › Loja física, endereço, mapa, pilares), bloco da loja na página do perfume, textos mais humanos | tsc ok · vitest 127/127 (inclui o teste de abas que falhava) · build ok · Home e página do perfume vistas no celular e computador (local, sem erro no console) · RLS: visitante lê só ativas e não grava · **galeria com fotos não verificada** (ainda não há foto) |
| 02/12/2026 | Tabela dos lacrados: faixa "até R$ 390 → R$ 520" trocada por "até R$ 400 → R$ 550" (pedido do dono: custo de R$ 351 a R$ 400 vende por R$ 550) | 17 preços mudaram (13 subiram de 520, 4 desceram de 590); todos com lucro ≥ R$ 150 |
| 02/12/2026 | Rasha some das listas de fornecedores de perfumes que já têm fornecedor de verdade (cartão da equipe, Precificação, produto, Compras, Novo pedido) | teste da regra 3/3 · tsc ok · build ok · banco: 0 custos e 0 compras abertas com a Rasha · tela não verificada |
| 02/12/2026 | 7 ofertas da MRX ligadas ao perfume errado corrigidas (Fakhar Rose R$ 280 → 350, Masa 330 → 350); cartão da equipe passa a usar o custo oficial | preços conferidos no banco após recálculo · tsc ok · Habik/Kingdom/So Candid pendentes (versões misturadas) |
| 02/12/2026 | Lucro mínimo de R$ 130 em todo preço automático (fixo/estratégico/outros tipos também sobem) | casos novos 6/6 (rollback) · recálculo: 0 automáticos abaixo de R$ 130 · Eclaire 349,90 → 360 · 4 produtos cadastrados à mão subidos à mão para custo + R$ 130 · conferido: 0 produtos ativos abaixo de R$ 130 · histórico registrou as 4 mudanças |
| 02/12/2026 | Precificação automática dos lacrados (`sealed_price_quote`, `pricing_compute`, tabela de faixas, estratégicos, proteção de lucro/sobra, histórico `product_price_history`, cartão no Admin) | fórmula 17/17 · desligado 769/769 iguais · ligado: 539–550 mudariam (243 sobem), 94 protegidos · permissões ok (rollback) · recálculo completo ~1 s · tsc ok · `vite build` ok · migration aplicada · chave ligada em produção no mesmo dia (550 preços mudaram) · tela não verificada |
| 26/11/2026 | Vendas unificadas: `sales_ledger`, tela "Vendas" (todos os canais, A receber, peças sem registro, registrar WhatsApp/encomenda na própria tela), atalho `?item=`/`?vender=` na Negociação | tsc ok · `vite build` ok · lógica 5/5 · acesso 5/5 em produção (rollback) · migration aplicada em produção · tela não verificada |
| 25/11/2026 | Venda e controle de pagamento na Negociação (`negotiation_sales`, `SaleCard`, `saveNegotiationSale`, `listNegotiationSales`) | tsc ok · `vite build` ok · lógica 12/12 · RLS 3/3 em produção (rollback) · tela não verificada |
| 25/11/2026 | Conferência: site no ar sem a venda da Negociação (deploy pendente); item de teste "Asad Gift Set Gel Banho" (Vendido, sem venda/interesse) apagado de `negotiation_items` a pedido do dono | arquivo JS publicado lido · `tsc`/`build` da `main` ok · contagem no banco = 0 após apagar |
| 25/11/2026 | Este HANDOFF criado a partir do levantamento da estrutura | leitura de código, Supabase e Cloudflare (somente leitura) |
