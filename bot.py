import os
import sys
import time
import html
import logging
from urllib.parse import quote
import telebot
from telebot import types

# ==============================================================================
# 🎮 LENZY COIN - 24/7 STANDALONE TELEGRAM BOT (Python)
# Adminlar: @lenzy_dev | @Real_lenzy
# Kanal: @lenzycoin | Chat: @lenzy_coin_chat
# ==============================================================================
# O'rnatish: pip install pyTelegramBotAPI
# Ishga tushirish: BOT_TOKEN="..." python bot.py
# ==============================================================================

if os.path.exists(".env"):
    try:
        with open(".env", "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    except Exception:
        pass

BOT_TOKEN = os.environ.get("BOT_TOKEN", "").strip()
if not BOT_TOKEN:
    sys.exit("❌ BOT_TOKEN topilmadi! Tokenni .env yoki environment o'zgaruvchisiga qo'ying.")

_raw_app_url = (os.environ.get("APP_URL") or "").strip()
_public_app_url = _raw_app_url if (_raw_app_url and "ais-dev-" not in _raw_app_url) else ""
GAME_URL = (os.environ.get("GAME_URL") or _public_app_url or "https://lenzycoin.vercel.app").rstrip("/")
CHANNEL_USERNAME = os.environ.get("CHANNEL_USERNAME", "@lenzycoin").strip()
COMMUNITY_USERNAME = os.environ.get("COMMUNITY_USERNAME", "@lenzy_coin_chat").strip()
BANNER_URL = "https://images.unsplash.com/photo-1621416894569-0f39ed31d247?w=800&auto=format&fit=crop&q=80"

BOT_ADMINS = ["lenzy_dev", "Real_lenzy"]
BOT_ADMINS_LOWER = [u.lower() for u in BOT_ADMINS]

STARTED_AT = time.time()
BOT_USERNAME = "lenzycoin_bot"
NOTIFIED_STARTS = set()

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)

bot = telebot.TeleBot(BOT_TOKEN, parse_mode="HTML", threaded=True)


def is_bot_admin(username: str) -> bool:
    if not username:
        return False
    return username.lstrip("@").lower().strip() in BOT_ADMINS_LOWER


def format_uptime() -> str:
    total = max(0, int(time.time() - STARTED_AT))
    d, rem = divmod(total, 86400)
    h, rem = divmod(rem, 3600)
    m, s = divmod(rem, 60)
    if d > 0:
        return f"{d}k {h}s {m}d"
    if h > 0:
        return f"{h}s {m}d {s}s"
    return f"{m}d {s}s"


def build_share_url(link: str, text: str) -> str:
    return f"https://t.me/share/url?url={quote(link, safe='')}&text={quote(text, safe='')}"


def build_game_url(ref: str = "") -> str:
    if not ref:
        return GAME_URL
    return f"{GAME_URL}?ref={quote(ref, safe='')}"


def check_sub(chat_username: str, user_id: int) -> tuple:
    try:
        member = bot.get_chat_member(chat_username, user_id)
        if member.status == "restricted":
            return (bool(getattr(member, "is_member", False)), False)
        return (member.status in ["creator", "administrator", "member"], False)
    except Exception as e:
        err = str(e).lower()
        needs_admin = any(
            k in err
            for k in [
                "member list is inaccessible",
                "bot is not a member",
                "chat_admin_required",
                "not enough rights",
                "chat not found",
                "forbidden",
            ]
        )
        return (False, needs_admin)


