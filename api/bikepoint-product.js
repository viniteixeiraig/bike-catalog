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
    if (!cardValue || !pixValue) return res.status(200).json({ ok: false, error: 'Não foi possível identificar os dois valores (a prazo e à vista no Pix).', card: cardValue, pix: pixValue });
    const price = `De ${cardValue}\nPor ${pixValue} à vista`;
    return res.status(200).json({ ok: true, price, card: cardValue, pix: pixValue });
  } catch (error) {
    return res.status(502).json({ ok: false, error: 'Não foi possível acessar a página do produto.' });
  }
}
