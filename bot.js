/**
 * ==============================================================================
 * 🎮 LENZY COIN - 24/7 STANDALONE TELEGRAM BOT (Node.js ESM, Zero Extra Deps)
 * Adminlar: @lenzy_dev | @Real_lenzy
 * Kanal: @lenzycoin | Chat: @lenzy_coin_chat
 * ==============================================================================
 * Ishga tushirish:
 *   BOT_TOKEN="..." GAME_URL="https://..." node bot.js
 * yoki:
 *   npm run bot  (.env faylidan o'qiydi)
 * ==============================================================================
 */

import 'dotenv/config';

const BOT_TOKEN = (process.env.BOT_TOKEN || '').trim();
if (!BOT_TOKEN) {
  console.error('❌ BOT_TOKEN topilmadi! Tokenni environment o\'zgaruvchisiga (BOT_TOKEN=...) qo\'ying.');
  process.exit(1);
}

const rawAppUrl = (process.env.APP_URL || '').trim();
const publicFallbackAppUrl = rawAppUrl && !rawAppUrl.includes('ais-dev-') ? rawAppUrl : '';
const GAME_URL = (
  process.env.GAME_URL ||
  publicFallbackAppUrl ||
  'https://lenzycoin.vercel.app'
).replace(/\/+$/, '');
const CHANNEL_USERNAME = (process.env.CHANNEL_USERNAME || '@lenzycoin').trim();
const COMMUNITY_USERNAME = (process.env.COMMUNITY_USERNAME || '@lenzy_coin_chat').trim();
const BANNER_URL =
  'https://images.unsplash.com/photo-1621416894569-0f39ed31d247?w=800&auto=format&fit=crop&q=80';

// Rasmiy Bot Adminlari
const BOT_ADMINS = ['lenzy_dev', 'Real_lenzy'];
const BOT_ADMINS_LOWER = BOT_ADMINS.map((u) => u.toLowerCase());

const startedAt = Date.now();
let cachedBotUsername = 'lenzycoin_bot';
let updateOffset = 0;
let running = true;
let activeAbort = null;
const notifiedStarts = new Set();

function escapeHtml(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeError(err) {
  const raw = err instanceof Error ? err.message : String(err);
  return BOT_TOKEN && raw.includes(BOT_TOKEN) ? raw.replaceAll(BOT_TOKEN, '[REDACTED]') : raw;
}

function isBotAdmin(username) {
  if (!username) return false;
  return BOT_ADMINS_LOWER.includes(String(username).replace(/^@/, '').toLowerCase().trim());
}

function formatUptime() {
  const total = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (d > 0) return `${d}k ${h}s ${m}d`;
  if (h > 0) return `${h}s ${m}d ${s}s`;
  return `${m}d ${s}s`;
}

function buildShareUrl(link, text) {
  return `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
}

function buildGameUrl(ref) {
  return ref ? `${GAME_URL}?ref=${encodeURIComponent(ref)}` : GAME_URL;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function tgCall(method, payload = {}, timeoutMs = 15000, externalSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      return { ok: false, description: 'Aborted' };
    }
    externalSignal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return await res.json();
  } catch (err) {
    return { ok: false, description: sanitizeError(err) };
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
  }
}

async function sendHtml(chatId, text, replyMarkup) {
  await tgCall('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

async function sendBanner(chatId, caption, replyMarkup) {
  const res = await tgCall(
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
  if (!res.ok) {
    await sendHtml(chatId, caption, replyMarkup);
  }
}

async function isMember(chatUsername, userId) {
  const res = await tgCall('getChatMember', {
    chat_id: chatUsername,
    user_id: Number(userId),
  });
  if (!res.ok || !res.result) {
    const desc = String(res.description || '').toLowerCase();
    const needsBotAdmin =
      desc.includes('member list is inaccessible') ||
      desc.includes('bot is not a member') ||
      desc.includes('chat_admin_required') ||
      desc.includes('not enough rights') ||
      desc.includes('chat not found') ||
      desc.includes('forbidden');
    return { isMember: false, needsBotAdmin };
  }
  const status = String(res.result.status || '');
  const ok =
    status === 'restricted'
      ? Boolean(res.result.is_member)
      : ['creator', 'administrator', 'member'].includes(status);
  return { isMember: ok, needsBotAdmin: false };
}

function subCheckMarkup(userId, chOk, grOk) {
  const buttons = [];
  if (!chOk) {
    buttons.push([
      {
        text: `📢 Kanalga a'zo bo'lish (${CHANNEL_USERNAME})`,
        url: `https://t.me/${CHANNEL_USERNAME.replace(/^@/, '')}`,
      },
    ]);
  }
  if (!grOk) {
    buttons.push([
      {
        text: `💬 Chatga qo'shilish (${COMMUNITY_USERNAME})`,
        url: `https://t.me/${COMMUNITY_USERNAME.replace(/^@/, '')}`,
      },
    ]);
  }
  buttons.push([
    {
      text: chOk && grOk ? '🔄 Qayta tekshirish' : "✅ Obuna bo'ldim, tekshirish",
      callback_data: 'check_subs',
    },
  ]);
  buttons.push([
    { text: "🎮 O'yinga kirish", web_app: { url: buildGameUrl(`tg_${userId}`) } },
  ]);
  return { inline_keyboard: buttons };
}

