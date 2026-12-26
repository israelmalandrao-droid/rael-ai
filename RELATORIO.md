# RAEL.AI — Relatório v0.3.0 (26/12/2026)

## Acesso real a sites + navegador real (pedidos do Israel)

O Israel relatou: “A ia disse que não consegue acessar sites externos nem
login ajuste isso” e depois ampliou: “Faça ela acessar qualquer site fazer
login e tudo oque eu pedir pra fazer no site”. A v0.3.0 entrega:

### 1) Ler sites públicos no chat
Colar uma URL (ou “abra/leia/resuma exemplo.com”) faz o servidor buscar a
página, extrair título/descrição/texto legível (sem scripts, estilos, menus
repetidos; limite de tamanho) e o modelo responde com base no conteúdo,
citando a fonte. No chat aparecem “Abrindo site…” e cartão de fontes. Página
que bloqueia robôs, exige JavaScript ou login: aviso claro + próximo passo.

### 2) Pesquisar na web no chat
“Pesquise na web…” usa buscadores públicos sem chave (DuckDuckGo HTML/Lite e
Bing, nessa ordem), traz título/link/trecho, abre as 2 páginas mais relevantes
e responde citando as fontes. Se a busca falhar, erro honesto sem inventar.

### 3) Login simples por formulário (aba Sites)
Leitor com URL, voltar/avançar/recarregar, título/texto/links clicáveis.
Formulário de login detectado é mostrado para o próprio Israel preencher; o
servidor envia ao site (incl. campos ocultos/CSRF) e guarda **só os cookies de
sessão em memória por ~30 min** (senha nunca gravada, nem em disco/log;
botão “Encerrar sessão do site”). Próximas páginas daquele site — inclusive
no chat, com a mesma sessão — abrem logadas.

### 4) Navegador real remoto (Browserless) + agente
Formato confirmado na documentação oficial do Browserless (dez/2026):
`chromium.connectOverCDP('wss://production-sfo.browserless.io?token=…')`,
contexto padrão `browser.contexts()[0]`, `playwright-core`. Token gratuito
sem cartão (1.000 units/mês, sessões ~2 min) colado em **Ajustes → Navegador
real**, salvo só no aparelho e enviado ao servidor só para abrir a sessão.
Tela ao vivo por screenshots, barra de URL, voltar/avançar/recarregar, abas,
encerrar. **Controle manual:** tocar na imagem clica nas coordenadas reais,
digitar + Enter, rolar — login/captcha/2FA feitos pelo Israel na página real.
**Agente no chat:** loop observar→agir decidido pelo modelo BYOK (máx. 12
passos, progresso no chat), confirmação explícita na tela antes de ação
sensível (comprar/pagar/enviar/apagar/publicar/transferir), pausa pedindo
takeover em login/captcha, nunca preenche senha nem contorna captcha/2FA/
paywall.

### 5) Segurança e limites honestos
Anti-SSRF: só HTTP/HTTPS público; localhost, IPs privados/link-local,
metadados de nuvem e redirects para dentro bloqueados; IP validado fixado na
conexão (anti DNS-rebinding); limite 2 MB, timeout, User-Agent identificável,
rate limit por IP/rota, sem token de admin (BYOK + token Browserless do
usuário). Conteúdo de página = dado não confiável no prompt. System prompt
atualizado: ela consegue ler/pesquisar/agir e nunca mais diz genericamente
que não acessa sites; limites (cota/sessões curtas do plano gratuito, sites
que bloqueiam automação, login social/banco pode recusar) ditos na UI e no
prompt.

**Testes:** `npm test` **39/39** (11 novos, sem rede/chave/token reais): site
fake local (extração, leitor, login/captcha detectados), SSRF bloqueado
(privado/metadados/localhost/redirect interno), chat com URL citando fonte e
prompt anti-injeção, busca parseando HTML fake e abrindo páginas, login por
formulário com cookie + área protegida + senha ausente de resposta/banco,
Playwright fake (sessão Browserless com endpoint/token, screenshot, clique
manual por coordenada, digitação, rolagem), agente com modelo fake
(preencher/Enter/concluir com fonte), confirmação antes de “Comprar agora”
(recusada = nenhum clique; aprovada = clica), pausa em tela de login com
takeover. Servidor local: `/api/health` → `version: 0.3.0, byok: true,
web: true`; home 200; screenshot mobile 390×844 da aba Sites conferido, sem
erros JS. **Não testado com token real do Browserless nem chave real** (por
design) e nada foi publicado nesta etapa.

