# Sistema de Verificação de Montagem de Painéis

Aplicação para o montador do parceiro registrar, durante a montagem do painel,
as verificações exigidas pelos protocolos ABB. Todo painel é de verificação, e
cada checklist dele decide o que vem depois:

| Checklist | Resultado |
|---|---|
| Sem "Emite certificado" (ex.: montagem e rotina do SEN Plus) | Preenchido por TAG dentro de um projeto. Gera o dossiê em PDF que o montador envia por e-mail ao inspetor. O julgamento de conformidade é feito **fora do sistema**. |
| Com "Emite certificado" (ex.: ensaios de rotina de System Pro E Energy, System Pro E Power e SAFR) | Preenchido numa solicitação → validação ABB → **certificado de produto numerado**, gerado pelo próprio sistema. Ver [Fluxo de certificação](#fluxo-de-certificação). |

Um mesmo painel pode ter os dois. Os tipos de verificação (montagem, rotina e os
que a administração criar, com o nome que quiser) valem para todos os painéis.

Implementa a especificação técnica v1.0 (02/09/2026), a extensão de
certificação (04/09/2026) e o controle de acesso por painel descrito em
[Login e aprovação](#login-e-aprovação).

- **Cliente estático + servidor de acesso.** O PWA é um diretório estático; um
  servidor pequeno cuida de contas, painéis e aprovação.
- **Offline no preenchimento.** Entrar exige rede uma vez; depois de aprovado,
  registrar as checagens funciona sem conexão.
- **As checagens não trafegam.** Respostas e fotos ficam no aparelho (IndexedDB
  via Dexie); o servidor guarda só quem pode preencher o quê. Ver
  [Limitação conhecida](#limitação-conhecida--sem-sincronização).

---

## Começando

```bash
npm install
npm run servidor     # API de acesso em http://localhost:3001
npm run dev          # aplicação em http://localhost:5173
npm run build        # valida os formulários, checa tipos e gera dist/
npm run preview      # serve o dist/ gerado
```

São dois processos: o `dev` faz proxy de `/api` para o `servidor`. Sem o
servidor no ar, a tela de login avisa que está sem conexão.

### Testar no GitHub, sem instalar nada (Codespaces)

**Code → Codespaces → Create codespace on main.** O Codespaces instala,
compila e sobe o servidor na porta 3001 sozinho (`.devcontainer/` e
`scripts/codespace.sh`), e o aplicativo abre no navegador. O passo a passo e o
roteiro de teste estão em [docs/testar-no-codespaces.md](docs/testar-no-codespaces.md).

Requer Node 22.5 ou superior — o servidor usa `node:sqlite`, embutido a partir
dessa versão.

### Scripts

| Comando | O que faz |
|---|---|
| `npm run dev` | Vite em modo desenvolvimento |
| `npm run servidor` | API de acesso (contas, painéis, aprovação) |
| `npm run build` | Valida JSON dos formulários → `tsc -b` → `vite build` |
| `npm run typecheck` | Somente a checagem de tipos |
| `npm run validar-formularios` | Valida `public/forms/*.json` contra o schema Zod |
| `npm run admin -- listar` | Lista os administradores (socorro, na máquina do servidor) |
| `npm run admin -- promover <e-mail>` | Dá o papel de administrador a uma conta existente |
| `npm run icones` | Regera os ícones PNG do aplicativo a partir do vetor do logotipo |
| `npm run testes-servidor` | Testes de integração do servidor (aprovação, documentos, backup), num banco temporário |
| `npm run fumaca` | Teste de fumaça do fluxo completo em navegador real |
| `npm run dois-aparelhos` | Fotos tiradas em dois aparelhos da mesma conta, com a API lenta: nenhuma some |
| `npm run testes` | Bateria de verificação de contorno (ver `scripts/testes/README.md`) |
| `scripts/build-portatil.sh` | Gera o binário portátil (modalidade B) |

O teste de fumaça exige Playwright, que **não** é dependência do projeto:

```bash
npm run build
export ADMIN_INICIAL=fumaca@teste.local RESPONSAVEL_PADRAO=fumaca@teste.local
BANCO=/tmp/fumaca.db npm run servidor &      # banco vazio; serve também o dist/
npm i -D playwright && npx playwright install chromium
BASE_URL=http://localhost:3001 npm run fumaca
BASE_URL=http://localhost:3001 npm run dois-aparelhos   # mesmo servidor, depois da fumaça
```

Ele cria a conta do administrador inicial e percorre os dois fluxos de ponta a
ponta: no SEN Plus, projeto, marcação de etapa, PDF do projeto enviado sozinho
para aprovação, reprovação com a etapa marcada, pop-up e alerta amarelo para o
montador, tela de correções e etapa destacada, busca na aba Documentos; na
certificação, solicitação com campos obrigatórios, devolução por etapa,
aprovação com o arquivo do certificado anexado e download desse mesmo arquivo
na tela inicial.

---

## Modalidades de entrega

O mesmo `dist/` atende às duas formas de distribuição.

### A — hospedada (obrigatória para celular)

Publique `dist/` em um servidor HTTPS. O montador acessa a URL, instala como PWA
e passa a operar offline. Android e iOS não permitem abrir um HTML local com
câmera e armazenamento persistente, por isso esta modalidade é obrigatória no
celular.

Para publicar em subdiretório, informe a base no build:

```bash
VITE_BASE=/verificacao/ npm run build
```

> **iPhone e iPad:** o Safari descarta o IndexedDB de sites não instalados após
> 7 dias sem uso. A tela inicial exibe o aviso pedindo que o usuário adicione o
> aplicativo à Tela de Início — PWAs instaladas ficam isentas do descarte.

### B — portátil no desktop

```bash
scripts/build-portatil.sh windows/amd64 linux/amd64 darwin/arm64
```

Gera em `portatil/` um binário único (~6,5 MB, sem instalador) que serve a
aplicação em `http://localhost:8080` e abre o navegador. Roda de pendrive, sem
privilégio de administrador. `http://localhost` é contexto seguro, portanto
service worker, câmera e IndexedDB funcionam.

```
verificacao-montagem-windows-amd64.exe            # porta 8080, abre o navegador
verificacao-montagem-windows-amd64.exe -porta 9000
verificacao-montagem-windows-amd64.exe -sem-navegador
verificacao-montagem-windows-amd64.exe -pasta ./dist   # serve do disco
verificacao-montagem-windows-amd64.exe -api http://192.168.0.10:3001  # servidor de acesso
verificacao-montagem-windows-amd64.exe -host 0.0.0.0   # atende a rede local
```

O binário não guarda contas: `/api` é repassado ao servidor de acesso indicado
em `-api` (ou `API_ALVO`), mantendo a API na mesma origem da aplicação. De
pendrive, ele só atende `localhost` — requisições com outro `Host` são
recusadas, o que fecha o caminho de DNS rebinding até o IndexedDB; `-host`
abre isso de propósito, para quem publica na rede.

Se a porta estiver ocupada, o servidor tenta as 20 seguintes. Uma pasta `web/`
ou `dist/` ao lado do executável tem precedência sobre o conteúdo embutido — é
assim que se atualiza a aplicação no pendrive sem recompilar.

> **Não use o protocolo `file://`.** O Chrome bloqueia IndexedDB nesse
> protocolo, o que inviabiliza a persistência exigida.

---

## Login e aprovação

Na tela de login o montador informa e-mail e senha **e escolhe o painel que vai
montar**. Ao entrar, o pedido de acesso àquele painel segue sozinho para o
responsável, que aprova em **Aprovações** — só então as checagens abrem.

```
entrar / criar conta + escolher o painel
        ↓
pedido enviado ao responsável do painel  →  aguardando
        ↓                                       ↓
  acesso aprovado  ←──────────  responsável aprova em /aprovacoes
        ↓
 abrir checagens → projetos do painel → novo projeto (daqui em diante, offline)
```

**A aprovação vale para um painel só.** Quem foi aprovado em SEN Plus não abre
MNS: precisa pedir de novo, e o responsável daquela linha decide. O responsável
preenche os painéis dele sem pedir nada.

A decisão é do servidor — `podePreencher` vem dele, painel por painel, e a API
não entrega nada sem token de sessão válido. Não existe criação avulsa de
projeto: um projeto local só nasce ao abrir um painel aprovado.

A tela de login entra como **montador** por padrão. No fim dela, discreto, fica
**Entrar como administrador** — ver [Quem é administrador](#quem-é-administrador).

### Os painéis e seus responsáveis

Os painéis são cadastrados na **aba de administração** → *Painéis*, e o que
estiver lá é exatamente o que a tela de login oferece. Cada painel recebe
**um ou mais e-mails de responsável**, e qualquer um deles aprova os pedidos
daquele painel.

O vínculo é **por e-mail**, e não por id de usuário, de propósito — o
responsável pode ainda não ter criado a conta. Quando criar, os pedidos
acumulados aparecem para ele.

Na primeira subida, com o banco vazio, o servidor cria cinco painéis iniciais a
partir de [`servidor/src/paineis.ts`](servidor/src/paineis.ts):

| Painel inicial | Fluxo | Checklist |
|---|---|---|
| SEN Plus | verificação | montagem (40 etapas) + rotina BT (62) |
| System Pro E Power | certificação | ensaios de rotina NBR IEC 61439 |
| System Pro E Energy | certificação | ensaios de rotina NBR IEC 61439 |
| SAFR | certificação | ensaios de rotina NBR IEC 61439 |
| MNS | verificação | — ainda não cadastrado |

Os checklists também são semente: o servidor importa `servidor/sementes/forms` só com a
tabela vazia. Um arquivo citado por vários painéis vira uma cópia por painel —
os ensaios 61439 entram como `ensaios-rotina-61439`,
`ensaios-rotina-61439-system-pro-e-power` e `ensaios-rotina-61439-safr` —,
porque no banco cada checklist pertence a um painel e é editado ali.

**Códigos e edição simultânea.** As respostas se ligam ao id da etapa (`S4.5`).
Por isso o id de uma etapa, seção ou checklist excluído não é usado de novo: a
etapa criada depois recebe o número seguinte (`formularios.idsUsados` e
`formularios_excluidos`). Cada gravação do construtor informa a versão que a
pessoa abriu; se outra pessoa gravou nesse meio-tempo, o servidor recusa (409)
e a tela avisa quem alterou e pede para recarregar.

**Rascunho e revisões.** O construtor grava um rascunho a cada pausa; os
montadores só recebem o que é publicado. **Publicar revisão** exige um motivo e
gera a rev00 na primeira vez, depois rev01, rev02… Cada revisão fica guardada
em `formularios_revisoes`, sem alteração nem exclusão. O envio para aprovação
leva a revisão com que o PDF foi gerado, e a análise mostra o checklist daquela
revisão, mesmo que ele tenha mudado ou sido excluído depois. "Disponível para os
montadores" vale na hora, sem publicar. Na primeira migração, o que cada
checklist tinha virou a revisão em uso.

Todos nascem com `RESPONSAVEL_PADRAO`, hoje `ericg10456@gmail.com`. **Isso é
semente, não configuração corrente:** com painéis no banco, o arquivo deixa de
ser lido, para que uma reinicialização não desfaça o que o administrador
cadastrou nem devolva responsáveis que ele removeu. Depois da primeira subida,
mexer em painel é pela aba de administração.

O `slug` é gerado a partir do nome no cadastro e **não muda ao renomear** — é
ele que amarra o painel aos formulários do catálogo e aos projetos já gravados
nos aparelhos.

> **Linha sem checklist abre vazia.** O painel abre, mas sem
> formulário nenhum e com um aviso na tela. Não se reaproveita o checklist do
> SEN Plus: as etapas de uma linha não valem para outra. Para cadastrar uma
> delas, acrescente o JSON em `servidor/sementes/forms` e cite o `slug` do painel no campo
> `paineis` do catálogo — sem alteração de código.

### Controle de acesso

Na aba de administração → **Acessos**, cada administrador vê e decide os
acessos dos painéis de que é responsável. A lista tem **uma linha
por conta**, com o resumo dos painéis dela (quantos, situação e o próximo
vencimento); **Ver painéis** abre cada painel com a validade e as ações. A
paginação é por conta: uma conta nunca fica dividida entre duas páginas.

| Ação | O que faz |
|---|---|
| **Liberar acesso** | Escolhe a conta, um ou mais painéis e o prazo — sem pedido do montador |
| **Aprovar** / **Recusar** | Decide um pedido pendente, já com prazo |
| **Prazo** | Troca o prazo de um acesso ativo, ou estende a partir do prazo atual (+1, +2, +7 dias) |
| **Retirar** | Encerra o acesso na hora; o painel deixa de abrir no aparelho |
| **Reativar** | Devolve um acesso expirado, retirado ou recusado, com prazo novo |

O prazo pode ser 1, 2, 7 ou 30 dias, um número de horas ou dias, uma data e
hora exatas, ou **sem prazo**. Vencer não depende de tarefa agendada: o
servidor compara `expiraEm` com o relógio a cada pedido e para de entregar o
painel na hora. A tela mostra a contagem regressiva, destaca o que vence em 48
horas e relê a lista a cada 30 segundos.

Só aparecem contas já criadas: o acesso é amarrado à conta, e quem ainda não
tem uma cria na tela de login. A aprovação feita pelo responsável, em
**Aprovações**, continua sem prazo.

**No aparelho**, abrir um projeto confere o acesso com o servidor; sem resposta
em 4 segundos, decide pela última situação guardada. Acesso retirado ou vencido
mostra uma tela de bloqueio — os dados ficam, e voltam a abrir quando o acesso
for liberado de novo.

### Sem conexão

O aparelho guarda a última conta confirmada pelo servidor. Ao abrir o
aplicativo sem rede, com o servidor fora do ar ou lento demais (6 segundos), o
montador entra com essa conta e a tela de painéis leva aos projetos já abertos
no aparelho. A sessão só é descartada quando o servidor a recusa (401) — e,
quando isso acontece no meio do uso, o aplicativo volta sozinho para o login.

A tela **Projetos neste aparelho** (link na tela de painéis) lista os projetos
locais. Para levar um projeto a outro aparelho, entre com a mesma conta: a
sincronização traz o projeto de volta.

### O que fica em cada lado

| No servidor | No aparelho |
|---|---|
| Contas (e-mail, nome, hash da senha) | Respostas das etapas |
| Painéis e seus donos | Fotos e anexos |
| Solicitações e decisões | Formulários customizados |
| Sessões | Token da sessão |
| PDFs de checklist emitidos (arquivo de garantia) | Fila dos PDFs ainda não enviados |

Ao abrir um painel aprovado pela primeira vez, o aparelho cria um projeto local
amarrado àquele painel **e àquele usuário**. A **empresa** do projeto — que vai
para a capa e para o nome do PDF — é informada pelo montador na tela do
projeto; até lá, a tela pede. Reabrir cai no mesmo projeto; outra
pessoa no mesmo aparelho recebe o seu próprio, porque o IndexedDB é por origem e
não por pessoa.

### Limites desta versão

- **A senha é o que identifica.** Não há verificação de e-mail: quem digita um
  e-mail novo cria a conta na hora. Para o responsável, isso significa conferir
  o e-mail que aparece no pedido antes de aprovar — e o mesmo vale para quem
  aprova um novo administrador.
- **Retirar o acesso não apaga o que está no aparelho.** O painel deixa de
  abrir, mas as respostas e fotos já gravadas continuam lá. Sem rede, o aparelho
  só sabe de uma retirada que tenha visto na última conexão — o prazo, esse,
  vence na hora certa mesmo offline. Ver [Controle de acesso](#controle-de-acesso).
- **Não há redefinição de senha.** Sem servidor de e-mail, não há para onde
  mandar o link. Se nenhum administrador conseguir entrar, o socorro é
  `npm run admin -- promover <e-mail>` na máquina do servidor.
- **A restrição por painel organiza, não isola.** Cada administrador só
  alcança os painéis de que é responsável, mas qualquer um pode se atribuir
  outro painel em **Editar painéis**, e a mudança fica no Histórico. Contas,
  Administradores, Histórico e Sistema são iguais para todos. O que fica registrado é quem decidiu cada acesso e
  cada pedido de administrador — as edições de painel e checklist não.
- **Sem segundo fator.** O administrador entra só com e-mail e senha; o freio de
  tentativas torna o chute lento, mas uma senha vazada basta.
- **A modalidade portátil não guarda contas.** O binário Go entrega os
  arquivos estáticos e repassa `/api` ao servidor de acesso indicado em
  `-api`; sem alcançar esse servidor pela rede, ninguém entra.
- **Enviar uma solicitação de certificação exige o servidor.** A solicitação é
  preparada offline no aparelho; ao pedir a validação ela sobe inteira e, dali em
  diante, o estado e o número do certificado são do servidor. Rascunhos ainda
  não enviados existem só no aparelho que os criou — ver
  [Fluxo de certificação](#fluxo-de-certificação).

### Configuração

| Variável | Onde | Padrão |
|---|---|---|
| `PORTA` | servidor | `3001` |
| `BANCO` | servidor | `servidor/dados/acesso.db` |
| `ADMIN_INICIAL` | servidor | `ericg10456@gmail.com` (só enquanto não há administrador) |
| `RESPONSAVEL_PADRAO` | servidor | `ericg10456@gmail.com` (só na semeadura) |
| `RESPONSAVEL_SEN_PLUS` e as três irmãs | servidor | `RESPONSAVEL_PADRAO` (só na semeadura) |
| `API_ALVO` | `vite dev` | `http://localhost:3001` |
| `SMTP_HOST`, `SMTP_PORTA`, `SMTP_USUARIO`, `SMTP_SENHA`, `SMTP_REMETENTE` | servidor | — (sem eles, nenhum e-mail sai) |
| `AVISO_WEBHOOK_URL`, `AVISO_WEBHOOK_FORMATO` | servidor | — (canal do Teams/Slack, opcional) |
| `APP_URL` | servidor | no Codespaces, o endereço da porta encaminhada |
| `CONFIAR_PROXY` | servidor | `1` no Codespaces, `0` fora dele |
| `BACKUP_DESTINOS` | servidor | — (**configure em produção**: pastas em outro disco ou na rede, separadas por `;`) |
| `BACKUP_PASTA` | servidor | `backups/`, ao lado do banco |
| `BACKUP_DIAS` | servidor | `30` (cópias diárias do banco mantidas) |
| `BACKUP_DESLIGADO` | servidor | — (`1` desliga o backup automático; a tela Sistema alerta) |
| `BACKUP_ATRASO_MS` | servidor | `20000` (espera depois de um documento novo, para juntar vários numa cópia só) |

O servidor lê também `servidor/.env` (fora do Git; modelo em
`servidor/.env.exemplo`). Uma variável já definida no ambiente vale mais que o
arquivo.

Em produção, publique a API sob `/api` na mesma origem do PWA — é o que o
cliente assume, e o que evita CORS e cookie de terceiro.

---

## Arquitetura

```
servidor/src/            API de acesso (Node + node:sqlite, sem framework)
  banco.ts               esquema, migrações e semeadura inicial
  auth.ts                hash scrypt da senha, sessões por token e perfil
  admin.ts               papel de administrador e administrador inicial
  escopo.ts              painéis que cada administrador alcança
  limite.ts              freio de tentativas de senha
  cli-admin.ts           socorro: `npm run admin -- listar | promover <e-mail>`
  paineis.ts             painéis iniciais — lidos só no banco vazio
  esquemas.ts            validação Zod de tudo que chega
  rotas.ts               contas, painéis, solicitações, administração
  index.ts               roteador HTTP
  (sementes/forms/       sementes dos checklists — importadas na primeira subida)
public/
  paineis/
    index.json            campos padrão da solicitação de certificação
  certificados/           modelos de certificado (hoje um só: 61439.json)
  docs/                   PDF de instruções exibido nas telas de certificação
  media/                  conteúdo de apoio — editável sem build
    sen-plus/             (ver LEIA-ME.md: lista das imagens esperadas)
src/
  app/                    rotas, layout, shell da PWA, portão de sessão
  core/
    api/                  cliente da API e contexto de sessão
    db/                   Dexie: schema e repositórios
    forms/                motor: catálogo, progresso, campos obrigatórios
    paineis/              catálogo de fluxos por painel
    certificacao/         solicitação, validação ABB e numeração (interfaces)
    certificado/          template como dado e geração do PDF do certificado
    media/                compressão e normalização de imagem
    export/               ExportTarget, dossiê, PDF, backup .zip
  features/
    auth/                 tela de entrar e criar conta
    paineis/              escolha do painel e caixa de aprovações
    projects/             listagem, criação, TAGs
    solicitacoes/         solicitação de certificação
    fill/                 preenchimento e registro de tipos de campo
    pdf/                  diálogo de geração
    admin/                aba de administração e validação ABB
  shared/                 componentes de UI, ícones, hooks, utilidades
    marca/logoAbb.ts      vetor do logotipo ABB (tela, PDF e ícones)
compartilhado/            contrato do formulário e regra de andamento, iguais
                          no cliente e no servidor
cmd/servidor/             servidor portátil em Go (modalidade B)
scripts/                  validação dos dados, ícones, build portátil, fumaça,
                          bateria de testes
```

**Princípio central:** o motor de formulários não conhece nenhum formulário
específico. Todo formulário é um JSON carregado em tempo de execução a partir de
`servidor/sementes/forms`. Acrescentar a linha System Pro E Energy é acrescentar um arquivo
JSON e suas mídias — sem alteração de código.

Uma diferença em relação ao desenho da especificação: a montagem do documento
PDF vive em `core/export/pdf/`, e não em `features/pdf/`. Assim `core` não
importa `features`, e `features/pdf` fica só com a interface de usuário do
diálogo de geração.

### Pontos de extensão

| Extensão | O que fazer |
|---|---|
| Novo formulário para uma linha | Acrescentar o JSON em `servidor/sementes/forms`, registrá-lo em `index.json` e citar no campo `paineis` o `slug` das linhas que o usam. Nenhuma alteração de código. |
| Novo painel, ou trocar quem aprova | Aba de administração → Painéis. Sem programação e sem reiniciar nada. |
| Novo tipo de checklist (ex.: comissionamento, inspeção final) | Administração → Painéis e checklists → **Novo tipo** (ou **Outro tipo…** no próprio painel, que já cria o checklist). O tipo ganha botão "+" em todos os painéis, e o nome aparece nas telas e no título do PDF (um PDF por tipo). Pode ser renomeado; só é excluído sem checklist que o use. Nenhuma alteração de código. |
| Novo tipo de campo | Implementar o componente e registrá-lo em `src/features/fill/campos/registro.tsx`. |
| Novo destino de exportação | Implementar `ExportTarget` (`src/core/export/ExportTarget.ts`). `PdfExport` é a implementação da v1. |
| Trocar a persistência | Todo acesso ao Dexie passa por `ProjetoRepository`, `PreenchimentoRepository`, `MidiaRepository` e `FormularioRepository`. Nenhuma tela importa Dexie. |
| Conteúdo de apoio | Imagem: enviar pela administração, na etapa. Vídeo e PDF: arquivo em `public/media`, com o caminho no JSON. |
| Checklist com certificado | No construtor do checklist, responder **Sim** em *Contém certificado?* e enviar o modelo do certificado em PDF. Nenhuma alteração de código. Servidor: `servidor/src/certificadosChecklist.ts` (modelo, código, download) e `servidor/src/carimboCertificado.ts` (carimbo no PDF). |
| Novos campos da solicitação | Editar `camposPadrao` em `public/paineis/index.json`, ou dar ao painel a sua própria lista `campos`. |
| Validação ABB | Servidor: `servidor/src/certificacoes.ts`; cliente: `src/core/certificacao/` (sincronização, serviço do montador e `validacaoServidor.ts` da administração). |
| Aprovação das verificações | Servidor: `servidor/src/verificacoes.ts`; cliente: `src/core/sync/arquivoPdfs.ts` (envio), `src/core/aprovacao/` (decisões e chamadas da administração), telas em `src/features/aprovacao/` e `src/features/admin/aprovacoes/`. |
| Guarda dos documentos | `servidor/src/backup.ts` (espelhos, destinos externos, integridade e reparo), `servidor/src/documentos.ts` (SHA-256 e reparo na leitura) e os gatilhos do banco em `servidor/src/banco.ts`. |

### Modelo de dados

No aparelho (Dexie, versão 6 do schema):

```
projetos:          ++id, empresa, nomeProjeto, operador, criadoEm, atualizadoEm,
                   painelId, usuarioId, [usuarioId+painelId]
tags:              ++id, projetoId, nome, ordem, [projetoId+ordem], uid
preenchimentos:    ++id, tagId, solicitacaoId, formId, atualizadoEm, [tagId+formId]
midias:            ++id, preenchimentoId, etapaId, [preenchimentoId+etapaId], uid
formularios:       id, painelSlug, atualizadoEm
solicitacoes:      ++id, tipoPainel, usuarioId, estado, numeroCertificado,
                   criadoEm, atualizadoEm
certificados:      ++id, &numero, solicitacaoId, tipoPainel, emitidoEm
contadores:        id
pdfsPendentes:     ++id, &uid, usuarioId, criadoEm
```

Um preenchimento pertence a uma TAG (verificação) **ou** a uma solicitação
(certificação) — nunca aos dois. Assim o motor de preenchimento, as fotos e o
cálculo de andamento servem aos dois fluxos sem duplicação; a sincronização
trata só os de TAG.

No servidor (SQLite):

```
usuarios      id, email (único), nome, senha (scrypt), criadoEm, papel
paineis             id, slug (único), nome, descricao, ordem, criadoEm
painel_responsaveis painelId, email                    chave (painelId, email)
solicitacoes  id, painelId, usuarioId, status, mensagem, criadoEm,
              decididoEm, decididoPor, expiraEm  único (painelId, usuarioId)
pedidos_admin id, usuarioId (único), status, criadoEm, decididoEm, decididoPor
sessoes       token, usuarioId, criadoEm, expiraEm, perfil
pdfs_emitidos uid, usuarioId, painelId, painelNome, empresa, nomeProjeto,
              titulo, nomeArquivo, emitidoEm, recebidoEm, tamanho, sha256, busca,
              codigo (único: número de identificação do PDF)
```

`status` é `pendente`, `aprovada`, `recusada` ou `revogada`; uma aprovação com
`expiraEm` no passado é lida como **expirada**, sem que a linha mude.
`decididoPor` aponta o administrador que decidiu; nulo numa linha decidida é
da antiga administração por senha compartilhada. Bancos anteriores são migrados
na subida, e as aprovações existentes ficam sem prazo.

`usuarios.papel` é `montador` ou `admin`; `sessoes.perfil` diz por qual porta a
sessão foi aberta. `pedidos_admin.status` é `pendente`, `aprovado`, `recusado`
ou `removido` (administrador tirado do papel).

Fotos são gravadas como **Blob**, nunca base64. `respostas` é um mapa
`etapaId → { valor, observacao }`. Excluir um projeto, uma TAG ou uma
solicitação remove em cascata os preenchimentos e as mídias.

O painel (SEN Plus, MNS…) é o tipo, não uma TAG. **Abrir checagens** leva à
lista de projetos do montador naquele painel, onde ele cria quantos projetos
quiser. O cadastro pede, tudo obrigatório: nome do projeto, empresa,
**fabricante do conjunto** e **cliente final** (valem para o projeto inteiro e
aparecem assim que algum checklist marcado os tiver), quantidade de TAGs e,
para cada TAG, o nome, os checklists que ela vai preencher (`tags.formIds`) e
o restante dos **dados do painel** — a união dos campos de cabeçalho desses
checklists. Os dados são gravados no cabeçalho de cada checklist escolhido, e
alterar um campo num checklist altera o mesmo campo nos outros da TAG; no caso
de fabricante e cliente final (`CAMPOS_DO_PROJETO` em
`src/core/forms/dadosTag.ts`), em todas as TAGs do projeto. TAG adicionada
depois herda esses dois do projeto. Os checklists podem ser trocados depois em **Checklists**; desmarcar não
apaga respostas. TAG sem `formIds` — anterior a esta regra — segue com todos.

Cada projeto tem `uid`, que o identifica no servidor (`sync_projetos` e
`sync_midias` usam `projetoUid`; rotas `/api/sync/projetos/:uid`). O projeto
que existia antes, um por conta e painel, recebe nos dois lados o mesmo `uid`
legado derivado do id do painel (`compartilhado/projeto.ts`), e a migração não
duplica nada.

Projetos gravados antes de existir login ficam sem `usuarioId` e continuam
visíveis para quem estiver logado — não há a quem atribuí-los.

### Tipos de resposta

| `tipoResposta` | Componente | Registro |
|---|---|---|
| `check` | confirmação única | booleano |
| `check_com_foto` | confirmação + área de fotos | booleano + blobs |
| `foto` | somente área de fotos | blobs |
| `numero` | campo numérico com unidade | número |
| `texto` | campo de texto livre | string |
| `selecao` | lista de opções | string |
| `anexo_pdf` | anexo de arquivo PDF | blob |
| `grade_numerica` | tabela de valores | linha → coluna → número |

`grade_numerica` é uma extensão da tabela da especificação, registrada pelo
mecanismo previsto no ponto de extensão 2. Atende os ensaios da rotina BT: o
torque por parafuso (R3.10) e os 10 pares de isolamento (R5.1), que de outro
modo virariam dezenas de etapas numéricas soltas. Como todo campo numérico da
rotina, **apenas registra o valor** — não há validação de faixa nem alerta.

---

## Formulários

| Arquivo | Conteúdo |
|---|---|
| `sen-plus-montagem.json` | 40 etapas em 5 seções (estrutura, barramentos, placas, separações, vedações), com o texto integral do protocolo rev00 e 70 imagens na ajuda (?) |
| `rotina-bt.json` | 62 etapas em 10 seções (R1 a R10), fusão do *Routine Verification Checklist* com o *Low Voltage Switchboard Checklist* |
| `ensaios-rotina-61439.json` | Ensaios de rotina 11.2 a 11.10 da NBR IEC 61439, conteúdo idêntico em SPEE, SPEP e SAFR |

Qualquer alteração — nas sementes, no catálogo de fluxos ou nos templates de
certificado — é validada por `npm run validar-formularios`, que roda
automaticamente antes do build.

### Etapa condicional e evidência obrigatória

Duas capacidades do motor entraram com o fluxo de certificação. Ambas são
declaradas no JSON e não mudam nada em quem não as usa:

- `exibirSe: { etapaId, igualA: [...] }` — a etapa só aparece (e só entra no
  progresso) quando a etapa apontada foi respondida com um dos valores listados.
  É o que faz a justificativa e a autorização de componente de outro fabricante
  surgirem apenas quando o montador indica substituição (11.5.1 → 11.5.2 e
  11.5.3). O validador confere que a etapa apontada existe e oferece os valores
  esperados.
- `fotoObrigatoria: true` / `videoObrigatorio: true` — a etapa só conta como
  respondida com pelo menos uma foto / um vídeo anexado (as duas marcadas exigem
  os dois). É o que torna as evidências exigidas pelo Anexo 2 bloqueantes para o
  envio. Cada checklist decide, etapa a etapa: no construtor da administração,
  a resposta "Check, foto e vídeo" tem as caixas **Check obrigatório**, **Foto
  obrigatória** e **Vídeo obrigatório**, em qualquer combinação, com pelo menos
  uma marcada. Com o check a etapa é gravada como `check_com_foto`; sem ele,
  como `foto`. O que não é exigido continua podendo ser anexado. Um PDF anexado
  não substitui a foto nem o vídeo exigido. O construtor também oferece valor
  numérico, texto livre e escolha entre opções; PDF e grade só aparecem na etapa
  que já os usa.
- **Anexos na etapa.** Toda etapa com área de anexo (`check_com_foto`,
  `foto` e `anexo_pdf`) aceita foto, vídeo e PDF, até
  4 arquivos por etapa. A foto é comprimida no aparelho; PDF (até 25 MB) e
  vídeo seguem como vieram. O relatório separa o que foi anexado
  ("1 foto · 1 vídeo · 1 PDF") e embute os PDFs no documento.
- **Vídeo.** O montador grava ou anexa vídeos (MP4,
  WebM ou MOV, até 50 MB cada, sem recompressão). Eles sincronizam com o
  servidor como as fotos. Vídeo não cabe num PDF: com as fotos embutidas, o PDF
  lista cada vídeo e eles seguem num ZIP `…-VIDEOS.zip`; com as fotos à parte,
  vão no mesmo ZIP das fotos.

---

## Fluxo de certificação

### Checklist que contém certificado

```
admin: "Contém certificado?" Sim + modelo em PDF
        ↓
montador preenche o checklist na TAG do projeto ──todas as etapas──> Gerar PDF
        ↓
Administração → Certificados (aguardando) ──reprovar (etapas marcadas)──> correção ──> novo PDF
        ↓ aprovar
certificado emitido do modelo, com código único (ex.: 7K3F-9Q2M) ──> montador baixa na tela inicial
```

- **No construtor do checklist**, a pergunta **"Contém certificado?"**. Com
  **Sim**, a administração envia o **modelo do certificado em PDF** (até 25 MB;
  um PDF protegido por senha ou danificado é recusado na hora). O modelo é
  guardado como documento: nunca é apagado nem trocado — trocar o modelo é
  enviar outro. A lista de checklists avisa quando falta o modelo.
- **O montador preenche o checklist na TAG do projeto**, como os outros (na
  tela do projeto ele aparece com o selo *Contém certificado*). Com todas as
  etapas respondidas, **Gerar PDF** no próprio checklist guarda o PDF e o
  envia sozinho para **Administração → Certificados**, com o retrato das
  respostas e fotos daquela TAG. Com etapas pendentes ou sem o modelo, o PDF é
  só guardado, e o diálogo diz o motivo. Esse checklist fica fora da aprovação
  do PDF do projeto (aba Aprovações), para não ser aprovado duas vezes.
- **Na aba Certificados**, a análise mostra o PDF, as etapas, as fotos e as
  versões. **Reprovar** marca as etapas não conformes com o motivo; o montador
  vê o pop-up, o alerta amarelo e a tela de correções, corrige e gera o PDF de
  novo (versão 2, 3…). **Aprovar e emitir certificado** gera o certificado a
  partir do modelo: cada página recebe um carimbo com o **código único**, a
  data, quem aprovou, empresa, projeto, TAG, painel e montador; o código vai
  também nos metadados do PDF.
- **Código único:** 8 caracteres aleatórios no formato `XXXX-XXXX`, sem as
  letras e números que se confundem (0/O, 1/I/L), conferido contra todos os
  certificados já registrados. Nunca se repete nem se altera.
- **Um certificado por checklist da TAG:** gerar o PDF de novo depois da
  aprovação só guarda o PDF. O certificado sai do modelo publicado do checklist;
  se o checklist for excluído com o pedido aguardando, do modelo vigente
  quando o montador o terminou.
- **Pedido feito sem rede e recusado depois** (ex.: o checklist ganhou uma
  etapa, ou ainda não tem o modelo): o motivo aparece na tela inicial do
  montador, em *Envios recusados pelo servidor*, até ele dispensar.
- **O montador baixa o certificado** na tela inicial (seção *Certificados
  aprovados*, com pop-up na primeira vez) e na tela do projeto. A
  administração o encontra em **Certificados → Certificados emitidos** (busca
  pelo código, TAG, projeto…) e na aba **Documentos**.
- O certificado emitido, o PDF enviado e o modelo são documentos permanentes,
  com SHA-256, cópia nos destinos de backup e verificação de integridade.

### Solicitações de certificação (antigas)

As solicitações de certificação abertas antes desta mudança continuam
funcionando até o fim, em **Certificados → Solicitações antigas**; não se abrem
novas.

```
rascunho ──enviar──> enviada ──aprovar + anexar certificado──> aprovada ──baixar──> emitida
                        │
                        └──devolver (etapas marcadas)──> devolvida ──corrigir e reenviar──┘
```

- **Uma solicitação por painel/quadro.** Cada TAG gera uma solicitação dedicada e
  independente, com preenchimento e evidências próprios.
- **Envio bloqueado** enquanto houver campo obrigatório vazio ou etapa do
  checklist sem resposta. A tela lista exatamente o que falta.
- **Enviada, aprovada ou emitida**, a solicitação fica em somente leitura para o
  montador; o checklist abre travado, para conferência.
- **Devolvida**, volta a ser editável, preservando todo o preenchimento já
  feito. A administração marca **cada etapa não conforme com o motivo** (ex.:
  "a foto não está nítida") e, se quiser, um comentário geral. O montador vê o
  alerta amarelo na tela inicial (e um pop-up, uma vez), a lista das etapas na
  solicitação com o atalho **Corrigir**, e as etapas destacadas no checklist
  (filtro **Correções**).
- **Aprovar exige anexar o arquivo do certificado** (PDF, JPEG ou PNG, até
  25 MB), em **Certificados → Solicitações antigas**. O servidor atribui o número,
  grava o arquivo com o SHA-256 conferido e avisa o montador, que **baixa o
  certificado na tela inicial** (seção *Certificados aprovados*) ou na
  solicitação. Baixar registra a emissão. A administração pode anexar outra via
  depois; as anteriores continuam guardadas.
- **Quem decide é o servidor.** O rascunho é preparado no aparelho, offline.
  **Enviar** sobe a solicitação (dados, respostas e fotos) e exige conexão; aprovar,
  devolver e o **número do certificado** — de um contador único, gravado na mesma
  transação do certificado — são do servidor, e a validação ABB enxerga as
  solicitações enviadas por qualquer aparelho. O aparelho do montador atualiza a
  cópia ao abrir a tela inicial, a lista ou a solicitação (e a cada minuto,
  enquanto aguarda). Aprovar, devolver e emitir ficam no **Histórico** (filtro
  *Certificados*).

### Responsáveis e numeração

| Painel (`slug`) | Responsável ABB | Template |
|---|---|---|
| System Pro E Energy (`system-pro-e-energy`) | Tainá Gioia | `certificados/61439.json` |
| System Pro E Power (`system-pro-e-power`) | Carlos Eduardo Silva | `certificados/61439.json` |
| SAFR (`safr`) | Tainá Gioia | `certificados/61439.json` |

O modelo do certificado e quem o assina são cadastrados no painel, e a marca
**Emite certificado ABB** em cada checklist, na aba **Painéis e checklists** da
administração — inclusive em painéis novos. Com mais de um checklist que emite
certificado no mesmo painel, o montador escolhe qual ao abrir a solicitação. `public/paineis/index.json` guarda só os campos padrão
da solicitação. Quem pode abrir as solicitações de um painel segue a mesma regra
dos projetos: acesso liberado pela administração, reconferido a cada entrada.

Quem assina o certificado (ABB) e o responsável do painel (administrador que recebe
os avisos de pedido de acesso e preenche o painel sem pedir) são coisas
diferentes; as duas ficam no cadastro do painel.

Na aprovação, a camada de validação atribui um número **sequencial global, único
e imutável** (`0001`, `0002`, …) resolvido em transação, com índice único em
`certificados.numero`. Junto com o número grava-se o registro da emissão — data,
tipo de painel, projeto, TAG, cliente final e montador —, visível na aba de
administração. Uma solicitação já numerada não recebe outro número.

O prefixo do número pode ser definido no build:

```bash
VITE_PREFIXO_CERTIFICADO='ABB-' npm run build
```

### Certificado

O certificado é o **arquivo anexado pela administração** na aprovação — o
aparelho não gera mais o certificado. O número sequencial continua sendo
atribuído pelo servidor e fica como número de registro (aparece no aviso, na
tela do montador, no registro de emissões e na busca de documentos).

Os modelos em `public/certificados` e o campo *modelo do certificado* do painel
continuam validados no build, mas não são mais usados para gerar o documento.

---

---

## Aba de administração

Acesso em **Administração**, no cabeçalho, para quem entrou como
administrador. As seções principais:

- **Acessos** — quem pode preencher cada painel, e até quando (ver
  [Controle de acesso](#controle-de-acesso)).
- **Aprovações** — os PDFs de projeto (um por tipo de verificação) enviados
  para aprovar; ver [Aprovação das verificações](#aprovação-das-verificações).
  A análise mostra os dados, cada etapa com resposta, observação, fotos e
  vídeos, e as versões anteriores com o que foi apontado nelas. A aba mostra
  quantos envios aguardam decisão.
- **Certificados** — os checklists que contêm certificado, terminados pelos
  montadores, com o PDF para aprovar (aprovar emite o certificado com código
  único); o registro de todos os certificados emitidos, com busca pelo código;
  e as solicitações de certificação antigas. Ver
  [Fluxo de certificação](#fluxo-de-certificação).
- **Painéis e checklists** — cadastro dos painéis, de quem aprova e do
  conteúdo das etapas. Os checklists são gravados no servidor, e todo montador
  aprovado naquele painel recebe a mesma versão. Em cada etapa a
  administração escolhe a **resposta exigida do montador** (só conferir,
  conferir e foto ou vídeo, somente foto ou vídeo, valor, texto, opções, PDF, grade) — a tela
  diz o que cada opção exige — e pode enviar uma **imagem de apoio**
  (opcional). A imagem é comprimida no aparelho, gravada no servidor
  (`apoio_midias`, mesma pasta e mesmo backup das fotos) e referenciada no
  checklist como `/api/apoio/<uid>`; o aparelho do montador a baixa junto com o
  checklist e a mostra dentro da etapa, também sem rede.
- **Documentos** — todo PDF emitido pelos montadores e todo certificado
  anexado, como foram recebidos: a documentação que valida a garantia ABB em
  caso de falha ou quebra do material. Busca por empresa, projeto, TAG,
  montador, painel ou número do certificado (sem diferenciar maiúsculas e
  acentos), por tipo (PDF de verificação, PDF de checklist, certificado),
  situação da aprovação e período; mostra a última conferência de integridade
  de cada arquivo; **Baixar** entrega o arquivo original. Ver
  [Documentos guardados](#documentos-guardados).
- **Sistema** — publicação, avisos e a **guarda dos documentos**: destinos de
  backup, última cópia de cada um, espaço livre, alertas e **Verificar agora**
  (conferência de integridade).
- **Administradores** — quem administra, por quais painéis cada um é responsável
  (**Editar painéis**), e quem pediu para administrar.

### Quem é administrador

Não há senha de administração. Administrador é um **papel da conta**: a pessoa
entra com o próprio e-mail e senha, pelo link discreto **Entrar como
administrador** no fim da tela de login. Só essa sessão chega à administração —
quem tem o papel mas entrou como montador vê o aplicativo de montador.

```
criar conta de administrador ──→ pedido em Administração → Administradores
                                          ↓
                        outro administrador aprova ou recusa
                                          ↓
                       entrar como administrador ──→ /admin
```

- **Primeiro administrador:** `ADMIN_INICIAL` (hoje `ericg10456@gmail.com`).
  É semente: vale só enquanto não houver administrador nenhum. Se a conta já
  existe, é promovida na subida; se não, vira administradora ao ser criada —
  por isso, num banco novo, crie essa conta logo.
- **Novos administradores** criam a conta em *Criar conta de administrador*, ou
  pedem o papel com uma conta que já existe, pelo botão que aparece ao tentar
  entrar como administrador. A conta vale para montagem desde já; a
  administração só abre depois da aprovação.
- **Remover** tira o papel e derruba a sessão de administrador na hora.
  Ninguém remove a si mesmo, então sempre resta ao menos um.
- **Painéis de cada um:** qualquer administrador define, em **Editar painéis**,
  os painéis de que cada administrador é responsável — é o mesmo vínculo do
  cadastro do painel. Todo painel precisa de um administrador ativo como
  responsável: o único de um painel não pode ser desmarcado, removido,
  desativado nem excluído (nem pelo `npm run admin`) antes de haver outro.
- **Cada um só alcança os seus painéis** (`escopo.ts`): Acessos, Andamento,
  Aprovações, Certificados, Documentos e Painéis e checklists mostram só o que
  é deles, e o servidor recusa o resto (403 `painel-de-outro`), downloads
  inclusive. Os avisos por e-mail também vão só aos responsáveis; o webhook
  recebe todos. Ficam visíveis a todos o painel sem nenhum administrador ativo
  como responsável e os registros de painel já excluído.
- **Cada decisão tem nome:** liberações, prazos, retiradas e aprovações de
  administrador registram quem fez.
- **Freio de tentativas:** 5 senhas erradas para o mesmo e-mail, do mesmo
  endereço, bloqueiam novas tentativas por 15 minutos. Vale para todo login.
- **Sessão de administrador dura 12 horas**; a de montador, 30 dias.

Sem nenhum administrador capaz de entrar — senha esquecida, remoção por engano
—, o socorro é na máquina do servidor:

```bash
npm run admin -- listar
npm run admin -- promover pessoa@empresa.com
```

---

## Geração do PDF

Onde gerar:

- **Tela de preenchimento** (botão **Gerar PDF** no cabeçalho): o PDF do
  checklist aberto — de uma TAG do projeto ou de uma solicitação de
  certificação. Vale para todo checklist de todo painel.
- **Tela da solicitação**: **Gerar PDF do checklist**.
- **Tela do projeto**: um PDF por tipo de verificação, com todas as TAGs que
  têm aquele checklist.

O documento:

- Sempre disponível, independentemente de pendências.
- Capa em uma página: indicadores (etapas, respondidas, pendentes e conclusão),
  identificação (dados do projeto, ou os campos da solicitação que o painel
  pede), resumo por seção (um checklist) ou por TAG e checklist (o projeto),
  pendências e, no pé, legenda e notas.
- Para cada TAG e checklist: abertura com revisão, anel de andamento e dados do
  painel; as seções com a tabela `Etapa | Descrição | Aferido | Status | Data | Operador`;
  grade de medições formatada abaixo da etapa; registro fotográfico em galeria
  de três colunas.
- Status sinalizado por selo colorido: **Verificado** (verde), **Falta foto**
  (âmbar — marcada sem a foto obrigatória) e **Não verificado** (vermelho).
- Resposta longa e observação saem inteiras, sob a descrição; nada é cortado.
- Etapa desativada ou retirada do checklist depois do preenchimento não apaga o
  que foi registrado nela: sai à parte, em **Fora do checklist atual**, sem
  contar no andamento. Etapa condicional que não se aplica (`exibirSe`) fica
  de fora do PDF e do ZIP, com as fotos.
- PDFs anexados pelo montador vão dentro do documento (painel de anexos do
  leitor de PDF).
- Escolha entre fotos incorporadas ao PDF ou PDF sem fotos acompanhado de um ZIP
  com as imagens nomeadas `TAG_ETAPA_N.jpg`.
- **Data e hora de emissão** com segundos e o fuso do aparelho
  (`13/10/2026 14:30:12 (UTC-03:00)`) na capa, no topo da capa, no rodapé de
  todas as páginas e nos metadados do arquivo (data de criação e palavra-chave
  em ISO 8601). O certificado de produto traz, no rodapé, a data e a hora em
  que foi emitido.
- **Número de identificação** próprio, diferente em todo PDF emitido
  (`VM-AAAA-XXXX-XXXX-XXXX`: ano da emissão e 12 caracteres sorteados, sem 0,
  O, 1 e I). Sai numa linha da capa, abaixo do subtítulo, no rodapé de todas
  as páginas e nos metadados do arquivo, e aparece no diálogo de geração. É
  sorteado no aparelho, o que funciona sem rede (ver **Documentos guardados**).
- Nome do arquivo: `EMPRESA_PROJETO_TIPO-VERIFICACAO_AAAA-MM-DD.pdf`; o de um
  checklist só leva a TAG: `EMPRESA_PROJETO_TAG-ROTINA_AAAA-MM-DD.pdf`.
- Tipografia Inter (subconjunto Latin, licença OFL) em `src/core/export/pdf/fontes`,
  incorporada via `@pdf-lib/fontkit` e incluída no precache. Se a fonte não
  carregar, o PDF sai em Helvetica com o mesmo leiaute. Cores e medidas ficam em
  `src/core/export/pdf/tema.ts`; as primitivas de desenho em `desenho.ts`.

Nada no gerador conhece um checklist ou painel específico: seções, etapas,
tipos de resposta e campos vêm da definição. Um checklist montado depois na
administração sai no mesmo padrão.

O PDF de um checklist só (de uma TAG ou de uma solicitação) não passa por
aprovação: vai para o arquivo. O **PDF do projeto** (um por tipo de
verificação) segue sozinho para a aprovação da administração.

### Aprovação das verificações

```
gerar o PDF do projeto ──> aguardando ──aprovar──> aprovada
                               │
                               └──reprovar (etapas marcadas)──> reprovada
                                                                    │
     corrigir e gerar o PDF de novo (versão 2, 3…) <────────────────┘
```

- **Envio automático.** Ao gerar o PDF do projeto, cada tipo de verificação
  vira um envio: o PDF e o **retrato** das respostas, dos dados do painel e da
  lista de fotos daquele tipo no momento da geração. Sem rede, o envio espera
  na fila do aparelho com o PDF e segue na próxima sincronização.
- **Três passos idempotentes.** `POST /api/verificacoes` grava o retrato e
  responde quais fotos faltam; cada foto vai em
  `PUT /api/verificacoes/:uid/midias/:foto` (com SHA-256); `POST
  /api/verificacoes/:uid/concluir` põe na fila. Uma queda no meio não duplica
  nem perde nada. Foto apagada do aparelho antes do envio fica registrada como
  ausente — o PDF continua sendo o documento.
- **Versões.** Gerar de novo o PDF do mesmo projeto e tipo cria a versão
  seguinte; a que ainda aguardava fica como *substituída*. A decisão é
  definitiva e só vale para a versão aguardando.
- **Reprovar** exige o motivo de cada etapa marcada (ou um comentário). O
  montador recebe o aviso (e-mail/Teams), vê o **pop-up** uma vez e o **alerta
  amarelo** na tela inicial até reenviar; o cartão do projeto ganha o selo
  *Correção pedida*; a tela **Correções** lista cada etapa com o motivo, diz se
  já foi alterada e leva direto a ela, destacada no checklist. **Gerar PDF e
  reenviar** fecha o ciclo.
- A última leitura das decisões fica no aparelho: o alerta e as etapas
  destacadas continuam à vista sem rede.

### Documentos guardados

Os PDFs (de projeto, de TAG e de solicitação), os certificados anexados e as
fotos citadas num envio para aprovação são **documentos**: a prioridade do
sistema é não perdê-los.

- **Envio automático e idempotente.** Ao gerar, o PDF entra na fila
  `pdfsPendentes` do aparelho e segue na hora (sem rede, na próxima
  sincronização). Cada PDF tem `uid` próprio: um reenvio não duplica. O
  aparelho manda o SHA-256 e o servidor recusa o arquivo que chegar diferente.
  O ZIP de fotos não é enviado.
- **Número de identificação único.** O aparelho manda o número impresso no PDF
  (`codigo`, na consulta do `PUT /api/pdfs/:uid`); a coluna `codigo` tem índice
  único, e o servidor recusa o número repetido (409) ou fora do formato (400).
  Um PDF que chega sem número, como os que estavam na fila do aparelho antes de
  ele existir, recebe um do servidor. Na subida, os PDFs arquivados antes do
  número recebem o seu (ano da emissão). Preenchido, o número é definitivo
  (gatilho do SQLite). Os arquivos antigos não são alterados, para não quebrar
  o SHA-256: neles o número consta só no registro, na aba **Documentos** e na
  busca, não dentro do PDF.
- **Imutáveis no banco.** Gatilhos do SQLite recusam apagar ou alterar um PDF
  emitido, um certificado, um anexo de certificado, uma foto protegida ou uma
  decisão já tomada. Excluir a conta de quem emitiu, a solicitação ou o painel
  não leva nenhum documento: o vínculo vira nulo e a lista mostra "conta
  excluída".
- **Gravação segura.** Cada arquivo é gravado em arquivo temporário, com
  `fsync`, e só então renomeado. A faxina de mídias nunca toca num documento.
- **Cópias em mais de um disco.** Logo depois de cada documento novo (com
  `BACKUP_ATRASO_MS` de espera, e também ao desligar o servidor), o arquivo é
  copiado para a pasta de backup e para cada destino de `BACKUP_DESTINOS`, e
  cada cópia é conferida pelo SHA-256. O banco vai junto: uma cópia a cada
  15 minutos de atividade (`continuo/`, as 48 mais recentes) e uma por dia
  (`BACKUP_DIAS`). Nenhum documento sai de um espelho.
- **Integridade.** Uma vez por dia (e em **Sistema → Verificar agora**) o
  servidor confere o banco (`PRAGMA quick_check`) e recalcula o SHA-256 de
  cada documento no disco principal e em cada cópia: o que estiver ausente ou
  corrompido é refeito a partir de uma cópia íntegra. Ao baixar, o documento
  também é conferido e, se preciso, restaurado do backup na hora.
- **Alertas.** A tela Sistema avisa quando não há destino fora do disco dos
  dados, quando uma cópia falhou, quando falta espaço ou quando algum
  documento não tem cópia íntegra.
- **Só os administradores responsáveis pelo painel consultam** (aba **Documentos**). Qualquer conta logada
  envia (`PUT /api/pdfs/:uid`), sem exigir o acesso ao painel valendo: o PDF
  pode ter sido gerado offline antes de o prazo vencer. O servidor recusa o
  que não for PDF ou passar de 100 MB.

**Restaurar** depois da perda do disco dos dados:

1. Pare o servidor.
2. Copie a cópia mais recente do banco (`acesso-…db` da pasta de backup, de
   `continuo/` ou de `banco/` num destino) para o lugar de `BANCO`, e apague
   `acesso.db-wal` e `acesso.db-shm` ao lado dele, se existirem.
3. Copie o conteúdo de `midias/` do backup (ou de um destino) para a pasta das
   mídias, sem apagar o que já estiver lá.
4. Suba o servidor e rode **Sistema → Verificar agora**.

---

## Limitação conhecida — sem sincronização

O servidor sincroniza **o acesso**, não as checagens. Cada aparelho mantém a sua
própria base de respostas e fotos: um preenchimento iniciado no celular **não
aparece** no notebook, mesmo com a mesma conta e o mesmo painel aprovado.

**Exportar projeto** (na tela do projeto) grava um `.zip` com o JSON dos dados e as
fotos, como cópia de arquivo. Não existe importação: a troca de aparelho é a
sincronização com a conta.

Solução definitiva: subir também as respostas, em versão futura. A infraestrutura
para isso já existe — servidor, contas e sessões — e a camada de persistência
continua atrás dos repositórios, de modo que a troca não afete as telas. O que
falta decidir é resolução de conflito: duas pessoas aprovadas no mesmo painel
podem responder a mesma etapa em aparelhos diferentes.

---

## Pendências de conteúdo

| Item | Situação |
|---|---|
| Descrição da etapa **S2.6** | Resolvido: transcrita do documento original (marcação de torque, com a tabela de torques na ajuda). |
| Imagens de referência das etapas | Resolvido: as 70 imagens do documento original estão em `public/media/sen-plus/` (lista em `LEIA-ME.md`) e aparecem na ajuda (?) de cada etapa. |
| Redação exata das etapas | Resolvido: o texto integral da coluna "Descrição" do documento está em `descricaoCompleta` de cada etapa; nenhuma etapa segue com `pendenteTranscricao`. |
| E-mails dos responsáveis ABB | `taina.gioia@br.abb.com` e `carlos.e.silva@br.abb.com`, reconstruídos do PDF do Anexo 2 (o OCR do arquivo suprime pontos). Conferir antes de publicar; ficam em `public/paineis/index.json`. |
| Imagens de apoio dos ensaios de rotina | O checklist da NBR IEC 61439 ainda não tem `midiaApoio`. Os textos de orientação estão em `detalhes`; as imagens entram no JSON quando existirem. |

---

## Decisões registradas

Sem julgamento de conformidade no sistema (não existem estados “OK” e “Não OK”:
a etapa é respondida ou fica em branco); sem estado “não aplicável”; PDF sempre
gerável; ordem de preenchimento livre; operador e data informados uma vez e
replicados em todas as etapas; respostas e fotos exclusivamente no aparelho; sem
marca d'água nas fotos; sem trilha de auditoria além da data da última
alteração.

Revistas ao acrescentar o controle de acesso: **passou a haver autenticação**
(e-mail e senha) e **passou a haver um servidor**, que guarda contas, painéis e
decisões de acesso — e nada das checagens. O operador do PDF deixou de ser texto
digitado e passa a vir do nome da conta.

Do checklist que contém certificado: a pergunta "Contém certificado?" fica no
próprio checklist, com o modelo do certificado em PDF enviado pela
administração; o checklist é preenchido na TAG do projeto, e o PDF dele (com
todas as etapas respondidas) vai para a aba **Certificados**; aprovado, o
certificado sai do modelo com um **código aleatório único** carimbado em todas
as páginas. A solicitação de certificação separada deixou de ser aberta; as
antigas seguem até o fim. O modelo de certificado do painel (JSON) e o
signatário ficaram só para essas solicitações antigas.

Da aprovação pela administração: a aprovação vale para o **PDF do projeto**
(um por tipo de verificação), não para o PDF de um checklist só; a
administração marca **etapas não conformes com o motivo** nos dois fluxos —
com isso o sistema passou a registrar um julgamento por etapa, mas só da
administração, e só como "não conforme" (o montador continua respondendo ou
deixando em branco); o certificado é o **arquivo anexado pela
administração**, e o aparelho deixou de gerá-lo — o número sequencial
continua como número de registro; os documentos (PDFs, certificados e fotos
de envios) nunca são apagados pelo sistema e ficam em mais de um disco.

Da extensão de certificação: o comportamento do SEN Plus não mudou — os campos
obrigatórios e o ciclo de validação valem apenas para os painéis de
certificação; o certificado sai em PDF, no mesmo padrão de saída do dossiê; a
validação ABB mora na administração, atrás do papel de administrador; o backup
`.zip` cobre apenas o fluxo de projeto/TAG, já que a solicitação tem ciclo
próprio de envio e aprovação.