def sub_text(ch: tuple, gr: tuple) -> str:
    ch_ok, ch_needs_admin = ch
    gr_ok, gr_needs_admin = gr
    ch_label = "✅ A'zo bo'lgansiz (+25,000)" if ch_ok else ("⚠️ Bot kanalda admin emas" if ch_needs_admin else "❌ A'zo emassiz")
    gr_label = "✅ A'zo bo'lgansiz (+15,000)" if gr_ok else ("⚠️ Bot chatda admin emas" if gr_needs_admin else "❌ A'zo emassiz")
    t = (
        f"🔍 <b>Obunalarni tekshirish natijasi:</b>\n\n"
        f"📢 <b>Kanal ({CHANNEL_USERNAME}):</b> {ch_label}\n"
        f"💬 <b>Chat ({COMMUNITY_USERNAME}):</b> {gr_label}\n\n"
    )
    if ch_ok and gr_ok:
        t += "🎉 <b>Tabriklaymiz!</b> O'yinga kirib <b>+40,000 tanga</b> mukofotni oling!"
    elif ch_needs_admin or gr_needs_admin:
        t += f"ℹ️ <i>Botni (@{BOT_USERNAME}) kanal va chatga admin qiling. Adminlar: @lenzy_dev, @Real_lenzy</i>"
    else:
        t += "💡 <i>Bonuslarni olish uchun kanal va chatga a'zo bo'ling, so'ng qayta tekshiring!</i>"
    return t


def sub_markup(user_id: int, ch_ok: bool, gr_ok: bool) -> types.InlineKeyboardMarkup:
    kb = types.InlineKeyboardMarkup(row_width=1)
    if not ch_ok:
        kb.add(types.InlineKeyboardButton(
            f"📢 Kanalga a'zo bo'lish ({CHANNEL_USERNAME})",
            url=f"https://t.me/{CHANNEL_USERNAME.lstrip('@')}"
        ))
    if not gr_ok:
        kb.add(types.InlineKeyboardButton(
            f"💬 Chatga qo'shilish ({COMMUNITY_USERNAME})",
            url=f"https://t.me/{COMMUNITY_USERNAME.lstrip('@')}"
        ))
    kb.add(types.InlineKeyboardButton(
        "🔄 Qayta tekshirish" if (ch_ok and gr_ok) else "✅ Obuna bo'ldim, tekshirish",
        callback_data="check_subs"
    ))
    kb.add(types.InlineKeyboardButton(
        "🎮 O'yinga kirish",
        web_app=types.WebAppInfo(url=build_game_url(f"tg_{user_id}"))
    ))
    return kb


def send_banner(chat_id: int, caption: str, markup: types.InlineKeyboardMarkup):
    try:
        bot.send_photo(chat_id, BANNER_URL, caption=caption, reply_markup=markup)
    except Exception:
        bot.send_message(chat_id, caption, reply_markup=markup, disable_web_page_preview=True)


def setup_bot():
    global BOT_USERNAME
    try:
        me = bot.get_me()
        if me and me.username:
            BOT_USERNAME = me.username
            logger.info(f"🤖 Bot ulandi: @{BOT_USERNAME}")
    except Exception as e:
        logger.warning(f"get_me warning: {e}")

    try:
        bot.remove_webhook()
    except Exception:
        pass

    try:
        bot.set_chat_menu_button(
            menu_button=types.MenuButtonWebApp(
                type="web_app",
                text="🎮 Lenzy Coin O'ynash",
                web_app=types.WebAppInfo(url=GAME_URL)
            )
        )
        bot.set_my_commands([
            types.BotCommand("start", "🚀 O'yinni boshlash"),
            types.BotCommand("play", "🎮 O'yinni ochish"),
            types.BotCommand("ref", "👥 Do'stlarni taklif qilish"),
            types.BotCommand("check", "✅ Obunani tekshirish"),
            types.BotCommand("bonus", "🎁 Bonuslar va vazifalar"),
            types.BotCommand("channel", f"📢 Kanal ({CHANNEL_USERNAME})"),
            types.BotCommand("community", f"💬 Chat ({COMMUNITY_USERNAME})"),
            types.BotCommand("admins", "👑 Rasmiy adminlar"),
            types.BotCommand("stats", "📊 Holat va ID"),
            types.BotCommand("help", "ℹ️ Qo'llanma"),
            types.BotCommand("admin", "🛡 Admin paneli"),
        ])
    except Exception as e:
        logger.warning(f"Menu/Commands setup warning: {e}")