**O que o Israel precisa fazer para ativar o navegador real:** criar conta
gratuita sem cartão em browserless.io/sign-up, copiar o token do painel e
colar em **Ajustes → Navegador real** na RAEL.AI. Leitor/pesquisa/login
simples funcionam sem isso.

**Arquivos alterados em relação à v0.2.2:** `src/web.mjs` (novo),
`src/agent.mjs` (novo), `src/browser.mjs`, `src/server.mjs`,
`src/providers.mjs`, `public/index.html`, `public/app.js`,
`public/styles.css`, `test/app.test.mjs`, `package.json`, `README.md`,
`RELATORIO.md`.

---

# RAEL.AI — Relatório v0.2.2 (26/12/2026)

## Velocidade e identidade (print do Israel: “Tá muito lento pra responder”)

A v0.2.1 finalmente respondeu (“Oi, oi, oi! Tudo bem?” via `gemini-3.6-flash`
após fallback), mas devagar: tentativas sequenciais nos Flash grandes lotados,
timeout de 30s até o primeiro pedaço e o modelo salvo alternando entre os dois
lotados (3.8 ↔ 3.6). A v0.2.2 ataca isso:

- **Lite primeiro**: padrão inicial `gemini-3.5-flash-lite`; cadeia Gemini
  `3.5-flash-lite → 3.1-flash-lite → 2.5-flash-lite → 3.6-flash → 3.8-flash`.
  Se o modelo salvo for um Flash grande, a cadeia começa direto nos lite
  (sem ping-pong); lite salvo vai primeiro; modelo digitado fora da lista vai
  primeiro, seguido dos lite.
- **Corrida paralela (hedging)**: se o primeiro modelo não mandar o primeiro
  pedaço em **4s**, o próximo é disparado em paralelo e quem responder
  primeiro vence; os demais são cancelados e o texto deles é descartado
  (nunca duplica — tokens só são entregues do vencedor). Falha (503/429/404)
  troca na hora, sem espera. **Timeout de 10s** por tentativa até o primeiro
  pedaço (antes 30s). Botão parar cancela todas as tentativas.
- **Cooldown de 10 min**: modelo que falhou ou perdeu a corrida por lentidão
  fica de fora das próximas mensagens — guardado no aparelho
  (`localStorage`, enviado em `cooldownModels`) e na memória do servidor
  (chave só por hash, nunca gravada). O modelo rápido que respondeu fica
  salvo como modelo do usuário.
- **Identidade**: system prompt padrão em pt-BR — ela se chama **RAEL.AI**,
  foi criada pelo Israel, responde de forma prestativa, direta e amigável e
  não inventa capacidades. Vale para Gemini, OpenAI-compatível e Claude.
- **UI**: indicador “Pensando…” com segundos de espera, “Modelo lotado,
  trocando para X…” / “O modelo X está demorando. Tentando com Y ao mesmo
  tempo…”, botão parar mantido.

**Testes:** `npm test` **28/28** (4 novos com provedor fake local: hedging —
modelo lento de 900ms perde para o próximo em <700ms sem duplicar texto;
timeout curto de 150ms troca de modelo; cooldown — modelo lotado não é
pedido de novo na mensagem seguinte, conferido no log do fake; identidade —
system prompt capturado no pedido ao fake contém RAEL.AI/criada pelo Israel).
Servidor local: `/api/health` → `version: 0.2.2, byok: true`; presets com
padrão `gemini-3.5-flash-lite`; home HTTP 200. Sem chave real, nada publicado
nesta etapa.

**Arquivos alterados em relação à v0.2.1:** `src/providers.mjs`,
`src/server.mjs`, `public/app.js`, `test/app.test.mjs`, `package.json`,
`README.md`, `RELATORIO.md`.

---

# RAEL.AI — Relatório v0.2.1 (26/12/2026)

## Correção do erro 503 no primeiro “Oi”

O Israel testou a v0.2.0 no celular: visual novo OK, chave Gemini salva
(status verde `Google Gemini · gemini-3.8-flash`), mas o chat retornou duas
vezes “O Google Gemini está com problema no momento (erro 503)” — o modelo
gratuito estava sobrecarregado e a RAEL.AI desistia na primeira tentativa.

