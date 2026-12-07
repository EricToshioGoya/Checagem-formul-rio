# Plano: publicar o sistema "Verificação de Montagem de Painéis" no Vercel (para o Claude no Chrome)

> **Como usar:** abra uma aba nova no Chrome, já logado no GitHub e no Vercel, e cole este arquivo inteiro no Claude no Chrome. Peça: *"Execute este plano, fase por fase, e pare onde ele mandar parar."*

---

## 0. Contexto (leia antes de agir)

- **O que é o sistema:** PWA (Vite + React) que registra checklists de montagem de painéis, mais uma API Node (`/api/*`) com contas, aprovação de acessos, PDFs, certificados e fotos.
- **Repositório:** `https://github.com/EricToshioGoya/Checagem-formul-rio`
- **Arquitetura no Vercel:**
  - Front-end estático (`dist/`) na CDN do Vercel.
  - API em Funções do Vercel (Node 22) sob `/api/*`, na mesma origem do front-end.
  - **Banco:** Postgres no **Neon**, criado pela integração do Marketplace do Vercel.
  - **Arquivos** (fotos, PDFs, certificados): **Vercel Blob**.
  - **Tarefas agendadas:** Vercel Cron, definido no `vercel.json` do repositório.
- **Plano do Vercel:** Hobby (gratuito). Implicações: cron no máximo 1 vez por dia; função com no máximo 60 s; corpo de requisição de função até 4,5 MB (uploads grandes vão direto do navegador ao Blob).
- **Região desejada:** São Paulo (Neon `aws-sa-east-1`; funções do Vercel `gru1`, se a opção estiver disponível no plano).

## 1. Regras de conduta (valem para todas as fases)

1. **Nunca peça nem exiba segredos no chat.** Connection strings, tokens, senhas e chaves (`DATABASE_URL`, `BLOB_READ_WRITE_TOKEN`, `CRON_SECRET`, `SMTP_SENHA`) não podem aparecer em texto, resumo, captura de tela nem relatório. Quando um valor secreto precisar ser digitado, **pare e peça ao usuário que o digite diretamente no campo do site**.
2. **Não digite senhas nem códigos 2FA.** Se uma página pedir login, pare e peça ao usuário que entre.
3. **Pare e pergunte antes de qualquer ação que:** envolva pagamento, upgrade de plano, cartão de crédito; apague ou recrie um recurso existente; altere domínio, DNS ou o time/conta do Vercel; dê permissão ampla ao GitHub (prefira "somente este repositório").
4. **Não improvise.** Se a tela for diferente da descrita, descreva o que vê e pergunte. Não clique em "Upgrade", "Pro" ou "Try for free".
5. **Marque como "Sensitive"** toda variável de ambiente que contenha segredo.
6. **Registre cada fase** (✅ feita, ⚠️ feita com observação, ⛔ bloqueada) para o relatório final (seção 10).

## 2. Fase 0 — Verificações antes de começar (⛔ pare se alguma falhar)

Abra `https://github.com/EricToshioGoya/Checagem-formul-rio` e confirme:

- [ ] A branch que será publicada tem, **na raiz**, o arquivo `vercel.json` **e** a pasta `api/`. (Esses arquivos são criados nas etapas 3 a 5 da migração, ainda em andamento.)
- [ ] A branch de publicação é `main`, **após** o merge da Pull Request #44 e das PRs seguintes da migração.
- [ ] No `package.json`, o script `build` é `npm run validar-formularios && tsc -b && vite build`.

**Se `vercel.json` ou `api/` não existirem na branch:** o deploy publicaria só o front-end, sem API (o login não funcionaria). **Pare e avise o usuário.** As Fases 1 a 3 (criar projeto, banco e Blob) e a Fase 4 (variáveis) podem ser feitas mesmo assim, mas **não faça o deploy de produção** (Fase 5).

