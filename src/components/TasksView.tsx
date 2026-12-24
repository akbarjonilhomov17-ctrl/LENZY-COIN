import React, { useState, useEffect, useRef, useCallback } from 'react';
import { CheckCircle2, Send, MessageSquare, Twitter, CalendarCheck, Flame, UserPlus, Users, Award, Crown, Sparkles, ArrowUpRight, Check, Loader2, AlertCircle, RefreshCw, Ticket } from 'lucide-react';
import confetti from 'canvas-confetti';
import { TaskItem, UserGameState } from '../types';
import { formatNumberWithCommas, formatCoins } from '../utils/storage';
import { soundEffects, triggerHaptic } from '../utils/audio';
import { checkTelegramMembership, hasRealTelegramUser, redeemPromoCode } from '../services/userService';

interface TasksViewProps {
  tasks: TaskItem[];
  gameState: UserGameState;
  onClaimTask: (taskId: string, rewardCoins: number, rewardEnergy?: number) => void;
  onUpdateTask: (taskId: string, updates: Partial<TaskItem>) => void;
  onPromoRedeemed?: (
    rewardCoins: number,
    rewardEnergy?: number,
    updatedCoins?: number,
    updatedTotalEarnedCoins?: number
  ) => void;
  onNavigateTab?: (tab: 'tap' | 'boosts' | 'tasks' | 'friends' | 'leaderboard') => void;
  onOpenDailyBonus?: () => void;
}