function subCheckText(ch, gr) {
  const chLabel = ch.isMember
    ? "✅ A'zo bo'lgansiz (+25,000)"
    : ch.needsBotAdmin
    ? "⚠️ Bot kanalda admin emas"
    : "❌ A'zo emassiz";
  const grLabel = gr.isMember
    ? "✅ A'zo bo'lgansiz (+15,000)"
    : gr.needsBotAdmin
    ? "⚠️ Bot chatda admin emas"
    : "❌ A'zo emassiz";
  let text = `🔍 <b>Obunalarni tekshirish natijasi:</b>\n\n`;
  text += `📢 <b>Kanal (${CHANNEL_USERNAME}):</b> ${chLabel}\n`;
  text += `💬 <b>Chat (${COMMUNITY_USERNAME}):</b> ${grLabel}\n\n`;
  if (ch.isMember && gr.isMember) {
    text += `🎉 <b>Tabriklaymiz!</b> O'yinga kirib <b>+40,000 tanga</b> mukofotni oling!`;
  } else if (ch.needsBotAdmin || gr.needsBotAdmin) {
    text += `ℹ️ <i>Botni (@${escapeHtml(cachedBotUsername)}) kanal va chatga admin qiling. Adminlar: @lenzy_dev, @Real_lenzy</i>`;
  } else {
    text += `💡 <i>Bonuslarni olish uchun kanal va chatga a'zo bo'ling, so'ng qayta tekshiring!</i>`;
  }
  return text;
}

