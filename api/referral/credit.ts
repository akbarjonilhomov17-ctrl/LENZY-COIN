import fs from 'fs';
import path from 'path';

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

interface FirebaseCfg {
  projectId?: string;
  apiKey?: string;
  firestoreDatabaseId?: string;
}

const AVATAR_BG_COLORS = [
  'bg-amber-600',
  'bg-blue-600',
  'bg-emerald-600',
  'bg-purple-600',
  'bg-rose-600',
  'bg-cyan-600',
  'bg-indigo-600',
  'bg-orange-600',
];

function pickAvatarBg(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = seed.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_BG_COLORS[Math.abs(hash) % AVATAR_BG_COLORS.length];
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function loadFirebaseCfg(): FirebaseCfg {
  try {
    const cfgPath = path.join(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as FirebaseCfg;
    }
  } catch {
    // Fallback to env vars
  }
  return {
    projectId: process.env.FIREBASE_PROJECT_ID || '',
    apiKey: process.env.FIREBASE_API_KEY || '',
    firestoreDatabaseId: process.env.FIRESTORE_DATABASE_ID || '(default)',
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

async function fsGetUser(
  baseUrl: string,
  apiKey: string,
  docId: string
): Promise<{ exists: boolean; fields: Record<string, { stringValue?: string }> } | null> {
  if (!/^[a-zA-Z0-9_-]{3,64}$/.test(docId)) return null;
  try {
    const res = await fetch(`${baseUrl}/users/${encodeURIComponent(docId)}?key=${encodeURIComponent(apiKey)}`);
    if (res.status === 404) return { exists: false, fields: {} };
    if (!res.ok) return null;
    const data = (await res.json()) as { fields?: Record<string, { stringValue?: string }> };
    return { exists: true, fields: data.fields || {} };
  } catch {
    return null;
  }
}

async function fsResolveReferrerId(
  baseUrl: string,
  apiKey: string,
  rawCode: string
): Promise<{ docId: string; telegramId: string | null } | null> {
  const clean = rawCode.replace(/^ref_/i, '').trim();
  if (!clean || !/^[a-zA-Z0-9_@-]{2,64}$/.test(clean)) return null;

  const candidates = [clean];
  if (/^\d+$/.test(clean)) candidates.push(`tg_${clean}`);

  for (const id of candidates) {
    if (!/^[a-zA-Z0-9_-]{3,64}$/.test(id)) continue;
    const user = await fsGetUser(baseUrl, apiKey, id);
    if (user?.exists) {
      const tg = user.fields.telegramId?.stringValue || (id.startsWith('tg_') ? id.slice(3) : null);
      return { docId: id, telegramId: tg };
    }
  }

  try {
    const rawUser = clean.replace(/^@/, '').trim();
    const lowerUser = rawUser.toLowerCase();
    const queries: Array<readonly [string, string]> = [
      ['telegramId', clean.replace(/^tg_/i, '')],
      ['username', rawUser],
    ];
    if (lowerUser && lowerUser !== rawUser) {
      queries.push(['username', lowerUser]);
    }

    for (const [fieldPath, val] of queries) {
      if (!val) continue;
      const res = await fetch(`${baseUrl}:runQuery?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'users' }],
            where: {
              fieldFilter: {
                field: { fieldPath },
                op: 'EQUAL',
                value: { stringValue: val },
              },
            },
            limit: 1,
          },
        }),
      });
      if (!res.ok) continue;
      const rows = (await res.json()) as Array<{
        document?: { name?: string; fields?: Record<string, { stringValue?: string }> };
      }>;
      const doc = Array.isArray(rows) ? rows.find((r) => r.document)?.document : null;
      if (doc?.name) {
        const docId = String(doc.name).split('/').pop() || '';
        const tg = doc.fields?.telegramId?.stringValue || (docId.startsWith('tg_') ? docId.slice(3) : null);
        return { docId, telegramId: tg };
      }
    }
  } catch {
    // Ignore lookup error
  }
  return null;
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

  const { userId, telegramId, username, firstName, lastName, photoUrl, refCode } = parseBody(req.body);
  const cleanUserId = String(userId || '').trim();
  const cleanRef = String(refCode || '').replace(/^ref_/i, '').trim();

  if (!/^[a-zA-Z0-9_-]{3,64}$/.test(cleanUserId)) {
    res.status(400).json({ ok: false, status: 'invalid_user' });
    return;
  }
  if (!cleanRef || !/^[a-zA-Z0-9_@-]{2,64}$/.test(cleanRef)) {
    res.status(400).json({ ok: false, status: 'invalid_ref' });
    return;
  }

  const cfg = loadFirebaseCfg();
  const projectId = cfg.projectId || '';
  const dbId = cfg.firestoreDatabaseId || '(default)';
  const apiKey = cfg.apiKey || '';
  if (!projectId || !apiKey) {
    res.status(500).json({ ok: false, status: 'error' });
    return;
  }

  const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbId}/documents`;
  const docPrefix = `projects/${projectId}/databases/${dbId}/documents`;

  const existing = await fsGetUser(baseUrl, apiKey, cleanUserId);
  if (existing === null) {
    res.status(503).json({ ok: false, status: 'error' });
    return;
  }
  if (existing.exists) {
    res.status(200).json({ ok: true, status: 'already_exists', alreadyExists: true });
    return;
  }

  const resolved = await fsResolveReferrerId(baseUrl, apiKey, cleanRef);
  const cleanTgId = String(telegramId || (cleanUserId.startsWith('tg_') ? cleanUserId.slice(3) : '')).trim();
  if (
    !resolved ||
    resolved.docId === cleanUserId ||
    (cleanTgId && resolved.telegramId && resolved.telegramId === cleanTgId)
  ) {
    res.status(404).json({ ok: false, status: 'no_referrer' });
    return;
  }

  const now = Date.now();
  const cleanFirst = String(firstName || 'Player').slice(0, 100);
  const cleanLast = String(lastName || '').slice(0, 100);
  const cleanUser = String(
    username || cleanFirst.toLowerCase().replace(/[^a-z0-9_]/g, '') || `user_${cleanUserId.slice(-5)}`
  ).slice(0, 64);
  const photoStr = typeof photoUrl === 'string' && /^https?:\/\//i.test(photoUrl) ? photoUrl.slice(0, 512) : null;

  try {
    const commitRes = await fetch(`${baseUrl}:commit?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        writes: [
          {
            currentDocument: { exists: false },
            update: {
              name: `${docPrefix}/users/${cleanUserId}`,
              fields: {
                userId: { stringValue: cleanUserId },
                telegramId: { stringValue: cleanTgId || String(now).slice(-6) },
                username: { stringValue: cleanUser },
                firstName: { stringValue: cleanFirst },
                lastName: { stringValue: cleanLast },
                photoUrl: photoStr ? { stringValue: photoStr } : { nullValue: null },
                avatarBg: { stringValue: pickAvatarBg(cleanFirst || cleanUser) },
                referredBy: { stringValue: resolved.docId },
                referralCount: { integerValue: '0' },
                friendsCount: { integerValue: '0' },
                coins: { integerValue: '10000' },
                totalTappedCoins: { integerValue: '0' },
                totalEarnedCoins: { integerValue: '10000' },
                energy: { integerValue: '1000' },
                maxEnergy: { integerValue: '1000' },
                energyRechargeRate: { integerValue: '1' },
                tapPower: { integerValue: '1' },
                profitPerHour: { integerValue: '0' },
                multitapLevel: { integerValue: '1' },
                energyLimitLevel: { integerValue: '1' },
                rechargingSpeedLevel: { integerValue: '1' },
                autoBotLevel: { integerValue: '0' },
                fullEnergyRemaining: { integerValue: '3' },
                turboTapRemaining: { integerValue: '3' },
                turboActiveUntil: { integerValue: '0' },
                dailyStreak: { integerValue: '0' },
                lastDailyClaimTimestamp: { integerValue: '0' },
                totalTapsCount: { integerValue: '0' },
                lastActiveTimestamp: { integerValue: String(now) },
                createdAt: { integerValue: String(now) },
                isOnline: { booleanValue: true },
                soundEnabled: { booleanValue: true },
                vibrationEnabled: { booleanValue: true },
                usedPromoCodes: { arrayValue: { values: [] } },
              },
            },
          },
          {
            currentDocument: { exists: true },
            transform: {
              document: `${docPrefix}/users/${resolved.docId}`,
              fieldTransforms: [
                { fieldPath: 'referralCount', increment: { integerValue: '1' } },
                { fieldPath: 'friendsCount', increment: { integerValue: '1' } },
                { fieldPath: 'coins', increment: { integerValue: '10000' } },
                { fieldPath: 'totalEarnedCoins', increment: { integerValue: '10000' } },
              ],
            },
          },
        ],
      }),
    });

    if (commitRes.ok) {
      const botToken = (process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
      const inviterTg = resolved.telegramId || '';
      if (botToken && /^\d{4,20}$/.test(inviterTg) && inviterTg !== cleanTgId) {
        const gameUrl = (process.env.GAME_URL || 'https://lenzycoin.vercel.app').replace(/\/+$/, '');
        fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: inviterTg,
            parse_mode: 'HTML',
            text:
              `🎉 <b>Tabriklaymiz! Yangi do'stingiz o'yinga qo'shildi!</b>\n\n` +
              `👤 <b>${escapeHtml(cleanFirst)}</b> sizning referal havolangiz orqali ro'yxatdan o'tdi.\n` +
              `🪙 Balansingizga <b>+10,000 tanga</b> qo'shildi + 10% doimiy komissiya faollashtirildi!`,
            reply_markup: {
              inline_keyboard: [[{ text: "🎮 O'yinni ochish", web_app: { url: gameUrl } }]],
            },
          }),
        }).catch(() => {});
      }

      res.status(200).json({
        ok: true,
        status: 'credited',
        referredBy: resolved.docId,
        inviterTelegramId: resolved.telegramId || null,
        welcomeBonus: 10000,
      });
      return;
    }

    const errText = await commitRes.text().catch(() => '');
    if (errText.toLowerCase().includes('already exists') || commitRes.status === 409) {
      res.status(200).json({ ok: true, status: 'already_exists', alreadyExists: true });
      return;
    }

    res.status(503).json({ ok: false, status: 'error' });
  } catch {
    res.status(503).json({ ok: false, status: 'error' });
  }
}