@bot.message_handler(commands=["start"])
def handle_start(message: types.Message):
    user_id = message.from_user.id
    safe_name = html.escape(message.from_user.first_name or "Do'st")
    args = (message.text or "").split(maxsplit=1)
    raw_ref = args[1].strip() if len(args) > 1 else ""
    clean_ref = raw_ref.removeprefix("ref_").strip()

    my_ref_link = f"https://t.me/{BOT_USERNAME}?start=ref_tg_{user_id}"
    share_url = build_share_url(my_ref_link, "Lenzy Coin o'yiniga qo'shiling va +10,000 bonus tanga oling!")

    if clean_ref and clean_ref != str(user_id) and clean_ref != f"tg_{user_id}":
        inviter_id = clean_ref.removeprefix("tg_").strip()
        if inviter_id.isdigit() and inviter_id != str(user_id):
            key = f"{inviter_id}:{user_id}"
            if key not in NOTIFIED_STARTS:
                if len(NOTIFIED_STARTS) > 5000:
                    NOTIFIED_STARTS.clear()
                NOTIFIED_STARTS.add(key)
                try:
                    bot.send_message(
                        int(inviter_id),
                        f"🎉 <b>Yangi do'st taklif havolangiz orqali kirdi!</b>\n\n"
                        f"👤 <b>{safe_name}</b> botga qo'shildi.\n"
                        f"🪙 O'yinni boshlashi bilan balansingizga <b>+10,000 tanga</b> qo'shiladi!"
                    )
                except Exception:
                    pass

        kb = types.InlineKeyboardMarkup(row_width=1)
        kb.add(
            types.InlineKeyboardButton(
                "🎮 O'yinni boshlash (+10,000 tanga) 🎁",
                web_app=types.WebAppInfo(url=build_game_url(clean_ref))
            ),
            types.InlineKeyboardButton("📤 Do'stlarga yuborish", url=share_url)
        )
        kb.row(
            types.InlineKeyboardButton("📢 Kanal", url=f"https://t.me/{CHANNEL_USERNAME.lstrip('@')}"),
            types.InlineKeyboardButton("💬 Chat", url=f"https://t.me/{COMMUNITY_USERNAME.lstrip('@')}")
        )
        send_banner(
            message.chat.id,
            f"👋 <b>Assalomu alaykum, {safe_name}!</b>\n\n"
            f"🎁 <b>Siz do'stingiz taklifi orqali keldingiz!</b>\n\n"
            f"🪙 <b>Lenzy Coin</b> — Web3 kliker o'yini!\n"
            f"⚡ Tugmani bosib kiring va <b>+10,000 tanga</b> bonus oling!\n\n"
            f"📢 <b>Kanal:</b> {CHANNEL_USERNAME}\n"
            f"👑 <b>Adminlar:</b> @lenzy_dev | @Real_lenzy",
            kb
        )
        return

    kb = types.InlineKeyboardMarkup(row_width=1)
    kb.add(
        types.InlineKeyboardButton(
            "🎮 O'yinni boshlash (Play) 🚀",
            web_app=types.WebAppInfo(url=build_game_url(f"tg_{user_id}"))
        ),
        types.InlineKeyboardButton("📤 Do'stlarga yuborish (+10,000)", url=share_url)
    )
    kb.row(
        types.InlineKeyboardButton("📢 Kanal", url=f"https://t.me/{CHANNEL_USERNAME.lstrip('@')}"),
        types.InlineKeyboardButton("💬 Chat", url=f"https://t.me/{COMMUNITY_USERNAME.lstrip('@')}")
    )
    send_banner(
        message.chat.id,
        f"👋 <b>Assalomu alaykum, {safe_name}!</b>\n\n"
        f"🪙 <b>Lenzy Coin</b> — yangi avlod Web3 kliker o'yiniga xush kelibsiz!\n\n"
        f"• 👆 Tap qiling va tangalar to'plang\n"
        f"• 🚀 Boostlar va avto-botni kuchaytiring\n"
        f"• 👥 Har bir do'st uchun <b>+10,000 tanga</b> + 10% komissiya!\n\n"
        f"📢 <b>Kanal:</b> {CHANNEL_USERNAME}\n"
        f"👑 <b>Adminlar:</b> @lenzy_dev | @Real_lenzy",
        kb
    )


