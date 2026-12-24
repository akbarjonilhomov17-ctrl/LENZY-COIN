import React, { useState, useEffect } from 'react';
import { Users, Copy, Check, Send, Gift, TrendingUp, RefreshCw } from 'lucide-react';
import { FriendItem, UserGameState } from '../types';
import {
  fetchOnlineFriends,
  subscribeToOnlineFriends,
  fetchBotInfo,
} from '../services/userService';
import { formatCoins } from '../utils/storage';
import { soundEffects, triggerHaptic } from '../utils/audio';

interface FriendsViewProps {
  gameState: UserGameState;
}

export const FriendsView: React.FC<FriendsViewProps> = ({ gameState }) => {
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [botUsername, setBotUsername] = useState<string>('lenzycoin_bot');

  // Load real bot username from server (if bot is online)
  useEffect(() => {
    let active = true;
    fetchBotInfo().then((info) => {
      if (active && info.username) {
        setBotUsername(info.username);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Real-time online friends subscription from Firestore
  useEffect(() => {
    if (!gameState.userId) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const unsubscribe = subscribeToOnlineFriends(
      gameState.userId,
      (liveFriends) => {
        setFriends(liveFriends);
        setLoading(false);
        setIsRefreshing(false);
      },
      () => {
        setLoading(false);
        setIsRefreshing(false);
      }
    );

    return unsubscribe;
  }, [gameState.userId]);

  const cleanBot = botUsername.replace(/^@/, '').trim() || 'lenzycoin_bot';
  const referralLink = `https://t.me/${cleanBot}?start=ref_${gameState.userId}`;

  const handleManualRefresh = async () => {
    if (!gameState.userId) return;
    setIsRefreshing(true);
    try {
      const realFriends = await fetchOnlineFriends(gameState.userId);
      setFriends(realFriends);
    } finally {
      setIsRefreshing(false);
    }
  };

  const fallbackCopy = (text: string) => {
    try {
      const el = document.createElement('textarea');
      el.value = text;
      el.setAttribute('readonly', '');
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.focus();
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    } catch {
      // Ignore copy fallback error
    }
  };

  const handleCopy = () => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(referralLink).catch(() => fallbackCopy(referralLink));
    } else {
      fallbackCopy(referralLink);
    }
    setCopied(true);
    soundEffects.playCritTap(gameState.soundEnabled);
    triggerHaptic(gameState.vibrationEnabled, 25);
    setTimeout(() => setCopied(false), 2200);
  };

  const handleShare = () => {
    const shareText = `Lenzy Coin o'yiniga qo'shiling va +10,000 bonus tanga oling!`;
    const telegramShareUrl = `https://t.me/share/url?url=${encodeURIComponent(
      referralLink
    )}&text=${encodeURIComponent(shareText)}`;

    soundEffects.playTap(gameState.soundEnabled);
    triggerHaptic(gameState.vibrationEnabled, 20);

    // Inside Telegram WebApp: automatically opens the native "choose recipient" send dialog
    if (window.Telegram?.WebApp?.openTelegramLink) {
      window.Telegram.WebApp.openTelegramLink(telegramShareUrl);
      return;
    }

    // Mobile browser native share sheet if available
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      navigator
        .share({
          title: 'Lenzy Coin',
          text: shareText,
          url: referralLink,
        })
        .catch(() => {
          window.open(telegramShareUrl, '_blank', 'noopener,noreferrer');
        });
      return;
    }

    // Fallback: open Telegram share picker directly
    window.open(telegramShareUrl, '_blank', 'noopener,noreferrer');
  };

  const friendCount = Math.max(friends.length, gameState.referralCount || 0);
  const totalEarnedFromFriends =
    friendCount * 10000 + friends.reduce((sum, f) => sum + Math.floor(f.coinsEarned * 0.1), 0);

  return (
    <div className="relative z-10 flex-1 w-full max-w-md mx-auto px-4 pb-28 pt-2 overflow-y-auto space-y-4 select-none">
      {/* 1. Header Banner */}
      <div className="bg-gradient-to-br from-black/55 via-stone-950/55 to-amber-950/30 backdrop-blur-md border border-amber-200/15 rounded-3xl p-4 shadow-xl shadow-black/40 text-center">
        <div className="w-12 h-12 rounded-full bg-gradient-to-tr from-amber-500 to-yellow-400 p-0.5 mx-auto mb-2 flex items-center justify-center shadow-lg shadow-amber-500/20">
          <div className="w-full h-full rounded-full bg-[#0b0908] flex items-center justify-center">
            <Users className="w-6 h-6 text-amber-400" />
          </div>
        </div>
        <h2 className="text-base font-extrabold text-stone-100">Do&apos;stlarni Taklif Qiling</h2>
        <p className="text-xs text-stone-400 mt-1 max-w-xs mx-auto">
          Har bir taklif qilingan yangi do&apos;st uchun +10,000 tanga va uning daromadidan 10% doimiy komissiya oling.
        </p>

        {/* Live Stats Row */}
        <div className="grid grid-cols-2 gap-2 mt-4 pt-3 border-t border-amber-200/15">
          <div className="bg-black/45 rounded-xl p-2 border border-white/10">
            <span className="text-[10px] text-stone-400 font-medium block">Haqiqiy do&apos;stlar</span>
            <span className="text-sm font-extrabold text-stone-100">{friendCount} ta do&apos;st</span>
          </div>
          <div className="bg-black/45 rounded-xl p-2 border border-white/10">
            <span className="text-[10px] text-stone-400 font-medium block">Ishlab topilgan</span>
            <span className="text-sm font-extrabold text-amber-400">+{formatCoins(totalEarnedFromFriends)}</span>
          </div>
        </div>
      </div>

      {/* 2. Clean Referral Action: Share Button + Copyable Link */}
      <div className="space-y-2.5">
        <button
          id="friends-share-btn"
          type="button"
          onClick={handleShare}
          className="w-full py-3.5 px-4 bg-gradient-to-r from-amber-500 to-yellow-400 hover:from-amber-400 hover:to-yellow-300 text-slate-950 text-sm font-black rounded-2xl shadow-lg shadow-amber-500/25 flex items-center justify-center gap-2 active:scale-95 transition-all uppercase tracking-wide"
        >
          <Send className="w-4 h-4" />
          <span>Do&apos;stlarga yuborish</span>
        </button>

        <div className="flex items-center gap-2 bg-black/52 backdrop-blur-md border border-amber-200/15 rounded-2xl p-2 shadow-lg shadow-black/30">
          <input
            id="friends-ref-link-input"
            type="text"
            readOnly
            value={referralLink}
            onClick={handleCopy}
            className="bg-transparent text-xs text-amber-300 flex-1 outline-none px-2 font-mono truncate select-all cursor-pointer"
            aria-label="Referal havola"
          />
          <button
            id="friends-copy-btn"
            type="button"
            onClick={handleCopy}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shrink-0 transition-all active:scale-95 ${
              copied
                ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
                : 'bg-slate-800 hover:bg-slate-700 text-amber-300'
            }`}
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Nusxalandi!' : 'Nusxa olish'}</span>
          </button>
        </div>
      </div>

      {/* 3. Referral Rewards Cards */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="p-3 bg-[#071322]/55 backdrop-blur-md border border-sky-200/20 rounded-2xl flex flex-col justify-between shadow-md shadow-black/25">
          <div className="flex items-center gap-2 mb-1.5">
            <div className="w-8 h-8 rounded-lg bg-blue-500/10 text-blue-400 flex items-center justify-center border border-blue-500/20">
              <Gift className="w-4 h-4" />
            </div>
            <span className="text-xs font-bold text-stone-200">Yangi do&apos;st</span>
          </div>
          <div>
            <span className="text-sm font-extrabold text-amber-400">+10,000</span>
            <span className="text-[10px] text-stone-400 block mt-0.5">Sizga va do&apos;stingizga</span>
          </div>
        </div>

        <div className="p-3 bg-black/48 backdrop-blur-md border border-emerald-400/25 rounded-2xl flex flex-col justify-between shadow-md shadow-black/25">
          <div className="flex items-center gap-2 mb-1.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center border border-emerald-500/20">
              <TrendingUp className="w-4 h-4" />
            </div>
            <span className="text-xs font-bold text-slate-200">10% Komissiya</span>
          </div>
          <div>
            <span className="text-sm font-extrabold text-emerald-400">Doimiy</span>
            <span className="text-[10px] text-slate-400 block mt-0.5">Do&apos;st daromadidan ulush</span>
          </div>
        </div>
      </div>

      {/* 4. Live Friends List from Firestore */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
              Taklif qilingan do&apos;stlar ({friends.length})
            </h3>
            <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400 font-semibold">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Onlayn
            </span>
          </div>

          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={isRefreshing}
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-amber-400 transition-colors"
            title="Yangilash"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-amber-400' : ''}`} />
          </button>
        </div>

        {loading ? (
          <div className="py-8 text-center text-slate-400 text-xs flex flex-col items-center gap-2">
            <RefreshCw className="w-5 h-5 animate-spin text-amber-400" />
            <span>Do&apos;stlar ro&apos;yxati yuklanmoqda...</span>
          </div>
        ) : friends.length === 0 ? (
          <div className="p-6 text-center bg-black/45 backdrop-blur-md border border-amber-200/15 rounded-2xl shadow-md shadow-black/25">
            <Users className="w-8 h-8 text-stone-500 mx-auto mb-2" />
            <p className="text-xs font-semibold text-stone-200">Hozircha taklif qilingan do&apos;st yo&apos;q</p>
            <p className="text-[11px] text-stone-400 mt-1 max-w-xs mx-auto">
              Tugmani bosib havolani do&apos;stlaringizga yuboring. Ular kirishi bilan bu yerda jonli ko&apos;rinadi!
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {friends.map((friend) => (
              <div
                key={friend.id}
                className="p-3 bg-[#071322]/55 backdrop-blur-md border border-sky-200/20 rounded-2xl flex items-center justify-between gap-3 shadow-md shadow-black/25"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full overflow-hidden shrink-0 shadow-md bg-slate-800 flex items-center justify-center">
                    {friend.photoUrl ? (
                      <img
                        src={friend.photoUrl}
                        alt={friend.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div
                        className={`w-full h-full ${friend.avatarBg} flex items-center justify-center text-white font-bold text-sm`}
                      >
                        {friend.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col min-w-0">
                    <span className="text-xs font-bold text-slate-100 truncate">{friend.name}</span>
                    <span className="text-[10px] text-blue-400 font-mono truncate">
                      {friend.username} • {friend.joinedDate}
                    </span>
                    <span className="text-[10px] text-amber-400 font-semibold mt-0.5">
                      +{formatCoins(friend.coinsEarned)} tanga to&apos;pladi
                    </span>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <span className="text-xs font-extrabold text-emerald-400 block">+10,000</span>
                  <span className="text-[9px] text-slate-400">Bonus olindi</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