export const TasksView: React.FC<TasksViewProps> = ({
  tasks,
  gameState,
  onClaimTask,
  onUpdateTask,
  onPromoRedeemed,
  onNavigateTab,
  onOpenDailyBonus
}) => {
  const [activeTab, setActiveTab] = useState<'social' | 'daily' | 'achievements'>('social');
  const [checkingTaskId, setCheckingTaskId] = useState<string | null>(null);
  const [openedTaskIds, setOpenedTaskIds] = useState<Record<string, boolean>>({});
  const [feedbackMessage, setFeedbackMessage] = useState<{ id: string; text: string; isError?: boolean; isInfo?: boolean } | null>(null);
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [promoSubmitting, setPromoSubmitting] = useState(false);
  const [promoFeedback, setPromoFeedback] = useState<{ text: string; isError?: boolean } | null>(null);
  const tasksRef = useRef<TaskItem[]>(tasks);
  const autoCheckingRef = useRef(false);

  const handleRedeemPromo = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = promoCodeInput.replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
    if (!trimmed) {
      setPromoFeedback({ text: 'Promo kodni kiriting.', isError: true });
      return;
    }

    setPromoSubmitting(true);
    setPromoFeedback(null);
    try {
      const result = await redeemPromoCode(trimmed, gameState.userId);
      if (result.ok) {
        setPromoCodeInput('');
        setPromoFeedback({ text: result.message, isError: false });
        soundEffects.playClaim(gameState.soundEnabled);
        triggerHaptic(gameState.vibrationEnabled, 30);
        confetti({ particleCount: 60, spread: 70, origin: { y: 0.55 } });
        if (onPromoRedeemed) {
          onPromoRedeemed(
            result.rewardCoins || 0,
            result.rewardEnergy || 0,
            result.updatedCoins,
            result.updatedTotalEarnedCoins
          );
        }
      } else {
        setPromoFeedback({ text: result.message, isError: true });
        triggerHaptic(gameState.vibrationEnabled, 15);
      }
    } finally {
      setPromoSubmitting(false);
    }
  };

  useEffect(() => {
    tasksRef.current = tasks;
  }, [tasks]);

  const verifyTelegramTask = useCallback(async (task: TaskItem, silent = false): Promise<boolean> => {
    if (!task.targetChatId || task.isCompleted || task.isClaimed) return false;
    if (!silent) {
      setCheckingTaskId(task.id);
      setFeedbackMessage(null);
    }
    try {
      const result = await checkTelegramMembership(task.targetChatId, gameState.telegramId);
      if (result.isMember && result.verified) {
        onUpdateTask(task.id, { isCompleted: true });
        setOpenedTaskIds((prev) => {
          const next = { ...prev };
          delete next[task.id];
          return next;
        });
        setFeedbackMessage({ id: task.id, text: "✅ Obuna tasdiqlandi! Mukofotni oling.", isError: false });
        soundEffects.playCritTap(gameState.soundEnabled);
        triggerHaptic(gameState.vibrationEnabled, 25);
        return true;
      }
      if (!silent) {
        setFeedbackMessage({
          id: task.id,
          text: result.message || "⚠️ Siz hali a'zo bo'lmadingiz! Kanal/chatga a'zo bo'lib qayta tekshiring.",
          isError: true,
        });
        triggerHaptic(gameState.vibrationEnabled, 15);
      }
      return false;
    } catch {
      if (!silent) {
        setFeedbackMessage({
          id: task.id,
          text: "⚠️ Obunani tekshirishda xatolik yuz berdi. Qayta urinib ko'ring.",
          isError: true,
        });
      }
      return false;
    } finally {
      if (!silent) {
        setCheckingTaskId(null);
      }
    }
  }, [gameState.telegramId, gameState.soundEnabled, gameState.vibrationEnabled, onUpdateTask]);

  const autoVerifyPendingTelegramTasks = useCallback(async (onlyOpened: boolean) => {
    if (autoCheckingRef.current || !hasRealTelegramUser()) return;
    const pending = tasksRef.current.filter(
      (t) => t.targetChatId && !t.isCompleted && !t.isClaimed && (!onlyOpened || openedTaskIds[t.id])
    );
    if (pending.length === 0) return;
    autoCheckingRef.current = true;
    try {
      await Promise.all(pending.map((task) => verifyTelegramTask(task, true)));
    } finally {
      autoCheckingRef.current = false;
    }
  }, [openedTaskIds, verifyTelegramTask]);

  // Auto-verify already-subscribed Telegram channels/chats when opening Quests
  useEffect(() => {
    autoVerifyPendingTelegramTasks(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameState.telegramId]);

  // Automatically re-check when user switches back from Telegram channel to the app
  useEffect(() => {
    const handleReturn = () => {
      if (document.visibilityState === 'visible') {
        autoVerifyPendingTelegramTasks(true);
      }
    };
    document.addEventListener('visibilitychange', handleReturn);
    window.addEventListener('focus', handleReturn);
    return () => {
      document.removeEventListener('visibilitychange', handleReturn);
      window.removeEventListener('focus', handleReturn);
    };
  }, [autoVerifyPendingTelegramTasks]);

  const openExternalLink = (url: string) => {
    try {
      const tg = typeof window !== 'undefined' ? (window as unknown as { Telegram?: { WebApp?: { openTelegramLink?: (u: string) => void; openLink?: (u: string) => void } } })?.Telegram?.WebApp : undefined;
      if (tg) {
        if ((url.startsWith('https://t.me/') || url.startsWith('tg://')) && tg.openTelegramLink) {
          tg.openTelegramLink(url);
          return;
        }
        if (tg.openLink) {
          tg.openLink(url);
          return;
        }
      }
    } catch {}
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  // Filter tasks based on category
  const filteredTasks = tasks.filter(t => t.category === activeTab);

  // Check progress for count/level tasks
  const getTaskProgress = (task: TaskItem): { isReadyToClaim: boolean; progressStr?: string; percent?: number } => {
    if (task.isClaimed) return { isReadyToClaim: false };
    if (task.isCompleted) return { isReadyToClaim: true };

    if (task.type === 'tap_count' && task.requiredCount) {
      const current = Math.min(task.requiredCount, gameState.totalTapsCount);
      const isReady = current >= task.requiredCount;
      return {
        isReadyToClaim: isReady,
        progressStr: `${current} / ${task.requiredCount}`,
        percent: Math.min(100, (current / task.requiredCount) * 100)
      };
    }

    if (task.type === 'invite' && task.requiredCount) {
      const realInvites = Math.max(gameState.referralCount || 0, gameState.friendsCount || 0);
      const current = Math.min(task.requiredCount, realInvites);
      const isReady = current >= task.requiredCount;
      return {
        isReadyToClaim: isReady,
        progressStr: `${current} / ${task.requiredCount} do'st`,
        percent: Math.min(100, (current / task.requiredCount) * 100)
      };
    }

    if (task.type === 'level_reach' && task.requiredCount) {
      const current = Math.min(task.requiredCount, gameState.totalEarnedCoins);
      const isReady = current >= task.requiredCount;
      return {
        isReadyToClaim: isReady,
        progressStr: `${formatCoins(current)} / ${formatCoins(task.requiredCount)}`,
        percent: Math.min(100, (current / task.requiredCount) * 100)
      };
    }

    if (task.type === 'daily_claim') {
      const isClaimedToday = gameState.lastDailyClaimTimestamp && new Date(gameState.lastDailyClaimTimestamp).toDateString() === new Date().toDateString();
      return {
        isReadyToClaim: !!isClaimedToday
      };
    }

    return { isReadyToClaim: false };
  };

  const handleStartTask = async (task: TaskItem) => {
    if (task.type === 'daily_claim') {
      if (onOpenDailyBonus) {
        onOpenDailyBonus();
        return;
      }
    }

    if (task.type === 'invite') {
      if (onNavigateTab) {
        onNavigateTab('friends');
        return;
      }
    }

    if (task.type === 'tap_count' || task.type === 'level_reach') {
      if (onNavigateTab) {
        onNavigateTab('tap');
        return;
      }
    }

    // Telegram channel/chat task: first click opens channel & arms auto-check;
    // clicking again ("Tekshirish") verifies subscription immediately.
    if (task.targetChatId) {
      soundEffects.playTap(gameState.soundEnabled);
      if (!openedTaskIds[task.id]) {
        if (task.actionUrl) {
          openExternalLink(task.actionUrl);
        }
        setOpenedTaskIds((prev) => ({ ...prev, [task.id]: true }));
        setFeedbackMessage({
          id: task.id,
          text: "Kanalga a'zo bo'lib qayting — avtomatik tekshiriladi yoki «Tekshirish» ni bosing.",
          isInfo: true,
        });
        return;
      }
      await verifyTelegramTask(task, false);
      return;
    }

    // Open external link for non-Telegram social tasks
    if (task.actionUrl) {
      openExternalLink(task.actionUrl);
    }

    setCheckingTaskId(task.id);
    setFeedbackMessage(null);
    soundEffects.playTap(gameState.soundEnabled);

    setTimeout(() => {
      onUpdateTask(task.id, { isCompleted: true });
      setCheckingTaskId(null);
      setFeedbackMessage({ id: task.id, text: "✅ Vazifa bajarildi!", isError: false });
      soundEffects.playCritTap(gameState.soundEnabled);
      triggerHaptic(gameState.vibrationEnabled, 20);
    }, 1500);
  };

  const handleClaim = (task: TaskItem) => {
    onClaimTask(task.id, task.rewardCoins, task.rewardEnergy);
    setFeedbackMessage(null);
    soundEffects.playClaim(gameState.soundEnabled);
    triggerHaptic(gameState.vibrationEnabled, 30);
    confetti({
      particleCount: 50,
      spread: 65,
      origin: { y: 0.6 }
    });
  };

  const renderIcon = (iconName: string) => {
    switch (iconName) {
      case 'Send': return <Send className="w-5 h-5 text-blue-400" />;
      case 'MessageSquare': return <MessageSquare className="w-5 h-5 text-cyan-400" />;
      case 'Twitter': return <Twitter className="w-5 h-5 text-sky-400" />;
      case 'CalendarCheck': return <CalendarCheck className="w-5 h-5 text-amber-400" />;
      case 'Flame': return <Flame className="w-5 h-5 text-orange-400" />;
      case 'UserPlus': return <UserPlus className="w-5 h-5 text-emerald-400" />;
      case 'Users': return <Users className="w-5 h-5 text-indigo-400" />;
      case 'Award': return <Award className="w-5 h-5 text-yellow-400" />;
      case 'Crown': return <Crown className="w-5 h-5 text-amber-400" />;
      case 'Sparkles': return <Sparkles className="w-5 h-5 text-purple-400" />;
      default: return <Sparkles className="w-5 h-5 text-amber-400" />;
    }
  };

  const totalRewardsAvailable = tasks.filter(t => !t.isClaimed).reduce((sum, t) => sum + t.rewardCoins, 0);

  return (
    <div className="relative z-10 flex-1 w-full max-w-md mx-auto px-4 pb-24 pt-2 overflow-y-auto space-y-4 select-none">
      {/* 1. Header Banner */}
      <div className="bg-gradient-to-br from-[#071322]/65 via-[#0a1d33]/55 to-sky-950/35 backdrop-blur-md border border-sky-200/20 rounded-2xl p-4 shadow-xl shadow-black/40 text-center">
        <div className="w-12 h-12 rounded-full bg-gradient-to-tr from-amber-500 to-yellow-300 p-0.5 mx-auto mb-2 flex items-center justify-center shadow-lg shadow-amber-500/20">
          <div className="w-full h-full rounded-full bg-[#0b0908] flex items-center justify-center">
            <Sparkles className="w-6 h-6 text-amber-300" />
          </div>
        </div>
        <h2 className="text-base font-extrabold text-slate-100">Vazifalar & Mukofotlar</h2>
        <p className="text-xs text-slate-400 mt-0.5">
          Qo&apos;shimcha <span className="text-amber-400 font-bold">+{formatCoins(totalRewardsAvailable)}</span> Lenzy tanga ishlab oling
        </p>
      </div>

      {/* 1b. Promo Code Box + Channel Link */}
      <div className="bg-black/52 backdrop-blur-md border border-amber-400/30 rounded-2xl p-3.5 space-y-2.5 shadow-lg shadow-black/35">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
            <Ticket className="w-4 h-4 text-amber-400" />
          </div>
          <div>
            <h3 className="text-xs font-extrabold text-slate-100">Promo kod</h3>
            <p className="text-[10px] text-slate-400">Maxsus bonus olish uchun kodni kiriting</p>
          </div>
        </div>

        <form onSubmit={handleRedeemPromo} className="flex items-center gap-2 w-full min-w-0">
          <input
            id="promo-code-input"
            type="text"
            value={promoCodeInput}
            onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
            placeholder="Promo kodni kiriting..."
            maxLength={32}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="min-w-0 flex-1 w-full bg-black/55 border border-white/15 focus:border-amber-400/60 rounded-xl px-3 py-2 text-xs font-bold text-amber-300 placeholder:text-stone-500 outline-none uppercase tracking-wider"
          />
          <button
            id="promo-code-submit-btn"
            type="submit"
            disabled={promoSubmitting || !promoCodeInput.trim()}
            className="px-3 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-400 hover:from-amber-400 hover:to-yellow-300 disabled:opacity-50 text-slate-950 text-xs font-extrabold shrink-0 whitespace-nowrap active:scale-95 transition-all flex items-center gap-1.5"
          >
            {promoSubmitting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <span>Faollashtirish</span>
            )}
          </button>
        </form>

        {promoFeedback && (
          <div
            className={`flex items-center gap-1.5 text-[11px] font-semibold ${
              promoFeedback.isError ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            {promoFeedback.isError ? (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{promoFeedback.text}</span>
          </div>
        )}

        <button
          type="button"
          onClick={() => openExternalLink('https://t.me/lenzycoin')}
          className="w-full pt-2 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-sky-400 hover:text-sky-300 font-semibold transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <Send className="w-3.5 h-3.5" />
            <span>Qishki Event: yangi promo kodlar @lenzycoin da</span>
          </span>
          <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
        </button>
      </div>

      {/* 2. Category Tabs */}
      <div className="grid grid-cols-3 bg-[#071322]/55 backdrop-blur-md p-1 rounded-xl border border-sky-200/20 gap-1">
        <button
          onClick={() => setActiveTab('social')}
          className={`py-2 text-xs font-bold rounded-lg transition-all ${
            activeTab === 'social'
              ? 'bg-gradient-to-r from-amber-500 to-yellow-500 text-slate-950 shadow'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Telegram
        </button>
        <button
          onClick={() => setActiveTab('daily')}
          className={`py-2 text-xs font-bold rounded-lg transition-all ${
            activeTab === 'daily'
              ? 'bg-gradient-to-r from-amber-500 to-yellow-500 text-slate-950 shadow'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Kundalik
        </button>
        <button
          onClick={() => setActiveTab('achievements')}
          className={`py-2 text-xs font-bold rounded-lg transition-all ${
            activeTab === 'achievements'
              ? 'bg-gradient-to-r from-amber-500 to-yellow-500 text-slate-950 shadow'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Yutuqlar
        </button>
      </div>

      {/* 3. Task List */}
      <div className="space-y-2.5">
        {filteredTasks.map(task => {
          const { isReadyToClaim, progressStr, percent } = getTaskProgress(task);
          const isChecking = checkingTaskId === task.id;

          return (
            <div
              key={task.id}
              id={`task-card-${task.id}`}
              className={`p-3.5 rounded-2xl border backdrop-blur-md transition-all shadow-md shadow-black/25 ${
                task.isClaimed
                  ? 'bg-black/30 border-white/10 opacity-60'
                  : isReadyToClaim
                  ? 'bg-gradient-to-r from-black/60 to-amber-950/35 border-amber-400/45 shadow-md shadow-amber-500/15'
                  : 'bg-[#071322]/55 border-sky-200/20'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-slate-800/90 border border-slate-700/60 flex items-center justify-center shrink-0">
                    {renderIcon(task.iconName)}
                  </div>

                  <div className="flex flex-col min-w-0">
                    <h4 className="text-xs font-bold text-slate-100 truncate">{task.titleUz}</h4>
                    <p className="text-[11px] text-slate-400 line-clamp-1 mt-0.5">{task.descriptionUz}</p>
                    
                    <div className="flex items-center gap-2 mt-1">
                      <span className="text-xs font-extrabold text-amber-400">
                        +{formatNumberWithCommas(task.rewardCoins)} tanga
                      </span>
                      {task.rewardEnergy && (
                        <span className="text-[10px] text-cyan-400 font-bold">
                          +{task.rewardEnergy} energiya
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right Action Button */}
                <div className="shrink-0">
                  {task.isClaimed ? (
                    <div className="flex items-center gap-1 text-[11px] text-slate-500 font-semibold px-2 py-1 bg-slate-900 rounded-lg border border-slate-800">
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Olindi</span>
                    </div>
                  ) : isReadyToClaim ? (
                    <button
                      onClick={() => handleClaim(task)}
                      className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 text-slate-950 text-xs font-extrabold shadow-md shadow-emerald-500/20 active:scale-95 transition-all"
                    >
                      Olish
                    </button>
                  ) : isChecking ? (
                    <button
                      disabled
                      className="px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-slate-300 text-xs font-medium flex items-center gap-1.5"
                    >
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                      <span>Tekshiruv...</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      {task.targetChatId && task.actionUrl && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              soundEffects.playTap(gameState.soundEnabled);
                              setOpenedTaskIds((prev) => ({ ...prev, [task.id]: true }));
                              openExternalLink(task.actionUrl!);
                            }}
                            title="Kanal/chatni ochish"
                            className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 active:scale-95 transition-all"
                          >
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => verifyTelegramTask(task, false)}
                            className="px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1 active:scale-95 transition-all bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-md shadow-amber-500/20"
                          >
                            <span>Tekshirish</span>
                            <RefreshCw className="w-3 h-3" />
                          </button>
                        </>
                      )}
                      {!task.targetChatId && (
                        <button
                          onClick={() => handleStartTask(task)}
                          className="px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1 active:scale-95 transition-all bg-slate-800 hover:bg-slate-700/90 border border-slate-700 text-amber-300"
                        >
                          <span>
                            {task.type === 'daily_claim'
                              ? 'Bonus olish'
                              : task.type === 'invite'
                              ? 'Taklif qilish'
                              : task.type === 'tap_count' || task.type === 'level_reach'
                              ? "O'ynash"
                              : "Obuna bo'lish"}
                          </span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Progress Bar for count tasks */}
              {progressStr && !task.isClaimed && (
                <div className="mt-2.5 pt-2 border-t border-slate-800/80">
                  <div className="flex justify-between text-[10px] text-slate-400 font-medium mb-1">
                    <span>Jarayon</span>
                    <span className="text-amber-300 font-bold">{progressStr}</span>
                  </div>
                  <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                    <div
                      className="bg-gradient-to-r from-amber-500 to-yellow-300 h-full rounded-full transition-all"
                      style={{ width: `${percent || 0}%` }}
                    ></div>
                  </div>
                </div>
              )}

              {/* Telegram Auto-Verification Feedback Alert */}
              {feedbackMessage && feedbackMessage.id === task.id && (
                <div className={`mt-2.5 pt-2 border-t border-slate-800/80 flex items-center gap-1.5 text-[11px] font-medium ${
                  feedbackMessage.isError
                    ? 'text-rose-400'
                    : feedbackMessage.isInfo
                    ? 'text-sky-300'
                    : 'text-emerald-400'
                }`}>
                  {feedbackMessage.isError ? (
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
                  ) : feedbackMessage.isInfo ? (
                    <RefreshCw className="w-3.5 h-3.5 shrink-0 text-sky-400" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                  )}
                  <span>{feedbackMessage.text}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