@bot.message_handler(commands=["play"])
def handle_play(message: types.Message):
    uid = message.from_user.id
    kb = types.InlineKeyboardMarkup()
    kb.add(types.InlineKeyboardButton("🚀 O'yinni boshlash (Play)", web_app=types.WebAppInfo(url=build_game_url(f"tg_{uid}"))))
    bot.send_message(message.chat.id, "🎮 <b>Lenzy Coin O'yini</b>\nQuyidagi tugmani bosib boshlang 👇", reply_markup=kb)


@bot.message_handler(commands=["ref"])
def handle_ref(message: types.Message):
    uid = message.from_user.id
    ref_link = f"https://t.me/{BOT_USERNAME}?start=ref_tg_{uid}"
    share_url = build_share_url(ref_link, "Lenzy Coin o'yiniga qo'shiling va +10,000 bonus tanga oling!")
    kb = types.InlineKeyboardMarkup(row_width=1)
    kb.add(
        types.InlineKeyboardButton("📤 Do'stlarga yuborish", url=share_url),
        types.InlineKeyboardButton("🎮 O'yinga kirish", web_app=types.WebAppInfo(url=build_game_url(f"tg_{uid}")))
    )
    bot.send_message(
        message.chat.id,
        f"👥 <b>Do'stlarni taklif qilish tizimi</b>\n\n"
        f"🎁 Har bir do'st uchun <b>+10,000 tanga</b> + <b>10% komissiya</b>!\n\n"
        f"🔗 <b>Sizning referal havolangiz:</b>\n<code>{html.escape(ref_link)}</code>",
        reply_markup=kb,
        disable_web_page_preview=True
    )


@bot.message_handler(commands=["check"])
def handle_check(message: types.Message):
    uid = message.from_user.id
    ch = check_sub(CHANNEL_USERNAME, uid)
    gr = check_sub(COMMUNITY_USERNAME, uid)
    bot.send_message(message.chat.id, sub_text(ch, gr), reply_markup=sub_markup(uid, ch[0], gr[0]), disable_web_page_preview=True)


@bot.message_handler(commands=["bonus"])
def handle_bonus(message: types.Message):
    uid = message.from_user.id
    kb = types.InlineKeyboardMarkup(row_width=1)
    kb.add(
        types.InlineKeyboardButton("🎁 Bonuslarni olish", web_app=types.WebAppInfo(url=build_game_url(f"tg_{uid}"))),
        types.InlineKeyboardButton("✅ Obunani tekshirish", callback_data="check_subs")
    )
    bot.send_message(
        message.chat.id,
        f"🎁 <b>Lenzy Coin Bonuslari:</b>\n\n"
        f"• 📅 Kundalik bonus\n"
        f"• 📢 Kanal ({CHANNEL_USERNAME}): <b>+25,000 tanga</b>\n"
        f"• 💬 Chat ({COMMUNITY_USERNAME}): <b>+15,000 tanga</b>\n"
        f"• 👥 Do'st taklifi: <b>+10,000 tanga</b> + 10% komissiya",
        reply_markup=kb
    )


