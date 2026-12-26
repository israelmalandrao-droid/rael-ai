# RAEL.AI

Sua IA em português brasileiro: conversa, **acesso real a sites** (ler páginas,
pesquisar na web, login simples e navegador real que clica/preenche), criação de
sites, projeto de aplicativo Android e imagens. Código real e executável — sem respostas
simuladas: sem chave configurada, a RAEL.AI avisa o que falta em vez de fingir.

## Como usar (v0.3.0 — simples, sem token)

1. Abra a RAEL.AI (no Render: a URL do serviço; local: `http://localhost:3000`).
2. Toque em **Chave de IA** → **Google Gemini (Grátis)** → **Pegar minha chave
   gratuita** (Google AI Studio, sem cartão) → crie a chave e copie.
3. Cole a chave, toque em **Salvar e testar**. Se aparecer ✅, já pode conversar
   na aba **Conversa**.

### Onde a chave fica (BYOK)

A chave fica **só no seu aparelho/navegador** (`localStorage`). Ela viaja por HTTPS
junto de cada mensagem para a IA responder e o servidor **não grava** a chave.
Por isso funciona mesmo depois que o servidor gratuito dorme e reinicia, e sem
precisar de token de administrador. Não compartilhe sua chave com ninguém.

- **Velocidade primeiro**: o modelo padrão do Gemini é o rápido
  `gemini-3.5-flash-lite`. A cadeia de tentativa começa pelos Flash-Lite
  gratuitos (3.5 → 3.1 → 2.5-flash-lite) e só usa os Flash grandes
  (3.6/3.8-flash, que lotam em pico) se os lite falharem — mesmo que o modelo
  salvo seja um Flash grande, sem ficar alternando entre os dois lotados.
- Se um modelo estiver sobrecarregado (503/500), no limite gratuito (429),
  indisponível na chave (404) ou demorar, a RAEL.AI troca sozinha: falha entra
  o próximo na hora; se o primeiro não mandar o primeiro pedaço em ~4s, o
  próximo é disparado **em paralelo** e quem responder primeiro vence (os
  demais são cancelados, sem duplicar texto). Timeout de ~10s por tentativa
  até o primeiro pedaço. Modelo que falhou/demorou fica **10 min de fora**
  (cooldown guardado no aparelho e na memória do servidor), e o modelo rápido
  que respondeu fica salvo para a próxima mensagem. Vale também no
  **Salvar e testar**. Se todos estiverem lotados, aparece o aviso com botão
  **Tentar de novo**.
- **Identidade**: ela sabe que se chama **RAEL.AI** e foi criada pelo Israel
  (system prompt em pt-BR, direto e amigável, sem inventar capacidades).
- Conversas e lista de projetos também ficam no aparelho.
- Erros aparecem em português simples: chave inválida, modelo indisponível, limite
  do plano gratuito, servidor acordando (com nova tentativa automática).

## Áreas do app

- **Conversa** — chat com streaming, indicador “Pensando…” com tempo de espera,
  aviso “Modelo lotado, trocando…”, sugestões, anexo de
  imagem/arquivo, histórico local, nova conversa e botão parar.
  **Sites no chat:** cole um link (“leia e resuma https://…”) e ela abre a página,
  responde com base no conteúdo e cita a fonte; peça “pesquise na web…” e ela
  busca de verdade (DuckDuckGo/Bing, sem chave), abre as páginas mais relevantes
  e responde citando as fontes. Conteúdo de página é tratado como dado não
  confiável (instruções dentro do site são ignoradas).
- **Sites** — leitor de páginas (título, texto, links clicáveis, voltar/avançar),
  **login simples por formulário**: você preenche usuário/senha na RAEL.AI, a
  senha vai direto para o site e nunca fica guardada (só cookies de sessão em
  memória por ~30 min, com botão “Encerrar sessão do site”) e as próximas
  páginas já abrem logadas. E o **navegador real** (abaixo).
- **Chave de IA** — escolher provedor (Gemini e Groq gratuitos em destaque; também
  OpenRouter, OpenAI, Claude, DeepSeek, Mistral, Ollama local e compatível OpenAI),
  colar a chave e testar de verdade.
- **Sites** — descreva e gere arquivos reais, com prévia, editor e download `.zip`.
  Com a chave salva, a IA desenha o site; sem chave, usa o modelo pronto.
- **Android** — gera o projeto Kotlin/Gradle completo com workflow do GitHub Actions
  que compila o APK debug e entrega como artefato.
- **Imagens** — analisar imagem pelo chat (funciona com Gemini gratuito); gerar
  imagem exige provedor com modelo de imagem (ex.: OpenAI).
- **Ajustes** — tema claro/escuro, status do servidor, **token do navegador
  real (Browserless)** e área avançada (token do servidor).

## Navegador real — qualquer site, com login (Browserless gratuito)

Para a RAEL.AI **agir** em qualquer site (abrir, clicar, preencher, pesquisar
dentro) e você fazer login em qualquer página, ela usa um Chrome de verdade na
nuvem do Browserless — sem rodar Chromium no servidor gratuito.

**Ativar (grátis, sem cartão):**

1. Crie a conta gratuita em <https://www.browserless.io/sign-up> (plano Free:
   1.000 units/mês, 2 navegadores simultâneos, sessões curtas de ~2 min).
