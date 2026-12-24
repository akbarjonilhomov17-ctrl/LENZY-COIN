import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Zap, Flame, Trophy, Sparkles, ChevronRight, Award, Battery, Snowflake, Gift } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import confetti from 'canvas-confetti';
import { UserGameState, League, FloatingText } from '../types';
import { formatNumberWithCommas, formatCoins } from '../utils/storage';
import { soundEffects, triggerHaptic } from '../utils/audio';
import { getNextLeague } from '../utils/gameHelpers';
import {
  CHRISTMAS_EVENT_END_MS,
  FROZEN_ICE_OVERLAY,
  SANTA_HAT_IMG,
  isChristmasEventActive,
} from '../utils/theme';
import lenzyLogoImg from '../assets/images/lenzy_coin_logo_1787387708156.jpg';

function getEventCountdown(): string {
  const diff = Math.max(0, CHRISTMAS_EVENT_END_MS - Date.now());
  const days = Math.floor(diff / 86400000);
  const hours = Math.floor((diff % 86400000) / 3600000);
  const mins = Math.floor((diff % 3600000) / 60000);
  const secs = Math.floor((diff % 60000) / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${days}k ${pad(hours)}:${pad(mins)}:${pad(secs)}`;
}

interface TapViewProps {
  gameState: UserGameState;
  currentLeague: League;
  isChristmasActive?: boolean;
  onTap: (earnedCoins: number, energyUsed: number) => void;
  onOpenLeagueModal: () => void;
  onOpenBoosts: () => void;
  onActivateFullEnergy: () => void;
  onActivateTurboTap: () => void;
}

export const TapView: React.FC<TapViewProps> = ({
  gameState,
  currentLeague,
  isChristmasActive = isChristmasEventActive(),
  onTap,
  onOpenLeagueModal,
  onOpenBoosts,
  onActivateFullEnergy,
  onActivateTurboTap
}) => {
  const [floatingTexts, setFloatingTexts] = useState<FloatingText[]>([]);
  const [tiltStyle, setTiltStyle] = useState({ transform: 'perspective(1000px) rotateX(0deg) rotateY(0deg) scale(1)' });
  const [isPressed, setIsPressed] = useState(false);
  const coinRef = useRef<HTMLDivElement>(null);
  
  // Turbo mode countdown
  const isTurboActive = gameState.turboActiveUntil > Date.now();
  const [turboSecondsLeft, setTurboSecondsLeft] = useState(0);

  // Christmas Event: live countdown to Jan 1, 2027 00:00 (Asia/Tashkent) + falling gift bonus
  const [countdownText, setCountdownText] = useState(getEventCountdown);
  const [winterGift, setWinterGift] = useState<{ id: number; leftPct: number; bonus: number } | null>(null);

  useEffect(() => {
    if (!isChristmasActive) return;
    setCountdownText(getEventCountdown());
    const t = setInterval(() => setCountdownText(getEventCountdown()), 1000);
    return () => clearInterval(t);
  }, [isChristmasActive]);

  useEffect(() => {
    if (!isChristmasActive) {
      setWinterGift(null);
      return;
    }
    let spawnTimer: ReturnType<typeof setTimeout>;
    let hideTimer: ReturnType<typeof setTimeout>;

    const scheduleNext = (delayMs: number) => {
      spawnTimer = setTimeout(() => {
        const leftPct = 14 + Math.random() * 68;
        const bonusChoices = [1000, 1500, 2000, 2500, 3000];
        const bonus = bonusChoices[Math.floor(Math.random() * bonusChoices.length)];
        setWinterGift({ id: Date.now(), leftPct, bonus });

        hideTimer = setTimeout(() => {
          setWinterGift(null);
          scheduleNext(22000 + Math.random() * 14000);
        }, 7500);
      }, delayMs);
    };

    scheduleNext(9000);
    return () => {
      clearTimeout(spawnTimer);
      clearTimeout(hideTimer);
    };
  }, [isChristmasActive]);

  const handleClaimWinterGift = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (!winterGift) return;
    const bonus = winterGift.bonus;
    setWinterGift(null);

    soundEffects.playClaim(gameState.soundEnabled);
    triggerHaptic(gameState.vibrationEnabled, 30);
    confetti({
      particleCount: 45,
      spread: 70,
      colors: ['#e0f2fe', '#7dd3fc', '#fbbf24', '#ffffff'],
      origin: {
        x: Math.min(0.9, Math.max(0.1, e.clientX / Math.max(1, window.innerWidth))),
        y: Math.min(0.8, Math.max(0.15, e.clientY / Math.max(1, window.innerHeight))),
      },
    });

    const textId = Date.now() + Math.random();
    setFloatingTexts((prev) => [
      ...prev.slice(-15),
      { id: textId, x: e.clientX, y: e.clientY - 12, text: `🎁 +${formatNumberWithCommas(bonus)}`, isCrit: true },
    ]);
    setTimeout(() => {
      setFloatingTexts((prev) => prev.filter((t) => t.id !== textId));
    }, 1050);

    onTap(bonus, 0);
  };

  useEffect(() => {
    if (!isTurboActive) {
      setTurboSecondsLeft(0);
      return;
    }
    const updateCountdown = () => {
      const remaining = Math.max(0, Math.ceil((gameState.turboActiveUntil - Date.now()) / 1000));
      setTurboSecondsLeft(remaining);
    };
    updateCountdown();
    const interval = setInterval(updateCountdown, 500);
    return () => clearInterval(interval);
  }, [isTurboActive, gameState.turboActiveUntil]);

  // Next league info
  const nextLeague = getNextLeague(currentLeague.id);
  const currentLeagueProgress = nextLeague
    ? Math.min(100, Math.max(0, ((gameState.totalEarnedCoins - currentLeague.minCoins) / (nextLeague.minCoins - currentLeague.minCoins)) * 100))
    : 100;

  // Handle tap on coin (Multi-touch support)
  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!coinRef.current) return;

    // Check if player has energy (unless Turbo is active, in which case energy is free!)
    const effectiveTapPower = isTurboActive ? gameState.tapPower * 5 : gameState.tapPower;
    const requiredEnergy = isTurboActive ? 0 : gameState.tapPower;

    if (!isTurboActive && gameState.energy < requiredEnergy) {
      // Not enough energy!
      triggerHaptic(gameState.vibrationEnabled, 40);
      return;
    }

    // 10% Chance for Critical Strike (3x coins!)
    const isCrit = Math.random() < 0.12;
    const finalEarnedCoins = isCrit ? effectiveTapPower * 3 : effectiveTapPower;

    // Trigger tap audio & haptics
    if (isCrit) {
      soundEffects.playCritTap(gameState.soundEnabled);
      triggerHaptic(gameState.vibrationEnabled, 30);
    } else {
      soundEffects.playTap(gameState.soundEnabled);
      triggerHaptic(gameState.vibrationEnabled, 15);
    }

    // 3D Tilt calculation
    const rect = coinRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left - rect.width / 2;
    const y = e.clientY - rect.top - rect.height / 2;
    const rotateX = -(y / (rect.height / 2)) * 14;
    const rotateY = (x / (rect.width / 2)) * 14;

    setTiltStyle({
      transform: `perspective(1000px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) scale(0.96)`
    });
    setIsPressed(true);

    // Add floating text
    const textId = Date.now() + Math.random();
    const textStr = isCrit ? `🔥 +${finalEarnedCoins}` : `+${finalEarnedCoins}`;
    
    // Spawn floating number around click coordinate
    setFloatingTexts(prev => [
      ...prev.slice(-15),
      {
        id: textId,
        x: e.clientX,
        y: e.clientY - 20,
        text: textStr,
        isCrit
      }
    ]);

    // Remove floating text after animation
    setTimeout(() => {
      setFloatingTexts(prev => prev.filter(t => t.id !== textId));
    }, 900);

    onTap(finalEarnedCoins, requiredEnergy);
  }, [isTurboActive, gameState.tapPower, gameState.energy, gameState.soundEnabled, gameState.vibrationEnabled, onTap]);

  const handlePointerUp = () => {
    setIsPressed(false);
    setTiltStyle({
      transform: 'perspective(1000px) rotateX(0deg) rotateY(0deg) scale(1)'
    });
  };

  return (
    <div 
      className="relative z-10 flex-1 flex flex-col items-center justify-between px-4 pb-20 w-full max-w-md mx-auto select-none touch-manipulation overflow-hidden"
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
    >
      {/* 1. Main Coin Score & League Progress */}
      <div className="relative z-20 flex flex-col items-center w-full mt-1 mb-2">
        <div className="flex items-center justify-center gap-2.5">
          <div className="w-9 h-9 rounded-full overflow-hidden shadow-lg shadow-amber-500/20 border border-amber-400/40">
            <img src={lenzyLogoImg} alt="Lenzy" className="w-full h-full object-cover" />
          </div>
          <span className="text-4xl font-extrabold tracking-tight bg-gradient-to-b from-white via-slate-100 to-amber-200 bg-clip-text text-transparent drop-shadow-md">
            {formatNumberWithCommas(gameState.coins)}
          </span>
        </div>

        {/* League progression line */}
        <div 
          onClick={onOpenLeagueModal}
          className="mt-2.5 flex items-center gap-2 px-3 py-1 bg-[#071322]/55 backdrop-blur-md hover:bg-[#0a1b30]/65 border border-sky-200/20 rounded-full cursor-pointer transition-all w-4/5 justify-between shadow-md shadow-black/30"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs">{currentLeague.icon}</span>
            <span className="text-[11px] font-semibold text-sky-50 truncate">{currentLeague.nameUz}</span>
          </div>

          {nextLeague ? (
            <div className="flex items-center gap-2 flex-1 max-w-[130px] ml-2">
              <div className="w-full bg-black/50 h-1.5 rounded-full overflow-hidden border border-sky-200/15">
                <div 
                  className="h-full bg-gradient-to-r from-sky-300 via-amber-300 to-yellow-300 rounded-full transition-all duration-300"
                  style={{ width: `${currentLeagueProgress}%` }}
                ></div>
              </div>
              <ChevronRight className="w-3.5 h-3.5 text-sky-200/60 shrink-0" />
            </div>
          ) : (
            <span className="text-[10px] text-amber-400 font-bold">Maksimal daraja!</span>
          )}
        </div>

        {/* Christmas Event Countdown Badge (runs through Dec 31, 2026) */}
        {isChristmasActive && (
          <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-sky-950/65 border border-sky-200/30 backdrop-blur-md text-[10px] font-semibold text-sky-100 shadow-[0_0_16px_rgba(125,211,252,0.18)]">
            <Snowflake className="w-3 h-3 text-sky-300 animate-spin-slow" />
            <span>Qishki Event</span>
            <span className="w-1 h-1 rounded-full bg-sky-300/70" />
            <span className="text-amber-300 font-bold tabular-nums">{countdownText}</span>
          </div>
        )}
      </div>

      {/* Turbo Active Announcement Banner */}
      {isTurboActive && (
        <motion.div 
          initial={{ scale: 0.9, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="relative z-20 w-full py-1.5 px-3 mb-2 rounded-xl bg-gradient-to-r from-rose-600/30 via-amber-500/30 to-orange-600/30 border border-amber-500/50 flex items-center justify-between shadow-lg shadow-amber-500/20 animate-pulse"
        >
          <div className="flex items-center gap-1.5">
            <Flame className="w-4 h-4 text-orange-400 animate-bounce" />
            <span className="text-xs font-bold text-amber-200">TURBO REJIMI: 5X KO&apos;PAYTIRGICH!</span>
          </div>
          <span className="text-xs font-extrabold text-white bg-red-600/80 px-2 py-0.5 rounded-full">
            {turboSecondsLeft}s
          </span>
        </motion.div>
      )}

      {/* 2. Giant 3D Interactive Coin */}
      <div className={`relative z-10 my-auto flex items-center justify-center px-4 pb-4 w-full ${isChristmasActive ? 'pt-14 sm:pt-16' : 'pt-4'}`}>
        {/* Optional Falling Winter Gift Bonus */}
        <AnimatePresence>
          {winterGift && (
            <motion.button
              key={winterGift.id}
              type="button"
              onPointerDown={handleClaimWinterGift}
              initial={{ opacity: 0, y: -32, scale: 0.7 }}
              animate={{ opacity: 1, y: 12, scale: 1 }}
              exit={{ opacity: 0, scale: 0.4 }}
              transition={{ duration: 0.55, ease: 'easeOut' }}
              style={{ left: `${winterGift.leftPct}%` }}
              title="Qishki sovg'a bonusi!"
              className="absolute -top-2 z-30 -translate-x-1/2 flex items-center gap-1 px-2.5 py-1.5 rounded-2xl bg-gradient-to-br from-sky-200/30 via-sky-900/80 to-amber-500/30 border border-sky-200/60 shadow-[0_0_22px_rgba(125,211,252,0.55)] backdrop-blur-md active:scale-90 animate-bounce"
            >
              <Gift className="w-4 h-4 text-amber-300" />
              <span className="text-[11px] font-black text-white">+{formatCoins(winterGift.bonus)}</span>
            </motion.button>
          )}
        </AnimatePresence>

        {/* Ambient Glowing Halo */}
        <div 
          className={`absolute w-72 h-72 rounded-full blur-3xl transition-all duration-500 pointer-events-none ${
            isTurboActive 
              ? 'bg-gradient-to-tr from-rose-600/45 via-amber-500/45 to-orange-500/45 scale-125 animate-pulse'
              : isChristmasActive
              ? 'bg-gradient-to-tr from-sky-300/35 via-cyan-200/22 to-amber-300/18 scale-110'
              : 'bg-gradient-to-tr from-amber-500/22 via-yellow-300/16 to-amber-700/10 scale-100'
          }`}
        />

        {/* Outer Ring & Coin Container */}
        <div
          ref={coinRef}
          onPointerDown={handlePointerDown}
          style={tiltStyle}
          className="relative w-64 h-64 sm:w-72 sm:h-72 rounded-full cursor-pointer transition-transform duration-75 ease-out select-none"
        >
          {/* Realistic Santa Hat worn snugly behind the coin rim & behind all UI */}
          {isChristmasActive && (
            <img
              src={SANTA_HAT_IMG}
              alt=""
              aria-hidden="true"
              draggable={false}
              className={`pointer-events-none select-none absolute -top-[74px] sm:-top-[84px] left-[58.5%] -translate-x-1/2 w-[246px] sm:w-[274px] max-w-none -rotate-[3deg] z-0 drop-shadow-[0_10px_18px_rgba(0,0,0,0.55)] transition-transform duration-100 ${
                isPressed ? 'translate-y-[2px] scale-[0.985]' : ''
              }`}
            />
          )}

          {/* Animated decorative outer rim (frosted ice halo during Christmas event) */}
          <div className={`absolute -inset-2.5 z-10 rounded-full border-2 transition-all duration-150 ${
            isTurboActive 
              ? 'border-orange-500/80 shadow-[0_0_30px_rgba(249,115,22,0.6)] animate-spin-slow'
              : isChristmasActive
              ? isPressed
                ? 'border-white/90 shadow-[0_0_40px_rgba(186,230,253,0.85),0_0_16px_rgba(224,242,254,0.65)] scale-[1.03]'
                : 'border-sky-100/70 shadow-[0_0_32px_rgba(125,211,252,0.45),0_0_14px_rgba(224,242,254,0.3)]'
              : 'border-amber-500/30 shadow-[0_0_20px_rgba(245,158,11,0.2)]'
          }`} style={{ animationDuration: '18s' }}></div>

          {/* 3D Coin Inner Frame (encased in translucent glacier rim when frozen) */}
          <div className={`relative z-10 w-full h-full rounded-full p-2.5 shadow-[0_15px_35px_rgba(0,0,0,0.65)] flex items-center justify-center border-4 ${
            isChristmasActive
              ? 'bg-gradient-to-br from-sky-100 via-cyan-300/70 to-sky-900 border-sky-100/80 shadow-[0_16px_38px_rgba(2,132,199,0.42),inset_0_2px_10px_rgba(255,255,255,0.75)]'
              : 'bg-gradient-to-br from-amber-300 via-amber-600 to-amber-950 border-amber-300/60'
          }`}>
            <div className={`w-full h-full rounded-full overflow-hidden relative shadow-inner bg-slate-950 flex items-center justify-center ${
              isChristmasActive ? 'ring-2 ring-sky-200/75' : ''
            }`}>
              <img 
                src={lenzyLogoImg} 
                alt="Lenzy Coin" 
                className={`w-full h-full object-cover pointer-events-none drop-shadow-2xl scale-105 transition-all duration-300 ${
                  isChristmasActive && !isTurboActive
                    ? 'brightness-[1.02] saturate-[0.86] contrast-[1.05]'
                    : ''
                }`}
                draggable={false}
              />

              {/* Realistic Frozen Cracked-Ice Sheet Overlay */}
              {isChristmasActive && (
                <>
                  {/* Subtle glacier-blue translucent tint */}
                  <div className="absolute inset-0 bg-gradient-to-br from-sky-100/20 via-cyan-200/12 to-sky-400/24 mix-blend-screen pointer-events-none rounded-full" />
                  <div className="absolute inset-0 bg-sky-300/15 mix-blend-color pointer-events-none rounded-full" />

                  {/* Crystalline rim frost & hairline cracks (black bg turns transparent via screen blend) */}
                  <img
                    src={FROZEN_ICE_OVERLAY}
                    alt=""
                    aria-hidden="true"
                    draggable={false}
                    className={`absolute inset-0 w-full h-full object-cover scale-[1.06] mix-blend-screen pointer-events-none rounded-full transition-opacity duration-150 ${
                      isPressed ? 'opacity-95' : 'opacity-82'
                    }`}
                  />

                  {/* Deep frosted inner ice border */}
                  <div className="absolute inset-0 rounded-full pointer-events-none shadow-[inset_0_0_28px_rgba(224,242,254,0.78),inset_0_0_12px_rgba(125,211,252,0.75)]" />

                  {/* Curved glassy ice specular streak */}
                  <div className="absolute -top-6 -left-8 w-[140%] h-[52%] -rotate-[22deg] bg-gradient-to-b from-white/35 via-sky-100/15 to-transparent pointer-events-none rounded-full blur-[2px]" />
                </>
              )}

              {/* Glossy lighting reflection highlight */}
              <div className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/10 to-white/25 pointer-events-none rounded-full"></div>
            </div>
          </div>

          {/* Crisp frost glint on opposite side */}
          {isChristmasActive && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-1 left-4 text-sky-100 drop-shadow-[0_0_8px_rgba(186,230,253,0.95)] z-20"
            >
              <Snowflake className="w-5 h-5 opacity-85 animate-pulse" />
            </div>
          )}
        </div>

        {/* Floating Numbers Animation */}
        <AnimatePresence>
          {floatingTexts.map(item => (
            <motion.div
              key={item.id}
              initial={{ opacity: 1, y: 0, scale: 0.8 }}
              animate={{ opacity: 0, y: -90, scale: item.isCrit ? 1.4 : 1.1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.85, ease: 'easeOut' }}
              style={{
                position: 'fixed',
                left: `${item.x}px`,
                top: `${item.y}px`,
                pointerEvents: 'none',
                transform: 'translate(-50%, -50%)',
                zIndex: 9999
              }}
              className={`font-black tracking-tight select-none drop-shadow-lg ${
                item.isCrit
                  ? 'text-2xl text-orange-300 drop-shadow-[0_2px_10px_rgba(249,115,22,0.9)]'
                  : 'text-xl text-amber-300 drop-shadow-[0_2px_8px_rgba(245,158,11,0.8)]'
              }`}
            >
              {item.text}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* 3. Energy Bar & Quick Free Boosts Section */}
      <div className="relative z-20 w-full space-y-2 mt-auto">
        {/* Energy bar container */}
        <div className="bg-[#071322]/58 backdrop-blur-md border border-sky-200/20 rounded-2xl p-3 shadow-xl shadow-black/40">
          <div className="flex items-center justify-between text-xs font-semibold mb-1.5">
            <div className="flex items-center gap-1.5 text-amber-400">
              <Zap className="w-4 h-4 fill-amber-400 text-amber-400" />
              <span className="text-sky-50">Energiya:</span>
              <span className="font-extrabold text-amber-300 text-sm">{Math.floor(gameState.energy)}</span>
              <span className="text-sky-200/60 font-normal">/ {gameState.maxEnergy}</span>
            </div>

            <div className="text-[11px] text-sky-300 font-medium flex items-center gap-1">
              <span>+{gameState.energyRechargeRate}/soniya</span>
            </div>
          </div>

          {/* Progress bar */}
          <div className="w-full bg-black/50 h-3 rounded-full overflow-hidden p-0.5 border border-sky-200/15">
            <div
              className={`h-full rounded-full transition-all duration-200 ${
                gameState.energy / gameState.maxEnergy < 0.2
                  ? 'bg-gradient-to-r from-red-600 to-rose-500'
                  : 'bg-gradient-to-r from-sky-300 via-amber-300 to-yellow-300 shadow-sm shadow-sky-300/40'
              }`}
              style={{ width: `${Math.min(100, (gameState.energy / gameState.maxEnergy) * 100)}%` }}
            ></div>
          </div>
        </div>

        {/* Quick Free Daily Boost Triggers */}
        <div className="grid grid-cols-2 gap-2">
          {/* Quick Full Energy */}
          <button
            id="quick-full-energy-btn"
            onClick={onActivateFullEnergy}
            disabled={gameState.fullEnergyRemaining <= 0 || gameState.energy >= gameState.maxEnergy}
            className={`flex items-center justify-between px-3 py-2 rounded-xl border backdrop-blur-md text-left transition-all ${
              gameState.fullEnergyRemaining > 0 && gameState.energy < gameState.maxEnergy
                ? 'bg-[#071322]/58 hover:bg-[#0b1f38]/68 border-sky-200/25 text-sky-50 active:scale-95 shadow-md shadow-black/30'
                : 'bg-[#071322]/30 border-sky-200/10 text-slate-500 opacity-60 cursor-not-allowed'
            }`}
          >
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-amber-500/15 flex items-center justify-center text-amber-300 border border-amber-400/25">
                <Zap className="w-3.5 h-3.5" />
              </div>
              <div className="flex flex-col">
                <span className="text-[11px] font-bold leading-tight">To&apos;liq quvvat</span>
                <span className="text-[9px] text-sky-200/70">{gameState.fullEnergyRemaining}/3 bugun</span>
              </div>
            </div>
            <span className="text-[10px] bg-amber-500/20 text-amber-300 font-bold px-1.5 py-0.5 rounded">TEKIN</span>
          </button>

          {/* Quick Turbo Tap */}
          <button
            id="quick-turbo-tap-btn"
            onClick={onActivateTurboTap}
            disabled={gameState.turboTapRemaining <= 0 || isTurboActive}
            className={`flex items-center justify-between px-3 py-2 rounded-xl border backdrop-blur-md text-left transition-all ${
              gameState.turboTapRemaining > 0 && !isTurboActive
                ? 'bg-[#071322]/58 hover:bg-[#0b1f38]/68 border-orange-300/35 text-sky-50 active:scale-95 shadow-md shadow-black/30'
                : 'bg-[#071322]/30 border-sky-200/10 text-slate-500 opacity-60 cursor-not-allowed'
            }`}
          >
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-orange-500/10 flex items-center justify-center text-orange-400 border border-orange-500/20">
                <Flame className="w-3.5 h-3.5" />
              </div>
              <div className="flex flex-col">
                <span className="text-[11px] font-bold leading-tight">Lenzy Turbo</span>
                <span className="text-[9px] text-slate-400">{gameState.turboTapRemaining}/3 bugun</span>
              </div>
            </div>
            <span className="text-[10px] bg-orange-500/20 text-orange-300 font-bold px-1.5 py-0.5 rounded">5X</span>
          </button>
        </div>
      </div>
    </div>
  );
};