**O que mudou:**

- **Troca automática de modelo no chat e no teste de chave**: em 503/500
  (sobrecarga), 429 (limite gratuito), timeout ou 404 (modelo indisponível),
  tenta os próximos modelos equivalentes sozinha — Gemini:
  `3.8-flash → 3.6-flash → 3.5-flash-lite → 3.1-flash-lite → 2.5-flash-lite`
  (máx. 5 tentativas, sem repetir, timeout de 30s até o primeiro pedaço da
  resposta, espera curta entre tentativas). Outros provedores usam a lista de
  modelos do preset; sem lista, uma segunda chance no mesmo modelo.
- **Aviso discreto + modelo salvo**: quando outro modelo responde, a conversa
  mostra “O modelo X estava sobrecarregado, então quem respondeu foi o Y. Já
  deixei ele salvo como seu modelo” e a configuração no aparelho é atualizada
  (chave mantida). Durante a troca, o indicador mostra “Tentando com Y…”.
- **Teste de chave de verdade**: “Salvar e testar” agora manda um “oi” curto;
  se o modelo estiver lotado, já devolve o modelo que respondeu. Se todos
  estiverem lotados, a chave (válida) é salva mesmo assim, com aviso.
- **Se todos falharem**: mensagem simples (“Os modelos do Google Gemini estão
  sobrecarregados neste momento — tentei 5 modelos…”) com botão
  **Tentar de novo** que reenvia a mesma mensagem sem duplicar a bolha.
- Se já chegou texto da resposta, não troca de modelo (evita duplicar).

**Testes:** `npm test` **24/24** (6 novos com provedor fake local: cadeia de
fallback sem repetição; 503 → próximo responde e avisa; 429+503 → terceiro
responde; todos 503 → erro amigável `all_models_busy`; teste de chave com 503
devolve o modelo que respondeu; teste com todos ocupados salva e avisa).
Sem chave real, nada publicado nesta etapa.

**Arquivos alterados em relação à v0.2.0:** `src/providers.mjs`,
`src/server.mjs`, `public/app.js`, `test/app.test.mjs`, `package.json`,
`README.md`, `RELATORIO.md`.

---

# RAEL.AI — Relatório v0.2.0 (26/12/2026)

## Por que a v0.1 não funcionou para o Israel (diagnóstico)

1. **Token bloqueando tudo**: toda a API exigia `RAEL_ADMIN_TOKEN`. Sem colar o token
   do Render em Configurações, salvar o provedor e conversar retornavam 401 com erro
   pouco visível — a chave colada nunca era salva/testada de verdade.
2. **Modelo antigo**: o padrão era `gemini-2.0-flash`, fora do nível gratuito atual
   (hoje: `gemini-3.8-flash`, `gemini-4-hydrogen`, `gemini-3.6-flash`,
   `gemini-3.5-flash-lite` etc.).
3. **Disco temporário do Render**: provedores/conversas salvos no servidor somem
   quando o serviço gratuito dorme/reinicia.
4. **Layout mobile ruim**: header cheio de abas com nomes longos, conversa e caixa
   de mensagem fora de foco no celular.

## O que mudou na v0.2

- **Visual novo, mobile-first, conversa em primeiro lugar**: barra superior compacta
  com logo e status (● provedor/modelo ou ○ falta chave), bolhas de mensagem
  (usuário à direita em roxo, IA à esquerda com avatar ⚡), estado vazio acolhedor
  com sugestões tocáveis, compositor fixo embaixo com botão redondo de enviar,
  indicador “digitando…”, banner/toast de erro bem visível em pt-BR simples.
  Navegação inferior no celular (lateral no desktop): Conversa, Chave de IA, Sites,
  Android, Imagens, Ajustes. Tema claro/escuro.
- **BYOK — funciona sem token**: a chave fica no navegador do usuário
  (`localStorage`), vai por HTTPS junto de cada pedido e o servidor usa na hora,
  **sem gravar**. Conversar, testar a chave, gerar site/Android e imagem não
  dependem mais de `RAEL_ADMIN_TOKEN` nem do disco do Render. Provedores salvos no
  servidor e navegador da IA continuam como área avançada protegida por token.
  Endpoints BYOK têm limite por IP e validação anti-SSRF da URL do provedor.
