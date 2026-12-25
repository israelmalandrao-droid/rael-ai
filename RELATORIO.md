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
