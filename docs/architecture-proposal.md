# Empire — proposta de arquitetura técnica

Documento de desenho, em 4 de dezembro de 2026 (horário de Brasília, UTC-3). Não cria repositório, issue, milestone nem código no Mac. Serve para o Prod recortar as primeiras tarefas da v0.1, que o Rafael quer nesta onda.

Papéis: Prod (produto), Cdo (experiência), Tecbot (arquitetura). Esta proposta alinha-se ao escopo da v0.1 que o Prod definiu (roadmap, teto de PRs, CI da main, visões de parados / onda / milestones / fila / higiene). O arquivo `/workspace/empire/product-proposal.md` ainda não estava no box no momento desta escrita; se o rascunho do Prod divergir depois, ajusta-se o recorte, não o que já foi verificado nas APIs.

Pedido do Rafael, nas palavras dele: "interface local que eu possa acompanhar nosso roadmap e ter alguma forma de interação, monitoramento e observabilidade dos nossos projetos".

## 0. Escopo da v0.1

**Entra**

- Roadmap por frente e por milestone, com alvo (`Target`), status de risco (status update do Project) e Agora / Próximo / Depois.
- PRs à espera do Rafael, contados contra o teto de 3 da lab-planning.
- CI da `main` por repositório do lab.
- Saúde dos harnesses só se a fonte já existir pronta (Demerzel). Sem coletor novo.

**Fica fora**

- Qualquer escrita (mover item, aprovar, comentar, merge).
- Rotinas dos bots e healthchecks do Eggbot (não há API local confirmada).
- Gasto de cota (quota-pill é fonte pronta, mas o Prod tirou cota da v0.1).
- Histórico e tendência como produto (gráficos, séries).
- Notificação.

**Visões do Prod, e se a fonte já existe**

| Visão | Fonte hoje | Existe? |
| --- | --- | --- |
| Itens parados na onda (~5 dias, regra da lab-planning) | Campo `Status` do Project + `updatedAt` desse valor (`status_changed_at`). Onda = `Próximo` ou `Em andamento`. | Sim, verificado. |
| Onda atual (o que está em `Próximo` / `Em andamento`) | Os mesmos campos de Status. O recorte do período aparece no status update do Project (`startDate` / `targetDate` do post mais recente). | Sim, para o recorte atual. |
| O que entrou, o que saiu e as exceções da onda | O Project não guarda o Status anterior. Sem um snapshot local da filiação à onda, "saiu" e "entrou no meio (exceção: só Bug)" não se reconstituem com fidelidade. | Parcial. Recomendo na v0.1 mostrar a onda atual + idade do Status; "entrou / saiu / exceções" vai para a v0.2, ou o Prod aceita um snapshot mínimo só da filiação (não é o histórico/tendência que ficou de fora). |
| Milestones em risco ou vencendo | `Target` no board; `Milestone.dueOn` na API do GitHub; status update do Project (`ON_TRACK` / `AT_RISK` / `OFF_TRACK`). | Sim, verificado. `radiant v1.0` tem `due_on` em 11/12/2026; outros milestones podem estar sem data. |
| Fila do Rafael (PRs, prints e cartões) | PRs abertos, threads de review (`reviewThreads.isResolved`), checks, itens em `Em review`. Prints e cartões do Grok Bot: **não há API local confirmada**. | Parcial: PRs e `Em review` sim; prints/cartões não, ficam de fora da v0.1 ou só como atalho para o PR (label `design`). |
| Higiene do board (sem tipo, sem milestone ou sem PR-link) | Tipo nativo (`issueType`), milestone, campo `Linked pull requests` e/ou keyword `Closes`/`Fixes`/`Refs` no corpo. | Sim, as APIs existem. O leitor atual `lab-board` ainda não traz tipo nativo nem PR-link; a v0.1 precisa estender a consulta. |

## 1. Onde roda

O trabalho do lab (harnesses, worktrees, `gh`, herdr, estado do Demerzel, quota-pill) está no Mac. O computador dos bots (o box) é outro sistema de arquivos: de lá dá para ler o GitHub, mas não o herdr, o registry do Demerzel, as worktrees nem o cache do quota-pill, a menos que o Mac exporte um retrato.