@bot.message_handler(commands=["channel"])
def handle_channel(message: types.Message):
    kb = types.InlineKeyboardMarkup()
    kb.add(types.InlineKeyboardButton("📢 Kanalga a'zo bo'lish", url=f"https://t.me/{CHANNEL_USERNAME.lstrip('@')}"))
    bot.send_message(message.chat.id, f"📢 <b>Rasmiy Kanal:</b> {CHANNEL_USERNAME}", reply_markup=kb)


@bot.message_handler(commands=["community"])
def handle_community(message: types.Message):
    kb = types.InlineKeyboardMarkup()
    kb.add(types.InlineKeyboardButton("💬 Chatga qo'shilish", url=f"https://t.me/{COMMUNITY_USERNAME.lstrip('@')}"))
    bot.send_message(message.chat.id, f"💬 <b>Rasmiy Chat:</b> {COMMUNITY_USERNAME}", reply_markup=kb)


@bot.message_handler(commands=["admins"])
def handle_admins(message: types.Message):
    bot.send_message(message.chat.id, "👑 <b>Lenzy Coin Rasmiy Adminlari:</b>\n\n• @lenzy_dev\n• @Real_lenzy")


@bot.message_handler(commands=["stats"])
def handle_stats(message: types.Message):
    uid = message.from_user.id
    ref_link = f"https://t.me/{BOT_USERNAME}?start=ref_tg_{uid}"
    share_url = build_share_url(ref_link, "Lenzy Coin o'yiniga qo'shiling va +10,000 bonus tanga oling!")
    kb = types.InlineKeyboardMarkup()
    kb.add(types.InlineKeyboardButton("📤 Do'stlarga yuborish", url=share_url))
    bot.send_message(
        message.chat.id,
        f"📊 <b>Bot Holati:</b>\n\n"
        f"• 🟢 Holat: <b>24/7 Onlayn</b>\n"
        f"• ⏱ Ish vaqti: <b>{format_uptime()}</b>\n"
        f"• 🆔 Telegram ID: <code>{uid}</code>\n"
        f"• 🔗 Havola: <code>{html.escape(ref_link)}</code>",
        reply_markup=kb,
        disable_web_page_preview=True
    )


@bot.message_handler(commands=["admin"])
def handle_admin(message: types.Message):
    username = message.from_user.username or ""
    if not is_bot_admin(username):
        bot.send_message(message.chat.id, "⛔ Bu buyruq faqat @lenzy_dev va @Real_lenzy uchun.")
        return
    uid = message.from_user.id
    kb = types.InlineKeyboardMarkup()
    kb.add(types.InlineKeyboardButton("🎮 O'yin ichidagi Admin Panel", web_app=types.WebAppInfo(url=build_game_url(f"tg_{uid}"))))
    bot.send_message(
        message.chat.id,
        f"👑 <b>Admin Paneli</b>\n\n"
        f"• 🤖 Bot: @{html.escape(BOT_USERNAME)}\n"
        f"• 🟢 Holat: <b>24/7 Faol</b>\n"
        f"• ⏱ Ish vaqti: <b>{format_uptime()}</b>\n"
        f"• 🌐 Game URL: <code>{html.escape(GAME_URL)}</code>\n"
        f"• 👑 Adminlar: @lenzy_dev, @Real_lenzy",
        reply_markup=kb
    )


@bot.message_handler(commands=["help"])
def handle_help(message: types.Message):
    uid = message.from_user.id
    ref_link = f"https://t.me/{BOT_USERNAME}?start=ref_tg_{uid}"
    share_url = build_share_url(ref_link, "Lenzy Coin o'yiniga qo'shiling va +10,000 bonus tanga oling!")
    kb = types.InlineKeyboardMarkup(row_width=1)
    kb.add(
        types.InlineKeyboardButton("🎮 O'yinni boshlash", web_app=types.WebAppInfo(url=build_game_url(f"tg_{uid}"))),
        types.InlineKeyboardButton("📤 Do'stlarga yuborish", url=share_url)
    )
    bot.send_message(
        message.chat.id,
        f"ℹ️ <b>Lenzy Coin Buyruqlar:</b>\n\n"
        f"/start — O'yinni boshlash\n"
        f"/play — Mini-o'yinni ochish\n"
        f"/ref — Referal havola va ulashish\n"
        f"/check — Obunani tekshirish\n"
        f"/bonus — Bonuslar haqida\n"
        f"/channel — Kanal ({CHANNEL_USERNAME})\n"
        f"/community — Chat ({COMMUNITY_USERNAME})\n"
        f"/stats — Holat va ID\n"
        f"/admins — Rasmiy adminlar\n\n"
        f"👑 <b>Adminlar:</b> @lenzy_dev | @Real_lenzy",
        reply_markup=kb
    )