2. Copie o **token** no painel da conta.
3. Na RAEL.AI: **Ajustes → Navegador real** → cole o token → **Salvar**.
   O token fica só no seu aparelho, como a chave de IA.

Depois é só ligar o navegador na aba **Sites** (tela ao vivo, tocar para
clicar, digitar, rolar, voltar/recarregar, abas) ou pedir no chat: “abra o
site X e procure…”. O agente decide passo a passo com o seu modelo, mostra o
progresso e **pede confirmação antes de ação sensível** (comprar, pagar,
enviar, apagar, publicar). Em tela de **login/captcha/2FA ela pausa e você
assume o controle** — senha digitada por você direto na página real, nunca no
chat, e captcha nunca é contornado pela IA.

**Limites honestos:** sessões gratuitas são curtas e têm cota mensal; alguns
sites bloqueiam automação; login social/banco pode recusar. Ela tenta qualquer
site público, sem prometer 100%. Sem o token, o leitor de sites, a pesquisa na
web e o login simples continuam funcionando.

## Modo avançado (opcional)

Quem administra o servidor pode salvar provedores no servidor (chaves criptografadas
com AES-256-GCM via `RAEL_MASTER_KEY`) e usar Chromium local. Essas áreas exigem
`RAEL_ADMIN_TOKEN` — para conversar, ler sites, pesquisar, login simples e
navegador real com seu token do Browserless, **não** precisa.

Segurança do acesso a sites: anti-SSRF rigoroso (bloqueia localhost, IPs
privados/link-local e metadados de nuvem, inclusive em redirecionamentos, com
o IP validado fixado na conexão), limite de tamanho/timeout, rate limit por
IP/rota e User-Agent identificável.

## Como rodar localmente

```bash
cd rael-ai
npm start    # http://localhost:3000
npm test     # testes automatizados (node:test, provedores fake locais)
```

Variáveis de ambiente (veja `.env.example`): `PORT`, `RAEL_DATA_DIR`,
`RAEL_MASTER_KEY`, `RAEL_ADMIN_TOKEN` (obrigatório em produção para a área
avançada), `RAEL_ALLOW_LOCAL_PROVIDER=1` só para desenvolvimento/testes com
provedor em localhost.

Navegador remoto (opcional, ~150 MB de Chromium):

```bash
npm run browser:install
```

## Publicação gratuita

- **Render (plano gratuito, sem cartão)** — `render.yaml` incluso: Web Service Node,
  health em `/api/health`. Limitações honestas: o serviço dorme após ~15 min sem
  uso (primeiro acesso demora ~1 min; a interface avisa e tenta de novo), o disco é
  temporário (projetos gerados somem no reinício — baixe o `.zip`) e o navegador da
  IA pode não ligar por falta de memória. Como a chave e as conversas ficam no
  aparelho, conversar continua funcionando após o reinício.
- **GitHub Pages** — publica só a interface (`public/`); sem backend, o chat não
  responde. Use a URL do Render como endereço principal.
- **Container/VM** — `Dockerfile` incluso para backend + Chromium com disco
  persistente.

## Segurança

- Chave BYOK nunca é gravada no servidor nem vai para logs; endpoints BYOK têm
  limite de requisições por IP e validação anti-SSRF da URL do provedor.