async function handleMessage(msg) {
  if (!msg?.chat || !msg?.from || typeof msg.text !== 'string') return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const safeName = escapeHtml(msg.from.first_name || "Do'st");
  const username = msg.from.username || '';
  const text = msg.text.trim();
  const cmdMatch = text.match(/^\/([a-zA-Z0-9_]+)(?:@([a-zA-Z0-9_]+))?(?:\s+(.*))?$/s);

  const myRefLink = `https://t.me/${cachedBotUsername}?start=ref_tg_${userId}`;
  const shareUrl = buildShareUrl(
    myRefLink,
    `Lenzy Coin o'yiniga qo'shiling va +10,000 bonus tanga oling!`
  );

  if (!cmdMatch) {
    if (msg.chat.type === 'private') {
      await sendHtml(chatId, `🪙 <b>Lenzy Coin</b> o'yiniga xush kelibsiz!\nPastdagi tugmalardan foydalaning:`, {
        inline_keyboard: [
          [{ text: "🎮 O'yinni boshlash (Play)", web_app: { url: buildGameUrl(`tg_${userId}`) } }],
          [{ text: "📤 Do'stlarga yuborish", url: shareUrl }],
        ],
      });
    }
    return;
  }

  const command = cmdMatch[1].toLowerCase();
  const mentionedBot = cmdMatch[2] ? cmdMatch[2].toLowerCase() : '';
  const rawArg = (cmdMatch[3] || '').trim();

  if (mentionedBot && mentionedBot !== cachedBotUsername.toLowerCase()) return;

  if (command === 'start') {
    const cleanRef = rawArg.replace(/^ref_/, '').trim();
    const isRef = cleanRef && cleanRef !== String(userId) && cleanRef !== `tg_${userId}`;

    if (isRef) {
      const inviterId = cleanRef.replace(/^tg_/, '').trim();
      if (/^\d{4,20}$/.test(inviterId) && inviterId !== String(userId)) {
        const key = `${inviterId}:${userId}`;
        if (!notifiedStarts.has(key)) {
          if (notifiedStarts.size > 5000) notifiedStarts.clear();
          notifiedStarts.add(key);
          sendHtml(
            inviterId,
            `🎉 <b>Yangi do'st taklif havolangiz orqali kirdi!</b>\n\n` +
              `👤 <b>${safeName}</b> botga qo'shildi.\n` +
              `🪙 O'yinni boshlashi bilan balansingizga <b>+10,000 tanga</b> qo'shiladi!`
          ).catch(() => {});
        }
      }

      await sendBanner(
        chatId,
        `👋 <b>Assalomu alaykum, ${safeName}!</b>\n\n` +
          `🎁 <b>Siz do'stingiz taklifi orqali keldingiz!</b>\n\n` +
          `🪙 <b>Lenzy Coin</b> — Web3 kliker o'yini!\n` +
          `⚡ Tugmani bosib kiring va <b>+10,000 tanga</b> bonus oling!\n\n` +
          `📢 <b>Kanal:</b> ${CHANNEL_USERNAME}\n` +
          `👑 <b>Adminlar:</b> @lenzy_dev | @Real_lenzy`,
        {
          inline_keyboard: [
            [{ text: "🎮 O'yinni boshlash (+10,000 tanga) 🎁", web_app: { url: buildGameUrl(cleanRef) } }],
            [{ text: "📤 Do'stlarga yuborish", url: shareUrl }],
            [
              { text: '📢 Kanal', url: `https://t.me/${CHANNEL_USERNAME.replace(/^@/, '')}` },
              { text: '💬 Chat', url: `https://t.me/${COMMUNITY_USERNAME.replace(/^@/, '')}` },
            ],
          ],
        }
      );
      return;
    }

    await sendBanner(
      chatId,
      `👋 <b>Assalomu alaykum, ${safeName}!</b>\n\n` +
        `🪙 <b>Lenzy Coin</b> — yangi avlod Web3 kliker o'yiniga xush kelibsiz!\n\n` +
        `• 👆 Tap qiling va tangalar to'plang\n` +
        `• 🚀 Boostlar va avto-botni kuchaytiring\n` +
        `• 👥 Har bir do'st uchun <b>+10,000 tanga</b> + 10% komissiya!\n\n` +
        `📢 <b>Kanal:</b> ${CHANNEL_USERNAME}\n` +
        `👑 <b>Adminlar:</b> @lenzy_dev | @Real_lenzy`,
      {
        inline_keyboard: [
          [{ text: "🎮 O'yinni boshlash (Play) 🚀", web_app: { url: buildGameUrl(`tg_${userId}`) } }],
          [{ text: "📤 Do'stlarga yuborish (+10,000)", url: shareUrl }],
          [
            { text: '📢 Kanal', url: `https://t.me/${CHANNEL_USERNAME.replace(/^@/, '')}` },
            { text: '💬 Chat', url: `https://t.me/${COMMUNITY_USERNAME.replace(/^@/, '')}` },
          ],
        ],
      }
    );
    return;
  }

  if (command === 'play') {
    await sendHtml(chatId, `🎮 <b>Lenzy Coin O'yini</b>\nQuyidagi tugmani bosib boshlang 👇`, {
      inline_keyboard: [
        [{ text: "🚀 O'yinni boshlash (Play)", web_app: { url: buildGameUrl(`tg_${userId}`) } }],
      ],
    });
    return;
  }

  if (command === 'ref') {
    await sendHtml(
      chatId,
      `👥 <b>Do'stlarni taklif qilish tizimi</b>\n\n` +
        `🎁 Har bir do'st uchun <b>+10,000 tanga</b> + <b>10% komissiya</b>!\n\n` +
        `🔗 <b>Sizning referal havolangiz:</b>\n<code>${escapeHtml(myRefLink)}</code>`,
      {
        inline_keyboard: [
          [{ text: "📤 Do'stlarga yuborish", url: shareUrl }],
          [{ text: "🎮 O'yinga kirish", web_app: { url: buildGameUrl(`tg_${userId}`) } }],
        ],
      }
    );
    return;
  }

  if (command === 'check') {
    const [ch, gr] = await Promise.all([
      isMember(CHANNEL_USERNAME, userId),
      isMember(COMMUNITY_USERNAME, userId),
    ]);
    await sendHtml(chatId, subCheckText(ch, gr), subCheckMarkup(userId, ch.isMember, gr.isMember));
    return;
  }

  if (command === 'bonus') {
    await sendHtml(
      chatId,
      `🎁 <b>Lenzy Coin Bonuslari:</b>\n\n` +
        `• 📅 Kundalik bonus\n` +
        `• 📢 Kanal (${CHANNEL_USERNAME}): <b>+25,000 tanga</b>\n` +
        `• 💬 Chat (${COMMUNITY_USERNAME}): <b>+15,000 tanga</b>\n` +
        `• 👥 Do'st taklifi: <b>+10,000 tanga</b> + 10% komissiya`,
      {
        inline_keyboard: [
          [{ text: "🎁 Bonuslarni olish", web_app: { url: buildGameUrl(`tg_${userId}`) } }],
          [{ text: '✅ Obunani tekshirish', callback_data: 'check_subs' }],
        ],
      }
    );
    return;
  }

  if (command === 'channel') {
    await sendHtml(chatId, `📢 <b>Rasmiy Kanal:</b> ${CHANNEL_USERNAME}`, {
      inline_keyboard: [
        [{ text: "📢 Kanalga a'zo bo'lish", url: `https://t.me/${CHANNEL_USERNAME.replace(/^@/, '')}` }],
      ],
    });
    return;
  }

  if (command === 'community') {
    await sendHtml(chatId, `💬 <b>Rasmiy Chat:</b> ${COMMUNITY_USERNAME}`, {
      inline_keyboard: [
        [{ text: "💬 Chatga qo'shilish", url: `https://t.me/${COMMUNITY_USERNAME.replace(/^@/, '')}` }],
      ],
    });
    return;
  }

  if (command === 'admins') {
    await sendHtml(
      chatId,
      `👑 <b>Lenzy Coin Rasmiy Adminlari:</b>\n\n• @lenzy_dev\n• @Real_lenzy`
    );
    return;
  }

  if (command === 'stats') {
    await sendHtml(
      chatId,
      `📊 <b>Bot Holati:</b>\n\n` +
        `• 🟢 Holat: <b>24/7 Onlayn</b>\n` +
        `• ⏱ Ish vaqti: <b>${formatUptime()}</b>\n` +
        `• 🆔 Telegram ID: <code>${userId}</code>\n` +
        `• 🔗 Havola: <code>${escapeHtml(myRefLink)}</code>`,
      {
        inline_keyboard: [[{ text: "📤 Do'stlarga yuborish", url: shareUrl }]],
      }
    );
    return;
  }

  if (command === 'admin') {
    if (!isBotAdmin(username)) {
      await sendHtml(chatId, `⛔ Bu buyruq faqat @lenzy_dev va @Real_lenzy uchun.`);
      return;
    }
    await sendHtml(
      chatId,
      `👑 <b>Admin Paneli</b>\n\n` +
        `• 🤖 Bot: @${escapeHtml(cachedBotUsername)}\n` +
        `• 🟢 Holat: <b>24/7 Faol</b>\n` +
        `• ⏱ Ish vaqti: <b>${formatUptime()}</b>\n` +
        `• 🌐 Game URL: <code>${escapeHtml(GAME_URL)}</code>\n` +
        `• 👑 Adminlar: @lenzy_dev, @Real_lenzy`,
      {
        inline_keyboard: [
          [{ text: "🎮 O'yin ichidagi Admin Panel", web_app: { url: buildGameUrl(`tg_${userId}`) } }],
        ],
      }
    );
    return;
  }

  if (command === 'help') {
    await sendHtml(
      chatId,
      `ℹ️ <b>Lenzy Coin Buyruqlar:</b>\n\n` +
        `/start — O'yinni boshlash\n` +
        `/play — Mini-o'yinni ochish\n` +
        `/ref — Referal havola va ulashish\n` +
        `/check — Obunani tekshirish\n` +
        `/bonus — Bonuslar haqida\n` +
        `/channel — Kanal (${CHANNEL_USERNAME})\n` +
        `/community — Chat (${COMMUNITY_USERNAME})\n` +
        `/stats — Holat va ID\n` +
        `/admins — Rasmiy adminlar\n\n` +
        `👑 <b>Adminlar:</b> @lenzy_dev | @Real_lenzy`,
      {
        inline_keyboard: [
          [{ text: "🎮 O'yinni boshlash", web_app: { url: buildGameUrl(`tg_${userId}`) } }],
          [{ text: "📤 Do'stlarga yuborish", url: shareUrl }],
        ],
      }
    );
    return;
  }

  await sendHtml(chatId, `🪙 Buyruq topilmadi. /start yoki /help buyrug'ini yuboring.`);
}

