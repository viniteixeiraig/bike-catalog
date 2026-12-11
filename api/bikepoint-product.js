export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Método não permitido.' });
  const raw = req.query?.url;
  let url;
  try { url = new URL(raw); } catch { return res.status(400).json({ ok: false, error: 'URL inválida.' }); }
  if (url.protocol !== 'https:' || !/(^|\.)bikepointsc\.com\.br$/i.test(url.hostname)) {
    return res.status(400).json({ ok: false, error: 'Somente páginas da Bike Point são permitidas.' });
  }
  try {
    const upstream = await fetch(url.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; BikeCatalog/1.0)',
        'Accept': 'text/html,application/xhtml+xml'
      },
      signal: AbortSignal.timeout(15000)
    });
    if (!upstream.ok) return res.status(502).json({ ok: false, error: `Bike Point respondeu HTTP ${upstream.status}.` });
    const html = await upstream.text();
    const plain = html
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&#x([\da-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
      .replace(/\s+/g, ' ');

    let card = '', pix = '';
    // Prioriza os rótulos explícitos da loja, evitando confundir preço antigo com preço atual.
    const cardPatterns = [
      /R\$\s*[\d.]+,\d{2}\s+no\s+cart[aã]o\s+(?:em\s+)?\d{1,2}\s*x\s*R\$\s*[\d.]+,\d{2}/i,
      /\d{1,2}\s*x\s*R\$\s*[\d.]+,\d{2}/i
    ];
    for (const re of cardPatterns) { const m = plain.match(re); if (m) { card = m[0].trim(); break; } }
    const pixMatch = plain.match(/R\$\s*[\d.]+,\d{2}\s+no\s+pix/i);
    if (pixMatch) pix = pixMatch[0].trim();

    // Fallback: Product/Offer JSON-LD para o preço atual, caso o texto visível não esteja disponível.
    let structuredPrice = '';
    for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
      try {
        const parsed = JSON.parse(m[1]);
        const stack = Array.isArray(parsed) ? [...parsed] : [parsed];
        while (stack.length) {
          const node = stack.pop();
          if (!node || typeof node !== 'object') continue;
          if (node.offers) stack.push(...(Array.isArray(node.offers) ? node.offers : [node.offers]));
          if (node['@graph']) stack.push(...node['@graph']);
          if (node.price != null && /^\d+(?:\.\d{1,2})?$/.test(String(node.price))) structuredPrice = `R$ ${Number(node.price).toLocaleString('pt-BR', {minimumFractionDigits:2, maximumFractionDigits:2})}`;
        }
      } catch {}
    }
    const lines = [];
    if (card) lines.push(card);
    if (pix) lines.push(pix);
    if (!lines.length && structuredPrice) lines.push(structuredPrice);
    if (!lines.length) return res.status(200).json({ ok: false, error: 'A página abriu, mas os preços não foram identificados.' });
    return res.status(200).json({ ok: true, price: lines.join('\n'), card, pix, structuredPrice });
  } catch (error) {
    return res.status(502).json({ ok: false, error: 'Não foi possível acessar a página do produto.' });
  }
}
