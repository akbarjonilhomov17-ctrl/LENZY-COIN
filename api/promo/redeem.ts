import fs from 'fs';
import path from 'path';

// Christmas Event ends entering January 1, 2027 00:00 (Asia/Tashkent, UTC+5)
const CHRISTMAS_EVENT_END_MS = new Date('2027-01-01T00:00:00+05:00').getTime();

// Server-side promo codes (NEVER expose these names in frontend or bot messages)
const PROMO_CODES: Record<string, { active: boolean; rewardCoins: number; rewardEnergy?: number }> = {
  UZBEK: { active: true, rewardCoins: 10000 },
  LENZY: { active: true, rewardCoins: 10000 },
  ADMIN: { active: true, rewardCoins: 10000 },
  DOOM: { active: true, rewardCoins: 10000 },
  CHRISTMAS: { active: true, rewardCoins: 35000 },
};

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

function fsGetNumber(field: { integerValue?: string; doubleValue?: number } | undefined): number {
  if (!field) return 0;
  if (field.integerValue !== undefined) return Number(field.integerValue) || 0;
  if (field.doubleValue !== undefined) return Number(field.doubleValue) || 0;
  return 0;
}

function fsGetStringArray(
  field: { arrayValue?: { values?: Array<{ stringValue?: string }> } } | undefined
): string[] {
  const vals = field?.arrayValue?.values;
  if (!Array.isArray(vals)) return [];
  return vals.map((v) => (typeof v?.stringValue === 'string' ? v.stringValue : '')).filter(Boolean);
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

  const { code, userId } = parseBody(req.body);
  const cleanUserId = String(userId || '').replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
  const cleanCode = String(code || '').replace(/[\s\u200B-\u200D\uFEFF]+/g, '').toUpperCase();

  if (!/^[a-zA-Z0-9_-]{3,64}$/.test(cleanUserId)) {
    res.status(400).json({ ok: false, message: "Foydalanuvchi aniqlanmadi. Sahifani yangilab qayta urining." });
    return;
  }

  if (!cleanCode || cleanCode.length > 32 || !/^[A-Z0-9_-]+$/.test(cleanCode)) {
    res.status(400).json({ ok: false, message: "Noto'g'ri promo kod." });
    return;
  }

  const promo = Object.prototype.hasOwnProperty.call(PROMO_CODES, cleanCode)
    ? PROMO_CODES[cleanCode]
    : undefined;

  if (!promo) {
    res.status(404).json({ ok: false, message: "Noto'g'ri promo kod." });
    return;
  }

  if (!promo.active) {
    res.status(403).json({ ok: false, message: "Bu promo kod hozircha faol emas." });
    return;
  }

  if (cleanCode === 'CHRISTMAS' && Date.now() >= CHRISTMAS_EVENT_END_MS) {
    res.status(403).json({ ok: false, message: "Bu promo kod muddati tugagan." });
    return;
  }

  const cfg = loadFirebaseCfg();
  const projectId = cfg.projectId || '';
  const dbId = cfg.firestoreDatabaseId || '(default)';
  const apiKey = cfg.apiKey || '';
  if (!projectId || !apiKey) {
    res.status(500).json({ ok: false, message: "Server bazasi sozlanmagan." });
    return;
  }

  const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbId}/documents`;
  const docPrefix = `projects/${projectId}/databases/${dbId}/documents`;
  const rewardCoins = promo.rewardCoins;
  const rewardEnergy = promo.rewardEnergy || 0;

  try {
    const getRes = await fetch(`${baseUrl}/users/${encodeURIComponent(cleanUserId)}?key=${encodeURIComponent(apiKey)}`);
    if (getRes.status === 404) {
      const upsertParams = new URLSearchParams({ key: apiKey });
      upsertParams.append('updateMask.fieldPaths', 'userId');
      upsertParams.append('updateMask.fieldPaths', 'coins');
      upsertParams.append('updateMask.fieldPaths', 'totalEarnedCoins');
      upsertParams.append('updateMask.fieldPaths', 'usedPromoCodes');
      upsertParams.append('updateMask.fieldPaths', 'lastActiveTimestamp');

      const upsertRes = await fetch(
        `${baseUrl}/users/${encodeURIComponent(cleanUserId)}?${upsertParams.toString()}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fields: {
              userId: { stringValue: cleanUserId },
              coins: { integerValue: String(rewardCoins) },
              totalEarnedCoins: { integerValue: String(rewardCoins) },
              usedPromoCodes: { arrayValue: { values: [{ stringValue: cleanCode }] } },
              lastActiveTimestamp: { integerValue: String(Date.now()) },
            },
          }),
        }
      );

      if (!upsertRes.ok) {
        res.status(500).json({ ok: false, message: "Promo kodni faollashtirishda xatolik yuz berdi." });
        return;
      }

      res.status(200).json({
        ok: true,
        rewardCoins,
        rewardEnergy,
        updatedCoins: rewardCoins,
        updatedTotalEarnedCoins: rewardCoins,
        code: cleanCode,
        message: `🎉 Promo kod qabul qilindi! +${rewardCoins.toLocaleString('uz-UZ')} tanga qo'shildi.`,
      });
      return;
    }

    if (!getRes.ok) {
      res.status(503).json({ ok: false, message: "Baza bilan bog'lanishda xatolik. Qayta urinib ko'ring." });
      return;
    }

    const userData = (await getRes.json()) as {
      fields?: Record<string, { integerValue?: string; doubleValue?: number; arrayValue?: { values?: Array<{ stringValue?: string }> } }>;
    };
    const fields = userData.fields || {};
    const alreadyUsed = fsGetStringArray(fields.usedPromoCodes);
    if (alreadyUsed.some((c) => c.toUpperCase() === cleanCode)) {
      res.status(409).json({ ok: false, message: "Siz bu promo koddan allaqachon foydalangansiz." });
      return;
    }

    const commitRes = await fetch(`${baseUrl}:commit?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        writes: [
          {
            currentDocument: { exists: true },
            transform: {
              document: `${docPrefix}/users/${cleanUserId}`,
              fieldTransforms: [
                { fieldPath: 'coins', increment: { integerValue: String(rewardCoins) } },
                { fieldPath: 'totalEarnedCoins', increment: { integerValue: String(rewardCoins) } },
                {
                  fieldPath: 'usedPromoCodes',
                  appendMissingElements: { values: [{ stringValue: cleanCode }] },
                },
              ],
            },
          },
        ],
      }),
    });

    if (commitRes.ok) {
      const commitData = (await commitRes.json().catch(() => null)) as {
        writeResults?: Array<{ transformResults?: Array<{ integerValue?: string; doubleValue?: number }> }>;
      } | null;
      const transforms = commitData?.writeResults?.[0]?.transformResults;
      const updatedCoins = transforms?.[0] ? Math.round(fsGetNumber(transforms[0])) : undefined;
      const updatedTotalEarnedCoins = transforms?.[1] ? Math.round(fsGetNumber(transforms[1])) : undefined;

      res.status(200).json({
        ok: true,
        rewardCoins,
        rewardEnergy,
        updatedCoins,
        updatedTotalEarnedCoins,
        code: cleanCode,
        message: `🎉 Promo kod qabul qilindi! +${rewardCoins.toLocaleString('uz-UZ')} tanga qo'shildi.`,
      });
      return;
    }

    const nextCoins = Math.max(0, Math.round(fsGetNumber(fields.coins) + rewardCoins));
    const nextTotal = Math.max(0, Math.round(fsGetNumber(fields.totalEarnedCoins) + rewardCoins));
    const nextUsed = Array.from(new Set([...alreadyUsed, cleanCode]));

    const patchParams = new URLSearchParams({ key: apiKey });
    patchParams.append('updateMask.fieldPaths', 'coins');
    patchParams.append('updateMask.fieldPaths', 'totalEarnedCoins');
    patchParams.append('updateMask.fieldPaths', 'usedPromoCodes');

    const patchRes = await fetch(
      `${baseUrl}/users/${encodeURIComponent(cleanUserId)}?${patchParams.toString()}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: {
            coins: { integerValue: String(nextCoins) },
            totalEarnedCoins: { integerValue: String(nextTotal) },
            usedPromoCodes: { arrayValue: { values: nextUsed.map((c) => ({ stringValue: c })) } },
          },
        }),
      }
    );

    if (!patchRes.ok) {
      res.status(500).json({ ok: false, message: "Promo kodni faollashtirishda xatolik yuz berdi." });
      return;
    }

    res.status(200).json({
      ok: true,
      rewardCoins,
      rewardEnergy,
      updatedCoins: nextCoins,
      updatedTotalEarnedCoins: nextTotal,
      code: cleanCode,
      message: `🎉 Promo kod qabul qilindi! +${rewardCoins.toLocaleString('uz-UZ')} tanga qo'shildi.`,
    });
  } catch {
    res.status(500).json({ ok: false, message: "Server bilan aloqa uzildi. Qayta urinib ko'ring." });
  }
}
