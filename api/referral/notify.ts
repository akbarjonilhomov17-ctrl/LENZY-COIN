interface ServerlessReq {
  method?: string;
  body?: unknown;
}

interface ServerlessRes {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => {
    json: (body: unknown) => void;
    end: () => void;
  };
}

function parseBody(body: unknown): Record<string, unknown> {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      return JSON.parse(body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  if (typeof body === 'object') return body as Record<string, unknown>;
  return {};
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export default async function handler(req: ServerlessReq, res: ServerlessRes) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, message: 'Method not allowed' });
    return;
  }

  const { inviterTelegramId, friendName, friendId } = parseBody(req.body);
  const inviterId = String(inviterTelegramId || '').trim();
  const cleanFriendId = String(friendId || '').trim().slice(0, 64);
  const safeFriendName = escapeHtml(String(friendName || "Yangi do'st").trim().slice(0, 64));

  if (!/^\d{4,20}$/.test(inviterId) || !cleanFriendId) {
    res.status(400).json({ ok: false });
    return;
  }

  const botToken = (process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!botToken) {
    res.status(200).json({ ok: false, skipped: true });
    return;
  }

  const gameUrl = (process.env.GAME_URL || 'https://lenzycoin.vercel.app').replace(/\/+$/, '');

  try {
    const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: inviterId,
        parse_mode: 'HTML',
        text:
          `🎉 <b>Tabriklaymiz! Yangi do'stingiz o'yinga qo'shildi!</b>\n\n` +
          `👤 <b>${safeFriendName}</b> sizning referal havolangiz orqali ro'yxatdan o'tdi.\n` +
          `🪙 Balansingizga <b>+10,000 tanga</b> qo'shildi + 10% doimiy komissiya faollashtirildi!`,
        reply_markup: {
          inline_keyboard: [[{ text: "🎮 O'yinni ochish", web_app: { url: gameUrl } }]],
        },
      }),
    });

    res.status(200).json({ ok: tgRes.ok });
  } catch {
    res.status(200).json({ ok: false });
  }
}