Anote o **e-mail do administrador** que o usuário informar (`<EMAIL_ADMIN>`). Sem ele, pare e pergunte.

## 3. Fase 1 — Criar o projeto no Vercel a partir do GitHub

1. Acesse `https://vercel.com/new` (confirme que a conta/time correto está ativo, no canto superior esquerdo).
2. Em **Import Git Repository**, escolha `EricToshioGoya/Checagem-formul-rio`. Se não aparecer, clique em **Adjust GitHub App Permissions** e conceda acesso **apenas a este repositório**.
3. Na tela de configuração do projeto:

   | Campo | Valor |
   |---|---|
   | **Project Name** | `checagem-montagem` (ou o nome que o usuário indicar) |
   | **Framework Preset** | `Vite` |
   | **Root Directory** | `./` (raiz) |
   | **Build Command** | `npm run build` |
   | **Output Directory** | `dist` |
   | **Install Command** | `npm ci` |

4. **Não adicione variáveis ainda** e **não clique em Deploy** neste momento. Se a tela só permitir "Deploy", clique, aceite que o primeiro deploy pode falhar ou ficar sem API, e siga para a Fase 2 — o deploy será refeito na Fase 5.
5. Depois que o projeto existir, abra **Settings → General** e ajuste:
   - **Node.js Version:** `22.x`.
   - **Production Branch** (em Settings → Git): `main`.

## 4. Fase 2 — Banco Postgres (Neon) pelo Marketplace

1. No projeto, abra **Storage** (ou **Marketplace → Storage**) → **Create Database** → **Neon (Postgres)**.
2. Plano **Free**. Se aparecer cobrança, **pare** (regra 3).
3. **Region:** `São Paulo (aws-sa-east-1)`. Se não existir, escolha a mais próxima do Brasil e informe no relatório.
4. Nome do banco: `checagem-montagem`.
5. Conecte ao projeto criado na Fase 1, para **Production, Preview e Development**.
6. Ao concluir, vá em **Settings → Environment Variables** e confirme que existe **`DATABASE_URL`** (a integração também cria `POSTGRES_URL`, `DATABASE_URL_UNPOOLED` etc.; não apague nenhuma). **Não abra nem copie o valor.**
   - ⚠️ Se `DATABASE_URL` **não** existir (só `POSTGRES_URL`), **pare e informe**: o código lê `DATABASE_URL`.

## 5. Fase 3 — Armazenamento de arquivos (Vercel Blob)

1. Em **Storage → Create Database → Blob**.
2. Nome: `checagem-arquivos`. **Access:** `Private` (se for pedido).
3. Região: a mesma do banco ou `gru1`, se oferecida.
4. Conecte ao projeto para **Production, Preview e Development**.
5. Confirme em **Settings → Environment Variables** que existe **`BLOB_READ_WRITE_TOKEN`**. **Não abra nem copie o valor.**

## 6. Fase 4 — Variáveis de ambiente

Em **Settings → Environment Variables**, adicione as variáveis abaixo para **Production** e **Preview** (marque Sensitive onde indicado).

| Nome | Valor | Sensitive | Observação |
|---|---|---|---|
| `ADMIN_INICIAL` | `<EMAIL_ADMIN>` | não | Esta conta vira administradora ao se cadastrar, **enquanto não houver administrador**. |
| `RESPONSAVEL_PADRAO` | `<EMAIL_ADMIN>` | não | Responsável inicial dos painéis na primeira carga. |
| `CONFIAR_PROXY` | `1` | não | O Vercel é um proxy confiável (para o limite de tentativas de login por IP). |
| `APP_URL` | `https://<dominio-de-producao>` | não | Preencha **depois** de saber o domínio (veja a Fase 5, passo 4). Sem barra no final. |
| `CRON_SECRET` | *(o usuário digita)* | **sim** | Texto aleatório com 32+ caracteres. **Pare e peça ao usuário que digite no campo.** O Vercel envia esse valor nas chamadas de cron. |