- **Tela “Chave de IA” simples**: Gemini em destaque (selo Grátis), link para pegar
  a chave, colar, escolher modelo (padrão `gemini-3.8-flash`, opções Flash recentes
  ou digitar outro) e **Salvar e testar** com ✅/❌ e motivo compreensível. Se o
  modelo não existir na chave, troca para um Flash disponível e avisa.
- **Chat robusto**: streaming, parar, nova conversa, histórico local no aparelho,
  anexo de imagem/arquivo, erros acionáveis (chave inválida, modelo indisponível,
  limite gratuito) e nova tentativa automática quando o servidor gratuito está
  acordando. Troca automática de modelo também durante o chat, com aviso.
- **Sites/Android/Imagens/Navegador** mantidos com o novo visual; gerar site com a
  chave do usuário; projeto acessível por link (ver/baixar/editar) sem token;
  navegador continua avisando a limitação do plano gratuito.
- Interface servida **sem cache**, para a atualização chegar no celular na hora.

## Testes e evidências

- `npm test`: **18/18 passando**, incluindo: health v0.2/BYOK; área avançada exige
  token e BYOK não; chat sem chave com erro visível; teste BYOK Gemini sem token
  (provedor fake local); modelo antigo sugere/troca para `gemini-3.8-flash`; chave
  inválida com erro compreensível; chat BYOK Gemini e OpenAI-compatível com
  streaming; chave BYOK **não** gravada no banco do servidor; site/Android sem
  token com preview e download; imagem com Gemini avisa limitação; interface
  servida sem cache.
- Servidor local + `curl`: `/api/health` → `{"ok":true,"version":"0.2.0","byok":true}`;
  chat sem chave → erro SSE acionável; home HTTP 200.
- **Screenshot mobile (390×844, Chromium local)**: tela inicial limpa com aviso
  “cole sua chave gratuita”, sugestões e botão roxo; conversa com bolha do usuário
  à direita e resposta da IA à esquerda com avatar, status verde
  “Google Gemini · gemini-3.8-flash” (provedor fake local, sem chave real); tela
  Chave de IA com cartões de provedores alinhados e selo Grátis. Detalhes vistos e
  corrigidos: botão parar aparecendo junto do enviar, placeholder quebrando linha
  e rótulo “Chave de IA” quebrando na barra inferior.
- Não testado com chave real do usuário (por design: a chave só entra no aparelho
  dele). Publicação/redeploy não feitos nesta etapa.

## Arquivos alterados em relação à v0.1

- `public/index.html`, `public/styles.css`, `public/app.js` — interface nova
- `src/providers.mjs` — BYOK, modelos atuais, fallback de modelo, erros amigáveis
- `src/server.mjs` — endpoints BYOK sem token, `/api/byok/test`, health v0.2
- `test/app.test.mjs` — testes BYOK com provedores fake locais
- `package.json` — versão 0.2.0
- `README.md`, `RELATORIO.md` — novo fluxo documentado

---

# RAEL.AI — Relatório de entrega (v0.1.0, 25/12/2026)

Classificação: **1** funcionando e testado · **2** implementado, aguardando credenciais ·
**3** parcial · **4** bloqueado por limitação técnica/plano gratuito.

## Recursos

