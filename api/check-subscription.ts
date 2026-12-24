const CHANNEL_USERNAME = (process.env.CHANNEL_USERNAME || '@lenzycoin').trim();
const COMMUNITY_USERNAME = (process.env.COMMUNITY_USERNAME || '@lenzy_coin_chat').trim();
const ALLOWED_SUB_CHATS = new Set([
  CHANNEL_USERNAME.toLowerCase(),
  COMMUNITY_USERNAME.toLowerCase(),
  '@lenzycoin',
  '@lenzy_coin_chat',
]);

interface ServerlessReq {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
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

export default async function handler(req: ServerlessReq, res: ServerlessRes) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ isMember: false, verified: false, message: 'Method not allowed' });
    return;
  }

  const botToken = (process.env.BOT_TOKEN || '').trim();
  const { chatId, telegramId } = parseBody(req.body);

  if (typeof chatId !== 'string' || !ALLOWED_SUB_CHATS.has(chatId.trim().toLowerCase())) {
    res.status(400).json({
      isMember: false,
      verified: false,
      configured: Boolean(botToken),
      message: "Noto'g'ri kanal yoki guruh nomi.",
    });
    return;
  }

  const tgIdStr = String(telegramId || '').trim();
  if (!/^\d{4,20}$/.test(tgIdStr)) {
    res.status(400).json({
      isMember: false,
      verified: false,
      configured: Boolean(botToken),
      message: "Haqiqiy Telegram ID topilmadi. O'yinni @lenzycoin_bot orqali oching.",
    });
    return;
  }

  if (!botToken) {
    res.status(200).json({
      isMember: false,
      verified: false,
      configured: false,
      message: "Bot token (BOT_TOKEN) server sozlamalariga qo'shilmagan.",
    });
    return;
  }

  try {
    const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/getChatMember`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId.trim(),
        user_id: Number(tgIdStr),
      }),
    });

    const data = (await tgRes.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: { status?: string; is_member?: boolean };
    };

    if (!data.ok || !data.result) {
      const desc = String(data.description || '').toLowerCase();
      const invalidUser =
        desc.includes('user not found') ||
        desc.includes('participant_id_invalid') ||
        desc.includes('user_id_invalid');
      const needsBotAdmin =
        desc.includes('member list is inaccessible') ||
        desc.includes('bot is not a member') ||
        desc.includes('chat_admin_required') ||
        desc.includes('not enough rights') ||
        desc.includes('chat not found') ||
        desc.includes('forbidden');

      res.status(200).json({
        isMember: false,
        verified: false,
        configured: true,
        needsBotAdmin,
        message: invalidUser
          ? "Telegram foydalanuvchisi topilmadi. O'yinni @lenzycoin_bot orqali oching."
          : needsBotAdmin
          ? `Bot ${chatId.trim()} da admin emas. Adminlar (@lenzy_dev, @Real_lenzy) botni admin qilishlari kerak.`
          : "Obunani tekshirib bo'lmadi. Birozdan so'ng qayta urinib ko'ring.",
      });
      return;
    }

    const status = String(data.result.status || '');
    const isMember =
      status === 'restricted'
        ? Boolean(data.result.is_member)
        : ['creator', 'administrator', 'member'].includes(status);

    res.status(200).json({
      isMember,
      verified: true,
      configured: true,
      message: isMember
        ? "✅ Obuna tasdiqlandi! Mukofotni oling."
        : "⚠️ Siz hali a'zo bo'lmadingiz! Obuna bo'lib qayta tekshiring.",
    });
  } catch {
    res.status(502).json({
      isMember: false,
      verified: false,
      configured: true,
      message: "Telegram serveriga ulanib bo'lmadi. Qayta urinib ko'ring.",
    });
  }
}