**Opcionais (só se o usuário pedir; os segredos são digitados por ele):**

| Nome | Para quê | Sensitive |
|---|---|---|
| `SMTP_HOST`, `SMTP_PORTA` (587), `SMTP_USUARIO`, `SMTP_REMETENTE` | Avisos por e-mail | não |
| `SMTP_SENHA` | Senha do e-mail de avisos | **sim** |
| `AVISO_WEBHOOK_URL`, `AVISO_WEBHOOK_FORMATO` | Avisos no Teams/Slack | `AVISO_WEBHOOK_URL`: **sim** |

**Não crie** `BANCO`, `PORTA`, `BACKUP_*`, `MIDIAS_PASTA` nem `DATABASE_URL`/`BLOB_READ_WRITE_TOKEN` manualmente: as duas últimas já vêm das integrações.

## 7. Fase 5 — Primeiro deploy de produção

> ⛔ Só execute se a Fase 0 passou (existem `vercel.json` e `api/` na `main`).

1. Em **Deployments**, clique nos três pontos do último deploy → **Redeploy** (desmarque "Use existing Build Cache"), ou faça um novo deploy pela branch `main`.
2. Acompanhe o log de build. Esperado: `npm ci` → `validar-formularios` → `tsc -b` → `vite build` → "PWA ... generateSW" → **Ready**.
3. Se o build falhar, **copie as últimas ~30 linhas do log (sem segredos)** para o relatório e pare.
4. Anote o domínio de produção (ex.: `https://checagem-montagem.vercel.app`). Volte à Fase 4 e preencha **`APP_URL`** com ele; depois faça **Redeploy** de novo.
5. Em **Settings → Functions**, se existir a opção **Function Region**, escolha **São Paulo (gru1)**. Se a opção for exclusiva de plano pago, ignore e registre.
6. Em **Settings → Cron Jobs**, confirme que as tarefas do `vercel.json` aparecem como **Enabled**. **Não crie nem edite crons pelo painel.**
7. Em **Settings → Deployment Protection**, confirme que a **Production** está acessível ao público (sem "Vercel Authentication" bloqueando o domínio de produção). Se estiver bloqueado, **pergunte** ao usuário antes de alterar.

## 8. Fase 6 — Banco preparado automaticamente pelo build

Não há comando a rodar no computador. O `buildCommand` do `vercel.json` executa `npm run build && node scripts/migrarNoDeploy.mjs`: **só no build de Production**, a migração cria as tabelas, os 5 painéis iniciais, os checklists e os tipos. É idempotente (pode rodar a cada deploy).

1. No log do build de Production (Deployments → deploy → **Build Logs**), procure a linha **`Banco pronto.`** (logo após o "PWA ... generateSW"). Copie as ~15 linhas em volta dela para o relatório (sem segredos).
2. Se o build falhar nessa etapa, copie o erro (sem a `DATABASE_URL`) e **pare**: o problema é de conexão com o banco ou de código, e quem corrige é o desenvolvedor.
3. Se aparecer `Migração do banco ignorada (VERCEL_ENV=preview)`, é esperado: previews não migram.

Se for preciso migrar à mão (raro): `vercel env pull .env.local --environment=production`, depois `npm run migrar` no computador do usuário e `rm .env.local`.

## 9. Fase 7 — Verificação em produção

Use o domínio de produção (`<URL>`). Para cada item, registre ✅/❌ e o que viu.

