interface ServerlessReq {
  method?: string;
}

interface ServerlessRes {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => {
    json: (body: unknown) => void;
    end: () => void;
  };
}

export default async function handler(req: ServerlessReq, res: ServerlessRes) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, message: 'Method not allowed' });
    return;
  }

  const botToken = (process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const botUsername = (process.env.BOT_USERNAME || 'lenzycoin_bot').replace(/^@/, '').trim() || 'lenzycoin_bot';

  res.status(200).json({
    username: botUsername,
    online: Boolean(botToken),
    channel: process.env.CHANNEL_USERNAME || '@lenzycoin',
    community: process.env.COMMUNITY_USERNAME || '@lenzy_coin_chat',
    admins: ['@lenzy_dev', '@Real_lenzy'],
  });
}
