const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slugify = (s) => String(s || 'projeto').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'projeto';

function inferTitle(desc, fallback) {
  const cut = (s) => s.split(/\s+(?:para|com|que|e\s+botão)\s+/i)[0].trim();
  const m = desc.match(/(?:chamad[oa]|nome[:\s]+)["“']?([\p{L}\p{N} .&-]{2,40})/iu);
  if (m) return cut(m[1]);
  const loja = desc.match(/loja de ([\p{L} ]{3,40})/iu);
  if (loja) return 'Loja de ' + loja[1].split(/\s+com\s+/i)[0].trim();
  return fallback;
}

/** Gera um site real (HTML/CSS/JS) a partir da descrição, com template inteligente local. */
export function generateSite(description) {
  const desc = String(description || '').trim();
  if (!desc) throw new Error('Descreva o site que você quer.');
  const title = inferTitle(desc, 'Meu Site');
  const isStore = /loja|cat[aá]logo|produto|venda/i.test(desc);
  const whatsapp = /whatsapp/i.test(desc);
  const dark = /escuro|dark|preto/i.test(desc);
  const accent = /azul/i.test(desc) ? '#2563eb' : /verde/i.test(desc) ? '#16a34a' : /vermelho/i.test(desc) ? '#dc2626' : /roxo|violeta/i.test(desc) ? '#7c3aed' : '#0f766e';
  const products = isStore ? `
    <section id="catalogo"><h2>Catálogo</h2><div class="grid">
      ${['Produto em destaque', 'Mais vendido', 'Novidade', 'Oferta da semana', 'Edição limitada', 'Clássico'].map((n, i) => `
      <article class="card"><div class="thumb">${['📱', '🎧', '🔌', '⌚', '🔋', '🛡️'][i]}</div><h3>${n}</h3>
      <p>Descrição editável do item ${i + 1}. Troque nome, foto e preço no editor da RAEL.AI.</p>
      <strong>R$ ${(29 + i * 20).toFixed(2).replace('.', ',')}</strong>
      <button onclick="pedir('${n}')">Pedir agora</button></article>`).join('')}
    </div></section>` : '';
  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc.slice(0, 150))}">
<link rel="stylesheet" href="styles.css"></head>
<body>
<header><a class="logo" href="#">${esc(title)}</a><nav>
<a href="#inicio">Início</a>${isStore ? '<a href="#catalogo">Catálogo</a>' : ''}<a href="#sobre">Sobre</a><a href="#contato">Contato</a>
<button id="theme" aria-label="Alternar tema">🌙</button></nav></header>
<main>
<section id="inicio" class="hero"><h1>${esc(title)}</h1><p>${esc(desc)}</p>
<a class="cta" href="${isStore ? '#catalogo' : '#contato'}">${isStore ? 'Ver produtos' : 'Fale conosco'}</a></section>
${products}
<section id="sobre"><h2>Sobre</h2><p>Site gerado pela RAEL.AI a partir da sua descrição. Edite este texto, as cores e as seções no Construtor de Sites — cada edição cria uma nova versão.</p></section>
<section id="contato"><h2>Contato</h2>
<form onsubmit="return enviar(event)"><label>Nome<input required name="nome"></label>
<label>E-mail<input required type="email" name="email"></label>
<label>Mensagem<textarea required name="mensagem"></textarea></label>
<button>Enviar</button><p id="ok" role="status"></p></form></section>
</main>
<footer>© <span id="ano"></span> ${esc(title)} · Feito com RAEL.AI</footer>
${whatsapp ? '<a class="whats" href="https://wa.me/5500000000000?text=Ol%C3%A1!" target="_blank" rel="noopener" aria-label="WhatsApp">💬</a>' : ''}
<script src="app.js"></script></body></html>`;
  const css = `:root{--accent:${accent};--bg:${dark ? '#0b1220' : '#ffffff'};--fg:${dark ? '#e5e7eb' : '#111827'};--muted:${dark ? '#94a3b8' : '#6b7280'};--card:${dark ? '#111827' : '#f9fafb'}}
body.dark{--bg:#0b1220;--fg:#e5e7eb;--muted:#94a3b8;--card:#111827}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--fg);line-height:1.6}
header{position:sticky;top:0;display:flex;justify-content:space-between;align-items:center;padding:14px 5vw;background:var(--bg);border-bottom:1px solid #0002;z-index:10}
.logo{font-weight:800;font-size:1.25rem;color:var(--fg);text-decoration:none}nav{display:flex;gap:18px;align-items:center}nav a{color:var(--fg);text-decoration:none}
main{max-width:1100px;margin:auto;padding:0 5vw 60px}section{padding:48px 0}
.hero{text-align:center;padding:90px 0}.hero h1{font-size:clamp(2.2rem,6vw,4rem);margin:.2em 0}.hero p{color:var(--muted);max-width:640px;margin:auto}
.cta,button{display:inline-block;margin-top:20px;background:var(--accent);color:#fff;border:0;padding:12px 22px;border-radius:999px;font-weight:700;cursor:pointer;text-decoration:none}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:18px}
.card{background:var(--card);border:1px solid #0001;border-radius:18px;padding:20px}.thumb{font-size:3rem}
form{display:grid;gap:14px;max-width:520px}input,textarea{width:100%;padding:11px;border-radius:10px;border:1px solid #0003;background:var(--bg);color:var(--fg)}
footer{text-align:center;color:var(--muted);padding:30px}.whats{position:fixed;right:20px;bottom:20px;background:#25d366;color:#fff;width:58px;height:58px;border-radius:50%;display:grid;place-items:center;font-size:1.6rem;text-decoration:none}
@media(max-width:640px){nav a{display:none}}`;
  const js = `document.getElementById('ano').textContent=new Date().getFullYear();
document.getElementById('theme').onclick=()=>document.body.classList.toggle('dark');
function pedir(nome){alert('Pedido: '+nome+'\\nConecte seu WhatsApp/checkout editando app.js.');}
function enviar(e){e.preventDefault();document.getElementById('ok').textContent='Mensagem registrada localmente. Conecte um backend/formulário para receber de verdade.';e.target.reset();return false;}`;
  return {
    title, slug: slugify(title),
    files: {
      'index.html': html, 'styles.css': css, 'app.js': js,
      'README.md': `# ${title}\n\nGerado pela RAEL.AI.\n\nDescrição original: ${desc}\n\n## Publicar grátis\n- Arraste esta pasta para o Netlify Drop, ou\n- Suba para um repositório GitHub e ative GitHub Pages / Cloudflare Pages / Vercel.\n`,
    },
  };
}

/** Gera projeto Android real (Kotlin, sem dependências pesadas) + workflow de CI que compila o APK. */
export function generateAndroid(description) {
  const desc = String(description || '').trim();
  if (!desc) throw new Error('Descreva o aplicativo Android.');
  const title = inferTitle(desc, 'Meu App');
  const slug = slugify(title).replace(/-/g, '');
  const pkg = `ai.rael.${slug}`;
  const pkgPath = pkg.replace(/\./g, '/');
  const files = {
    'settings.gradle.kts': `pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }\ndependencyResolutionManagement { repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS); repositories { google(); mavenCentral() } }\nrootProject.name = "${slug}"\ninclude(":app")\n`,
    'build.gradle.kts': `plugins {\n    id("com.android.application") version "8.5.2" apply false\n    id("org.jetbrains.kotlin.android") version "1.9.24" apply false\n}\n`,
    'gradle.properties': 'org.gradle.jvmargs=-Xmx2g\nandroid.useAndroidX=false\nkotlin.code.style=official\n',
    'app/build.gradle.kts': `plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }\n\nandroid {\n    namespace = "${pkg}"\n    compileSdk = 34\n    defaultConfig {\n        applicationId = "${pkg}"\n        minSdk = 24\n        targetSdk = 34\n        versionCode = 1\n        versionName = "1.0"\n    }\n    buildTypes { release { isMinifyEnabled = false } }\n    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }\n    kotlinOptions { jvmTarget = "17" }\n}\n`,
    'app/src/main/AndroidManifest.xml': `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n    <uses-permission android:name="android.permission.INTERNET" />\n    <application android:label="@string/app_name" android:theme="@android:style/Theme.Material.Light.NoActionBar" android:allowBackup="true">\n        <activity android:name=".MainActivity" android:exported="true">\n            <intent-filter><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent-filter>\n        </activity>\n    </application>\n</manifest>\n`,
    [`app/src/main/java/${pkgPath}/MainActivity.kt`]: `package ${pkg}\n\nimport android.app.Activity\nimport android.graphics.Color\nimport android.os.Bundle\nimport android.view.Gravity\nimport android.widget.*\n\n/**\n * ${title} — gerado pela RAEL.AI.\n * Descrição original: ${desc.replace(/\*\//g, '')}\n */\nclass MainActivity : Activity() {\n    override fun onCreate(savedInstanceState: Bundle?) {\n        super.onCreate(savedInstanceState)\n        val root = LinearLayout(this).apply {\n            orientation = LinearLayout.VERTICAL\n            gravity = Gravity.CENTER\n            setPadding(64, 64, 64, 64)\n            setBackgroundColor(Color.WHITE)\n        }\n        val titulo = TextView(this).apply { text = "${title.replace(/"/g, '')}"; textSize = 28f; gravity = Gravity.CENTER }\n        val texto = TextView(this).apply {\n            text = "App gerado pela RAEL.AI. Edite MainActivity.kt para implementar: ${desc.replace(/"/g, '').slice(0, 180)}"\n            textSize = 16f; gravity = Gravity.CENTER; setPadding(0, 32, 0, 32)\n        }\n        var cliques = 0\n        val contador = TextView(this).apply { text = "Toques: 0"; gravity = Gravity.CENTER }\n        val botao = Button(this).apply {\n            text = "Começar"\n            setOnClickListener { cliques++; contador.text = "Toques: $cliques" }\n        }\n        root.addView(titulo); root.addView(texto); root.addView(botao); root.addView(contador)\n        setContentView(root)\n    }\n}\n`,
    'app/src/main/res/values/strings.xml': `<?xml version="1.0" encoding="utf-8"?>\n<resources><string name="app_name">${esc(title)}</string></resources>\n`,
    '.github/workflows/android.yml': `name: Compilar APK (debug)\non:\n  workflow_dispatch:\n  push:\n    branches: [main]\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: actions/setup-java@v4\n        with: { distribution: temurin, java-version: '17' }\n      - uses: android-actions/setup-android@v3\n      - uses: gradle/actions/setup-gradle@v4\n        with: { gradle-version: '8.7' }\n      - name: Compilar APK debug\n        run: gradle :app:assembleDebug --stacktrace\n      - uses: actions/upload-artifact@v4\n        with:\n          name: app-debug-apk\n          path: app/build/outputs/apk/debug/app-debug.apk\n`,
    'README.md': `# ${title} (Android)\n\nGerado pela RAEL.AI. Descrição: ${desc}\n\n## Como gerar o APK\n1. Suba esta pasta para um repositório no GitHub.\n2. Aba **Actions** → workflow **Compilar APK (debug)** → Run workflow.\n3. Baixe o artefato \`app-debug-apk\` (contém o .apk instalável).\n\nLocalmente (com Android Studio/SDK + Gradle 8.7): \`gradle :app:assembleDebug\`\n\n> O APK só existe depois da compilação no CI ou local — este pacote é o código-fonte completo.\n`,
  };
  return { title, slug, package: pkg, files };
}