| Recurso | Classe | Evidência |
|---|---|---|
| Interface pt-BR responsiva, claro/escuro, abas (Chat, Modelos, Navegador, Construtor, Android, Imagens, Configurações) | 1 | Servidor local respondeu `GET /` com 200; arquivos em `public/` |
| Chat com histórico, nova conversa, parar requisição, anexo de imagem/arquivo com preview, status/erro, streaming SSE | 1 (fluxo) / 2 (resposta de IA) | Teste automatizado: sem provedor, retorna erro honesto via SSE em vez de simular. Resposta real exige chave do usuário |
| CRUD de provedores (cadastrar/editar/ativar/desativar/remover/padrão), presets OpenAI, Gemini, Claude, DeepSeek, Groq, Mistral, OpenRouter, Ollama, personalizado | 1 | Teste automatizado de CRUD; `curl` criou provedor e listou presets |
| Chaves criptografadas AES-256-GCM (`RAEL_MASTER_KEY`), nunca devolvidas ao frontend/logs | 1 | Teste: resposta da API não contém a chave nem `encryptedKey`; ida-e-volta da criptografia |
| Adaptadores reais OpenAI-compatível, Gemini e Claude com streaming; teste de conexão real (`/models`) | 2 | Código chama as APIs oficiais; não testado com chave real (nenhuma fornecida — por design, chave só entra pela interface do app) |
| Navegador remoto Playwright: iniciar, navegar, screenshot ao vivo, clique (coordenadas/seletor), digitar, rolar, teclas, abas, pausar, modo manual, devolver controle, histórico | 1 | Teste real com Chromium local: abriu página de teste, digitou "Israel" no campo, clicou no botão, página respondeu "Olá, Israel", screenshot PNG 1280×800 (13.428 bytes) |
| Navegação em sites externos a partir deste ambiente | 3 | `example.com` falhou com `ERR_TUNNEL_CONNECTION_FAILED`: o proxy deste ambiente bloqueia o túnel do Chromium. Em servidor normal (VM/container) a navegação externa usa a rede direta ou `RAEL_BROWSER_PROXY` |
| Instrução em linguagem natural ao navegador (abre URL/busca + resumo por IA) | 3 | Navegação real implementada; resumo depende de provedor configurado (classe 2) |
| Construtor de sites: gerar arquivos reais, preview em iframe, editor, versões, download .zip | 1 | `curl` gerou "Loja de acessórios para celular" (index/styles/app/README); teste automatizado conferiu preview com "Catálogo" |
| Geração de site usando IA | 2 | Implementado (HTML do provedor, com fallback honesto para template); exige chave |
| Projeto Android Kotlin/Gradle completo + workflow GitHub Actions (`assembleDebug` + artefato APK) + download .zip | 1 (projeto) | Teste automatizado: `MainActivity.kt` e workflow presentes; zip começa com `PK` |
| APK compilado | 4 | Sem Java/Gradle/Android SDK neste ambiente e sem GitHub conectado. Compila no CI após subir o projeto, ou local com Android Studio |
| Imagens: upload/preview/análise via chat; geração via `/images/generations` | 2 | Implementado; exige provedor com modelo de imagem/visão. Sem provedor, erro claro (não simula) |
| Segurança: token admin obrigatório em produção, bloqueio de `file:`/`javascript:`, confirmação para ações sensíveis, sem contornar CAPTCHA/login | 1 | Teste automatizado de URLs bloqueadas; servidor recusa produção sem `RAEL_ADMIN_TOKEN` |
| Publicação externa gratuita | 4 | GitHub/Vercel/Cloudflare não conectados nesta conta. `vercel.json`, `wrangler.toml.example` e `Dockerfile` prontos; passo a passo no README. Nenhuma URL foi inventada |
| Testes automatizados | 1 | `npm test`: **7/7 passando** (health, criptografia, CRUD sem vazar chave, chat honesto, site, Android, zip/segurança) |

## Como rodar

```bash
cd rael-ai
cp .env.example .env   # RAEL_MASTER_KEY e RAEL_ADMIN_TOKEN
npm start              # http://localhost:3000
npm run browser:install  # opcional: Playwright + Chromium
```

## Próximo passo do Israel

1. Conectar **GitHub** (subir este repositório) e, se quiser o frontend em CDN gratuita,
   **Vercel ou Cloudflare Pages**; o backend+navegador vai num container/VM com o `Dockerfile`.
2. Depois do deploy, abrir a RAEL.AI → **Modelos e provedores** → cadastrar **sua** chave de
   API (OpenAI/Gemini/Claude/Groq…) direto no formulário seguro do app → **Testar conexão**.
   Nunca cole a chave em chat.
3. Para o APK: subir um projeto Android gerado para o GitHub e rodar o workflow
   **Compilar APK (debug)** na aba Actions; baixar o artefato `app-debug-apk`.

## v0.3.1 — espelhamento e controle no chat

Correção a partir de teste real no celular (pedido de entrar no Instagram): sessão gratuita fechava com erro técnico cru e não havia espelhamento nem botão de assumir controle visível. Agora o cartão do navegador ao vivo aparece na conversa e na aba Sites (mesma sessão), a sessão é recuperada automaticamente restaurando cookies/URL em memória, erros são em pt-BR simples e login só é pedido quando detectado na página real. 44/44 testes.

## v0.3.2 — clicar, arrastar e digitar no espelhamento

