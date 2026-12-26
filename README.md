# RAEL.AI

Sua IA em português brasileiro: conversa, criação de sites, projeto de aplicativo
Android, imagens e navegador da IA. Código real e executável — sem respostas
simuladas: sem chave configurada, a RAEL.AI avisa o que falta em vez de fingir.

## Como usar (v0.2.2 — simples, sem token)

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
- **Chave de IA** — escolher provedor (Gemini e Groq gratuitos em destaque; também
  OpenRouter, OpenAI, Claude, DeepSeek, Mistral, Ollama local e compatível OpenAI),
  colar a chave e testar de verdade.
- **Sites** — descreva e gere arquivos reais, com prévia, editor e download `.zip`.
  Com a chave salva, a IA desenha o site; sem chave, usa o modelo pronto.
- **Android** — gera o projeto Kotlin/Gradle completo com workflow do GitHub Actions
  que compila o APK debug e entrega como artefato.
- **Imagens** — analisar imagem pelo chat (funciona com Gemini gratuito); gerar
  imagem exige provedor com modelo de imagem (ex.: OpenAI).
- **Ajustes** — tema claro/escuro, status do servidor, navegador da IA e área
  avançada (token do servidor).

## Modo avançado (opcional)

Quem administra o servidor pode salvar provedores no servidor (chaves criptografadas
com AES-256-GCM via `RAEL_MASTER_KEY`) e usar o navegador remoto Playwright. Essas
áreas exigem `RAEL_ADMIN_TOKEN` — para conversar, **não** precisa.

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
