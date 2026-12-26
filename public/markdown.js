/* RAEL.AI v0.3.3 — markdown simples e seguro para as bolhas do chat.
   Renderiza negrito, itálico, código, títulos, listas e links clicáveis.
   Tudo é escapado antes: HTML do modelo ou de páginas nunca vira HTML. */
(function (root) {
  'use strict';

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function safeUrl(raw) {
    const url = String(raw || '').trim();
    if (!/^https?:\/\/[^\s<>"']+$/i.test(url)) return null;
    return url.replace(/[).,;:!?]+$/, '');
  }

  /** Formatação dentro de uma linha (já escapada). */
  function inline(escaped) {
    let out = escaped;
    // Código primeiro: o conteúdo dele não recebe outra formatação.
    const codes = [];
    out = out.replace(/`([^`\n]+)`/g, (_, code) => {
      codes.push(code);
      return `\u0000${codes.length - 1}\u0000`;
    });
    // Links viram placeholders para a formatação não mexer no HTML deles.
    const links = [];
    const stashLink = (html) => {
      links.push(html);
      return `\u0001${links.length - 1}\u0001`;
    };
    // Links [texto](url) — só http/https.
    out = out.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, label, url) => {
      const safe = safeUrl(url);
      return safe ? stashLink(`<a href="${safe}" target="_blank" rel="noopener noreferrer">${label}</a>`) : label;
    });
    // URLs soltas viram links clicáveis.
    out = out.replace(/(^|[\s(])(https?:\/\/[^\s<]+)/g, (m, before, url) => {
      const safe = safeUrl(url);
      if (!safe) return m;
      const tail = url.slice(safe.length);
      return `${before}${stashLink(`<a href="${safe}" target="_blank" rel="noopener noreferrer">${safe}</a>`)}${tail}`;
    });
    out = out
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/(^|[^_\w])_([^_\n]+)_/g, '$1<em>$2</em>');
    out = out.replace(/\u0001(\d+)\u0001/g, (_, i) => links[Number(i)]);
    out = out.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
    return out;
  }

  /**
   * Markdown → HTML seguro. Blocos: títulos (#), listas (-, *, 1.),
   * citação (>), código cercado (```) e parágrafos.
   */
  function renderMarkdown(text) {
    const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
    const html = [];
    let list = null; // 'ul' | 'ol'
    let paragraph = [];
    let codeBlock = null;

    const flushParagraph = () => {
      if (!paragraph.length) return;
      html.push(`<p>${paragraph.map(l => inline(escapeHtml(l))).join('<br>')}</p>`);
      paragraph = [];
    };
    const closeList = () => {
      if (list) { html.push(`</${list}>`); list = null; }
    };

    for (const rawLine of lines) {
      const line = rawLine.replace(/\s+$/, '');
      if (codeBlock !== null) {
        if (/^```/.test(line.trim())) {
          html.push(`<pre><code>${escapeHtml(codeBlock.join('\n'))}</code></pre>`);
          codeBlock = null;
        } else codeBlock.push(rawLine);
        continue;
      }
      if (/^```/.test(line.trim())) {
        flushParagraph(); closeList();
        codeBlock = [];
        continue;
      }
      const trimmed = line.trim();
      if (!trimmed) { flushParagraph(); closeList(); continue; }

      const heading = /^(#{1,4})\s+(.+)$/.exec(trimmed);
      if (heading) {
        flushParagraph(); closeList();
        const level = Math.min(4, heading[1].length + 2); // # vira h3 na bolha
        html.push(`<h${level}>${inline(escapeHtml(heading[2]))}</h${level}>`);
        continue;
      }
      const bullet = /^[-*•]\s+(.+)$/.exec(trimmed);
      const numbered = /^\d{1,3}[.)]\s+(.+)$/.exec(trimmed);
      if (bullet || numbered) {
        flushParagraph();
        const kind = bullet ? 'ul' : 'ol';
        if (list !== kind) {
          closeList();
          const start = numbered ? Number(/^\d{1,3}/.exec(trimmed)[0]) : 1;
          html.push(kind === 'ol' && start !== 1 ? `<ol start="${start}">` : `<${kind}>`);
          list = kind;
        }
        html.push(`<li>${inline(escapeHtml((bullet || numbered)[1]))}</li>`);
        continue;
      }
      const quote = /^>\s?(.+)$/.exec(trimmed);
      if (quote) {
        flushParagraph(); closeList();
        html.push(`<blockquote>${inline(escapeHtml(quote[1]))}</blockquote>`);
        continue;
      }
      closeList();
      paragraph.push(trimmed);
    }
    if (codeBlock !== null) html.push(`<pre><code>${escapeHtml(codeBlock.join('\n'))}</code></pre>`);
    flushParagraph();
    closeList();
    return html.join('');
  }

  const api = { renderMarkdown, escapeHtml };
  root.RaelMarkdown = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
