/* RAEL.AI v0.3.2 — gestos puros do navegador espelhado (testáveis sem DOM). */
(function (root) {
  'use strict';

  function finite(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  }

  /**
   * Converte um toque na imagem exibida para coordenadas do viewport remoto.
   * Leva em conta object-fit: contain (faixas vazias/bordas), o tamanho
   * natural do screenshot e uma escala diferente do viewport (ex.: retina).
   */
  function mapPoint(input = {}) {
    const rect = input.rect || {};
    const rectWidth = finite(rect.width, 0);
    const rectHeight = finite(rect.height, 0);
    if (!rectWidth || !rectHeight) return null;

    const viewport = input.viewport || {};
    const viewportWidth = finite(viewport.width, 430);
    const viewportHeight = finite(viewport.height, 932);
    const natural = input.natural || {};
    const naturalWidth = finite(natural.width, viewportWidth);
    const naturalHeight = finite(natural.height, viewportHeight);

    const scale = Math.min(rectWidth / naturalWidth, rectHeight / naturalHeight);
    const contentWidth = naturalWidth * scale;
    const contentHeight = naturalHeight * scale;
    const contentLeft = (Number(rect.left) || 0) + (rectWidth - contentWidth) / 2;
    const contentTop = (Number(rect.top) || 0) + (rectHeight - contentHeight) / 2;
    const clientX = Number(input.clientX);
    const clientY = Number(input.clientY);
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;

    const relativeX = (clientX - contentLeft) / contentWidth;
    const relativeY = (clientY - contentTop) / contentHeight;
    const inside = relativeX >= 0 && relativeX <= 1 && relativeY >= 0 && relativeY <= 1;
    const clampedX = Math.min(1, Math.max(0, relativeX));
    const clampedY = Math.min(1, Math.max(0, relativeY));

    return {
      x: Math.min(viewportWidth - 1, Math.max(0, Math.round(clampedX * viewportWidth))),
      y: Math.min(viewportHeight - 1, Math.max(0, Math.round(clampedY * viewportHeight))),
      inside,
      relativeX: clampedX,
      relativeY: clampedY,
      contentRect: {
        left: contentLeft,
        top: contentTop,
        width: contentWidth,
        height: contentHeight,
      },
      scaleX: viewportWidth / contentWidth,
      scaleY: viewportHeight / contentHeight,
    };
  }

  /** Toque curto e quase parado = clique; movimento maior = arrastar/rolar. */
  function classifyGesture(input = {}) {
    const dx = Number(input.dx) || 0;
    const dy = Number(input.dy) || 0;
    const distance = Math.hypot(dx, dy);
    const duration = Math.max(0, Number(input.duration) || 0);
    const threshold = finite(input.threshold, 12);
    const maxTapDuration = finite(input.maxTapDuration, 650);
    if (distance > threshold) return 'drag';
    if (duration <= maxTapDuration) return 'tap';
    return 'long-press';
  }

  /**
   * Arrastar o dedo para cima rola a página para baixo (como no celular).
   * Os deltas já devem estar convertidos para pixels do viewport remoto.
   */
  function scrollFromDrag(input = {}) {
    const dx = Number(input.dx) || 0;
    const dy = Number(input.dy) || 0;
    const multiplier = finite(input.multiplier, 1);
    return {
      dx: Math.round(-dx * multiplier),
      dy: Math.round(-dy * multiplier),
    };
  }

  /**
   * Diferença entre o texto já enviado e o texto atual do campo local.
   * Permite digitar em tempo real, apagar e corrigir sem reenviar tudo.
   */
  function diffText(previous = '', next = '') {
    // O cursor remoto fica no fim do texto enviado. Por isso, ao corrigir no
    // meio, apagamos a cauda e reinserimos a cauda nova: o resultado final
    // fica igual ao campo local. Array.from evita quebrar emoji/acentos.
    const before = Array.from(String(previous ?? ''));
    const after = Array.from(String(next ?? ''));
    let prefix = 0;
    while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) {
      prefix += 1;
    }
    return {
      backspaces: before.length - prefix,
      insert: after.slice(prefix).join(''),
      prefix,
      suffix: 0,
    };
  }
  const api = { mapPoint, classifyGesture, scrollFromDrag, diffText };
  root.RaelBrowserTouch = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