Correção a partir do relato real no celular (“dá pra assumir o navegador, só não dá pra clicar dentro, arrastar ou digitar”). Causas: só havia evento `click`, sem gesto de arrasto, e a digitação só era enviada ao apertar o botão. Agora o cartão usa Pointer Events (com reserva para toque), mapeia coordenadas considerando tamanho natural do screenshot, `object-fit: contain`, bordas e escala; toque curto clica com marcador/ondinha, arrasto vira rolagem remota suave com `touch-action: none`, e a digitação é enviada em tempo real por diferença de texto (acentos, apagar e Enter), exigindo campo editável focado na página real. Senha continua oculta por padrão e fora de chat/log/disco. Screenshot mobile 390×844 conferido com página fake de login: tela espelhada legível, dica “toque = clicar · arraste = rolar”, campo de digitar e botões Mostrar/Apagar/Digitar agora/Enter visíveis. `npm test`: 47/47 passando.

## v0.3.3 — pesquisa na web que não desiste + markdown bonito

Correção a partir do print real no celular: “Pesquise Facebook no Google” retornava “a busca falhou (os buscadores gratuitos recusaram…)” e as respostas mostravam markdown cru (`**negrito**`). Causa provável: DuckDuckGo/Bing recusam o IP do servidor gratuito (Render). Agora a busca tenta 8 rotas públicas sem chave em ordem — Mojeek → DuckDuckGo → Brave Search → Ecosia → Bing → Yahoo Search → DuckDuckGo Lite → Startpage — com User-Agent de navegador comum, pt-BR, timeout de 6s por rota, detecção de recusa (403/captcha/vazio) e log de qual rota funcionou (sem a consulta). Se todas recusarem e houver token Browserless, a busca abre no Google (se ele pediu Google) ou Bing pelo navegador real, extrai os resultados da página observada, cita as fontes e pausa para takeover em captcha/consentimento. Pedidos de site conhecido (Facebook, Instagram, YouTube, WhatsApp Web, Gmail, Google, TikTok, X/Twitter, Mercado Livre, Amazon, Shopee, Netflix, Spotify, GitHub) abrem direto a URL oficial no navegador real — ou no leitor, sem token — em vez de depender de busca. O chat ganhou renderizador de markdown próprio e seguro (`public/markdown.js`): negrito, itálico, código, títulos, listas (preservando o número inicial) e links só http/https, com escape total de HTML (sem XSS do modelo/páginas). Testes novos: parsers dos 6 buscadores com HTML fake, cadeia caindo 403 → captcha → sucesso, atalho do Facebook abrindo facebook.com com cartão ao vivo, busca pelo navegador real citando fonte e markdown sem `**`/sem XSS. Screenshot mobile 390×844 conferido: título, lista numerada, bullets com negrito e links clicáveis legíveis. `npm test`: 52/52 passando. Não testado com token/chave reais nem publicado nesta etapa.

## v0.3.4 — captcha menos frequente e resolução manual que funciona

Relato do Israel: “Toda vez que entra na internet pede o captcha, eu
seleciono tudo e dá erro, por quê?” Causas atacadas sem nenhum contorno de
segurança (sem resolvedor de captcha, sem stealth, sem proxy para mascarar
IP): (1) a busca pelo navegador real podia abrir o Google, o buscador que
mais desafia servidor/automação — agora a pesquisa usa primeiro a cadeia
de buscadores/leitor e sites conhecidos direto, e o navegador real é
último recurso com aviso, preferindo Mojeek e depois Bing; (2) durante a
resolução, polling/observação e a expiração da sessão gratuita (~2 min)
podiam reiniciar a página e invalidar a seleção — agora o captcha
detectado congela o agente, mantém a mesma sessão com espelhamento leve e
mais nítido (qualidade 88), botão “Atualizar tela” que só tira screenshot
sem recarregar, dica e contagem com aviso; se expirar mesmo assim, restaura
cookies/URL, mantém o controle manual e explica que pode pedir de novo;
(3) sessão configurada em pt-BR/America/Sao_Paulo para coerência de
idioma/região. Mensagem honesta na tela: o site desconfia porque o
navegador fica num servidor, não no celular dele. Testes novos com fakes:
busca sem Google, agente congelado e toque manual chegando à página,
expiração durante o captcha restaurando e avisando, interface do captcha.
55/55 testes passando. Nada publicado nesta etapa.