@bot.callback_query_handler(func=lambda call: call.data == "check_subs")
def cb_check_subs(call: types.CallbackQuery):
    uid = call.from_user.id
    ch = check_sub(CHANNEL_USERNAME, uid)
    gr = check_sub(COMMUNITY_USERNAME, uid)
    ch_ok, ch_needs_admin = ch
    gr_ok, gr_needs_admin = gr
    text = sub_text(ch, gr)
    markup = sub_markup(uid, ch_ok, gr_ok)
    is_photo = bool(call.message and getattr(call.message, "photo", None))
    try:
        if call.message and not is_photo:
            bot.edit_message_text(
                text,
                call.message.chat.id,
                call.message.message_id,
                reply_markup=markup,
                disable_web_page_preview=True
            )
        elif call.message:
            bot.send_message(call.message.chat.id, text, reply_markup=markup, disable_web_page_preview=True)
    except Exception as e:
        if "message is not modified" not in str(e).lower() and call.message:
            try:
                bot.send_message(call.message.chat.id, text, reply_markup=markup, disable_web_page_preview=True)
            except Exception:
                pass
    both_ok = ch_ok and gr_ok
    needs_admin = ch_needs_admin or gr_needs_admin
    alert_text = (
        "🎉 Tasdiqlandi! +40,000 tangani o'yinda oling!"
        if both_ok
        else ("⚠️ Bot hali kanal/chatda admin emas!" if needs_admin else "⚠️ Siz hali to'liq a'zo emassiz!")
    )
    try:
        bot.answer_callback_query(call.id, text=alert_text, show_alert=not both_ok)
    except Exception:
        pass


@bot.message_handler(func=lambda m: True)
def handle_fallback(msg: types.Message):
    if msg.chat.type == "private" and not (msg.text and msg.text.startswith("/")):
        uid = msg.from_user.id
        ref_link = f"https://t.me/{BOT_USERNAME}?start=ref_tg_{uid}"
        share_url = build_share_url(ref_link, "Lenzy Coin o'yiniga qo'shiling va +10,000 bonus tanga oling!")
        kb = types.InlineKeyboardMarkup(row_width=1)
        kb.add(
            types.InlineKeyboardButton("🎮 O'yinni boshlash (Play)", web_app=types.WebAppInfo(url=build_game_url(f"tg_{uid}"))),
            types.InlineKeyboardButton("📤 Do'stlarga yuborish", url=share_url)
        )
        bot.send_message(msg.chat.id, "🪙 <b>Lenzy Coin</b> o'yiniga xush kelibsiz!\nPastdagi tugmalardan foydalaning:", reply_markup=kb)


if __name__ == "__main__":
    setup_bot()
    logger.info("🚀 Lenzy Coin 24/7 Python bot ishga tushdi...")
    backoff = 1
    while True:
        try:
            bot.infinity_polling(timeout=25, long_polling_timeout=25, skip_pending=False)
            backoff = 1
        except KeyboardInterrupt:
            break
        except Exception as e:
            logger.warning(f"⚠️ Polling error: {e}. {backoff}s dan keyin qayta ulanadi...")
            time.sleep(backoff)
            backoff = min(15, backoff * 2)