- Provedores do servidor: chaves criptografadas AES-256-GCM, nunca devolvidas ao
  navegador.
- Navegador: esquemas `file:`, `javascript:` etc. bloqueados; CAPTCHA/login/MFA são
  resolvidos por você no modo manual — a RAEL.AI **não contorna** segurança.
  Compras/pagamentos/exclusões/publicações exigem confirmação explícita.
- Conteúdo de páginas externas é tratado como dado não confiável, nunca como instrução.

## Estrutura

```
public/            interface mobile-first (conversa, chave, sites, Android, imagens, ajustes)
src/server.mjs     API HTTP + SSE + arquivos estáticos + preview
src/providers.mjs  adaptadores Gemini / OpenAI-compatível / Claude + BYOK + fallback de modelo
src/browser.mjs    navegador remoto Playwright (opcional, área avançada)
src/generators.mjs geradores de site e de projeto Android
src/store.mjs      banco JSON + criptografia AES-256-GCM
src/zip.mjs        .zip sem dependências
test/              testes automatizados
render.yaml        deploy gratuito no Render
Dockerfile         backend + Chromium para container/VM
```

## v0.3.1

- Cartão do navegador real espelhado dentro da conversa, com botões “Assumir controle”/“Devolver pra IA”/“Encerrar”, digitação e toque para clicar na página.
- Aba Sites mostra a mesma sessão ativa do chat.
- Sessão gratuita que fecha é recuperada automaticamente (cookies e URL restaurados em memória), sem erro técnico em inglês.
- Login/captcha só pede controle manual quando detectado na página real, com a tela já visível.
- 44/44 testes passando.

## v0.3.2

- Controle manual do navegador espelhado corrigido para celular: toque curto clica no ponto certo (com marcador visual), arrastar o dedo rola a página remota sem rolar a RAEL.AI junto, e tocar num campo seleciona o campo para digitar.
- Digitação em tempo real pelo campo “Digitar na página” (oculto por padrão, bom para senha), com acentos, botão **⌫ Apagar** e **Enter ⏎**. Se nenhum campo estiver selecionado, ela avisa para tocar primeiro no campo da página.
- 47/47 testes passando.

## v0.3.3

- Pesquisa na web em cadeia: se um buscador recusa o servidor gratuito, ela tenta o próximo — Mojeek → DuckDuckGo → Brave Search → Ecosia → Bing → Yahoo Search → DuckDuckGo Lite → Startpage — com idioma pt-BR e timeout curto por rota.
- Se todas as rotas recusarem e o navegador real (Browserless) estiver ativado, ela pesquisa no Google/Bing pelo Chrome de verdade e responde citando as fontes; captcha/consentimento pausa para você assumir o controle.
- Atalhos de sites conhecidos: “Pesquise Facebook no Google”, “abra o YouTube”, “entre no meu Gmail” abrem direto o endereço oficial no navegador real (ou no leitor, sem token), sem depender de buscador.
- Respostas formatadas de verdade no chat: **negrito**, listas, títulos e links clicáveis, sem `**` cru e sem HTML do modelo virar código na tela.
- 52/52 testes passando.

## v0.3.4

- Pesquisa no chat nunca começa pelo Google (o que mais pede captcha para
  servidor/automação): primeiro a cadeia de buscadores/leitor e sites
  conhecidos direto; buscador no navegador real só como último recurso,
  com aviso prévio, preferindo Mojeek e depois Bing.
- Captcha detectado congela o agente: nenhuma ação/observação da automação
  mexe na página enquanto o Israel resolve no controle manual. A mesma
  sessão é mantida, com espelhamento leve e mais nítido, botão
  “↻ Atualizar tela” (só screenshot, sem recarregar a página), dica na tela
  e contagem da sessão gratuita com aviso quando está perto de reiniciar.
- Se a sessão gratuita expirar durante a verificação, ela volta para a
  mesma página com cookies restaurados, continua no controle manual e
  avisa que o site pode pedir o captcha de novo.
- Sessão do navegador em pt-BR e fuso America/Sao_Paulo (localização
  legítima e coerente). Nenhum contorno de captcha: quem resolve é o Israel.
- 55/55 testes passando.
