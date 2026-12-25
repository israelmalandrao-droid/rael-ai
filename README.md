# RAEL.AI

Plataforma web de IA em português brasileiro: chat com vários provedores, navegador
remoto real com controle manual, construtor de sites, gerador de projetos Android e
geração/análise de imagens. Código real e executável — sem respostas simuladas: sem
provedor configurado, a RAEL.AI avisa o que falta em vez de fingir.

## Arquitetura (simples, barata, evolutiva)

- **Frontend**: HTML/CSS/JS vanilla responsivo (celular e computador), tema claro/escuro,
  em `public/`. Sem build — hospeda grátis em Cloudflare Pages / Vercel / GitHub Pages.
- **Backend**: Node.js ≥ 20 **sem dependências obrigatórias** (`src/server.mjs`),
  HTTP + SSE para streaming do chat e progresso.
- **Provedores de IA** (`src/providers.mjs`): adaptador genérico compatível com OpenAI
  (OpenAI, DeepSeek, Groq, Mistral, OpenRouter, Ollama local e compatíveis) + adaptadores
  próprios para **Google Gemini** e **Anthropic Claude**, todos com streaming real.
- **Armazenamento**: arquivo JSON local (`data/db.json`) + projetos em `data/projects/`.
  Caminho de evolução documentado: trocar `src/store.mjs` por Supabase/Postgres mantendo
  a mesma interface (`loadDb/saveDb`).
- **Navegador remoto** (`src/browser.mjs`): Playwright/Chromium opcional, com screenshot
  ao vivo (polling), clique/digitação/rolagem/teclas, abas, pausa, modo manual
  (mouse/teclado por coordenadas sobre a tela) e histórico de ações.
- **Sites/Android** (`src/generators.mjs`): geram arquivos reais; sites têm preview,
  editor, versões e download `.zip`; Android gera projeto Kotlin/Gradle completo +
  workflow do GitHub Actions que compila o APK debug.

## Segurança

- Chaves de API **criptografadas no servidor com AES-256-GCM** usando `RAEL_MASTER_KEY`
  do ambiente; nunca são devolvidas ao frontend, nunca vão para logs nem para o repositório.
  Remover o provedor apaga a chave e ela para de ser usada imediatamente.
- `RAEL_ADMIN_TOKEN`: token de acesso à API/interface. **Obrigatório em produção**
  (o servidor se recusa a subir sem ele, salvo `RAEL_ALLOW_NO_AUTH=1` explícito).
- Navegador: esquemas `file:`, `javascript:` etc. bloqueados; CAPTCHA/login/MFA são
  resolvidos por você no modo manual — a RAEL.AI **não contorna** segurança.
  Compras/pagamentos/exclusões/publicações exigem confirmação explícita.
- Conteúdo de páginas externas é tratado como dado não confiável, nunca como instrução.
- Senhas de sites nunca são armazenadas: você faz login direto na sessão do navegador.

## Como rodar localmente

```bash
cd rael-ai
cp .env.example .env   # preencha RAEL_MASTER_KEY e RAEL_ADMIN_TOKEN
npm start              # http://localhost:3000
npm test               # testes automatizados (node:test)
```

Navegador remoto (opcional, ~150 MB de Chromium):

```bash
npm run browser:install
```

Depois abra a interface → **Modelos e provedores** → cadastre um provedor com **sua**
chave de API (OpenAI, Gemini, Claude, Groq…) → **Testar conexão** → converse no Chat.
Nunca cole chaves em chats ou no código; só no formulário da própria RAEL.AI.

## Publicação gratuita (honesto sobre limites)

| Parte | Onde roda grátis | Observação |
|---|---|---|
| Frontend (`public/`) | Cloudflare Pages, Vercel, GitHub Pages | `vercel.json` e `wrangler.toml.example` inclusos |
| Backend (chat/provedores/projetos) | Container/VM com plano gratuito ou barato, via `Dockerfile` | Precisa de disco persistente para `data/` e das variáveis de ambiente |
| Navegador persistente | **Não** roda em serverless gratuito (Vercel/Cloudflare Workers) | Exige o mesmo container/VM do backend (imagem Playwright) ou serviço de navegador remoto |
| APK Android | GitHub Actions (grátis em repo público; minutos inclusos em repo privado) | Workflow gerado em cada projeto Android |
| Banco | JSON local no volume | Evolução: Supabase (Postgres) trocando `src/store.mjs` |

Passo a passo sugerido:
1. Suba este repositório para o **GitHub** (sua conta).
2. Frontend: conecte o repo na **Vercel** ou **Cloudflare Pages** (pasta de saída `public`).
3. Backend+navegador: faça deploy do `Dockerfile` em um serviço de container/VM,
   definindo `RAEL_MASTER_KEY`, `RAEL_ADMIN_TOKEN` e volume para `/app/data`.
4. Acesse a URL do backend (a interface já vem servida por ele) e cadastre seu provedor.

> Sem contas conectadas (GitHub/Vercel/Cloudflare) nada disso é publicado automaticamente —
> e a RAEL.AI nunca inventa URL de publicação.

## Limitações conhecidas desta versão

- Um usuário (token de admin único); multiusuário exige autenticação + banco (Supabase).
- Screenshot do navegador por polling (~1,2 s), não vídeo WebRTC.
- Geração de imagem só em provedores compatíveis com OpenAI (`/images/generations`);
  análise de imagem depende de modelo de visão do provedor escolhido.
- APK só após compilação no CI/local com Android SDK — o pacote gerado é o código-fonte.

## Estrutura

```
public/            interface (chat, provedores, navegador, construtor, Android, imagens)
src/server.mjs     API HTTP + SSE + arquivos estáticos + preview
src/providers.mjs  adaptadores OpenAI-compatível / Gemini / Claude
src/browser.mjs    navegador remoto Playwright (opcional)
src/generators.mjs geradores de site e de projeto Android
src/store.mjs      banco JSON + criptografia AES-256-GCM
src/zip.mjs        .zip sem dependências
test/              testes automatizados
Dockerfile         backend + Chromium para container/VM
```