async function handleCallback(query) {
  if (!query?.id) return;
  if (query.data === 'check_subs') {
    const userId = query.from.id;
    const chatId = query.message?.chat?.id ?? userId;
    const isPhoto = Boolean(query.message?.photo?.length);
    const [ch, gr] = await Promise.all([
      isMember(CHANNEL_USERNAME, userId),
      isMember(COMMUNITY_USERNAME, userId),
    ]);
    const text = subCheckText(ch, gr);
    const markup = subCheckMarkup(userId, ch.isMember, gr.isMember);
    if (query.message?.message_id && !isPhoto) {
      const editRes = await tgCall('editMessageText', {
        chat_id: chatId,
        message_id: query.message.message_id,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: markup,
      });
      if (!editRes.ok && !String(editRes.description || '').toLowerCase().includes('message is not modified')) {
        await sendHtml(chatId, text, markup);
      }
    } else {
      await sendHtml(chatId, text, markup);
    }
    const bothOk = ch.isMember && gr.isMember;
    const needsAdmin = ch.needsBotAdmin || gr.needsBotAdmin;
    await tgCall('answerCallbackQuery', {
      callback_query_id: query.id,
      text: bothOk
        ? "🎉 Tasdiqlandi! +40,000 tangani o'yinda oling!"
        : needsAdmin
        ? '⚠️ Bot hali kanal/chatda admin emas!'
        : "⚠️ Siz hali to'liq a'zo emassiz!",
      show_alert: !bothOk,
    });
    return;
  }
  await tgCall('answerCallbackQuery', { callback_query_id: query.id });
}