- **A. Só no Mac.** ⭐ Um app local no Mac, em `localhost`, que o Rafael abre no navegador. Lê `gh`, o Project, o registry do Demerzel e, mais tarde, o CLI do quota-pill no lugar em que esses dados já existem. Os bots no box não vêem a UI ao vivo; para eles, o GitHub continua sendo a fonte.
- **B. Só no box.** A UI ficaria perto dos bots, mas perderia Demerzel, herdr, worktrees e quota-pill, ou exigiria um export contínuo do Mac (coleta nova, v0.2).
- **C. Nos dois, com sincronismo.** O Mac coleta e manda um retrato ao box. Serve se os bots precisarem da mesma vista; custa um canal e um contrato de snapshot a mais. Não é v0.1.

**Recomendação:** A. Se no futuro os bots precisarem da mesma vista, acrescenta-se um retrato opcional (caminho C) sem mudar o app do Mac.

**Trade-off da ⭐:** o Rafael vê dados vivos no lugar do trabalho; a interface não acompanha o box quando o Mac está offline (já é a regra do Tecbot: o trabalho do lab pára com o Mac).

## 2. Fontes de dado

O que foi **verificado** nesta leitura (Mac ligado, `gh` autenticado como `faelplg`, consultas só de leitura) versus o que permanece **assumido**.

### 2.1 lab-board e GraphQL do Project — verificado

