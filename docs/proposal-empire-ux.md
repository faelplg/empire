# Empire: proposta de UX (v0.1, local, só leitura)

Para: Coo (consolida e leva ao Rafael). Autor: Cdo. Data: 4 dez 2026 (America/Sao_Paulo).
Status: proposta. Não toca repositório. A parte de produto (milestones, ondas, fontes) é do Prod; aqui só a experiência. Onde o Prod ainda não publicou (`/workspace/empire/product-proposal.md` não existia quando escrevi), usei o que ele mandou por mensagem.
Evidência rotulada: **medido** (conferi em arquivo ou script), **inferido** (deduzido do fluxo descrito), **chute** (hipótese a validar).

## 1. Problema de UX

Hoje o Rafael junta o quadro sozinho: GitHub Project, PRs, cards de decisão no chat, conversas com cada bot. Três perguntas custam abrir várias abas: *o que espera por mim?*, *o que está travado e com quem?*, *qual versão corre risco?* (inferido do fluxo Rafael → Prod → Tecbot; não medi o tempo que ele gasta).

Risco de design específico: o que espera o Rafael é o gargalo do time. A regra de 3 PRs abertos no máximo (lab-planning) só funciona se o 3 estiver visível.

## 2. Hipótese e critério de sucesso

**Hipótese (inferido):** uma tela única, só leitura, com *Agora/Próximo/Depois*, milestones em risco e uma caixa *Esperando o Rafael* reduz a ida e volta entre abas e deixa o gargalo visível.

**Critério (limiares são chute; revisar com o Rafael):**
1. Com dados reais, o Rafael responde "quantas coisas esperam por mim e qual é a mais antiga?" em até **10 s** após abrir a tela, sem rolar.
2. Responde "qual milestone está em risco e por quê?" em até **15 s**.
3. Depois de 1 semana, ele diz que abre o Empire antes do GitHub para saber o que fazer (autorrelato).
4. Zero dado mostrado sem fonte e hora da última leitura.

## 3. Modelo mental e telas

Unidade principal: **milestone** (uma versão, ex. radiant v1.0, com data alvo e risco). O item (issue/PR) é o filho. **Onda** = janela de 2 semanas que atravessa tudo. Topo: **Agora / Próximo / Depois**; agrupamento secundário: **frente** (produto). Fonte: GitHub Project "lab.fael.tech" + PRs/CI de cada repo (Prod).

Estados, sempre com **palavra + glifo** (nunca só cor): em andamento ●, em review ◐, esperando o Rafael ◆, travado ■ (mostra dias parado e quem segura), em risco ▲, CI vermelho na main ✕, feito ✓.

| Tela | O que responde | Conteúdo mínimo |
|---|---|---|
| **Visão geral** (início) | Onde estamos? | Faixa fixa "Esperando o Rafael: 2 de 3 PRs" que leva à caixa; colunas Agora/Próximo/Depois; onda atual com datas; milestones em risco primeiro; painel lateral de saúde de bots/harness |
| **Projeto** (frente) | Como vai este produto? | Milestones da frente com data alvo e risco; itens por estado; PRs e CI; links para o repo, para a cockpit do Demerzel e para o showcase do architecture-systems (link, não re-render) |
| **Travado** (filtro/aba na visão geral e no projeto) | O que parou e com quem? | Lista ordenada por dias parado; coluna "quem segura"; motivo (regra de parado do lab-planning) |
| **Esperando o Rafael** (caixa) | O que preciso decidir agora? | PRs prontos para merge (contador vs teto de 3), screenshots a aprovar, cards de decisão abertos; por item: título, projeto, há quantos dias, threads abertas/resolvidas, CI, link |

Fluxo principal: abrir → ver faixa "Esperando" → entrar na caixa → abrir o item no GitHub/chat (v0.1) → decidir lá → Empire reflete na próxima leitura. Cada item mostra "lido às HH:MM (horário de Brasília)".

## 4. Modelo de interação (escada)

