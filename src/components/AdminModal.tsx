import React, { useState, useEffect } from 'react';
import { 
  ShieldAlert, 
  X, 
  Users, 
  Coins, 
  Zap, 
  Search, 
  Sparkles, 
  Trash2, 
  Edit3, 
  Gift, 
  RefreshCw, 
  CheckCircle2, 
  Crown, 
  TrendingUp, 
  Sliders, 
  RotateCcw,
  AlertCircle,
  Radio,
  Megaphone,
  Send
} from 'lucide-react';
import { UserGameState } from '../types';
import { 
  adminFetchAllUsers, 
  adminUpdateUser, 
  adminDeleteUser, 
  adminBonusToAllUsers,
  adminResetAllUsersStats,
  adminFetchStats,
  fetchBotDiagnostics,
  sendAdminBroadcast,
  type BotDiagnostics,
  isAdminUser,
  getRandomAvatarBg
} from '../services/userService';
import { formatNumberWithCommas, formatCoins } from '../utils/storage';
import { soundEffects, triggerHaptic } from '../utils/audio';

interface AdminModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUserState: UserGameState;
  onUpdateCurrentUser: (updates: Partial<UserGameState>, options?: { skipSave?: boolean; resetTasks?: boolean }) => void;
}

export const AdminModal: React.FC<AdminModalProps> = ({
  isOpen,
  onClose,
  currentUserState,
  onUpdateCurrentUser
}) => {
  // Data states
  const [users, setUsers] = useState<UserGameState[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [stats, setStats] = useState({ totalUsers: 0, totalCoins: 0, totalTaps: 0, totalReferrals: 0 });
  
  // Selected user for editing
  const [editingUser, setEditingUser] = useState<UserGameState | null>(null);
  const [editCoins, setEditCoins] = useState('');
  const [editTapPower, setEditTapPower] = useState('');
  const [editEnergy, setEditEnergy] = useState('');
  const [editMaxEnergy, setEditMaxEnergy] = useState('');
  const [editReferrals, setEditReferrals] = useState('');
  const [editUsername, setEditUsername] = useState('');

  // Bulk action states
  const [bulkBonusAmount, setBulkBonusAmount] = useState('50000');
  const [isSendingBonus, setIsSendingBonus] = useState(false);
  const [isResettingAll, setIsResettingAll] = useState(false);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [confirmResetUserId, setConfirmResetUserId] = useState<string | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [botDiag, setBotDiag] = useState<BotDiagnostics | null>(null);
  const [broadcastText, setBroadcastText] = useState('');
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [confirmBroadcast, setConfirmBroadcast] = useState(false);
  const [broadcastReport, setBroadcastReport] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);
  const toastTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleSendBroadcast = async () => {
    const trimmed = broadcastText.trim();
    if (!trimmed) {
      showNotification("E'lon matnini kiriting.", true);
      return;
    }
    if (!confirmBroadcast) {
      setConfirmBroadcast(true);
      return;
    }
    setConfirmBroadcast(false);
    setIsBroadcasting(true);
    setBroadcastReport(null);
    try {
      const res = await sendAdminBroadcast(currentUserState.username || '', trimmed);
      if (res.ok) {
        setBroadcastText('');
        setBroadcastReport(res.message);
        showNotification(res.message);
        soundEffects.playClaim(currentUserState.soundEnabled);
        triggerHaptic(currentUserState.vibrationEnabled, 30);
      } else {
        showNotification(res.message, true);
      }
    } finally {
      setIsBroadcasting(false);
    }
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const [allUsers, statsData, diag] = await Promise.all([
        adminFetchAllUsers(),
        adminFetchStats(),
        fetchBotDiagnostics(),
      ]);
      setUsers(allUsers);
      setStats(statsData);
      setBotDiag(diag);
    } catch (err) {
      console.warn('Error loading admin data:', err);
      showNotification("Ma'lumotlarni yuklashda xatolik yuz berdi.", true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && isAdminUser(currentUserState.username)) {
      setConfirmResetAll(false);
      setConfirmResetUserId(null);
      setConfirmDeleteUserId(null);
      loadData();
    }
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [isOpen, currentUserState.username]);

  const showNotification = (text: string, isError = false) => {
    setToast({ text, isError });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  };

  // Give instant boost to current admin user (saves to cloud instantly)
  const handleBoostCurrentAdmin = async (coins: number, tapPower: number, maxEnergy: number) => {
    const updated = {
      coins: (currentUserState.coins || 0) + coins,
      totalEarnedCoins: (currentUserState.totalEarnedCoins || 0) + coins,
      tapPower: Math.max(currentUserState.tapPower || 1, tapPower),
      maxEnergy: Math.max(currentUserState.maxEnergy || 1000, maxEnergy),
      energy: Math.max(currentUserState.energy || 1000, maxEnergy),
    };
    try {
      if (currentUserState.userId) {
        await adminUpdateUser(currentUserState.userId, updated);
      }
      onUpdateCurrentUser(updated, { skipSave: true });
      soundEffects.playUpgrade(currentUserState.soundEnabled);
      triggerHaptic(currentUserState.vibrationEnabled, 30);
      showNotification(`Admin hisobiga +${formatCoins(coins)} tanga va quvvat berildi!`);
      await loadData();
    } catch (err) {
      console.warn('Failed to sync admin boost to Firestore:', err);
      showNotification("Admin boostni bazaga saqlab bo'lmadi.", true);
    }
  };

  // Give bonus to ALL users
  const handleSendBonusToAll = async () => {
    const amt = parseInt(bulkBonusAmount, 10);
    if (!Number.isFinite(amt) || amt <= 0) {
      showNotification("Musbat tanga miqdorini kiriting.", true);
      return;
    }

    setIsSendingBonus(true);
    try {
      const count = await adminBonusToAllUsers(amt);
      if (count <= 0) {
        showNotification("Bonus tarqatish uchun o'yinchilar topilmadi.", true);
        return;
      }
      soundEffects.playClaim(currentUserState.soundEnabled);
      triggerHaptic(currentUserState.vibrationEnabled, 35);
      showNotification(`Barcha ${count} ta o'yinchiga +${formatNumberWithCommas(amt)} tanga yuborildi!`);

      onUpdateCurrentUser(
        {
          coins: (currentUserState.coins || 0) + amt,
          totalEarnedCoins: (currentUserState.totalEarnedCoins || 0) + amt,
        },
        { skipSave: true }
      );

      await loadData();
    } catch (err) {
      console.warn('Error sending bonus to all:', err);
      showNotification('Bonus tarqatishda xatolik yuz berdi.', true);
    } finally {
      setIsSendingBonus(false);
    }
  };

  // Reset ALL players statistics to 0 (inline 2-step confirmation — works in Telegram WebViews)
  const handleResetAllStats = async () => {
    if (!confirmResetAll) {
      setConfirmResetAll(true);
      return;
    }

    setConfirmResetAll(false);
    setIsResettingAll(true);
    try {
      const resetCount = await adminResetAllUsersStats();
      showNotification(`Barcha ${resetCount} ta o'yinchining statistikasi 0 ga tushirildi!`);
      soundEffects.playCritTap(currentUserState.soundEnabled);
      triggerHaptic(currentUserState.vibrationEnabled, 50);

      onUpdateCurrentUser(
        {
          coins: 0,
          totalTappedCoins: 0,
          totalEarnedCoins: 0,
          totalTapsCount: 0,
          referralCount: 0,
          friendsCount: 0,
          referredBy: null,
          usedPromoCodes: [],
          multitapLevel: 1,
          energyLimitLevel: 1,
          rechargingSpeedLevel: 1,
          autoBotLevel: 0,
          profitPerHour: 0,
          tapPower: 1,
          energy: 1000,
          maxEnergy: 1000,
          energyRechargeRate: 1,
          fullEnergyRemaining: 3,
          turboTapRemaining: 3,
          turboActiveUntil: 0,
          dailyStreak: 0,
          lastDailyClaimTimestamp: 0,
        },
        { skipSave: true, resetTasks: true }
      );

      await loadData();
    } catch (err) {
      console.warn('Error resetting all stats:', err);
      showNotification('Statistikalarni 0 ga tushirishda xatolik yuz berdi.', true);
    } finally {
      setIsResettingAll(false);
    }
  };

  // Open Edit User modal
  const handleStartEditUser = (user: UserGameState) => {
    setEditingUser(user);
    setEditCoins(String(user.coins || 0));
    setEditTapPower(String(user.tapPower || 1));
    setEditEnergy(String(user.energy || 1000));
    setEditMaxEnergy(String(user.maxEnergy || 1000));
    setEditReferrals(String(user.referralCount || 0));
    setEditUsername(user.username || '');
  };

  // Save edited user
  const handleSaveUserEdit = async () => {
    if (!editingUser) return;

    const coinsVal = Math.max(0, parseInt(editCoins, 10) || 0);
    const tapPowerVal = Math.max(1, parseInt(editTapPower, 10) || 1);
    const maxEnergyVal = Math.max(500, parseInt(editMaxEnergy, 10) || 1000);
    const energyVal = Math.min(maxEnergyVal, Math.max(0, parseInt(editEnergy, 10) || 0));
    const referralsVal = Math.max(0, parseInt(editReferrals, 10) || 0);
    const cleanUsername = editUsername.replace(/^@/, '').trim() || editingUser.username;

    const updates: Partial<UserGameState> = {
      coins: coinsVal,
      totalEarnedCoins: coinsVal === 0 ? 0 : coinsVal < (editingUser.coins || 0) ? coinsVal : Math.max(editingUser.totalEarnedCoins || 0, coinsVal),
      tapPower: tapPowerVal,
      energy: energyVal,
      maxEnergy: maxEnergyVal,
      referralCount: referralsVal,
      friendsCount: referralsVal,
      username: cleanUsername,
    };

    try {
      await adminUpdateUser(editingUser.userId, updates);

      if (editingUser.userId === currentUserState.userId) {
        onUpdateCurrentUser(updates, { skipSave: true });
      }

      showNotification(`@${cleanUsername || editingUser.userId} muvaffaqiyatli yangilandi!`);
      soundEffects.playUpgrade(currentUserState.soundEnabled);
      setEditingUser(null);
      await loadData();
    } catch (err) {
      console.warn('Error saving user edit:', err);
      showNotification("Tahrirlashda xatolik yuz berdi!", true);
    }
  };

  // Reset Single User Stats to 0 (inline 2-step confirmation)
  const handleResetSingleUser = async (user: UserGameState) => {
    if (confirmResetUserId !== user.userId) {
      setConfirmResetUserId(user.userId);
      setConfirmDeleteUserId(null);
      return;
    }
    setConfirmResetUserId(null);

    const zeroState: Partial<UserGameState> = {
      coins: 0,
      totalTappedCoins: 0,
      totalEarnedCoins: 0,
      totalTapsCount: 0,
      referralCount: 0,
      friendsCount: 0,
      referredBy: null,
      usedPromoCodes: [],
      multitapLevel: 1,
      energyLimitLevel: 1,
      rechargingSpeedLevel: 1,
      autoBotLevel: 0,
      profitPerHour: 0,
      tapPower: 1,
      energy: 1000,
      maxEnergy: 1000,
      energyRechargeRate: 1,
      fullEnergyRemaining: 3,
      turboTapRemaining: 3,
      turboActiveUntil: 0,
      dailyStreak: 0,
      lastDailyClaimTimestamp: 0,
    };

    try {
      await adminUpdateUser(user.userId, zeroState);
      if (user.userId === currentUserState.userId) {
        onUpdateCurrentUser(zeroState, { skipSave: true, resetTasks: true });
      }
      showNotification(`@${user.username || user.userId} statistikasi 0 qilindi!`);
      soundEffects.playCritTap(currentUserState.soundEnabled);
      await loadData();
    } catch (err) {
      console.warn('Error resetting single user:', err);
      showNotification('Xatolik yuz berdi!', true);
    }
  };

  // Delete user (inline 2-step confirmation)
  const handleDeleteUser = async (user: UserGameState) => {
    if (confirmDeleteUserId !== user.userId) {
      setConfirmDeleteUserId(user.userId);
      setConfirmResetUserId(null);
      return;
    }
    setConfirmDeleteUserId(null);

    try {
      await adminDeleteUser(user.userId);
      showNotification(`@${user.username || user.userId} bazadan o'chirildi!`);
      soundEffects.playTap(currentUserState.soundEnabled);
      await loadData();
    } catch (err) {
      console.warn('Error deleting user:', err);
      showNotification("Foydalanuvchini o'chirishda xatolik yuz berdi.", true);
    }
  };

  // Strictly visible ONLY to verified admin users (@lenzy_dev and @Real_lenzy)
  if (!isOpen || !isAdminUser(currentUserState.username)) return null;

  const filteredUsers = users.filter(u => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    const name = `${u.firstName || ''} ${u.lastName || ''}`.toLowerCase();
    const username = (u.username || '').toLowerCase();
    const id = (u.userId || '').toLowerCase();
    return name.includes(q) || username.includes(q) || id.includes(q);
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/85 backdrop-blur-md animate-in fade-in duration-200">
      <div className="bg-slate-900 border border-amber-500/50 rounded-3xl w-full max-w-lg max-h-[92vh] flex flex-col shadow-2xl shadow-amber-500/10 overflow-hidden text-slate-100">
        
        {/* 1. Header */}
        <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-gradient-to-r from-slate-900 via-slate-900 to-amber-950/40">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <Crown className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <h3 className="text-base font-extrabold text-slate-100">Lenzy Boshqaruv Paneli</h3>
                <span className="text-[10px] bg-rose-500/20 text-rose-300 border border-rose-500/30 px-1.5 py-0.2 rounded-full font-bold">
                  ADMIN
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Siz: <span className="text-amber-400 font-mono font-bold">@{currentUserState.username}</span>
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-slate-200 transition-colors"
            title="Yopish"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Action Notification Toast */}
        {toast && (
          <div
            className={`border-y px-4 py-2 text-xs font-bold flex items-center gap-2 animate-in fade-in ${
              toast.isError
                ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                : 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
            }`}
          >
            {toast.isError ? (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            )}
            <span>{toast.text}</span>
          </div>
        )}

        {/* 2. Scrollable Body */}
        <div className="p-4 overflow-y-auto space-y-4 flex-1">
          
          {/* Database Live Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-2.5">
              <div className="flex items-center gap-1.5 text-blue-400 mb-1">
                <Users className="w-3.5 h-3.5" />
                <span className="text-[10px] font-bold">O&apos;yinchilar</span>
              </div>
              <span className="text-base font-extrabold text-slate-100">{stats.totalUsers} ta</span>
            </div>

            <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-2.5">
              <div className="flex items-center gap-1.5 text-amber-400 mb-1">
                <Coins className="w-3.5 h-3.5" />
                <span className="text-[10px] font-bold">Jami tanga</span>
              </div>
              <span className="text-sm font-extrabold text-amber-300 truncate block">
                {formatCoins(stats.totalCoins)}
              </span>
            </div>

            <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-2.5">
              <div className="flex items-center gap-1.5 text-purple-400 mb-1">
                <Zap className="w-3.5 h-3.5" />
                <span className="text-[10px] font-bold">Jami taplar</span>
              </div>
              <span className="text-sm font-extrabold text-purple-300">
                {formatNumberWithCommas(stats.totalTaps)}
              </span>
            </div>

            <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-2.5">
              <div className="flex items-center gap-1.5 text-emerald-400 mb-1">
                <TrendingUp className="w-3.5 h-3.5" />
                <span className="text-[10px] font-bold">Referallar</span>
              </div>
              <span className="text-base font-extrabold text-emerald-300">{stats.totalReferrals} ta</span>
            </div>
          </div>

          {/* Admin Self-Boost Shortcuts */}
          <div className="bg-slate-950/80 border border-amber-500/30 rounded-2xl p-3">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold text-slate-200">Admin hisobini to&apos;ldirish</span>
              </div>
              <span className="text-[10px] text-amber-400 font-mono">
                Balans: {formatCoins(currentUserState.coins)}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                onClick={() => handleBoostCurrentAdmin(1000000, 10, 5000)}
                className="py-2 px-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-amber-500/40 text-[11px] font-bold text-amber-300 active:scale-95 transition-all text-center"
              >
                +1,000,000 🪙
              </button>
              <button
                onClick={() => handleBoostCurrentAdmin(10000000, 50, 15000)}
                className="py-2 px-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-amber-500/40 text-[11px] font-bold text-amber-300 active:scale-95 transition-all text-center"
              >
                +10,000,000 🪙
              </button>
              <button
                onClick={() => handleBoostCurrentAdmin(100000000, 200, 50000)}
                className="py-2 px-2 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-400 text-slate-950 text-[11px] font-extrabold active:scale-95 transition-all text-center shadow"
              >
                GOD MODE ⚡
              </button>
            </div>
          </div>

          {/* Global Airdrop / Bonus to ALL users */}
          <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-3">
            <div className="flex items-center gap-2 mb-2">
              <Gift className="w-4 h-4 text-emerald-400" />
              <span className="text-xs font-bold text-slate-200">Barcha o&apos;yinchilarga Tanga Tarqatish (Airdrop)</span>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type="number"
                  value={bulkBonusAmount}
                  onChange={(e) => setBulkBonusAmount(e.target.value)}
                  placeholder="Miqdor"
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-amber-400 outline-none"
                />
                <span className="absolute right-3 top-2.5 text-[10px] text-slate-400">tanga</span>
              </div>

              <button
                onClick={handleSendBonusToAll}
                disabled={isSendingBonus}
                className="py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 shrink-0 shadow active:scale-95 transition-all disabled:opacity-50"
              >
                {isSendingBonus ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Gift className="w-3.5 h-3.5" />
                )}
                <span>Tarqatish</span>
              </button>
            </div>
          </div>

          {/* Bot & Channel Admin Diagnostics */}
          {botDiag && (
            <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-3 space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-bold text-slate-200 truncate">
                  <Radio className={`w-3.5 h-3.5 shrink-0 ${botDiag.botOnline ? 'text-emerald-400' : 'text-rose-400'}`} />
                  Bot holati: @{botDiag.botUsername || 'lenzycoin_bot'}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={botDiag.botOnline ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                    {botDiag.botOnline ? 'Onlayn' : 'Oflayn'}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      const fresh = await fetchBotDiagnostics();
                      setBotDiag(fresh);
                      showNotification(
                        fresh.channel.botIsAdmin && fresh.community.botIsAdmin
                          ? 'Bot ikkala kanal va chatda ham Admin!'
                          : 'Kanal/chat holati yangilandi.'
                      );
                    }}
                    className="p-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-amber-300 transition-colors"
                    title="Qayta tekshirish"
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                <div className="bg-slate-900/90 border border-slate-800 rounded-lg px-2 py-1 flex items-center justify-between">
                  <span className="text-slate-400 truncate">{botDiag.channel.username}</span>
                  <span className={botDiag.channel.botIsAdmin ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                    {botDiag.channel.botIsAdmin ? 'Admin' : 'Admin emas'}
                  </span>
                </div>
                <div className="bg-slate-900/90 border border-slate-800 rounded-lg px-2 py-1 flex items-center justify-between">
                  <span className="text-slate-400 truncate">{botDiag.community.username}</span>
                  <span className={botDiag.community.botIsAdmin ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                    {botDiag.community.botIsAdmin ? 'Admin' : 'Admin emas'}
                  </span>
                </div>
              </div>
              {botDiag.canJoinGroups === false && (
                <p className="text-[10px] text-rose-300 leading-snug">
                  @BotFather → /setjoingroups → @{botDiag.botUsername || 'lenzycoin_bot'} → <b>Enable</b> qiling, aks holda botni chatga qo&apos;shib bo&apos;lmaydi.
                </p>
              )}
              {(!botDiag.channel.botIsAdmin || !botDiag.community.botIsAdmin) && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex flex-wrap gap-1.5">
                    {!botDiag.channel.botIsAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          const bot = (botDiag.botUsername || 'lenzycoin_bot').replace(/^@/, '');
                          const url = `https://t.me/${bot}?startchannel&admin=manage_chat+invite_users+post_messages`;
                          const tg = (window as unknown as { Telegram?: { WebApp?: { openTelegramLink?: (u: string) => void } } }).Telegram?.WebApp;
                          if (tg?.openTelegramLink) tg.openTelegramLink(url);
                          else window.open(url, '_blank', 'noopener,noreferrer');
                        }}
                        className="flex-1 min-w-[140px] py-1.5 px-2.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-bold text-[10px] transition-colors"
                      >
                        + Kanalga admin qilish ({botDiag.channel.username})
                      </button>
                    )}
                    {!botDiag.community.botIsAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          const bot = (botDiag.botUsername || 'lenzycoin_bot').replace(/^@/, '');
                          const url = `https://t.me/${bot}?startgroup&admin=manage_chat+invite_users`;
                          const tg = (window as unknown as { Telegram?: { WebApp?: { openTelegramLink?: (u: string) => void } } }).Telegram?.WebApp;
                          if (tg?.openTelegramLink) tg.openTelegramLink(url);
                          else window.open(url, '_blank', 'noopener,noreferrer');
                        }}
                        className="flex-1 min-w-[140px] py-1.5 px-2.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 font-bold text-[10px] transition-colors"
                      >
                        + Chatga admin qilish ({botDiag.community.username})
                      </button>
                    )}
                  </div>
                  <p className="text-[10px] text-amber-300/90 leading-snug">
                    Kanalga botni oddiy a&apos;zo qilib bo&apos;lmaydi — uni Administrator qilib qo&apos;shing, so&apos;ng yangilash tugmasini bosing.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Broadcast / E'lon (Notification) to all bot users */}
          <div className="bg-slate-950/80 border border-sky-500/30 rounded-2xl p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-sky-200">
                <Megaphone className="w-4 h-4 text-sky-400" />
                E&apos;lon yuborish (Barcha bot userlarga)
              </span>
              <span className="text-[10px] text-sky-300/80 font-mono">/elon</span>
            </div>
            <textarea
              value={broadcastText}
              onChange={(e) => {
                setBroadcastText(e.target.value);
                setConfirmBroadcast(false);
              }}
              placeholder="Barcha foydalanuvchilarga yuboriladigan xabar..."
              maxLength={3500}
              rows={3}
              className="w-full bg-slate-900/90 border border-slate-700/80 focus:border-sky-400/60 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 outline-none resize-none"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-slate-500">{broadcastText.length}/3500</span>
              {confirmBroadcast ? (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmBroadcast(false)}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold"
                  >
                    Yo&apos;q
                  </button>
                  <button
                    type="button"
                    onClick={handleSendBroadcast}
                    disabled={isBroadcasting}
                    className="px-3 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-[11px] font-extrabold flex items-center gap-1 disabled:opacity-50"
                  >
                    {isBroadcasting ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                    <span>Tasdiqlash</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleSendBroadcast}
                  disabled={isBroadcasting || !broadcastText.trim()}
                  className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 hover:from-sky-400 hover:to-cyan-300 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 disabled:opacity-50 active:scale-95 transition-all"
                >
                  {isBroadcasting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  <span>E&apos;lon yuborish</span>
                </button>
              )}
            </div>
            {broadcastReport && (
              <p className="text-[11px] text-emerald-400 font-semibold">{broadcastReport}</p>
            )}
          </div>

          {/* Danger Zone: Reset All Players Statistics */}
          <div className="bg-rose-950/30 border border-rose-800/40 rounded-2xl p-3">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-rose-400" />
                <span className="text-xs font-bold text-rose-200">Hammani statistikasini 0 qilish</span>
              </div>
              <span className="text-[10px] text-rose-400 font-bold bg-rose-900/40 border border-rose-700/50 px-2 py-0.5 rounded-full">
                Danger Zone
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mb-2.5">
              Barcha o&apos;yinchilarning tangalari, taplari, referallari va darajalarini 0 ga tushiradi (profil o&apos;chirilmaydi).
            </p>
            {confirmResetAll ? (
              <div className="flex gap-2">
                <button
                  onClick={() => setConfirmResetAll(false)}
                  className="flex-1 py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold"
                >
                  Bekor qilish
                </button>
                <button
                  onClick={handleResetAllStats}
                  disabled={isResettingAll}
                  className="flex-1 py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow disabled:opacity-50"
                >
                  {isResettingAll ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                  <span>Ha, 0 qilish!</span>
                </button>
              </div>
            ) : (
              <button
                onClick={handleResetAllStats}
                disabled={isResettingAll}
                className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-rose-600 to-red-700 hover:from-rose-500 hover:to-red-600 text-white text-xs font-extrabold flex items-center justify-center gap-2 shadow active:scale-98 transition-all disabled:opacity-50"
              >
                {isResettingAll ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>Barcha O&apos;yinchilar Statistikasini 0 Qilish</span>
              </button>
            )}
          </div>

          {/* Registered Players List & Controls */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h4 className="text-xs font-extrabold text-slate-200 uppercase tracking-wider">
                  Barcha O&apos;yinchilar ({filteredUsers.length})
                </h4>
              </div>

              <button
                onClick={loadData}
                disabled={loading}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-amber-400 transition-colors flex items-center gap-1 text-xs"
                title="Yangilash"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-amber-400' : ''}`} />
                <span>Yangilash</span>
              </button>
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Username, ism yoki ID bo'yicha qidirish..."
                className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-200 outline-none focus:border-amber-500/50"
              />
            </div>

            {/* Player Cards */}
            {loading ? (
              <div className="py-8 text-center text-slate-400 text-xs flex flex-col items-center gap-2">
                <RefreshCw className="w-5 h-5 animate-spin text-amber-400" />
                <span>O&apos;yinchilar yuklanmoqda...</span>
              </div>
            ) : filteredUsers.length === 0 ? (
              <div className="p-6 text-center bg-slate-950/40 border border-slate-800 rounded-2xl text-xs text-slate-400">
                Hech qanday o&apos;yinchi topilmadi
              </div>
            ) : (
              <div className="space-y-2">
                {filteredUsers.map((user) => {
                  const isCurrent = user.userId === currentUserState.userId;
                  const isUserAdmin = isAdminUser(user.username);
                  const name = user.firstName 
                    ? `${user.firstName}${user.lastName ? ' ' + user.lastName : ''}`
                    : (user.username || 'Lenzy User');

                  return (
                    <div
                      key={user.userId}
                      className={`p-3 rounded-2xl border transition-all ${
                        isCurrent 
                          ? 'bg-amber-950/20 border-amber-500/40' 
                          : isUserAdmin
                          ? 'bg-indigo-950/20 border-indigo-500/40'
                          : 'bg-slate-950/80 border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-full overflow-hidden shrink-0 bg-slate-800 flex items-center justify-center">
                            {user.photoUrl ? (
                              <img
                                src={user.photoUrl}
                                alt={name}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className={`w-full h-full ${user.avatarBg || getRandomAvatarBg(name)} flex items-center justify-center text-white font-bold text-xs`}>
                                {name.charAt(0).toUpperCase()}
                              </div>
                            )}
                          </div>

                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-bold text-slate-100 truncate">{name}</span>
                              {isUserAdmin && (
                                <span className="text-[9px] bg-rose-500/20 text-rose-300 border border-rose-500/40 px-1 rounded font-bold">
                                  ADMIN
                                </span>
                              )}
                              {isCurrent && (
                                <span className="text-[9px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1 rounded font-bold">
                                  SIZ
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] text-blue-400 font-mono block truncate">
                              @{user.username || 'user'} • ID: {user.userId.slice(-6)}
                            </span>
                          </div>
                        </div>

                        {/* Action buttons */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          {/* Edit user button */}
                          <button
                            onClick={() => handleStartEditUser(user)}
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700"
                            title="Tahrirlash / Tangalar berish"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>

                          {/* Quick 0 qilish button (inline 2-step confirm) */}
                          <button
                            onClick={() => handleResetSingleUser(user)}
                            className={`p-1.5 rounded-lg border text-[10px] font-bold transition-all ${
                              confirmResetUserId === user.userId
                                ? 'bg-amber-500 text-slate-950 border-amber-400 px-2'
                                : 'bg-slate-800 hover:bg-amber-950/40 text-amber-400 border-slate-700 hover:border-amber-500/40'
                            }`}
                            title={confirmResetUserId === user.userId ? "Tasdiqlash uchun yana bosing" : "Statistikasini 0 ga tushirish"}
                          >
                            {confirmResetUserId === user.userId ? (
                              <span>0?</span>
                            ) : (
                              <RotateCcw className="w-3.5 h-3.5" />
                            )}
                          </button>
                          
                          {/* Delete button (inline 2-step confirm) */}
                          {!isCurrent && (
                            <button
                              onClick={() => handleDeleteUser(user)}
                              className={`p-1.5 rounded-lg border text-[10px] font-bold transition-all ${
                                confirmDeleteUserId === user.userId
                                  ? 'bg-rose-600 text-white border-rose-500 px-2'
                                  : 'bg-rose-950/40 hover:bg-rose-900/60 text-rose-400 border-rose-800/40'
                              }`}
                              title={confirmDeleteUserId === user.userId ? "Tasdiqlash uchun yana bosing" : "Bazadan butunlay o'chirish"}
                            >
                              {confirmDeleteUserId === user.userId ? (
                                <span>O&apos;chirish?</span>
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* User Stats Grid */}
                      <div className="grid grid-cols-4 gap-1 mt-2 pt-2 border-t border-slate-800/60 text-[10px]">
                        <div>
                          <span className="text-slate-500 block">Tanga</span>
                          <span className="font-bold text-amber-400">{formatCoins(user.coins || 0)}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Taplar</span>
                          <span className="font-bold text-purple-300">{formatNumberWithCommas(user.totalTapsCount || 0)}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Referal</span>
                          <span className="font-bold text-emerald-300">{user.referralCount || 0} ta</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Quvvat</span>
                          <span className="font-bold text-cyan-300">+{user.tapPower || 1} / tap</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* 3. Footer */}
        <div className="p-3 border-t border-slate-800 bg-slate-950 flex items-center justify-between text-xs text-slate-400">
          <span>Lenzy Coin v2.0 Admin Engine</span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold"
          >
            Yopish
          </button>
        </div>
      </div>

      {/* Sub-modal: Edit User Details */}
      {editingUser && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/90 backdrop-blur-sm animate-in fade-in">
          <div className="bg-slate-900 border border-amber-500/50 rounded-3xl w-full max-w-sm p-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-amber-400" />
                <h4 className="text-xs font-bold text-slate-100">
                  @{editingUser.username || editingUser.userId} tahrirlash
                </h4>
              </div>
              <button
                onClick={() => setEditingUser(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div>
                <label className="text-[10px] text-slate-400 block mb-1">Username</label>
                <input
                  type="text"
                  value={editUsername}
                  onChange={(e) => setEditUsername(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-slate-200 outline-none"
                />
              </div>

              <div>
                <label className="text-[10px] text-slate-400 block mb-1">Tangalar balansi (Coins)</label>
                <input
                  type="number"
                  value={editCoins}
                  onChange={(e) => setEditCoins(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-amber-400 font-bold outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Tap Quvvati (+per tap)</label>
                  <input
                    type="number"
                    value={editTapPower}
                    onChange={(e) => setEditTapPower(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-cyan-300 font-bold outline-none"
                  />
                </div>

                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Referallar soni</label>
                  <input
                    type="number"
                    value={editReferrals}
                    onChange={(e) => setEditReferrals(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-emerald-400 font-bold outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Maksimal Energiya</label>
                  <input
                    type="number"
                    value={editMaxEnergy}
                    onChange={(e) => setEditMaxEnergy(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-slate-200 font-bold outline-none"
                  />
                </div>

                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Joriy Energiya</label>
                  <input
                    type="number"
                    value={editEnergy}
                    onChange={(e) => setEditEnergy(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-slate-200 font-bold outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Quick add coins buttons */}
            <div className="flex gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => setEditCoins(prev => String((parseInt(prev, 10) || 0) + 100000))}
                className="px-2 py-1 bg-slate-800 text-[10px] text-amber-300 rounded-lg font-bold hover:bg-slate-700"
              >
                +100k
              </button>
              <button
                type="button"
                onClick={() => setEditCoins(prev => String((parseInt(prev, 10) || 0) + 1000000))}
                className="px-2 py-1 bg-slate-800 text-[10px] text-amber-300 rounded-lg font-bold hover:bg-slate-700"
              >
                +1M
              </button>
              <button
                type="button"
                onClick={() => setEditCoins(prev => String((parseInt(prev, 10) || 0) + 10000000))}
                className="px-2 py-1 bg-slate-800 text-[10px] text-amber-300 rounded-lg font-bold hover:bg-slate-700"
              >
                +10M
              </button>
              <button
                type="button"
                onClick={() => setEditCoins('0')}
                className="px-2 py-1 bg-rose-950/40 text-[10px] text-rose-300 border border-rose-800/40 rounded-lg font-bold hover:bg-rose-900/60 ml-auto"
              >
                0 qilish
              </button>
            </div>

            <div className="flex gap-2 pt-2 border-t border-slate-800">
              <button
                onClick={() => setEditingUser(null)}
                className="flex-1 py-2 rounded-xl bg-slate-800 text-xs font-bold text-slate-300 hover:bg-slate-700"
              >
                Bekor qilish
              </button>
              <button
                onClick={handleSaveUserEdit}
                className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-xs font-extrabold text-slate-950 shadow"
              >
                Saqlash
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
