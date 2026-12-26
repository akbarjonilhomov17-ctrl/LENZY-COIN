import React, { useState, useEffect, useRef, useCallback } from 'react';
import { TabType, UserGameState, TaskItem } from './types';
import { 
  initializeUserOnline, 
  saveUserOnline, 
  subscribeToUserReferrals,
  DEFAULT_USER_STATE,
  isAdminUser 
} from './services/userService';
import { loadTasks, saveTasks } from './utils/storage';
import { getCurrentLeague } from './utils/gameHelpers';
import { soundEffects, triggerHaptic } from './utils/audio';
import { Header } from './components/Header';
import { TapView } from './components/TapView';
import { BoostsView } from './components/BoostsView';
import { TasksView } from './components/TasksView';
import { FriendsView } from './components/FriendsView';
import { LeaderboardView } from './components/LeaderboardView';
import { DailyBonusModal } from './components/DailyBonusModal';
import { LeagueModal } from './components/LeagueModal';
import { OfflineEarningsModal } from './components/OfflineEarningsModal';
import { ProfileModal } from './components/ProfileModal';
import { AdminModal } from './components/AdminModal';
import { Navigation } from './components/Navigation';
import { SnowOverlay } from './components/SnowOverlay';
import { APP_THEMES, CHRISTMAS_EVENT_END_MS, isChristmasEventActive } from './utils/theme';