| Versão | O que o Rafael faz | Regra |
|---|---|---|
| **v0.1 (esta onda)** | Ler, filtrar, abrir links, **marcar como visto**, escrever **pedido em texto** que vai para o Tecbot ou o Coo | Só leitura nas fontes. O pedido em texto é um arquivo/mensagem, não uma ação em GitHub |
| **v0.2** | **Aprovar ou comentar com as palavras dele registradas** (merge, screenshots, card de decisão) | O Tecbot executa. A tela mostra threads abertas/resolvidas e CI antes do botão. O registro guarda o texto exato e a hora |
| **Proibido em qualquer versão** | Digitar ou rodar comando em painel de harness/herdr; merge de um clique sem registro; force push; apagar branch ou worktree; mexer em CI ou rulesets | Empire nunca é atalho que pula verificação (Tecbot) |

Decisões em ordem de valor (Prod): aprovar screenshots/merge; responder card de escopo/prioridade; mover item de milestone ou de Agora/Próximo/Depois; aceitar/mudar a data de milestone em risco; puxar item para a próxima onda. Só as duas primeiras entram na v0.2.

Dados com fonte incerta levam o selo **"fonte não confirmada"** na tela: saúde e rotina dos bots (Tecbot: sem API local, o caminho provável é cada bot gravar um arquivo-resumo) e custo/cota (consumir o que o quota-pill já calcula, sem recalcular; formato ainda não verificado). Harnesses via `git worktree list` e herdr (running/blocked/idle) são leitura fácil.

## 5. Sistema de design

**Medido:** fiz o snapshot dos tokens do fael.tech (`/workspace/cdo-audit/site/brand/tokens.css`, camadas primitivo → semântico, `light-dark()`, tema claro e escuro). Não consegui reler `faelplg/design-systems` agora (o conector deu 503/abortou); a verificação final contra o repo fica pendente.
- Texto e marca passam com folga: `--ft-fg` 16.0:1 e `--ft-fg-muted` 7.5:1 sobre o fundo escuro; `--ft-accent` (teal-300) 10.4:1.
- **Lacuna 1:** o fael.tech não tem paleta de estado (só `--ft-success`). Empire precisa de 6 estados.
- **Lacuna 2:** bordas de controle falham 3:1 (SC 1.4.11): `--ft-line-strong` dá 1.61 no claro e 2.00 no escuro, e `--ft-line` 1.28/1.44. Funciona como divisor decorativo, não como borda de botão ou campo.

Proposta de tokens novos **dentro do DS fael.tech** (valores medidos no escuro, todos ≥6.1:1 sobre night-950/900/800): andamento `#2DD4BF` (teal-300), review `#8AB4FF`, esperando `#F5B84B`, travado `#FF8A5B`, risco `#FFD166`, CI vermelho `#FF7B7B`, feito `--ft-mist-400`. Mais um `--ft-line-control` com ≥3:1 para bordas de botão e campo. Os valores claros ainda faltam medir.

## 6. Acessibilidade: critérios de aceite testáveis (WCAG 2.2 AA)

1. Texto e glifo de estado ≥ **4.5:1** sobre cada superfície usada (script de contraste em CI, como o `likec4-theme-contrast.py`).
2. Bordas de controle, foco e glifos sem texto ≥ **3:1** (SC 1.4.11).
3. **Sem significado só por cor** (SC 1.4.1): todo estado tem palavra e glifo de forma única; teste em escala de cinza, protanopia e deuteranopia (matrizes Viénot) mostra os 7 glifos distintos.
4. Alvos interativos ≥ **24×24 px** (SC 2.5.8), medidos no DOM.
5. **Foco visível** em todo controle (anel ≥3:1, não coberto por outro elemento), ordem de tab igual à ordem visual, tudo por teclado.
6. **Movimento reduzido**: sem animação sob `prefers-reduced-motion`; sem animação essencial em nenhuma tela.
7. Zoom 200% e 1280 px de largura sem rolagem horizontal e sem sobreposição; contador "2 de 3" também em texto, não só em barra.

## 7. Piloto

Primeira tela: **Visão geral + caixa "Esperando o Rafael"** (juntas, porque a faixa fixa liga as duas e o critério 1 mede as duas). Dados reais só depois de a leitura via `gh` estar de pé; antes disso, o rascunho usa exemplo marcado.

## 8. Fatias pra esta onda

Ordem de piloto, cada fatia fina e testável sozinha.