1. `<URL>/` carrega a tela inicial do sistema, sem erro no console.
2. `<URL>/api/paineis/publicos` mostra JSON com 5 painéis (SEN Plus, System Pro E Power, System Pro E Energy, SAFR e MNS). Código esperado: **200**.
3. `<URL>/api/sessao` sem login retorna **401** (não 404 nem 500).
4. **Cadastro do administrador:** na tela de entrada, crie a conta com o e-mail `<EMAIL_ADMIN>` e uma senha escolhida **pelo usuário** (o agente não digita senhas). Entre como **administrador**.
5. Menu de administração → aba **Sistema**: a lista "Pronto para publicar?" abre sem erro. Anote quais itens aparecem como pendência (esperado: aviso de e-mail/webhook não configurado; `APP_URL` configurado).
6. Aba **Painéis**: os 5 painéis aparecem, cada um com checklists.
7. **PWA:** no Chrome, o ícone de instalar aparece (barra de endereço) e `<URL>/manifest.webmanifest` retorna **200**.
8. **Teste de arquivo (peça ao usuário):** com um montador de teste, enviar uma foto pequena e um PDF em um checklist e confirmar que abrem depois. Repita com um arquivo **maior que 5 MB** (PDF ou vídeo), que usa o envio direto ao Blob: no DevTools → Rede devem aparecer chamadas a `/api/envios/token` e a `vercel.com/api/blob`, e depois o `PUT` da rota com o cabeçalho `X-Envio`. Se o arquivo grande falhar, anote o código HTTP e o texto do erro (sem segredos).
9. No painel do Vercel → **Logs** (Runtime Logs), filtre por "Error" nas últimas 24 h e liste o que aparecer (sem segredos).

**Critério de sucesso:** itens 1 a 7 ✅ e nenhum erro 500 nos logs durante os testes.

## 10. Relatório final (responda neste formato)

```
RELATÓRIO — publicação no Vercel
Data/hora:
URL de produção:
Branch/commit publicado:

Fase 0  ✅/⚠️/⛔  vercel.json e api/ presentes?  
Fase 1  ✅/⚠️/⛔  projeto criado (nome, framework, Node 22.x)
Fase 2  ✅/⚠️/⛔  Neon criado (região, DATABASE_URL presente: sim/não)
Fase 3  ✅/⚠️/⛔  Blob criado (acesso, BLOB_READ_WRITE_TOKEN presente: sim/não)
Fase 4  ✅/⚠️/⛔  variáveis criadas (liste só os NOMES)
Fase 5  ✅/⚠️/⛔  deploy (Ready? crons ativos? região das funções?)
Fase 6  ✅/⚠️/⛔  "Banco pronto." apareceu no log do build de Production?
Fase 7  itens 1–9: ✅/❌ cada um

Pendências e observações:
Erros encontrados (sem segredos):
```

---

## Apêndice A — Se algo der errado

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| Build falha em `tsc -b` ou `validar-formularios` | Código com erro na branch publicada | Copiar o log (sem segredos) e avisar o usuário; **não** alterar o build command. |
| `/api/...` retorna 404 | `vercel.json`/`api/` ausentes ou rewrite errado | Confirmar a Fase 0; avisar o usuário. |
| `/api/...` retorna 500 | `DATABASE_URL` ausente ou banco sem tabelas | Conferir a Fase 2 e o log do build (Fase 6); se necessário, novo Redeploy. Ver Runtime Logs. |
| Cadastro funciona, mas o usuário não vira administrador | `ADMIN_INICIAL` diferente do e-mail cadastrado, ou já existe administrador | Conferir a grafia do e-mail na Fase 4. |
| Upload de arquivo grande falha | Blob não conectado ao ambiente Production | Conferir a Fase 3 (Production marcado). |
| Cron não aparece | `vercel.json` sem `crons` ou plano sem suporte | Informar; **não** criar cron pelo painel. |
| Página abre, mas o login do navegador "fica sem conexão" | `/api` apontando para outra origem | Confirmar que o domínio é o mesmo para front-end e API. |

## Apêndice B — O que este plano NÃO faz

- Não altera código nem faz commit/merge no GitHub.
- Não configura domínio próprio nem DNS.
- Não contrata plano pago.
- Não importa dados de outro servidor (o sistema inicia com banco novo e as sementes).