export default function App() {
  const [gameState, setGameState] = useState<UserGameState>(DEFAULT_USER_STATE);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [activeTab, setActiveTab] = useState<TabType>('tap');
  const [isInitializing, setIsInitializing] = useState(true);
  
  // Modals
  const [isDailyBonusOpen, setIsDailyBonusOpen] = useState(false);
  const [isLeagueModalOpen, setIsLeagueModalOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isAdminModalOpen, setIsAdminModalOpen] = useState(false);
  const [offlineEarnings, setOfflineEarnings] = useState<{ coins: number; seconds: number } | null>(null);
  const [isChristmasActive, setIsChristmasActive] = useState<boolean>(() => isChristmasEventActive());

  // Automatically end Christmas Event entering January 1, 2027 00:00 (Asia/Tashkent)
  useEffect(() => {
    if (!isChristmasActive) return;
    const msLeft = CHRISTMAS_EVENT_END_MS - Date.now();
    if (msLeft <= 0) {
      setIsChristmasActive(false);
      return;
    }
    const interval = setInterval(() => {
      if (!isChristmasEventActive()) {
        setIsChristmasActive(false);
      }
    }, 30000);
    const exactTimeout =
      msLeft < 24 * 60 * 60 * 1000
        ? setTimeout(() => setIsChristmasActive(false), msLeft + 50)
        : null;
    return () => {
      clearInterval(interval);
      if (exactTimeout) clearTimeout(exactTimeout);
    };
  }, [isChristmasActive]);

  const currentTheme = isChristmasActive ? APP_THEMES.christmas : APP_THEMES.realistic;

  // Prev League tracker for celebration
  const prevLeagueIdRef = useRef<string>('bronze');
  const syncTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const latestStateRef = useRef<UserGameState>(DEFAULT_USER_STATE);

  // Keep latestStateRef synced
  useEffect(() => {
    latestStateRef.current = gameState;
  }, [gameState]);

  // Debounced sync function to Firestore for taps and quick actions
  const queueOnlineSync = useCallback((state: UserGameState) => {
    if (syncTimeoutRef.current) {
      clearTimeout(syncTimeoutRef.current);
    }
    syncTimeoutRef.current = setTimeout(() => {
      saveUserOnline(state);
    }, 600);
  }, []);

  // Flush any pending sync immediately
  const flushSync = useCallback(() => {
    if (syncTimeoutRef.current) {
      clearTimeout(syncTimeoutRef.current);
      syncTimeoutRef.current = null;
    }
    if (latestStateRef.current?.userId) {
      saveUserOnline(latestStateRef.current);
    }
  }, []);

  // 1. Initial Online Load (Telegram + Firebase Firestore)
  useEffect(() => {
    async function loadOnline() {
      try {
        const { state, offlineCoins, offlineSeconds } = await initializeUserOnline();
        const loadedTasks = loadTasks();

        setGameState(state);
        latestStateRef.current = state;
        setTasks(loadedTasks);
        prevLeagueIdRef.current = getCurrentLeague(state.totalEarnedCoins).id;

        if (offlineCoins > 0) {
          setOfflineEarnings({ coins: offlineCoins, seconds: offlineSeconds });
        }
      } catch (err) {
        console.error('Initialization error:', err);
      } finally {
        setIsInitializing(false);
      }
    }

    loadOnline();

    // Sync on page close / minimize (important for mobile Telegram WebView)
    const handleUnload = () => {
      if (latestStateRef.current?.userId) {
        saveUserOnline(latestStateRef.current);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden' && latestStateRef.current?.userId) {
        saveUserOnline(latestStateRef.current);
      }
    };
    window.addEventListener('beforeunload', handleUnload);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    };
  }, []);

  // 1b. Live referral listener (syncs new friend bonuses instantly without losing them on tap saves)
  useEffect(() => {
    if (isInitializing || !gameState.userId) return;
    const unsubscribe = subscribeToUserReferrals(
      gameState.userId,
      ({ referralCount, friendsCount, coins, totalEarnedCoins }) => {
        const current = latestStateRef.current;
        if (current && referralCount > current.referralCount) {
          if (syncTimeoutRef.current) {
            clearTimeout(syncTimeoutRef.current);
            syncTimeoutRef.current = null;
          }
        }
        setGameState((prev) => {
          if (referralCount > prev.referralCount) {
            const added = referralCount - prev.referralCount;
            const bonus = added * 10000;
            const nextState: UserGameState = {
              ...prev,
              referralCount,
              friendsCount: Math.max(prev.friendsCount, friendsCount, referralCount),
              coins: Math.max(prev.coins + bonus, coins),
              totalEarnedCoins: Math.max(prev.totalEarnedCoins + bonus, totalEarnedCoins),
            };
            latestStateRef.current = nextState;
            try {
              localStorage.setItem('lenzy_user_game_state', JSON.stringify(nextState));
            } catch {
              // Ignore storage errors
            }
            return nextState;
          }
          if (friendsCount !== prev.friendsCount || referralCount !== prev.referralCount) {
            return {
              ...prev,
              referralCount,
              friendsCount,
            };
          }
          return prev;
        });
      }
    );
    return unsubscribe;
  }, [isInitializing, gameState.userId]);

  // 2. Real-time Energy Regeneration Loop (1 sec interval local, 15 sec periodic online sync)
  useEffect(() => {
    const energyInterval = setInterval(() => {
      setGameState((prev) => {
        if (prev.energy >= prev.maxEnergy) return prev;
        const newEnergy = Math.min(prev.maxEnergy, prev.energy + prev.energyRechargeRate);
        return { ...prev, energy: newEnergy };
      });
    }, 1000);

    // Periodic background sync every 15 seconds to keep energy / auto-bot updated in cloud
    const periodicSync = setInterval(() => {
      if (latestStateRef.current?.userId) {
        saveUserOnline(latestStateRef.current);
      }
    }, 15000);

    return () => {
      clearInterval(energyInterval);
      clearInterval(periodicSync);
    };
  }, []);

  // 3. Current League calculation
  const currentLeague = getCurrentLeague(gameState.totalEarnedCoins);

  // Check for league upgrade sound
  useEffect(() => {
    if (prevLeagueIdRef.current && currentLeague.id !== prevLeagueIdRef.current) {
      soundEffects.playLeagueUp(gameState.soundEnabled);
      triggerHaptic(gameState.vibrationEnabled, 40);
      prevLeagueIdRef.current = currentLeague.id;
    }
  }, [currentLeague.id, gameState.soundEnabled, gameState.vibrationEnabled]);

  // 4. Tap Handler (Optimistic UI + Debounced Firestore Sync)
  const handleTap = useCallback((earnedCoins: number, energyUsed: number) => {
    setGameState((prev) => {
      const newCoins = prev.coins + earnedCoins;
      const newTapped = prev.totalTappedCoins + earnedCoins;
      const newTotalEarned = prev.totalEarnedCoins + earnedCoins;
      const newEnergy = Math.max(0, prev.energy - energyUsed);
      const newTapsCount = prev.totalTapsCount + 1;

      const updated = {
        ...prev,
        coins: newCoins,
        totalTappedCoins: newTapped,
        totalEarnedCoins: newTotalEarned,
        energy: newEnergy,
        totalTapsCount: newTapsCount
      };

      queueOnlineSync(updated);
      return updated;
    });
  }, [queueOnlineSync]);

  // 5. Upgrade Boost Handler
  const handleUpgradeBoost = (boostId: string, cost: number) => {
    setGameState((prev) => {
      if (prev.coins < cost) return prev;
      const newCoins = prev.coins - cost;
      let newTapPower = prev.tapPower;
      let newMaxEnergy = prev.maxEnergy;
      let newRechargeRate = prev.energyRechargeRate;
      let newAutoBot = prev.autoBotLevel;
      let newMultitap = prev.multitapLevel;
      let newEnergyLimit = prev.energyLimitLevel;
      let newRechargeSpeed = prev.rechargingSpeedLevel;

      if (boostId === 'multitap') {
        newMultitap += 1;
        newTapPower += 1;
      } else if (boostId === 'energy_limit') {
        newEnergyLimit += 1;
        newMaxEnergy += 500;
      } else if (boostId === 'recharge_speed') {
        newRechargeSpeed += 1;
        newRechargeRate += 1;
      } else if (boostId === 'auto_bot') {
        newAutoBot += 1;
      }

      const updated: UserGameState = {
        ...prev,
        coins: newCoins,
        tapPower: newTapPower,
        maxEnergy: newMaxEnergy,
        energyRechargeRate: newRechargeRate,
        autoBotLevel: newAutoBot,
        multitapLevel: newMultitap,
        energyLimitLevel: newEnergyLimit,
        rechargingSpeedLevel: newRechargeSpeed,
        profitPerHour: newAutoBot * 3000
      };

      saveUserOnline(updated);
      return updated;
    });
  };

  // 6. Free Daily Boosts Handlers
  const handleActivateFullEnergy = () => {
    setGameState((prev) => {
      if (prev.fullEnergyRemaining <= 0) return prev;
      soundEffects.playUpgrade(prev.soundEnabled);
      triggerHaptic(prev.vibrationEnabled, 25);
      const updated = {
        ...prev,
        energy: prev.maxEnergy,
        fullEnergyRemaining: prev.fullEnergyRemaining - 1
      };
      saveUserOnline(updated);
      return updated;
    });
  };

  const handleActivateTurboTap = () => {
    setGameState((prev) => {
      if (prev.turboTapRemaining <= 0) return prev;
      soundEffects.playTurbo(prev.soundEnabled);
      triggerHaptic(prev.vibrationEnabled, 30);
      const updated = {
        ...prev,
        turboTapRemaining: prev.turboTapRemaining - 1,
        turboActiveUntil: Date.now() + 20000 // 20 seconds
      };
      saveUserOnline(updated);
      return updated;
    });
  };

  // 7. Task Claim Handler
  const handleClaimTask = (taskId: string, rewardCoins: number, rewardEnergy?: number) => {
    setTasks((prev) => {
      const updated = prev.map((t) => (t.id === taskId ? { ...t, isClaimed: true } : t));
      saveTasks(updated);
      return updated;
    });

    setGameState((prev) => {
      const updated = {
        ...prev,
        coins: prev.coins + rewardCoins,
        totalEarnedCoins: prev.totalEarnedCoins + rewardCoins,
        energy: rewardEnergy ? Math.min(prev.maxEnergy, prev.energy + rewardEnergy) : prev.energy
      };
      saveUserOnline(updated);
      return updated;
    });
  };

  const handleUpdateTask = (taskId: string, updates: Partial<TaskItem>) => {
    setTasks((prev) => {
      const updated = prev.map((t) => (t.id === taskId ? { ...t, ...updates } : t));
      saveTasks(updated);
      return updated;
    });
  };

  // 8. Daily Bonus Claim
  const handleClaimDailyBonus = (rewardCoins: number, newStreak: number) => {
    setGameState((prev) => {
      const updated = {
        ...prev,
        coins: prev.coins + rewardCoins,
        totalEarnedCoins: prev.totalEarnedCoins + rewardCoins,
        dailyStreak: newStreak,
        lastDailyClaimTimestamp: Date.now()
      };
      saveUserOnline(updated);
      return updated;
    });
  };

  // Sound & Vibration Toggles
  const handleToggleSound = () => {
    setGameState((prev) => {
      const updated = { ...prev, soundEnabled: !prev.soundEnabled };
      saveUserOnline(updated);
      return updated;
    });
  };

  const handleToggleVibration = () => {
    setGameState((prev) => {
      const updated = { ...prev, vibrationEnabled: !prev.vibrationEnabled };
      saveUserOnline(updated);
      return updated;
    });
  };

  const handleUpdateProfileState = (updates: Partial<UserGameState>, options?: { skipSave?: boolean; resetTasks?: boolean }) => {
    setGameState(prev => {
      const updated = { ...prev, ...updates };
      latestStateRef.current = updated;
      try {
        localStorage.setItem('lenzy_user_game_state', JSON.stringify(updated));
      } catch {}
      if (!options?.skipSave) {
        saveUserOnline(updated);
      }
      return updated;
    });
    if (options?.resetTasks) {
      const freshTasks = loadTasks().map((t) => ({ ...t, isCompleted: false, isClaimed: false, currentCount: 0 }));
      saveTasks(freshTasks);
      setTasks(freshTasks);
    }
  };

  // Server already atomically incremented Firestore coins + usedPromoCodes
  const handlePromoRedeemed = (
    rewardCoins: number,
    rewardEnergy = 0,
    updatedCoins?: number,
    updatedTotalEarnedCoins?: number
  ) => {
    // Cancel any queued tap save so an older coin count never overwrites the promo reward
    if (syncTimeoutRef.current) {
      clearTimeout(syncTimeoutRef.current);
      syncTimeoutRef.current = null;
    }
    setGameState((prev) => {
      const nextCoins = Math.max(prev.coins + rewardCoins, updatedCoins ?? 0);
      const nextTotal = Math.max(prev.totalEarnedCoins + rewardCoins, updatedTotalEarnedCoins ?? 0);
      const updated = {
        ...prev,
        coins: nextCoins,
        totalEarnedCoins: nextTotal,
        energy: rewardEnergy ? Math.min(prev.maxEnergy, prev.energy + rewardEnergy) : prev.energy,
      };
      latestStateRef.current = updated;
      try {
        localStorage.setItem('lenzy_user_game_state', JSON.stringify(updated));
      } catch {}
      return updated;
    });
  };

  const unclaimedTasksCount = tasks.filter((t) => {
    if (t.isClaimed) return false;
    if (t.isCompleted) return true;
    if (t.type === 'tap_count' && t.requiredCount) {
      return gameState.totalTapsCount >= t.requiredCount;
    }
    if (t.type === 'invite' && t.requiredCount) {
      return Math.max(gameState.referralCount || 0, gameState.friendsCount || 0) >= t.requiredCount;
    }
    if (t.type === 'level_reach' && t.requiredCount) {
      return gameState.totalEarnedCoins >= t.requiredCount;
    }
    return false;
  }).length;

  return (
    <div className={`relative flex justify-center min-h-screen ${currentTheme.outerBgClass} text-stone-100 font-sans antialiased overflow-x-hidden`}>
      {/* Subtle atmospheric desktop backdrop mirroring the active realistic theme */}
      <img
        src={currentTheme.bgImage}
        alt=""
        aria-hidden="true"
        className="hidden sm:block fixed inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-35 pointer-events-none select-none"
      />
      <div className="hidden sm:block fixed inset-0 bg-[#02060f]/52 pointer-events-none" />
      {currentTheme.showSnow && (
        <SnowOverlay density="subtle" className="hidden sm:block fixed inset-0 w-full h-full z-[1] opacity-95" />
      )}

      {/* Mobile Shell Container */}
      <main className={`w-full max-w-md min-h-screen flex flex-col ${currentTheme.shellBgClass} relative border-x shadow-[0_0_80px_rgba(0,0,0,0.9)] overflow-hidden z-10`}>
        {/* Realistic Theme Background Layers (auto-switches Jan 1, 2027 00:00 +05:00) */}
        <div className="absolute inset-0 pointer-events-none select-none z-0 overflow-hidden" aria-hidden="true">
          <img
            src={currentTheme.bgImage}
            alt=""
            className={`w-full h-full ${currentTheme.bgImageClass}`}
          />
          <div className={`absolute inset-0 ${currentTheme.overlayClass}`} />
          <div className={`absolute inset-0 ${currentTheme.vignetteClass}`} />
        </div>

        {/* Realistic Multi-Depth Snowfall Animation (background + light airy foreground) */}
        {currentTheme.showSnow && (
          <>
            <SnowOverlay density="normal" className="absolute inset-0 w-full h-full z-[2]" />
            <SnowOverlay density="foreground" className="absolute inset-0 w-full h-full z-[18] opacity-85" />
          </>
        )}

        {/* Telegram App Header */}
        <Header
          gameState={gameState}
          onToggleSound={handleToggleSound}
          onToggleVibration={handleToggleVibration}
          onOpenDailyBonus={() => setIsDailyBonusOpen(true)}
          onOpenProfile={() => setIsProfileOpen(true)}
          onOpenAdmin={() => {
            if (isAdminUser(gameState.username)) {
              setIsAdminModalOpen(true);
            }
          }}
        />

        {/* Main Tab Content */}
        {activeTab === 'tap' && (
          <TapView
            gameState={gameState}
            currentLeague={currentLeague}
            isChristmasActive={isChristmasActive}
            onTap={handleTap}
            onOpenLeagueModal={() => setIsLeagueModalOpen(true)}
            onOpenBoosts={() => setActiveTab('boosts')}
            onActivateFullEnergy={handleActivateFullEnergy}
            onActivateTurboTap={handleActivateTurboTap}
          />
        )}

        {activeTab === 'boosts' && (
          <BoostsView
            gameState={gameState}
            onUpgradeBoost={handleUpgradeBoost}
            onActivateFullEnergy={handleActivateFullEnergy}
            onActivateTurboTap={handleActivateTurboTap}
          />
        )}

        {activeTab === 'tasks' && (
          <TasksView
            tasks={tasks}
            gameState={gameState}
            onClaimTask={handleClaimTask}
            onUpdateTask={handleUpdateTask}
            onPromoRedeemed={handlePromoRedeemed}
            onNavigateTab={(tab) => {
              flushSync();
              setActiveTab(tab);
            }}
            onOpenDailyBonus={() => setIsDailyBonusOpen(true)}
          />
        )}

        {activeTab === 'friends' && (
          <FriendsView
            gameState={gameState}
          />
        )}

        {activeTab === 'leaderboard' && (
          <LeaderboardView
            gameState={gameState}
          />
        )}

        {/* Navigation Bar */}
        <Navigation
          activeTab={activeTab}
          onSelectTab={(tab) => {
            flushSync();
            setActiveTab(tab);
          }}
          unclaimedTasksCount={unclaimedTasksCount}
          soundEnabled={gameState.soundEnabled}
          vibrationEnabled={gameState.vibrationEnabled}
        />

        {/* Modals */}
        <DailyBonusModal
          isOpen={isDailyBonusOpen}
          onClose={() => setIsDailyBonusOpen(false)}
          dailyStreak={gameState.dailyStreak}
          lastClaimTimestamp={gameState.lastDailyClaimTimestamp}
          onClaimDailyBonus={handleClaimDailyBonus}
          soundEnabled={gameState.soundEnabled}
          vibrationEnabled={gameState.vibrationEnabled}
        />

        <ProfileModal
          isOpen={isProfileOpen}
          onClose={() => setIsProfileOpen(false)}
          gameState={gameState}
          onUpdateState={handleUpdateProfileState}
          onOpenAdmin={() => setIsAdminModalOpen(true)}
        />

        <AdminModal
          isOpen={isAdminModalOpen}
          onClose={() => setIsAdminModalOpen(false)}
          currentUserState={gameState}
          onUpdateCurrentUser={handleUpdateProfileState}
        />

        <LeagueModal
          isOpen={isLeagueModalOpen}
          onClose={() => setIsLeagueModalOpen(false)}
          currentLeague={currentLeague}
          totalEarnedCoins={gameState.totalEarnedCoins}
        />

        {offlineEarnings && (
          <OfflineEarningsModal
            isOpen={!!offlineEarnings}
            onClose={() => setOfflineEarnings(null)}
            offlineCoins={offlineEarnings.coins}
            offlineSeconds={offlineEarnings.seconds}
            soundEnabled={gameState.soundEnabled}
            vibrationEnabled={gameState.vibrationEnabled}
          />
        )}
      </main>
    </div>
  );
}