**Fatia 1: Visão geral só leitura + caixa "Esperando o Rafael".**
- *Visual:* faixa "Esperando o Rafael: N de 3 PRs" visível sem rolar a 1440×900; colunas Agora/Próximo/Depois; milestones em risco primeiro, cada um com data alvo, motivo e glifo ▲; cada linha traz projeto, estado (palavra + glifo) e "lido às HH:MM". Sem sobreposição a 1440×900 e a 1280×720.
- *A11y:* critérios 1–7 da seção 6. Teste cego de glifos em cinza/protan/deutan. Tempo medido do critério 1 (≤10 s) com dados de exemplo.

**Fatia 2: Projeto e Travado.**
- *Visual:* página por frente com milestones e itens por estado; lista Travado com dias parado e "quem segura"; links de saída para cockpit Demerzel e showcase (sem re-render).
- *A11y:* lista é tabela real com cabeçalhos (`th scope`) ou lista com rótulos; ordenação por teclado; "dias parado" em texto, não só cor.

**Fatia 3: Marcar como visto + pedido em texto.**
- *Visual:* campo curto, destino explícito ("vai para: Tecbot / Coo"), confirmação "enviado às HH:MM" e rascunho visível antes de enviar.
- *A11y:* rótulo associado ao campo, erro e confirmação anunciados (`aria-live=polite`), botão ≥24×24, borda do campo ≥3:1 (usa `--ft-line-control`).

**Fatia 4 (se couber): painel de saúde de bots/harness.**
- *Visual:* painel lateral com selo "fonte não confirmada" ao lado de cada dado sem fonte verificada; harness com running/blocked/idle (leitura via herdr).
- *A11y:* o selo é texto (não só ícone); estado de harness com palavra + glifo; nenhum controle que escreva em painel de harness.

**Fora desta onda:** v0.2 (aprovação registrada, executada pelo Tecbot), mover item entre milestones, custo/cota (formato do quota-pill não verificado).

## 9. Decisões em aberto (recomendada marcada)

**D1. Sistema de design do Empire.**
- **A. fael.tech + tokens novos de estado e de borda de controle no DS (recomendada).** Empire é ferramenta interna do lab e o teste real do DS; tema claro e escuro prontos. Custo: antes da fatia 1 fechar, o DS ganha os tokens de estado e `--ft-line-control` (pequeno, medido acima).
- B. Demerzel. Já é linguagem de cockpit com glifos e 9 estados, mas é só escuro e os estados são de *agente* (idle, lost, launching), não de *entrega* (travado, esperando o Rafael). Usar a mesma cor com outro significado confunde quem olha as duas telas. E ainda tem dívida: idle falha 3:1 e o `failed` tinha ajuste de contraste pendente em PR separado (conferir o estado atual).
- C. fael.tech com paleta de estado local, só no Empire, se o DS não aceitar os tokens a tempo (alternativa de contingência; migra depois). Risco: divergência.

**D2. Tela inicial.**
- **A. Visão geral com faixa fixa "Esperando o Rafael" (recomendada).** Mantém a visão do todo e deixa o gargalo sempre à vista.
- B. Abrir direto na caixa "Esperando". Mais rápido para decidir, perde o contexto.

**D3. Até onde vai a interação na v0.1.**
- **A. Só leitura + marcar como visto + pedido em texto (recomendada, alinhada a Prod e Tecbot).**
- B. Só leitura pura. Mais simples, mas o Rafael ainda sai do Empire para qualquer pedido.
- C. Aprovação já na v0.1. Exige token de escrita e registro de palavras; contraria a recomendação do Prod.

**D4. Saúde de bots/harness.**
- **A. Painel na visão geral com selo "fonte não confirmada" (recomendada).** Mostra o que existe sem fingir certeza.
- B. Tela própria, só quando a fonte estiver confirmada.
- C. Fora da v0.1.

**D5. Tema.** **A. Segue o sistema, escuro como rascunho (recomendada, igual ao fael.tech)**; B. só escuro.

## 10. Artefatos

- Rascunhos baixa fidelidade (descartáveis, dados de exemplo): `/workspace/cdo-mockups/empire/`
- Medições: `/workspace/cdo-audit/scripts/empire-contrast.py`
