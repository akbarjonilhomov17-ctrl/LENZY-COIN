import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ==============================================================================
// CONFIGURATION (Secrets come ONLY from environment variables)
// ==============================================================================
const PORT = Number(process.env.PORT) || 3000;
const BOT_TOKEN = (process.env.BOT_TOKEN || '').trim();
const rawAppUrl = (process.env.APP_URL || '').trim();
const publicFallbackAppUrl =
  rawAppUrl && !rawAppUrl.includes('ais-dev-') ? rawAppUrl : '';
const GAME_URL = (
  process.env.GAME_URL ||
  publicFallbackAppUrl ||
  'https://lenzycoin.vercel.app'
).replace(/\/+$/, '');
const CHANNEL_USERNAME = (process.env.CHANNEL_USERNAME || '@lenzycoin').trim();
const COMMUNITY_USERNAME = (process.env.COMMUNITY_USERNAME || '@lenzy_coin_chat').trim();
const BANNER_URL =
  'https://images.unsplash.com/photo-1621416894569-0f39ed31d247?w=800&auto=format&fit=crop&q=80';

// Load public Firebase client config for Firestore REST integration (no secrets)
interface FirebaseAppletConfig {
  projectId?: string;
  apiKey?: string;
  firestoreDatabaseId?: string;
}
let firebaseCfg: FirebaseAppletConfig = {};
try {
  const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    firebaseCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as FirebaseAppletConfig;
  }
} catch (err) {
  console.warn('Could not read firebase-applet-config.json:', err);
}
const FS_PROJECT_ID = firebaseCfg.projectId || '';
const FS_DB_ID = firebaseCfg.firestoreDatabaseId || '(default)';
const FS_API_KEY = firebaseCfg.apiKey || '';
const FS_BASE_URL = FS_PROJECT_ID
  ? `https://firestore.googleapis.com/v1/projects/${FS_PROJECT_ID}/databases/${FS_DB_ID}/documents`
  : '';
const FS_DOC_PREFIX = FS_PROJECT_ID
  ? `projects/${FS_PROJECT_ID}/databases/${FS_DB_ID}/documents`
  : '';

// Server-side promo codes (NEVER expose these names in frontend or bot messages)
const PROMO_CODES: Record<string, { active: boolean; rewardCoins: number; rewardEnergy?: number }> = {
  UZBEK: { active: true, rewardCoins: 10000 },
  LENZY: { active: true, rewardCoins: 10000 },
  ADMIN: { active: true, rewardCoins: 10000 },
  DOOM: { active: true, rewardCoins: 10000 },
  CHRISTMAS: { active: false, rewardCoins: 10000 },
};

const promoAttempts = new Map<string, { count: number; windowStart: number }>();

// Official Bot Admins (case-insensitive check)
const BOT_ADMINS = ['lenzy_dev', 'Real_lenzy'];
const BOT_ADMINS_LOWER = BOT_ADMINS.map((u) => u.toLowerCase());

const ALLOWED_SUB_CHATS = new Set([
  CHANNEL_USERNAME.toLowerCase(),
  COMMUNITY_USERNAME.toLowerCase(),
  '@lenzycoin',
  '@lenzy_coin_chat',
]);

// ==============================================================================
// HELPERS
// ==============================================================================
function escapeHtml(text: unknown): string {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (BOT_TOKEN && raw.includes(BOT_TOKEN)) {
    return raw.replaceAll(BOT_TOKEN, '[REDACTED]');
  }
  return raw;
}

function isBotAdmin(username?: string): boolean {
  if (!username) return false;
  return BOT_ADMINS_LOWER.includes(username.replace(/^@/, '').toLowerCase().trim());
}

function formatUptime(startedAt: number): string {
  const totalSec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}k ${hours}s ${mins}d`;
  if (hours > 0) return `${hours}s ${mins}d ${secs}s`;
  return `${mins}d ${secs}s`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildShareUrl(link: string, text: string): string {
  return `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
}

// ==============================================================================
// FIRESTORE REST HELPERS (For Bot Referral System & Server-Side Promo Codes)
// ==============================================================================
function fsGetNumber(field: any): number {
  if (!field) return 0;
  if (field.integerValue !== undefined) return Number(field.integerValue) || 0;
  if (field.doubleValue !== undefined) return Number(field.doubleValue) || 0;
  return 0;
}

function fsGetStringArray(field: any): string[] {
  const vals = field?.arrayValue?.values;
  if (!Array.isArray(vals)) return [];
  return vals
    .map((v: any) => (typeof v?.stringValue === 'string' ? v.stringValue : ''))
    .filter(Boolean);
}

async function fsGetUser(docId: string): Promise<{ exists: boolean; fields: Record<string, any> } | null> {
  if (!FS_BASE_URL || !/^[a-zA-Z0-9_-]{3,64}$/.test(docId)) return null;
  try {
    const res = await fetch(`${FS_BASE_URL}/users/${encodeURIComponent(docId)}?key=${encodeURIComponent(FS_API_KEY)}`);
    if (res.status === 404) return { exists: false, fields: {} };
    if (!res.ok) return null;
    const data = await res.json();
    return { exists: true, fields: data.fields || {} };
  } catch {
    return null;
  }
}

