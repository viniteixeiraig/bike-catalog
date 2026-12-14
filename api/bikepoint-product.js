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
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BikeCatalog/1.0)', 'Accept': 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(15000)
    });
    if (!upstream.ok) return res.status(502).json({ ok: false, error: `Bike Point respondeu HTTP ${upstream.status}.` });
    const html = await upstream.text();

    const decodeHtml = value => String(value || '').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'");
    const imageCandidates = [];
    const pushImage = value => {
      if (!value) return;
      try {
        const candidate = decodeHtml(String(value).trim()).replace(/\\u002F/g, '/');
        const resolved = new URL(candidate, url);
        if (/^https?:$/.test(resolved.protocol) && !imageCandidates.includes(resolved.href)) imageCandidates.push(resolved.href);
      } catch {}
    };
    for (const match of html.matchAll(/<meta\b[^>]*(?:property|name)=["'](?:og:image:secure_url|og:image|twitter:image)["'][^>]*>/gi)) {
      const content = match[0].match(/content=["']([^"']+)["']/i);
      if (content) pushImage(content[1]);
    }
    for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
      try {
        const data = JSON.parse(match[1]);
        const visit = node => {
          if (!node || typeof node !== 'object') return;
          const type = node['@type'];
          if (type === 'Product' || (Array.isArray(type) && type.includes('Product'))) {
            const values = Array.isArray(node.image) ? node.image : [node.image];
            values.forEach(item => pushImage(typeof item === 'string' ? item : item?.url || item?.contentUrl));
          }
          (Array.isArray(node) ? node : Object.values(node)).forEach(value => { if (value && typeof value === 'object') visit(value); });
        };
        visit(data);
      } catch {}
    }
    if (!imageCandidates.length) {
      for (const tag of html.match(/<img\b[^>]*>/gi) || []) {
        if (!/(product|produto|gallery|principal|zoom)/i.test(tag)) continue;
        const src = tag.match(/(?:data-src|data-large-image|src)=["']([^"']+)["']/i);
        if (src) pushImage(src[1]);
      }
    }
    const productImage = imageCandidates[0] || '';

    const plain = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&')
      .replace(/&#x([\da-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/\s+/g, ' ');
    const money = value => {
      const number = Number(String(value).replace(/\./g, '').replace(',', '.'));
      return `R$ ${number.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    };
    // O preço a prazo corresponde ao total das parcelas, não ao valor de cada parcela.
    const installmentMatch = plain.match(/(\d{1,2})\s*x\s*(?:de\s*)?R\$\s*([\d.]+,\d{2})/i);
    let cardValue = '';
    if (installmentMatch) {
      const total = Number(installmentMatch[1]) * Number(installmentMatch[2].replace(/\./g, '').replace(',', '.'));
      cardValue = money(String(total).replace('.', ','));
    } else {
      const cardMatch = plain.match(/R\$\s*([\d.]+,\d{2})\s*(?:no\s+cart[aã]o|em\s+at[eé]\s*\d{1,2}x)/i);
      if (cardMatch) cardValue = money(cardMatch[1]);
    }
    const pixMatch = plain.match(/R\$\s*([\d.]+,\d{2})\s*(?:à\s*vista\s*)?(?:no\s+pix|pix)/i);
    const pixValue = pixMatch ? money(pixMatch[1]) : '';
    if (!cardValue || !pixValue) return res.status(200).json({ ok: true, price: '', card: cardValue, pix: pixValue, image: productImage, imageFound: !!productImage, priceFound: false });
    const price = `De ${cardValue}\nPor ${pixValue} à vista`;
    return res.status(200).json({ ok: true, price, card: cardValue, pix: pixValue, image: productImage, imageFound: !!productImage, priceFound: true });
  } catch (error) {
    return res.status(502).json({ ok: false, error: 'Não foi possível acessar a página do produto.' });
  }
}
