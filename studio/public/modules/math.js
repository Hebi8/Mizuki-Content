import { escapeHtml } from './state.js';

/* ===================================================================
   KaTeX Multi-Line & Offline Fallback Math Renderer
   =================================================================== */
export function fallbackTypesetLatex(tex) {
  let t = escapeHtml(tex);
  t = t.replace(/\\begin\{pmatrix\}([\s\S]*?)\\end\{pmatrix\}/g, (_, body) => {
    const rows = body
      .trim()
      .split(/\\\\/)
      .map(
        (r) =>
          `<tr>${r
            .split('&amp;')
            .map((c) => `<td>${fallbackTypesetLatex(c.trim())}</td>`)
            .join('')}</tr>`
      )
      .join('');
    return `<table class="math-matrix">${rows}</table>`;
  });
  t = t.replace(/\\begin\{cases\}([\s\S]*?)\\end\{cases\}/g, (_, body) => {
    const rows = body
      .trim()
      .split(/\\\\/)
      .map(
        (r) =>
          `<tr>${r
            .split('&amp;')
            .map((c) => `<td style="text-align:left;">${fallbackTypesetLatex(c.trim())}</td>`)
            .join('')}</tr>`
      )
      .join('');
    return `<span style="display:inline-flex;align-items:center;"><span style="font-size:1.8em;font-weight:300;margin-right:4px;">{</span><table>${rows}</table></span>`;
  });
  t = t.replace(/\\begin\{aligned\}([\s\S]*?)\\end\{aligned\}/g, (_, body) =>
    body
      .trim()
      .split(/\\\\/)
      .map((r) => fallbackTypesetLatex(r.replace(/&amp;/g, '')))
      .join('<br/>')
  );
  for (let k = 0; k < 3; k += 1) {
    t = t.replace(
      /\\frac\{([^{}]+)\}\{([^{}]+)\}/g,
      '<span class="math-frac"><span class="math-frac-num">$1</span><span class="math-frac-den">$2</span></span>'
    );
  }
  const bbMap = { F: '𝔽', R: 'ℝ', Z: 'ℤ', N: 'ℕ', Q: 'ℚ', C: 'ℂ', E: '𝔼' };
  t = t.replace(/\\mathbb\{([A-Z])\}/g, (_, ch) => bbMap[ch] || ch);
  t = t.replace(/\\mathcal\{O\}/g, '𝒪');
  t = t.replace(/\\pmod\s*\{?([a-zA-Z0-9]+)\}?/g, ' (mod <i>$1</i>)');
  t = t.replace(/\\bmod\b/g, ' mod ');
  t = t
    .replace(/\\equiv/g, ' ≡ ')
    .replace(/\\quad/g, '&emsp;')
    .replace(/\\,/g, ' ')
    .replace(/\\in\b/g, ' ∈ ')
    .replace(/\\cup\b/g, ' ∪ ')
    .replace(/\\cap\b/g, ' ∩ ')
    .replace(/\\mid\b/g, ' ∣ ')
    .replace(/\\cdot\b/g, ' · ')
    .replace(/\\ge\b/g, ' ≥ ')
    .replace(/\\le\b/g, ' ≤ ')
    .replace(/\\neq\b/g, ' ≠ ')
    .replace(/\\approx\b/g, ' ≈ ')
    .replace(/\\sum/g, '∑')
    .replace(/\\int/g, '∫')
    .replace(/\\infty/g, '∞')
    .replace(/\\nabla/g, '∇')
    .replace(/\\alpha/g, 'α')
    .replace(/\\beta/g, 'β')
    .replace(/\\gamma/g, 'γ')
    .replace(/\\theta/g, 'θ')
    .replace(/\\lambda/g, 'λ')
    .replace(/\\pi/g, 'π')
    .replace(/\\sigma/g, 'σ')
    .replace(/\\omega/g, 'ω')
    .replace(/\\\{/g, '{')
    .replace(/\\\}/g, '}');
  t = t.replace(/\^\{([^{}]+)\}/g, '<sup>$1</sup>').replace(/\^([a-zA-Z0-9+-])/g, '<sup>$1</sup>');
  t = t.replace(/_\{([^{}]+)\}/g, '<sub>$1</sub>').replace(/_([a-zA-Z0-9])/g, '<sub>$1</sub>');
  return `<span class="math-fb">${t}</span>`;
}

export function splitDisplayLatexLines(clean) {
  if (/\\begin\{/.test(clean)) return [clean];
  return clean
    .split(/(?:\\\\|\r?\n)+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function renderLatexToHtml(latex, displayMode) {
  const clean = String(latex || '').trim();
  if (!clean) return '<span style="color:var(--faint);">点击输入公式</span>';
  const lines = displayMode ? splitDisplayLatexLines(clean) : [clean];
  if (typeof window !== 'undefined' && window.katex && typeof window.katex.renderToString === 'function') {
    try {
      if (displayMode && lines.length > 1) {
        const gathered = `\\begin{gathered}\n${lines.join(' \\\\ ')}\n\\end{gathered}`;
        return window.katex.renderToString(gathered, {
          displayMode: true,
          throwOnError: false,
          strict: false,
        });
      }
      return window.katex.renderToString(clean, {
        displayMode: Boolean(displayMode),
        throwOnError: false,
        strict: false,
      });
    } catch {
      // Fall through to HTML math renderer
    }
  }
  if (displayMode && lines.length > 1) {
    return `<div class="math-lines-stack">${lines.map((l) => `<div>${fallbackTypesetLatex(l)}</div>`).join('')}</div>`;
  }
  return fallbackTypesetLatex(clean);
}