async function setupBot() {
  const me = await tgCall('getMe');
  if (me.ok && me.result?.username) {
    cachedBotUsername = me.result.username;
    console.log(`🤖 Bot ulandi: @${cachedBotUsername}`);
  }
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
      { command: 'play', description: "🎮 O'yinni ochish" },
      { command: 'ref', description: "👥 Do'stlarni taklif qilish" },
      { command: 'check', description: '✅ Obunani tekshirish' },
      { command: 'bonus', description: '🎁 Bonuslar va vazifalar' },
      { command: 'channel', description: `📢 Kanal (${CHANNEL_USERNAME})` },
      { command: 'community', description: `💬 Chat (${COMMUNITY_USERNAME})` },
      { command: 'admins', description: '👑 Rasmiy adminlar' },
      { command: 'stats', description: '📊 Holat va ID' },
      { command: 'help', description: "ℹ️ Qo'llanma" },
      { command: 'admin', description: '🛡 Admin paneli' },
    ],
  });
}

async function main() {
  await setupBot();
  console.log('🚀 Lenzy Coin 24/7 bot polling boshlandi...');

  let backoff = 1000;
  while (running) {
    activeAbort = new AbortController();
    const res = await tgCall(
      'getUpdates',
      { offset: updateOffset, timeout: 25, allowed_updates: ['message', 'callback_query', 'my_chat_member'] },
      35000,
      activeAbort.signal
    );
    if (!running) break;

    if (!res.ok) {
      if (res.error_code === 409) {
        console.warn('⚠️ 409 Conflict — boshqa nusxa ishlayapti. 10s kutilmoqda...');
        await sleep(10000);
      } else if (res.error_code === 429) {
        await sleep((Number(res.parameters?.retry_after) || 5) * 1000);
      } else {
        console.warn('⚠️ Polling xato:', res.description);
        await sleep(backoff);
        backoff = Math.min(15000, backoff * 2);
      }
      continue;
    }

    backoff = 1000;
    for (const update of res.result || []) {
      updateOffset = Math.max(updateOffset, update.update_id + 1);
      if (update.message) {
        handleMessage(update.message).catch((e) => console.warn('msg err:', sanitizeError(e)));
      } else if (update.callback_query) {
        handleCallback(update.callback_query).catch((e) => console.warn('cb err:', sanitizeError(e)));
      }
    }
  }
}

process.on('unhandledRejection', (err) => console.warn('unhandledRejection:', sanitizeError(err)));
process.on('uncaughtException', (err) => console.warn('uncaughtException:', sanitizeError(err)));
process.on('SIGINT', () => {
  running = false;
  activeAbort?.abort();
});
process.on('SIGTERM', () => {
  running = false;
  activeAbort?.abort();
});

main().catch((err) => {
  console.error('Fatal bot error:', sanitizeError(err));
  process.exit(1);
});