async function fsCountReferrals(docId: string): Promise<number> {
  if (!FS_BASE_URL || !docId) return 0;
  try {
    const res = await fetch(`${FS_BASE_URL}:runQuery?key=${encodeURIComponent(FS_API_KEY)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'users' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'referredBy' },
              op: 'EQUAL',
              value: { stringValue: docId },
            },
          },
          select: { fields: [{ fieldPath: 'userId' }] },
          limit: 500,
        },
      }),
    });
    if (!res.ok) return 0;
    const rows = await res.json();
    return Array.isArray(rows) ? rows.filter((r: any) => r.document).length : 0;
  } catch {
    return 0;
  }
}

async function fsResolveReferrerId(rawCode: string): Promise<{ docId: string; telegramId: string | null } | null> {
  if (!FS_BASE_URL || !rawCode) return null;
  const clean = rawCode.replace(/^ref_/, '').trim();
  if (!clean || !/^[a-zA-Z0-9_@-]{2,64}$/.test(clean)) return null;

  const candidates = [clean];
  if (/^\d+$/.test(clean)) candidates.push(`tg_${clean}`);

  for (const id of candidates) {
    if (!/^[a-zA-Z0-9_-]{3,64}$/.test(id)) continue;
    const user = await fsGetUser(id);
    if (user?.exists) {
      const tg = user.fields.telegramId?.stringValue || (id.startsWith('tg_') ? id.slice(3) : null);
      return { docId: id, telegramId: tg };
    }
  }

  // Fallback query by telegramId or username
  try {
    const cleanUser = clean.replace(/^@/, '').toLowerCase();
    for (const [fieldPath, val] of [
      ['telegramId', clean],
      ['username', cleanUser],
    ] as const) {
      const res = await fetch(`${FS_BASE_URL}:runQuery?key=${encodeURIComponent(FS_API_KEY)}`, {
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
      const rows = await res.json();
      const doc = Array.isArray(rows) ? rows.find((r: any) => r.document)?.document : null;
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

/**
 * Atomically registers a brand-new bot user with a 1-time referral bonus.
 * Returns { status: 'credited' | 'already_exists' | 'no_referrer' | 'error', inviterTelegramId? }
 */
async function fsRegisterBotReferral(
  tgUser: { id: number; first_name?: string; last_name?: string; username?: string },
  rawRef: string
): Promise<{ status: 'credited' | 'already_exists' | 'no_referrer' | 'error'; inviterTelegramId?: string | null }> {
  if (!FS_BASE_URL || !FS_DOC_PREFIX) return { status: 'error' };
  const newUserId = `tg_${tgUser.id}`;

  const existing = await fsGetUser(newUserId);
  if (existing?.exists) {
    return { status: 'already_exists' };
  }

  const resolved = await fsResolveReferrerId(rawRef);
  if (!resolved || resolved.docId === newUserId) {
    return { status: 'no_referrer' };
  }

  const now = Date.now();
  const firstName = (tgUser.first_name || 'Player').slice(0, 100);
  const lastName = (tgUser.last_name || '').slice(0, 100);
  const username = (tgUser.username || firstName.toLowerCase().replace(/[^a-z0-9_]/g, '') || `user_${String(tgUser.id).slice(-5)}`).slice(0, 64);

  try {
    const commitRes = await fetch(`${FS_BASE_URL}:commit?key=${encodeURIComponent(FS_API_KEY)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        writes: [
          {
            currentDocument: { exists: false },
            update: {
              name: `${FS_DOC_PREFIX}/users/${newUserId}`,
              fields: {
                userId: { stringValue: newUserId },
                telegramId: { stringValue: String(tgUser.id) },
                username: { stringValue: username },
                firstName: { stringValue: firstName },
                lastName: { stringValue: lastName },
                photoUrl: { nullValue: null },
                avatarBg: { stringValue: pickAvatarBg(firstName || username) },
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
              document: `${FS_DOC_PREFIX}/users/${resolved.docId}`,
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
      return { status: 'credited', inviterTelegramId: resolved.telegramId };
    }
    const errText = await commitRes.text();
    if (errText.toLowerCase().includes('already exists') || commitRes.status === 409) {
      return { status: 'already_exists' };
    }
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

// ==============================================================================
// ZERO-DEPENDENCY 24/7 TELEGRAM BOT ENGINE (Timeout + Backoff + Non-Freezing)
// ==============================================================================
interface TgResponse<T = any> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
}

const serverStartedAt = Date.now();
let botOnline = false;
let cachedBotUsername = 'lenzycoin_bot';
let pollingRunning = false;
let activePollAbort: AbortController | null = null;
let updateOffset = 0;

// Anti-spam tracking for referral notifications
const notifiedFriendKeys = new Set<string>();
const lastInviterNotifyAt = new Map<string, number>();

async function tgCall<T = any>(
  method: string,
  payload: Record<string, any> = {},
  timeoutMs = 15000,
  externalSignal?: AbortSignal
): Promise<TgResponse<T>> {
  if (!BOT_TOKEN) {
    return { ok: false, description: 'BOT_TOKEN not configured' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      return { ok: false, description: 'Aborted' };
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = (await res.json()) as TgResponse<T>;
    return data;
  } catch (err) {
    return { ok: false, description: sanitizeError(err) };
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function sendHtmlMessage(
  chatId: number | string,
  text: string,
  replyMarkup?: Record<string, any>
): Promise<void> {
  const res = await tgCall('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
  if (!res.ok) {
    console.warn(`sendMessage warning (${res.error_code || 'err'}):`, res.description);
  }
}

async function sendBannerWithFallback(
  chatId: number | string,
  caption: string,
  replyMarkup: Record<string, any>
): Promise<void> {
  const photoRes = await tgCall(
    'sendPhoto',
    {
      chat_id: chatId,
      photo: BANNER_URL,
      caption,
      parse_mode: 'HTML',
      reply_markup: replyMarkup,
    },
    12000
  );
  if (!photoRes.ok) {
    await sendHtmlMessage(chatId, caption, replyMarkup);
  }
}

async function checkUserSubscription(
  chatUsername: string,
  userId: number | string
): Promise<{ isMember: boolean; verified: boolean; needsBotAdmin?: boolean; description?: string }> {
  const res = await tgCall('getChatMember', {
    chat_id: chatUsername,
    user_id: Number(userId),
  });
  if (!res.ok || !res.result) {
    const desc = String(res.description || '');
    const lower = desc.toLowerCase();
    const needsBotAdmin =
      lower.includes('member list is inaccessible') ||
      lower.includes('bot is not a member') ||
      lower.includes('chat_admin_required') ||
      lower.includes('not enough rights') ||
      lower.includes('chat not found') ||
      lower.includes('forbidden');
    return { isMember: false, verified: false, needsBotAdmin, description: desc };
  }
  const status = String(res.result.status || '');
  const valid = ['creator', 'administrator', 'member', 'restricted'].includes(status);
  return { isMember: valid, verified: true };
}

function getSubCheckKeyboard(userId: number | string, isChannel: boolean, isChat: boolean) {
  const buttons: Array<Array<Record<string, any>>> = [];
  if (!isChannel) {
    buttons.push([
      {
        text: `📢 Kanalga a'zo bo'lish (${CHANNEL_USERNAME})`,
        url: `https://t.me/${CHANNEL_USERNAME.replace(/^@/, '')}`,
      },
    ]);
  }
  if (!isChat) {
    buttons.push([
      {
        text: `💬 Guruhga qo'shilish (${COMMUNITY_USERNAME})`,
        url: `https://t.me/${COMMUNITY_USERNAME.replace(/^@/, '')}`,
      },
    ]);
  }
  buttons.push([
    { text: '🔄 Qayta tekshirish', callback_data: 'check_subs' },
    { text: "🎮 O'yinga kirish", web_app: { url: `${GAME_URL}?ref=tg_${userId}` } },
  ]);
  return { inline_keyboard: buttons };
}

function formatSubStatusText(
  ch: { isMember: boolean; verified: boolean; needsBotAdmin?: boolean },
  gr: { isMember: boolean; verified: boolean; needsBotAdmin?: boolean }
): string {
  const chStatus = ch.isMember
    ? "✅ A'zo bo'lgansiz (+25,000 tanga)"
    : ch.needsBotAdmin
    ? "⚠️ Bot kanalda admin emas (tekshirib bo'lmadi)"
    : "❌ A'zo emassiz";
  const grStatus = gr.isMember
    ? "✅ A'zo bo'lgansiz (+15,000 tanga)"
    : gr.needsBotAdmin
    ? "⚠️ Bot guruhda admin emas (tekshirib bo'lmadi)"
    : "❌ A'zo emassiz";

  let text = `🔍 <b>Obunalarni tekshirish natijasi:</b>\n\n`;
  text += `📢 <b>Rasmiy kanal (${CHANNEL_USERNAME}):</b> ${chStatus}\n`;
  text += `💬 <b>Rasmiy guruh (${COMMUNITY_USERNAME}):</b> ${grStatus}\n\n`;

  if (ch.isMember && gr.isMember) {
    text += `🎉 <b>Tabriklaymiz!</b> Ikkala rasmiy kanal va guruhga ham a'zo bo'lgansiz!\nO'yinga kirib <b>+40,000 tanga</b> mukofotni oling!`;
  } else if (ch.needsBotAdmin || gr.needsBotAdmin) {
    text += `ℹ️ <i>Avtomatik tekshiruv ishlashi uchun bot (@${escapeHtml(cachedBotUsername)}) kanal va guruhda admin bo'lishi kerak. Adminlar: @lenzy_dev, @Real_lenzy</i>`;
  } else {
    text += `💡 <i>Bonuslarni to'liq olish uchun kanal va guruhga a'zo bo'ling, so'ng qayta tekshiring!</i>`;
  }
  return text;
}

function buildGameUrlWithRef(ref?: string | null): string {
  if (!ref) return GAME_URL;
  return `${GAME_URL}?ref=${encodeURIComponent(ref)}`;
}

async function handleBotMessage(msg: any): Promise<void> {
  if (!msg || !msg.chat || !msg.from) return;

  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const safeName = escapeHtml(msg.from.first_name || "Do'st");
  const username = msg.from.username ? String(msg.from.username) : '';
  const text = typeof msg.text === 'string' ? msg.text.trim() : '';

  if (!text) return;

  // Parse slash command cleanly (supports /cmd, /cmd@botname, and arguments)
  const cmdMatch = text.match(/^\/([a-zA-Z0-9_]+)(?:@([a-zA-Z0-9_]+))?(?:\s+(.*))?$/s);

  if (cmdMatch) {
    const command = cmdMatch[1].toLowerCase();
    const mentionedBot = cmdMatch[2] ? cmdMatch[2].toLowerCase() : '';
    const rawArg = (cmdMatch[3] || '').trim();

    // Ignore commands addressed to another bot in groups
    if (mentionedBot && cachedBotUsername && mentionedBot !== cachedBotUsername.toLowerCase()) {
      return;
    }

    const myRefLink = `https://t.me/${cachedBotUsername}?start=ref_tg_${userId}`;
    const shareText = `Lenzy Coin o'yiniga qo'shiling va +10,000 bonus tanga oling!`;
    const shareUrl = buildShareUrl(myRefLink, shareText);

    if (command === 'start') {
      const cleanRef = rawArg.replace(/^ref_/, '').trim();
      const isValidRef =
        cleanRef.length > 0 &&
        cleanRef !== String(userId) &&
        cleanRef !== `tg_${userId}`;

      if (isValidRef) {
        const refResult = await fsRegisterBotReferral(msg.from, cleanRef);
        const refGameUrl = buildGameUrlWithRef(cleanRef);

        if (refResult.status === 'already_exists') {
          const existingWelcomeText =
            `👋 <b>Assalomu alaykum, ${safeName}!</b>\n\n` +
            `ℹ️ <b>Siz avval ham Lenzy Coin o'yiniga kirgansiz.</b>\n` +
            `Referal bonusi faqat <b>yangi o'yinchilarga</b> va <b>1 martadan</b> beriladi.\n\n` +
            `📢 <b>Rasmiy Kanal:</b> ${CHANNEL_USERNAME}\n` +
            `👑 <b>Adminlar:</b> @lenzy_dev | @Real_lenzy\n\n` +
            `👇 <b>O'yinni davom ettirish uchun bosing:</b>`;

          const keyboard = {
            inline_keyboard: [
              [{ text: "🎮 O'yinga kirish (Play)", web_app: { url: GAME_URL } }],
              [{ text: "👥 Do'stlarga yuborish", url: shareUrl }],
              [
                { text: `📢 Kanal`, url: `https://t.me/${CHANNEL_USERNAME.replace(/^@/, '')}` },
                { text: `💬 Chat`, url: `https://t.me/${COMMUNITY_USERNAME.replace(/^@/, '')}` },
              ],
            ],
          };
          await sendBannerWithFallback(chatId, existingWelcomeText, keyboard);
          return;
        }

        const bonusCredited = refResult.status === 'credited';
        const welcomeRefText =
          `👋 <b>Assalomu alaykum, ${safeName}!</b>\n\n` +
          `🎁 <b>Siz do'stingiz taklifi orqali keldingiz!</b>\n\n` +
          `🪙 <b>Lenzy Coin</b> — Telegramdagi eng qiziqarli va daromadli Web3 kliker o'yini!\n\n` +
          (bonusCredited
            ? `✅ <b>+10,000 tanga</b> start bonusi balansingizga qo'shildi! Do'stingizga ham <b>+10,000 tanga</b> berildi.\n\n`
            : `⚡ Quyidagi tugmani bosib o'yinga kiring va <b>+10,000 tanga</b> start bonusini oling!\n\n`) +
          `📢 <b>Rasmiy Kanal:</b> ${CHANNEL_USERNAME}\n` +
          `👑 <b>Adminlar:</b> @lenzy_dev | @Real_lenzy\n\n` +
          `👇 <b>O'yinni boshlash uchun bosing:</b>`;

        const keyboard = {
          inline_keyboard: [
            [
              {
                text: bonusCredited
                  ? "🎮 O'yinni boshlash (+10,000 olindi) 🎁"
                  : "🎮 O'yinni boshlash (+10,000 tanga) 🎁",
                web_app: { url: bonusCredited ? GAME_URL : refGameUrl },
              },
            ],
            [{ text: "👥 Do'stlarga yuborish", url: shareUrl }],
            [
              { text: `📢 Kanal`, url: `https://t.me/${CHANNEL_USERNAME.replace(/^@/, '')}` },
              { text: `💬 Chat`, url: `https://t.me/${COMMUNITY_USERNAME.replace(/^@/, '')}` },
            ],
          ],
        };

        // Notify inviter ONLY when a brand-new user was actually credited
        const inviterId = refResult.inviterTelegramId || '';
        if (bonusCredited && /^\d{4,20}$/.test(inviterId) && inviterId !== String(userId)) {
          const notifyKey = `credited:${inviterId}:${userId}`;
          if (!notifiedFriendKeys.has(notifyKey)) {
            if (notifiedFriendKeys.size > 5000) notifiedFriendKeys.clear();
            notifiedFriendKeys.add(notifyKey);
            sendHtmlMessage(
              inviterId,
              `🎉 <b>Tabriklaymiz! Yangi do'stingiz taklif havolangiz orqali qo'shildi!</b>\n\n` +
                `👤 <b>${safeName}</b> birinchi marta o'yinga kirdi.\n` +
                `🪙 Balansingizga <b>+10,000 tanga</b> qo'shildi + 10% doimiy komissiya faollashtirildi!`,
              {
                inline_keyboard: [
                  [{ text: "🎮 O'yinni ochish", web_app: { url: GAME_URL } }],
                ],
              }
            ).catch(() => {});
          }
        }

        await sendBannerWithFallback(chatId, welcomeRefText, keyboard);
        return;
      }

      const directGameUrl = buildGameUrlWithRef(`tg_${userId}`);
      const welcomeText =
        `👋 <b>Assalomu alaykum, ${safeName}!</b>\n\n` +
        `🪙 <b>Lenzy Coin</b> — Telegramdagi yangi avlod kripto-kliker va Web3 mini-o'yiniga xush kelibsiz!\n\n` +
        `⚡ <b>O'yinda sizni nimalar kutmoqda:</b>\n` +
        `• 👆 <b>Tap qiling:</b> Oltin tangalar to'plang\n` +
        `• 🚀 <b>Boostlar:</b> Kuch va energiyani oshiring\n` +
        `• 🤖 <b>Avto-bot:</b> Oflayn paytda ham passiv daromad\n` +
        `• 🏆 <b>Ligalar:</b> Bronzadan Lenzy Afsonasigacha\n` +
        `• 👥 <b>Do'stlar:</b> Har bir taklif uchun <b>+10,000 tanga</b> + 10% komissiya!\n\n` +
        `📢 <b>Rasmiy Kanal:</b> ${CHANNEL_USERNAME}\n` +
        `👑 <b>Adminlar:</b> @lenzy_dev | @Real_lenzy\n\n` +
        `👇 <b>O'yinni boshlash uchun tugmani bosing:</b>`;

      const keyboard = {
        inline_keyboard: [
          [{ text: "🎮 O'yinni boshlash (Play) 🚀", web_app: { url: directGameUrl } }],
          [{ text: "👥 Do'stlarga yuborish (+10,000)", url: shareUrl }],
          [
            { text: `📢 Kanal`, url: `https://t.me/${CHANNEL_USERNAME.replace(/^@/, '')}` },
            { text: `💬 Chat`, url: `https://t.me/${COMMUNITY_USERNAME.replace(/^@/, '')}` },
          ],
        ],
      };

      await sendBannerWithFallback(chatId, welcomeText, keyboard);
      return;
    }

    if (command === 'play') {
      await sendHtmlMessage(
        chatId,
        `🎮 <b>Lenzy Coin O'yini</b>\n\nTangalarni yig'ish uchun quyidagi tugmani bosing 👇`,
        {
          inline_keyboard: [
            [{ text: "🚀 O'yinni boshlash (Play)", web_app: { url: buildGameUrlWithRef(`tg_${userId}`) } }],
            [{ text: `📢 Rasmiy Kanal (${CHANNEL_USERNAME})`, url: `https://t.me/${CHANNEL_USERNAME.replace(/^@/, '')}` }],
          ],
        }
      );
      return;
    }

    if (command === 'ref') {
      const userDocId = `tg_${userId}`;
      const [userDoc, liveRefs] = await Promise.all([
        fsGetUser(userDocId),
        fsCountReferrals(userDocId),
      ]);
      const docRefCount = userDoc?.exists ? fsGetNumber(userDoc.fields.referralCount) : 0;
      const totalRefs = Math.max(docRefCount, liveRefs);
      const earnedFromRefs = totalRefs * 10000;

      const refText =
        `👥 <b>Do'stlarni taklif qilish tizimi</b>\n\n` +
        `🎁 Har bir <b>yangi</b> do'st uchun (faqat avval o'ynamagan va 1 martadan) sizga va do'stingizga <b>+10,000 tanga</b> + 10% doimiy komissiya beriladi!\n\n` +
        `📊 <b>Sizning natijalaringiz:</b>\n` +
        `• Taklif qilingan do'stlar: <b>${totalRefs} ta</b>\n` +
        `• Referal bonusi: <b>+${earnedFromRefs.toLocaleString('uz-UZ')} tanga</b>\n\n` +
        `🔗 <b>Sizning referal havolangiz:</b>\n<code>${escapeHtml(myRefLink)}</code>\n\n` +
        `<i>Pastdagi tugmani bosing — havolani yuborish oynasi avtomatik ochiladi:</i>`;

      await sendHtmlMessage(chatId, refText, {
        inline_keyboard: [
          [{ text: "📤 Do'stlarga yuborish", url: shareUrl }],
          [{ text: "🎮 O'yinga kirish", web_app: { url: buildGameUrlWithRef(`tg_${userId}`) } }],
        ],
      });
      return;
    }

    if (command === 'check') {
      const [ch, gr] = await Promise.all([
        checkUserSubscription(CHANNEL_USERNAME, userId),
        checkUserSubscription(COMMUNITY_USERNAME, userId),
      ]);
      await sendHtmlMessage(chatId, formatSubStatusText(ch, gr), {
        ...getSubCheckKeyboard(userId, ch.isMember, gr.isMember),
      });
      return;
    }

    if (command === 'channel') {
      await sendHtmlMessage(
        chatId,
        `📢 <b>Lenzy Coin Rasmiy Kanali:</b> ${CHANNEL_USERNAME}\n\n` +
          `Yangiliklar, airdrop va maxsus bonuslarni birinchi bo'lib kanalimizda oling!`,
        {
          inline_keyboard: [
            [{ text: `📢 Kanalga a'zo bo'lish`, url: `https://t.me/${CHANNEL_USERNAME.replace(/^@/, '')}` }],
          ],
        }
      );
      return;
    }

    if (command === 'community') {
      await sendHtmlMessage(
        chatId,
        `💬 <b>Lenzy Coin Hamjamiyat Chati:</b> ${COMMUNITY_USERNAME}\n\n` +
          `Boshqa o'yinchilar bilan suhbatlashing va jamoangizni kengaytiring!`,
        {
          inline_keyboard: [
            [{ text: `💬 Chatga qo'shilish`, url: `https://t.me/${COMMUNITY_USERNAME.replace(/^@/, '')}` }],
          ],
        }
      );
      return;
    }

    if (command === 'bonus') {
      await sendHtmlMessage(
        chatId,
        `🎁 <b>Lenzy Coin Bonuslari:</b>\n\n` +
          `• 📅 Kundalik bonus: o'yinga har kuni kiring\n` +
          `• 📢 Kanal (${CHANNEL_USERNAME}): <b>+25,000 tanga</b>\n` +
          `• 💬 Chat (${COMMUNITY_USERNAME}): <b>+15,000 tanga</b>\n` +
          `• 👥 Do'st taklifi: <b>+10,000 tanga</b> + 10% komissiya`,
        {
          inline_keyboard: [
            [{ text: "🎁 Bonuslarni olish", web_app: { url: buildGameUrlWithRef(`tg_${userId}`) } }],
            [{ text: '✅ Obunani tekshirish', callback_data: 'check_subs' }],
          ],
        }
      );
      return;
    }

    if (command === 'admins') {
      await sendHtmlMessage(
        chatId,
        `👑 <b>Lenzy Coin Rasmiy Adminlari:</b>\n\n` +
          `• @lenzy_dev\n` +
          `• @Real_lenzy\n\n` +
          `<i>Savollar, hamkorlik yoki takliflar bo'yicha yuqoridagi adminlarga murojaat qiling.</i>`
      );
      return;
    }

    if (command === 'stats') {
      const userDocId = `tg_${userId}`;
      const [userDoc, liveRefs] = await Promise.all([
        fsGetUser(userDocId),
        fsCountReferrals(userDocId),
      ]);
      const docRefCount = userDoc?.exists ? fsGetNumber(userDoc.fields.referralCount) : 0;
      const totalRefs = Math.max(docRefCount, liveRefs);
      const userCoins = userDoc?.exists ? fsGetNumber(userDoc.fields.coins) : 0;

      await sendHtmlMessage(
        chatId,
        `📊 <b>Lenzy Coin Holati:</b>\n\n` +
          `• 🟢 Bot holati: <b>24/7 Onlayn</b>\n` +
          `• ⏱ Ish vaqti: <b>${formatUptime(serverStartedAt)}</b>\n` +
          `• 🆔 Telegram ID: <code>${userId}</code>\n` +
          `• 🪙 Tangalaringiz: <b>${userCoins.toLocaleString('uz-UZ')}</b>\n` +
          `• 👥 Referallar: <b>${totalRefs} ta</b>\n` +
          `• 🔗 Referal havola:\n<code>${escapeHtml(myRefLink)}</code>`,
        {
          inline_keyboard: [
            [{ text: "📤 Do'stlarga yuborish", url: shareUrl }],
            [{ text: "🎮 O'yinni ochish", web_app: { url: buildGameUrlWithRef(`tg_${userId}`) } }],
          ],
        }
      );
      return;
    }

    if (command === 'admin') {
      if (!isBotAdmin(username)) {
        await sendHtmlMessage(
          chatId,
          `⛔ <b>Ruxsat yo'q.</b>\nBu buyruq faqat rasmiy bot adminlari (@lenzy_dev, @Real_lenzy) uchun.`
        );
        return;
      }

      await sendHtmlMessage(
        chatId,
        `👑 <b>Lenzy Coin Admin Paneli</b>\n\n` +
          `• 🤖 Bot: @${escapeHtml(cachedBotUsername)}\n` +
          `• 🟢 Holat: <b>24/7 Faol</b>\n` +
          `• ⏱ Ish vaqti: <b>${formatUptime(serverStartedAt)}</b>\n` +
          `• 🌐 O'yin havolasi: <code>${escapeHtml(GAME_URL)}</code>\n` +
          `• 📢 Kanal: ${CHANNEL_USERNAME}\n` +
          `• 💬 Chat: ${COMMUNITY_USERNAME}\n` +
          `• 👑 Adminlar: @lenzy_dev, @Real_lenzy`,
        {
          inline_keyboard: [
            [{ text: "🎮 O'yin ichidagi Admin Panel", web_app: { url: buildGameUrlWithRef(`tg_${userId}`) } }],
            [{ text: '🔄 Obuna tekshiruvini sinash', callback_data: 'check_subs' }],
          ],
        }
      );
      return;
    }

    if (command === 'help') {
      await sendHtmlMessage(
        chatId,
        `ℹ️ <b>Lenzy Coin Qo'llanma:</b>\n\n` +
          `/start — O'yinni boshlash\n` +
          `/play — Mini-o'yinni ochish\n` +
          `/ref — Shaxsiy referal havola va ulashish\n` +
          `/check — Kanal va chat obunasini tekshirish\n` +
          `/bonus — Kunlik va ijtimoiy bonuslar\n` +
          `/channel — Rasmiy kanal (${CHANNEL_USERNAME})\n` +
          `/community — Hamjamiyat chati (${COMMUNITY_USERNAME})\n` +
          `/stats — Holat va shaxsiy ID\n` +
          `/admins — Rasmiy bot adminlari\n\n` +
          `👑 <b>Adminlar:</b> @lenzy_dev | @Real_lenzy`,
        {
          inline_keyboard: [
            [{ text: "🎮 O'yinni boshlash", web_app: { url: buildGameUrlWithRef(`tg_${userId}`) } }],
            [{ text: "📤 Do'stlarga yuborish", url: shareUrl }],
          ],
        }
      );
      return;
    }

    // Unknown command fallback
    await sendHtmlMessage(
      chatId,
      `🪙 Buyruq topilmadi. O'yinni boshlash uchun /start yoki ro'yxat uchun /help buyrug'ini yuboring.`
    );
    return;
  }

  // Non-command private messages get a clean quick-action card
  if (msg.chat.type === 'private') {
    const myRefLink = `https://t.me/${cachedBotUsername}?start=ref_tg_${userId}`;
    const shareUrl = buildShareUrl(myRefLink, `Lenzy Coin o'yiniga qo'shiling va +10,000 bonus tanga oling!`);
    await sendHtmlMessage(
      chatId,
      `🪙 <b>Lenzy Coin</b> o'yiniga xush kelibsiz!\nPastdagi tugmalardan foydalaning:`,
      {
        inline_keyboard: [
          [{ text: "🎮 O'yinni boshlash (Play)", web_app: { url: buildGameUrlWithRef(`tg_${userId}`) } }],
          [{ text: "📤 Do'stlarga yuborish", url: shareUrl }],
        ],
      }
    );
  }
}

async function handleCallbackQuery(query: any): Promise<void> {
  if (!query || !query.id) return;
  try {
    if (query.data === 'check_subs') {
      const userId = query.from.id;
      const chatId = query.message?.chat?.id ?? userId;
      const messageId = query.message?.message_id;

      const [ch, gr] = await Promise.all([
        checkUserSubscription(CHANNEL_USERNAME, userId),
        checkUserSubscription(COMMUNITY_USERNAME, userId),
      ]);

      const text = formatSubStatusText(ch, gr);
      const replyMarkup = getSubCheckKeyboard(userId, ch.isMember, gr.isMember);

      if (messageId) {
        await tgCall('editMessageText', {
          chat_id: chatId,
          message_id: messageId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: replyMarkup,
        });
      }

      await tgCall('answerCallbackQuery', {
        callback_query_id: query.id,
        text: ch.isMember && gr.isMember ? '✅ Tasdiqlandi!' : '🔄 Tekshirildi!',
      });
      return;
    }

    await tgCall('answerCallbackQuery', { callback_query_id: query.id });
  } catch (err) {
    console.warn('callback_query error:', sanitizeError(err));
  }
}

async function configureBotProfile(): Promise<boolean> {
  const me = await tgCall<{ username?: string; first_name?: string }>('getMe');
  if (me.ok && me.result?.username) {
    cachedBotUsername = me.result.username;
    botOnline = true;
    console.log(`🤖 Lenzy Coin bot ulandi: @${cachedBotUsername} (${me.result.first_name || 'Bot'})`);
  } else {
    console.warn('⚠️ getMe xatosi:', me.description);
    return false;
  }

  // Clear any stale webhook so long-polling receives updates cleanly (prevents 409 Conflict)
  await tgCall('deleteWebhook', { drop_pending_updates: false });

  await tgCall('setChatMenuButton', {
    menu_button: {
      type: 'web_app',
      text: "🎮 Lenzy Coin O'ynash",
      web_app: { url: GAME_URL },
    },
  });

  await tgCall('setMyCommands', {
    commands: [
      { command: 'start', description: "🚀 O'yinni boshlash" },
      { command: 'play', description: "🎮 O'yinni ochish (Web App)" },
      { command: 'ref', description: "👥 Do'stlarni taklif qilish" },
      { command: 'check', description: '✅ Obunani tekshirish' },
      { command: 'bonus', description: '🎁 Bonuslar va vazifalar' },
      { command: 'channel', description: `📢 Kanal (${CHANNEL_USERNAME})` },
      { command: 'community', description: `💬 Chat (${COMMUNITY_USERNAME})` },
      { command: 'admins', description: '👑 Rasmiy adminlar' },
      { command: 'stats', description: '📊 Holat va Telegram ID' },
      { command: 'help', description: "ℹ️ Qo'llanma" },
      { command: 'admin', description: '🛡 Admin paneli' },
    ],
  });
  return true;
}

async function startBotPollingLoop(): Promise<void> {
  if (!BOT_TOKEN) {
    console.warn('ℹ️ BOT_TOKEN env o\'zgaruvchisi berilmagan — Telegram bot polling vaqtincha kutmoqda.');
    return;
  }

  pollingRunning = true;
  let profileConfigured = await configureBotProfile();

  let backoffMs = 1000;

  while (pollingRunning) {
    if (!profileConfigured) {
      profileConfigured = await configureBotProfile();
      if (!profileConfigured) {
        await sleep(backoffMs);
        backoffMs = Math.min(15000, backoffMs * 2);
        continue;
      }
      backoffMs = 1000;
    }

    activePollAbort = new AbortController();
    const res = await tgCall<any[]>(
      'getUpdates',
      {
        offset: updateOffset,
        timeout: 25,
        allowed_updates: ['message', 'callback_query'],
      },
      35000,
      activePollAbort.signal
    );

    if (!pollingRunning) break;

    if (!res.ok) {
      botOnline = false;
      const errCode = res.error_code;
      if (errCode === 401) {
        console.error('❌ BOT_TOKEN noto\'g\'ri yoki bekor qilingan (401 Unauthorized).');
        await sleep(30000);
      } else if (errCode === 409) {
        console.warn('⚠️ Polling 409 Conflict (boshqa nusxa ishlayapti). 10s dan keyin qayta urinamiz...');
        await sleep(10000);
      } else if (errCode === 429) {
        const retryAfter = Number(res.parameters?.retry_after) || 5;
        await sleep(retryAfter * 1000);
      } else {
        console.warn(`⚠️ Polling xatosi: ${res.description || 'unknown'}. ${backoffMs}ms kutish...`);
        await sleep(backoffMs);
        backoffMs = Math.min(15000, backoffMs * 2);
      }
      continue;
    }

    botOnline = true;
    backoffMs = 1000;

    const updates = Array.isArray(res.result) ? res.result : [];
    for (const update of updates) {
      if (typeof update.update_id === 'number') {
        updateOffset = Math.max(updateOffset, update.update_id + 1);
      }
      // Run each update non-blocking so a slow chat never freezes the bot
      if (update.message) {
        handleBotMessage(update.message).catch((err) =>
          console.warn('message handler error:', sanitizeError(err))
        );
      } else if (update.callback_query) {
        handleCallbackQuery(update.callback_query).catch((err) =>
          console.warn('callback handler error:', sanitizeError(err))
        );
      }
    }
  }
}

// ==============================================================================
// EXPRESS SERVER + API ROUTES
// ==============================================================================
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    botConfigured: Boolean(BOT_TOKEN),
    botOnline,
    uptimeSeconds: Math.floor((Date.now() - serverStartedAt) / 1000),
  });
});

app.get('/api/bot-info', (_req: Request, res: Response) => {
  res.json({
    username: cachedBotUsername,
    online: botOnline,
    channel: CHANNEL_USERNAME,
    community: COMMUNITY_USERNAME,
    admins: BOT_ADMINS.map((u) => `@${u}`),
  });
});

app.get('/api/bot-diagnostics', async (_req: Request, res: Response) => {
  if (!BOT_TOKEN) {
    res.json({
      botConfigured: false,
      botOnline: false,
      gameUrl: GAME_URL,
      channel: { username: CHANNEL_USERNAME, botIsAdmin: false, status: 'no_token' },
      community: { username: COMMUNITY_USERNAME, botIsAdmin: false, status: 'no_token' },
      webhookCleared: false,
    });
    return;
  }

  const [me, wh] = await Promise.all([
    tgCall<{ id?: number; username?: string }>('getMe'),
    tgCall<{ url?: string; pending_update_count?: number }>('getWebhookInfo'),
  ]);

  const botId = me.result?.id;
  const checkChat = async (chat: string) => {
    if (!botId) return { username: chat, botIsAdmin: false, status: 'unknown' };
    const r = await tgCall<{ status?: string }>('getChatMember', {
      chat_id: chat,
      user_id: botId,
    });
    if (!r.ok || !r.result) {
      return {
        username: chat,
        botIsAdmin: false,
        status: 'error',
        detail: r.description || 'unverified',
      };
    }
    const status = String(r.result.status || '');
    return {
      username: chat,
      botIsAdmin: status === 'administrator' || status === 'creator',
      status,
    };
  };

  const [channel, community] = await Promise.all([
    checkChat(CHANNEL_USERNAME),
    checkChat(COMMUNITY_USERNAME),
  ]);

  res.json({
    botConfigured: true,
    botOnline,
    botUsername: me.result?.username || cachedBotUsername,
    gameUrl: GAME_URL,
    webhookCleared: !wh.result?.url,
    pendingUpdates: wh.result?.pending_update_count || 0,
    channel,
    community,
  });
});

app.post('/api/check-subscription', async (req: Request, res: Response) => {
  const { chatId, telegramId } = (req.body || {}) as {
    chatId?: unknown;
    telegramId?: unknown;
  };

  if (typeof chatId !== 'string' || !ALLOWED_SUB_CHATS.has(chatId.trim().toLowerCase())) {
    res.status(400).json({
      isMember: false,
      verified: false,
      configured: Boolean(BOT_TOKEN),
      message: "Noto'g'ri kanal yoki guruh nomi.",
    });
    return;
  }

  const tgIdStr = String(telegramId || '').trim();
  if (!/^\d{4,20}$/.test(tgIdStr)) {
    res.status(400).json({
      isMember: false,
      verified: false,
      configured: Boolean(BOT_TOKEN),
      message: "Haqiqiy Telegram ID topilmadi. O'yinni Telegram bot orqali oching.",
    });
    return;
  }

  if (!BOT_TOKEN) {
    res.json({
      isMember: false,
      verified: false,
      configured: false,
      message: "Bot token server sozlamalariga (BOT_TOKEN) qo'shilmagan.",
    });
    return;
  }

  const check = await checkUserSubscription(chatId.trim(), tgIdStr);
  if (!check.verified) {
    const descLower = String(check.description || '').toLowerCase();
    const invalidUser =
      descLower.includes('user not found') ||
      descLower.includes('participant_id_invalid') ||
      descLower.includes('user_id_invalid');

    res.json({
      isMember: false,
      verified: false,
      configured: true,
      needsBotAdmin: !!check.needsBotAdmin,
      message: invalidUser
        ? `Telegram foydalanuvchisi topilmadi. O'yinni @${cachedBotUsername} orqali oching.`
        : check.needsBotAdmin
        ? `Bot (${cachedBotUsername ? '@' + cachedBotUsername : 'bot'}) ${chatId.trim()} da admin emas. Adminlar (@lenzy_dev, @Real_lenzy) botni admin qilishlari kerak.`
        : "Obunani tekshirib bo'lmadi. Birozdan so'ng qayta urinib ko'ring.",
    });
    return;
  }

  res.json({
    isMember: check.isMember,
    verified: true,
    configured: true,
    message: check.isMember
      ? "✅ Obuna tasdiqlandi! Mukofotni oling."
      : "⚠️ Siz hali a'zo bo'lmadingiz! Obuna bo'lib qayta tekshiring.",
  });
});

app.post('/api/promo/redeem', async (req: Request, res: Response) => {
  const { code, userId } = (req.body || {}) as {
    code?: unknown;
    userId?: unknown;
  };

  const cleanUserId = String(userId || '').trim();
  const cleanCode = String(code || '').trim().toUpperCase();

  if (!/^[a-zA-Z0-9_-]{3,64}$/.test(cleanUserId)) {
    res.status(400).json({ ok: false, message: "Foydalanuvchi aniqlanmadi. Sahifani yangilab qayta urining." });
    return;
  }

  if (!cleanCode || cleanCode.length > 32 || !/^[A-Z0-9_-]+$/.test(cleanCode)) {
    res.status(400).json({ ok: false, message: "Noto'g'ri promo kod." });
    return;
  }

  // Simple per-user rate limiting (max 10 attempts per minute)
  const now = Date.now();
  const bucket = promoAttempts.get(cleanUserId);
  if (!bucket || now - bucket.windowStart > 60_000) {
    if (promoAttempts.size > 5000) promoAttempts.clear();
    promoAttempts.set(cleanUserId, { count: 1, windowStart: now });
  } else {
    if (bucket.count >= 10) {
      res.status(429).json({ ok: false, message: "Juda ko'p urinish. 1 daqiqadan so'ng qayta urinib ko'ring." });
      return;
    }
    bucket.count += 1;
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

  if (!FS_BASE_URL || !FS_DOC_PREFIX) {
    res.status(500).json({ ok: false, message: "Server bazasi sozlanmagan." });
    return;
  }

  const userDoc = await fsGetUser(cleanUserId);
  if (!userDoc || !userDoc.exists) {
    res.status(404).json({ ok: false, message: "Avval o'yinga kiring va qayta urinib ko'ring." });
    return;
  }

  const alreadyUsed = fsGetStringArray(userDoc.fields.usedPromoCodes);
  if (alreadyUsed.includes(cleanCode)) {
    res.status(409).json({ ok: false, message: "Siz bu promo koddan allaqachon foydalangansiz." });
    return;
  }

  const rewardCoins = promo.rewardCoins;
  const rewardEnergy = promo.rewardEnergy || 0;

  try {
    const commitRes = await fetch(`${FS_BASE_URL}:commit?key=${encodeURIComponent(FS_API_KEY)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        writes: [
          {
            currentDocument: { exists: true },
            transform: {
              document: `${FS_DOC_PREFIX}/users/${cleanUserId}`,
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

    if (!commitRes.ok) {
      res.status(500).json({ ok: false, message: "Promo kodni faollashtirishda xatolik yuz berdi." });
      return;
    }

    res.json({
      ok: true,
      rewardCoins,
      rewardEnergy,
      code: cleanCode,
      message: `🎉 Promo kod qabul qilindi! +${rewardCoins.toLocaleString('uz-UZ')} tanga qo'shildi.`,
    });
  } catch {
    res.status(500).json({ ok: false, message: "Server bilan aloqa uzildi. Qayta urinib ko'ring." });
  }
});

app.post('/api/referral/notify', async (req: Request, res: Response) => {
  const { inviterTelegramId, friendName, friendId } = (req.body || {}) as {
    inviterTelegramId?: unknown;
    friendName?: unknown;
    friendId?: unknown;
  };

  const inviterId = String(inviterTelegramId || '').trim();
  const cleanFriendId = String(friendId || '').trim().slice(0, 64);
  const safeFriendName = escapeHtml(String(friendName || "Yangi do'st").trim().slice(0, 64));

  if (!/^\d{4,20}$/.test(inviterId) || !cleanFriendId) {
    res.status(400).json({ ok: false });
    return;
  }

  if (!BOT_TOKEN) {
    res.json({ ok: false, skipped: true });
    return;
  }

  const dedupKey = `join:${inviterId}:${cleanFriendId}`;
  if (notifiedFriendKeys.has(dedupKey)) {
    res.json({ ok: true, duplicate: true });
    return;
  }

  const now = Date.now();
  const lastAt = lastInviterNotifyAt.get(inviterId) || 0;
  if (now - lastAt < 3000) {
    res.json({ ok: false, rateLimited: true });
    return;
  }

  if (notifiedFriendKeys.size > 5000) notifiedFriendKeys.clear();
  if (lastInviterNotifyAt.size > 5000) lastInviterNotifyAt.clear();

  notifiedFriendKeys.add(dedupKey);
  lastInviterNotifyAt.set(inviterId, now);

  sendHtmlMessage(
    inviterId,
    `🎉 <b>Tabriklaymiz! Yangi do'stingiz o'yinga qo'shildi!</b>\n\n` +
      `👤 <b>${safeFriendName}</b> sizning referal havolangiz orqali ro'yxatdan o'tdi.\n` +
      `🪙 Balansingizga <b>+10,000 tanga</b> qo'shildi + 10% doimiy komissiya faollashtirildi!`,
    {
      inline_keyboard: [
        [{ text: "🎮 O'yinni ochish", web_app: { url: buildGameUrlWithRef(`tg_${inviterId}`) } }],
      ],
    }
  ).catch(() => {});

  res.json({ ok: true });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.join(__dirname, 'dist', 'index.html'));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Lenzy Coin server port ${PORT} da 24/7 ishga tushdi`);
    startBotPollingLoop().catch((err) => {
      console.error('Bot polling error:', sanitizeError(err));
    });
  });

  const shutdown = () => {
    pollingRunning = false;
    activePollAbort?.abort();
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Server start error:', sanitizeError(err));
  process.exit(1);
});