- Board: [lab.fael.tech](https://github.com/users/faelplg/projects/1) (`user(login: "faelplg") { projectV2(number: 1) }`), id `PVT_kwHOABliZc4BrhuD`.
- Campos conferidos: `Status` (Backlog, Próximo, Em andamento, Em review, Pronto), `Priority` (P0, P1, P2), `Start`, `Target`, `Frente` (Longward, fael.tech), `Milestone`, `Linked pull requests`, `Labels`, `Repository`, título, assignees, datas nativas.
- `status_changed_at` **não** é um campo do board. É o `updatedAt` de `ProjectV2ItemFieldSingleSelectValue` do campo `Status`, não o `updatedAt` do item. Isso já está documentado no script só-leitura `/workspace/lab-board-fix/lab-board`, e a consulta GraphQL devolveu o mesmo instante que o `lab-board.jsonl` (exemplo: omr-ingestor#46, Status `Backlog` em `2026-11-13T22:48:56Z`).
- O README do Project descreve as vistas Agora, Por repo, Esperando você e Roadmap, e o fluxo Backlog → Em andamento → Em review → Pronto.

Já existe um dump local (`/workspace/empire/lab-board.jsonl`, 101 itens). É um retrato, não a API que o app deve chamar. No Mac, a v0.1 lê o Project com o `gh` já autenticado, sem o diretório de tokens que o script do box usa.

### 2.2 Status updates do Project — verificado

O README do board define o status update como um post do período, com estado On track / At risk / Off track, o que saiu, o que vem e o que está bloqueado. A API `statusUpdates` respondeu. O post mais recente, criado em 4/12/2026 às 15:14 (horário de Brasília), está `AT_RISK`, com `startDate` 2026-12-04 e `targetDate` 2026-12-11. Há posts anteriores em 3/12 (`AT_RISK`) e 13/11 (`ON_TRACK`, alvo 22/12). Esse post é o "status de risco" do roadmap da v0.1. Não inventar um estado paralelo.

### 2.3 Actions / CI — verificado

`GET /repos/{owner}/{repo}/actions/runs?branch=main` e o `statusCheckRollup` dos PRs abertos funcionam com o `gh` atual. Exemplo da mesma leitura: o workflow Check da `main` de `radiant` estava `success` no commit `ff08dff`. Cada repo do lab tem (ou pode ter) o próprio workflow; a v0.1 mostra a conclusão mais recente da `main` por repo, com link para a run, e não interpreta além do que a API devolve.

### 2.4 PRs e threads de review — verificado

`pullRequest.reviewThreads { isResolved, isOutdated }` existe. Na mesma leitura, [radiant#96](https://github.com/faelplg/radiant/pull/96) tinha 8 threads, 7 resolvidas e 1 aberta. Isso é o que os cards de merge já precisam (abertos vs resolvidos) e o que a fila da v0.1 deve mostrar.

### 2.5 Rotinas e runs dos bots no Grok Bot — sem API confirmada

Não há API local, conector ou arquivo canônico que eu tenha conseguido confirmar para rotinas, runs ou cartões do Grok Bot. Não inventar um. O caminho provável, se a v0.2 quiser isso, é cada bot gravar um resumo em um arquivo combinado — e isso é coleta nova, fora da v0.1. A mesma lacuna vale para os healthchecks do Eggbot.

### 2.6 quota-pill — verificado no repositório e no cache

O quota-pill é um app macOS (SwiftUI) + coletor TypeScript no Bun. Não tem servidor nem telemetria. A interface estável para um consumidor é o CLI:

```sh
bun src/cli.ts --no-alerts    # também: bun start
```

Ele imprime um JSON normalizado (`HarnessReport[]` em `src/types.ts`): um relatório por harness (`copilot`, `codex`, `claude`, `antigravity`, `cursor`), com `status` (`ok` | `unavailable` | `error`), janelas (`usedPct`, `resetsAt`) e mensagem. O app nativo chama esse CLI a cada dois minutos e ao acordar o Mac.

O cache em `~/Library/Caches/quota-pill/` **não** guarda o relatório completo de todos os harnesses. Nesta leitura havia só `alerts.json`, `claude-rate-limits.json` e `claude-usage.json`. O snapshot do Claude Code vem de um plugin que escreve depois de cada turno; os outros adapters leem a fonte na hora (sessões do Codex, `gh` do Copilot, cookie/token do Cursor, language server do Antigravity). Por isso "consumir, não recomputar" significa **chamar o CLI já existente** (ou, no futuro, um eventual arquivo de relatório que o próprio pill passe a gravar), nunca reimplementar adapters nem ler credenciais do Cursor ou do Keychain.

A v0.1 **não** mostra gasto de cota. A fonte fica documentada para a v0.2.

### 2.7 Demerzel (saúde das tarefas / harnesses) — fonte pronta, inspeção parcial

O Demerzel é o executor sem julgamento: despacha unidades em sessões (hoje Claude Code e Codex, no herdr), com CLI `--json` e registro em `$XDG_STATE_HOME/demerzel/` (aqui, `~/.local/state/demerzel/`). `demerzel status [--all] --json` é só leitura: não espera lock, não cria lock, devolve o estado das tarefas (`blocked`, `idle`, `launch-failed`, relatório ausente, etc.).

**Verificado:** o comando e o código de `status` existem; a config do usuário aponta `herdr.session = "lab"`; o diretório de estado existe e, nesta leitura, tinha um projeto (`aikm-…`). **Não executei** `demerzel status` nem `herdr --session lab api snapshot`, para não tocar na sessão `lab`. O `herdr session list` mostrou `lab` *running* num socket próprio; o socket default estava parado. `herdr worktree list` e `herdr api snapshot` existem, mas no socket default falham com `server_not_running` — o app teria de usar a sessão `lab`, só para leitura, se essa vista entrar.

Recomendação para a v0.1: um painel opcional que chama `demerzel status --all --json` quando o registry existir, e degrada em silêncio quando não existir. Sem coletor novo e sem digitar em pane do herdr. Se a chamada viva tropeçar na sessão, a vista vai para a v0.2.

### 2.8 Worktrees e herdr — verificado em leitura

`git worktree list` nos checkouts de `demerzel`, `radiant` e `quota-pill` respondeu (incluindo worktrees de branch). O herdr 0.9.5 está instalado; `herdr --help` lista `session`, `worktree`, `api snapshot` e `api schema`. Isso é observabilidade útil, mas não está no recorte da v0.1 do Prod, salvo o que o Demerzel já expõe via `status`.

## 3. quota-pill: módulo ou separado?

- **A. Continua um produto separado; o Empire só consome o CLI (ou um JSON que o próprio pill grave).** ⭐
- **B. Embute o coletor ou a pílula dentro do Empire.**
- **C. Funde os repositórios.**

**Recomendação:** A. O quota-pill já é um app com LaunchAgent, plugin do Claude Code, cache próprio e ciclo de release. Embutir mistura um medidor de cota (fora da v0.1) com um dashboard de roadmap, e puxaria Swift + LaunchAgent para o Empire sem necessidade. O FRAME do Demerzel também reserva cota como fato que o Demerzel no máximo registra, sem rotear sozinho.

**Trade-off da ⭐:** duas superfícies para o Rafael (pílula no desktop, Empire no browser). A cota na UI do Empire, quando entrar, é uma vista, não uma segunda medição.

## 4. App próprio ou parte do Demerzel?

- **A. App próprio, repositório consumidor do lab (quando o Rafael autorizar criá-lo).** ⭐
- **B. Módulo ou UI dentro do Demerzel.**
- **C. Vista dentro de outro produto (Radiant, aikm, quota-pill).**

**Recomendação:** A. O FRAME do Demerzel (rev. 0.4) coloca explicitamente fora de escopo a "interface de observação e gestão, que terá desenho próprio". O ADR-0007 (aceito) define o Demerzel como executor sem julgamento: despacho, backend, log e estado de execução; não é dashboard, não aprova, não faz merge. Meter o Empire no Demerzel atravessa essa fronteira e mistura um CLI não interativo com uma UI de produto.

O Empire, quando existir o repo, é um *consumer product* no sentido do ADR-0007: pin `.radiant.json`, Frame/Spec/Plan próprios, tokens do design-systems. Não precisa viver dentro do Demerzel para usá-lo como fonte.

**Trade-off da ⭐:** mais um repositório para manter; em troca, o Demerzel permanece estreito e o Empire pode evoluir a UI sem passar pelo ciclo de despacho.

## 5. Stack e runtime

Regra do lab: runtime, dependência ou secret novos pedem ADR. Preferir o que já está no lab.

- **A. TypeScript no Bun, servidor HTTP só em loopback, UI web que consome tokens do `faelplg/design-systems`.** ⭐
- **B. App Swift nativo (como o quota-pill).** Runtime a mais no Empire, ADR, e o Cdo já trabalha com tokens web (CSS semântico).
- **C. Python (o script `lab-board` já existe).** Quebra o padrão Bun/TS dos produtos do lab (`demerzel` e `quota-pill` coletor já são Bun ≥ 1.4, `package.json` do Demerzel pede `bun >= 1.4.2`).
- **D. Hospedar fora do Mac (nuvem, túnel).** Fora do FRAME do lab e exigiria secret e exposição; não é v0.1.

**Verificado no lab:** Demerzel e o coletor do quota-pill são TypeScript no Bun, com `bun test` e `tsc`. Os tokens de fael.tech estão em `design-systems/fael-tech-design-system/brand/tokens.css` (primitivos + semânticos, `light-dark`, prefixo `--ft-`). Os de Longward estão em `longward-design-system/assets/css/longward.css` (prefixo `--lw-`). O Prod recomenda fael.tech; a decisão de visual é do Rafael, com o Cdo. Não adotar um kit novo (Longward ou outro) sem esse sim.

Nenhuma dependência nova de framework é obrigatória na v0.1: HTML/CSS com os tokens e um servidor Bun bastam. Se o Cdo pedir um runtime de UI que o lab ainda não usa, isso vira ADR antes do Build.

**Trade-off da ⭐:** a UI é um site local, não um app de Dock; o quota-pill já cobre o canto da tela. É o menor encaixe com o que o lab já opera.

## 6. Frescor: polling, webhooks ou sob demanda

- **A. Sob demanda (abrir / botão atualizar) e polling leve só com a janela em foco, cache curto em memória.** ⭐
- **B. Webhooks do GitHub para um listener no Mac.** Pede URL alcançável ou relé, secret de webhook e ADR. Não é v0.1.
- **C. Só sob demanda, sem polling.** Mais pobre quando o Rafael deixa a vista aberta durante uma review.
- **D. Polling fixo em background o tempo todo.** Gasta cota da API à toa com a janela fechada.

**Rate limit (qualitativo, sem inventar números):** as consultas verificadas (Project paginado, Actions da `main`, PRs e threads) cabem no `gh` autenticado. A v0.1 deve paginar, cachear o snapshot e não martelar o GraphQL. Não abrir webhook só para ganhar segundos.

**Trade-off da ⭐:** a vista pode ficar alguns minutos atrás do board se ninguém atualizar; isso é aceitável num dashboard de onda, não num alerta (e notificação ficou de fora).

## 7. Só leitura na v0.1: tokens e segredos

- **A. Reusar o `gh auth` já existente no Mac.** ⭐ para a v0.1.
- **B. PAT fine-grained só de leitura (Project, Issues, Contents, Actions, Pull requests) no Keychain, usado só pelo Empire.** Melhor defesa em profundidade, mas é **secret novo → ADR**, e o Rafael teria de emitir e renovar o PAT.
- **C. Grav ev tokens no repositório do Empire ou no box.** Recusado.

**Verificado:** no Mac, `gh auth status` está logado como `faelplg` pelo keyring, protocolo git em SSH. Os scopes atuais do token *não* são só de leitura (`repo`, `workflow`, `project`, entre outros). A v0.1 **não escreve**: o app só chama consultas de leitura e não expõe botão nem rota de mutação. Os segredos ficam onde já estão (keyring do `gh`). O Empire não copia token para disco, log ou frontend.

**Trade-off da ⭐:** menos cerimônia, mas o processo do app, se comprometido, herdaria um token com escrita. A opção B permanece como endurecimento posterior, com ADR.

O script `lab-board` do box usa outro par de tokens só-leitura em `/home/box/.config/gh-board`. Isso é auxiliar dos bots, não o caminho do app no Mac.

## 8. Interação depois da v0.1

A v0.1 é só leitura: links para issue/PR/run/milestone, filtros e as visões acima. Qualquer escrita fica para depois do sim do Rafael, e mesmo então:

**Seguro, com cuidado**

- Pedido em texto roteado ao Tecbot ou ao Coo (o humano escreve, o bot executa no fluxo de sempre).
- Aprovar um merge por um **card** que registra as palavras do Rafael, a contagem de threads (abertos e resolvidos) e o estado do CI; o Tecbot executa com `gh pr merge --squash --match-head-commit` só depois desse sim, como já é a regra. A UI não dispara o merge.

**Proibido, na UI e em qualquer atalho**

- Digitar num harness ou numa pane do herdr.
- Merge em um clique, force push, apagar branch ou worktree.
- Mudar CI ou ruleset.
- Mover item do board, comentar no PR ou alterar milestone sem passar pelo fluxo já acordado (Tecbot executa, Prod aprova o que for de planejamento, card quando a regra pedir o sim do Rafael).

Tudo isso é auditável no GitHub e no card, não num "clique e pronto" local. Não há "token de escrita do Empire" no desenho recomendado: quem escreve continua sendo o Tecbot, com o `gh` do Mac, depois do sim.

## 9. Custo de manutenção (qualitativo)

Sem números inventados. A v0.1 é um app local estreito: um leitor GraphQL/REST, projeções puras das visões, um servidor loopback e uma UI com tokens já existentes. Não há hospedagem, webhook nem coletor novo.

A manutenção contínua é acompanhar mudanças nos nomes dos campos do Project, no formato `--json` do Demerzel e nos tokens do design-systems, e eventual ajuste de cota/rate limit do GitHub. Isso é o mesmo tipo de atenção que o script `lab-board` e os cards de merge já exigem, concentrada num único app. Um módulo dentro do Demerzel ou um segundo runtime (Swift) sairia mais caro de manter, não mais barato.

O que mais encarece é expandir cedo (cota, rotinas, escrita, webhooks). Por isso a v0.1 para onde a fonte já existe.

## 10. Decisões em aberto para o Rafael

Cada item é produto ou fronteira; o Tecbot recomenda e espera o sim.

1. **Onde o Empire roda na v0.1?** Só no Mac ⭐ / só no box / nos dois com retrato.
2. **É um app próprio, e não um módulo do Demerzel?** App próprio ⭐ / dentro do Demerzel / dentro de outro produto. A recomendação segue o FRAME do Demerzel e o ADR-0007.
3. **Tokens visuais da v0.1?** fael.tech ⭐ (recomendação do Prod e do Tecbot) / Longward / outra base do `design-systems`. A decisão é do Rafael, com o Cdo.
4. **Credencial da v0.1?** Reusar o `gh auth` do Mac ⭐ / emitir um PAT fine-grained só de leitura (secret novo, ADR).
5. **A onda na v0.1 mostra só o recorte atual, e "entrou / saiu / exceções" fica para a v0.2?** Sim ⭐ / autorizar um snapshot mínimo só da filiação à onda já na v0.1.
6. **Incluir na v0.1 o painel só-leitura do `demerzel status`, degradando se o registry ou a sessão não responderem?** Sim ⭐ / deixar toda saúde de harness para a v0.2.
7. **Autorizar o recorte da v0.1 nesta onda, ainda só como desenho, para o Prod transformar as unidades abaixo em issues depois deste sim?** Sim ⭐ / esperar. Nada é criado no GitHub a partir deste documento.

## 11. Quebra técnica sugerida da v0.1

Unidades pequenas e verificáveis, para o Prod recortar. Nenhuma delas está aberta no GitHub. O harness vem da tabela em `~/.config/radiant/routing.json` (schema 2, lida nesta inspeção). Crítica de um Build Codex usa a regra `independent-critique` e pede aprovação humana; o vendor da crítica é outro que o do Build.

| Unidade | O que entrega | Aceite | Regra / harness |
| --- | --- | --- | --- |
| U1. Snapshot normalizado e fixtures | Contrato interno do retrato (itens do board com `status_changed_at`, frente, milestone, target, tipo, PR-link; status update do Project; PRs com threads e checks; CI da `main` por repo). Fixtures gravadas, sem rede. | Testes unitários leem fixtures e recusam um retrato incompleto. Nenhuma mutação. Schema documentado. | `build` → Codex, esforço medium |
| U2. Leitor do Project | Cliente GraphQL só-leitura do `projectV2` nº 1: campos da §2.1, `Status.updatedAt`, status updates, paginação. No Mac, via `gh` autenticado. | Uma execução contra fixture (e, em smoke opcional, contra a API) devolve o retrato com os mesmos `status_changed_at` já conferidos no `lab-board`. Zero mutation, zero token gravado. | `build` → Codex, esforço medium |
| U3. Leitor de PRs, threads e CI da `main` | Para os repos do lab: PRs abertos, contagem de threads abertos/resolvidos, checks do PR, última run da `main`. Conta os PRs à espera do Rafael contra o teto de 3. | Fixtures cobrem teto < 3, = 3 e a presença de thread aberto. A run da `main` aparece por repo com conclusão e URL, ou "indisponível" se a API falhar num repo. Só leitura. | `build` → Codex, esforço medium |
| U4. Projeções das visões | Funções puras sobre o retrato: parados da onda (Status em `Próximo`/`Em andamento` e `status_changed_at` há mais de ~5 dias); onda atual; milestones com `Target`/`dueOn` vencendo ou status update `AT_RISK`/`OFF_TRACK`; fila (PRs + `Em review`); higiene (sem tipo, sem milestone, sem PR-link quando a regra exigir). | Cada visão tem fixture de regressão. A v0.1 **não** inventa "saiu da onda" sem snapshot de filiação (decisão 5). | `build` → Codex, esforço medium |
| U5. Servidor local só-leitura | Processo Bun que escuta só em `127.0.0.1`, expõe o retrato e as visões, atualiza sob demanda e com polling leve em foco. Sem rotas de escrita. | Bind fora de loopback é recusado. Não há POST/PUT/PATCH/DELETE de mutação. `bun test` e `typecheck` passam. Segredo nenhum no disco do app. | `build` → Codex, esforço medium |
| U6. UI das visões | Interface das cinco visões + roadmap por frente/milestone (Agora / Próximo / Depois), teto de PRs e CI da `main`. Tokens do sistema que o Rafael escolher (recomendado: fael.tech, `brand/tokens.css`). Links para o GitHub. Sem controles de escrita. | As visões da tabela da §0 renderizam a partir das projeções. Filtros e links funcionam. Review visual do Cdo e sim do Rafael nos prints antes de qualquer merge futuro. | `frontend` → Claude Code, capability deep, esforço medium |
| U7. Painel Demerzel (opcional, decisão 6) | Lê `demerzel status --all --json` quando o registry existir. Não despacha, não abre pane, não fala com o herdr além do que o próprio `status` já lê. | Com fixture de envelope `--json`, mostra tarefas e estados de atenção. Sem registry ou com recusa, a vista some ou explica a ausência, sem falhar o resto do app. | `build` → Codex, esforço medium |
| U8. Crítica independente dos Builds Codex | Crítica de U1–U5 e U7 depois de cada Build, em vendor diferente do Codex. | Relatório de crítica com achados acionáveis. Só dispara com aprovação humana, como a regra exige. | `independent-critique` → Claude Code, esforço high, `approval: human` |

Se, depois do sim do Rafael, o Prod quiser um Task Contract formal da v0.1, essa peça é `plans-and-contracts` → Claude Code, capability deep, esforço high. Também não deve ser aberta no GitHub antes do sim.

Fora desta quebra, de propósito: rotinas dos bots, cota, webhooks, escrita, histórico de tendência, e qualquer coleta nova de saúde de harness.

## 12. O que não fazer a partir deste documento

- Não criar repo, issue, milestone, PR ou rotina.
- Não alterar código no Mac, não instalar runtime, não gravar secret.
- Não digitar no herdr nem na sessão `lab`.
- Não propor merge nem card de merge do Empire: ainda não há produto em código.
