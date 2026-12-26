import { 
  doc, 
  getDoc, 
  setDoc, 
  updateDoc, 
  deleteDoc,
  collection, 
  query, 
  where, 
  orderBy, 
  limit, 
  getDocs,
  increment,
  runTransaction,
  onSnapshot
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { UserGameState, TelegramUser, LeaderboardUser, FriendItem, LeaderboardCategory } from '../types';

const USER_ID_KEY = 'lenzy_user_unique_id';
const LEGACY_REF_CLAIMED_KEY = 'lenzy_ref_claimed';
const getRefClaimedKey = (uid: string) => `lenzy_ref_claimed_${uid}`;
const SEASON_RESET_ID = 'season_reset_2026_12_23_v2';
const SEASON_RESET_KEY = 'lenzy_season_reset_id';
const API_BASE = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const apiUrl = (path: string) => `${API_BASE}${path}`;

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

function isOfflineOrUnavailableError(err: unknown): boolean {
  if (!err) return false;
  const code = typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
  const msg = err instanceof Error ? err.message : String(err);
  return (
    code === 'unavailable' ||
    msg.includes('the client is offline') ||
    msg.includes('Could not reach Cloud Firestore') ||
    msg.includes('offline')
  );
}

function logFirestoreError(error: unknown, operationType: OperationType, path: string | null, context: string): void {
  if (isOfflineOrUnavailableError(error)) {
    console.warn(`${context} (offline fallback active):`, error instanceof Error ? error.message : String(error));
    return;
  }
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: null,
      providerInfo: [],
    },
  };
  console.error(`${context}:`, JSON.stringify(errInfo));
}

const AVATAR_COLORS = [
  'bg-amber-600',
  'bg-blue-600',
  'bg-emerald-600',
  'bg-purple-600',
  'bg-rose-600',
  'bg-cyan-600',
  'bg-indigo-600',
  'bg-orange-600'
];

export const ADMIN_USERNAMES = ['lenzy_dev', 'real_lenzy'];

export function isAdminUser(username?: string): boolean {
  if (!username) return false;
  const clean = username.replace(/^@/, '').toLowerCase().trim();
  return ADMIN_USERNAMES.includes(clean);
}

export function getRandomAvatarBg(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % AVATAR_COLORS.length;
  return AVATAR_COLORS[index];
}

/**
 * Extracts Telegram WebApp user from all available sources:
 * 1. window.Telegram.WebApp.initDataUnsafe.user
 * 2. window.Telegram.WebApp.initData (URL decoded query string)
 * 3. window.location.hash (#tgWebAppData=...)
 * 4. window.location.search (?tgWebAppData=...)
 * 5. Cached localStorage from previous Telegram session
 */
export function getTelegramData(): { user?: TelegramUser; startParam?: string } {
  try {
    if (typeof window === 'undefined') return {};

    let user: TelegramUser | undefined;
    let startParam: string | undefined;

    // 1. Direct Telegram WebApp SDK
    if (window.Telegram?.WebApp) {
      try {
        window.Telegram.WebApp.ready();
        window.Telegram.WebApp.expand();
      } catch (e) {
        console.warn('Telegram WebApp ready/expand error:', e);
      }

      // Check initDataUnsafe
      const unsafeUser = window.Telegram.WebApp.initDataUnsafe?.user;
      if (unsafeUser && unsafeUser.id) {
        user = unsafeUser;
      }
      if (window.Telegram.WebApp.initDataUnsafe?.start_param) {
        startParam = window.Telegram.WebApp.initDataUnsafe.start_param;
      }

      // If user not in initDataUnsafe, parse raw initData string
      if (!user && window.Telegram.WebApp.initData) {
        try {
          const params = new URLSearchParams(window.Telegram.WebApp.initData);
          const userStr = params.get('user');
          if (userStr) {
            user = JSON.parse(decodeURIComponent(userStr));
          }
          if (!startParam) {
            startParam = params.get('start_param') || undefined;
          }
        } catch (err) {
          console.warn('Error parsing initData string:', err);
        }
      }
    }

    // 2. Check URL Hash (used by Telegram Web and Desktop: #tgWebAppData=... / #tgWebAppStartParam=...)
    if (window.location.hash) {
      try {
        const hash = window.location.hash.substring(1);
        const hashParams = new URLSearchParams(hash);
        const tgData = hashParams.get('tgWebAppData');
        if (tgData) {
          const subParams = new URLSearchParams(tgData);
          if (!user) {
            const userStr = subParams.get('user');
            if (userStr) {
              user = JSON.parse(decodeURIComponent(userStr));
            }
          }
          if (!startParam) {
            startParam = subParams.get('start_param') || undefined;
          }
        } else if (!user) {
          const userStr = hashParams.get('user');
          if (userStr) {
            user = JSON.parse(decodeURIComponent(userStr));
          }
        }
        if (!startParam) {
          startParam =
            hashParams.get('tgWebAppStartParam') ||
            hashParams.get('start_param') ||
            hashParams.get('startapp') ||
            undefined;
        }
      } catch (err) {
        console.warn('Error parsing URL hash for Telegram user:', err);
      }
    }

    // 3. Check URL Search Query (e.g. ?tgWebAppData=... or ?user=... or ?tgWebAppStartParam=...)
    if (window.location.search) {
      try {
        const searchParams = new URLSearchParams(window.location.search);
        const tgData = searchParams.get('tgWebAppData');
        if (tgData) {
          const subParams = new URLSearchParams(tgData);
          if (!user) {
            const userStr = subParams.get('user');
            if (userStr) {
              user = JSON.parse(decodeURIComponent(userStr));
            }
          }
          if (!startParam) {
            startParam = subParams.get('start_param') || undefined;
          }
        } else if (!user) {
          const userStr = searchParams.get('user');
          if (userStr) {
            user = JSON.parse(decodeURIComponent(userStr));
          }
        }
        if (!startParam) {
          startParam =
            searchParams.get('tgWebAppStartParam') ||
            searchParams.get('start_param') ||
            searchParams.get('startapp') ||
            undefined;
        }
      } catch (err) {
        console.warn('Error parsing URL search for Telegram user:', err);
      }
    }

    // 4. Cache valid Telegram user to localStorage
    if (user && user.id) {
      localStorage.setItem('lenzy_tg_id', String(user.id));
      if (user.first_name) localStorage.setItem('lenzy_tg_first_name', user.first_name);
      if (user.last_name) localStorage.setItem('lenzy_tg_last_name', user.last_name);
      if (user.username) localStorage.setItem('lenzy_tg_username', user.username);
      if (user.photo_url) localStorage.setItem('lenzy_tg_photo', user.photo_url);
    } else {
      // 5. Fallback from localStorage if previously stored
      const cachedId = localStorage.getItem('lenzy_tg_id');
      const cachedFirst = localStorage.getItem('lenzy_tg_first_name');
      if (cachedId && cachedFirst) {
        user = {
          id: parseInt(cachedId, 10) || 0,
          first_name: cachedFirst,
          last_name: localStorage.getItem('lenzy_tg_last_name') || undefined,
          username: localStorage.getItem('lenzy_tg_username') || undefined,
          photo_url: localStorage.getItem('lenzy_tg_photo') || undefined,
        };
      }
    }

    return { user, startParam };
  } catch (e) {
    console.warn('Telegram data extraction error:', e);
    return {};
  }
}

/**
 * Returns true if the current session has a real numeric Telegram user ID
 * (from Telegram WebApp SDK, URL hash/search, or cached Telegram login).
 */
export function hasRealTelegramUser(): boolean {
  if (typeof window === 'undefined') return false;
  const { user } = getTelegramData();
  if (user?.id && /^\d{4,20}$/.test(String(user.id))) return true;
  const cached = localStorage.getItem('lenzy_tg_id');
  return Boolean(cached && /^\d{4,20}$/.test(cached));
}

function normalizeRefCode(raw: string | null | undefined, currentUserId?: string): string | null {
  if (!raw) return null;
  const clean = String(raw).replace(/^ref_/i, '').trim();
  if (!clean || !/^[a-zA-Z0-9_@-]{2,64}$/.test(clean)) return null;
  if (currentUserId) {
    const cleanCurrent = currentUserId.trim();
    const numericCurrent = cleanCurrent.replace(/^tg_/i, '');
    if (
      clean === cleanCurrent ||
      clean === `tg_${numericCurrent}` ||
      (numericCurrent && clean === numericCurrent)
    ) {
      return null;
    }
  }
  return clean;
}

/**
 * Extracts referral code from all possible sources:
 * - Telegram start_param (e.g. ref_tg_12345 or ref_12345)
 * - URL query parameters (?ref=..., ?startapp=..., ?tgWebAppStartParam=..., ?start=..., ?invite=...)
 * - URL hash parameters (including nested tgWebAppData)
 * - Cached pending referral in localStorage
 */
export function getReferralCode(currentUserId?: string): string | null {
  try {
    // 1. Direct Telegram WebApp start_param
    const { startParam } = getTelegramData();
    const cleanStart = normalizeRefCode(startParam, currentUserId);
    if (cleanStart) {
      localStorage.setItem('lenzy_pending_ref', cleanStart);
      return cleanStart;
    }

    if (typeof window !== 'undefined') {
      // 2. URL Search params
      const urlParams = new URLSearchParams(window.location.search);
      const queryRef =
        urlParams.get('ref') ||
        urlParams.get('startapp') ||
        urlParams.get('tgWebAppStartParam') ||
        urlParams.get('start') ||
        urlParams.get('invite');
      const cleanQuery = normalizeRefCode(queryRef, currentUserId);
      if (cleanQuery) {
        localStorage.setItem('lenzy_pending_ref', cleanQuery);
        return cleanQuery;
      }

      // 3. URL Hash params
      if (window.location.hash) {
        const hash = window.location.hash.substring(1);
        const hashParams = new URLSearchParams(hash);
        const hashRef =
          hashParams.get('ref') ||
          hashParams.get('start_param') ||
          hashParams.get('startapp') ||
          hashParams.get('tgWebAppStartParam');
        const cleanHash = normalizeRefCode(hashRef, currentUserId);
        if (cleanHash) {
          localStorage.setItem('lenzy_pending_ref', cleanHash);
          return cleanHash;
        }
      }
    }

    // 4. Stored pending referral
    const storedRef = normalizeRefCode(localStorage.getItem('lenzy_pending_ref'), currentUserId);
    if (storedRef) return storedRef;
    // Clear invalid/self pending ref if present
    if (currentUserId && localStorage.getItem('lenzy_pending_ref')) {
      localStorage.removeItem('lenzy_pending_ref');
    }
  } catch (e) {
    console.warn('Error extracting referral code:', e);
  }

  return null;
}

/**
 * Resolves raw referral code to the actual referrer Firestore document ID
 */
export async function resolveReferrer(rawCode: string): Promise<{ docId: string; data: Record<string, any> } | null> {
  if (!rawCode) return null;
  const clean = rawCode.replace(/^ref_/i, '').trim();
  if (!clean) return null;

  try {
    // 1. Direct document lookup by doc ID
    const directRef = doc(db, 'users', clean);
    const directSnap = await getDoc(directRef);
    if (directSnap.exists()) {
      return { docId: directSnap.id, data: directSnap.data() };
    }

    // 2. If numeric, check tg_ prefix
    if (/^\d+$/.test(clean)) {
      const tgRef = doc(db, 'users', `tg_${clean}`);
      const tgSnap = await getDoc(tgRef);
      if (tgSnap.exists()) {
        return { docId: tgSnap.id, data: tgSnap.data() };
      }
    }

    // 3. Query by telegramId field
    const numericId = clean.replace(/^tg_/i, '');
    if (numericId) {
      const qTg = query(collection(db, 'users'), where('telegramId', '==', numericId), limit(1));
      const snapTg = await getDocs(qTg);
      if (!snapTg.empty) {
        return { docId: snapTg.docs[0].id, data: snapTg.docs[0].data() };
      }
    }

    // 4. Query by username field (exact case and lowercase)
    const rawUser = clean.replace(/^@/, '').trim();
    const lowerUser = rawUser.toLowerCase();
    for (const candidate of rawUser && rawUser !== lowerUser ? [rawUser, lowerUser] : [lowerUser]) {
      if (!candidate) continue;
      const qUser = query(collection(db, 'users'), where('username', '==', candidate), limit(1));
      const snapUser = await getDocs(qUser);
      if (!snapUser.empty) {
        return { docId: snapUser.docs[0].id, data: snapUser.docs[0].data() };
      }
    }
  } catch (err) {
    console.warn('Error resolving referrer in Firestore:', err);
  }

  return null;
}

/**
 * Get or generate persistent User ID
 */
export function getOrCreateUserId(tgUser?: TelegramUser): string {
  if (tgUser?.id) {
    const tgId = `tg_${tgUser.id}`;
    localStorage.setItem(USER_ID_KEY, tgId);
    return tgId;
  }

  const storedId = localStorage.getItem(USER_ID_KEY);
  if (storedId) return storedId;

  const newId = `user_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  localStorage.setItem(USER_ID_KEY, newId);
  return newId;
}

export const DEFAULT_USER_STATE: UserGameState = {
  userId: '',
  telegramId: '',
  username: 'player',
  firstName: 'Player',
  lastName: '',
  photoUrl: undefined,
  avatarBg: 'bg-amber-600',
  referredBy: null,
  referralCount: 0,

  coins: 0,
  totalTappedCoins: 0,
  totalEarnedCoins: 0,
  energy: 1000,
  maxEnergy: 1000,
  energyRechargeRate: 1,
  tapPower: 1,
  profitPerHour: 0,

  multitapLevel: 1,
  energyLimitLevel: 1,
  rechargingSpeedLevel: 1,
  autoBotLevel: 0,

  fullEnergyRemaining: 3,
  turboTapRemaining: 3,
  turboActiveUntil: 0,

  dailyStreak: 0,
  lastDailyClaimTimestamp: 0,

  totalTapsCount: 0,
  friendsCount: 0,

  lastActiveTimestamp: Date.now(),
  soundEnabled: true,
  vibrationEnabled: true
};

/**
 * Helper to sanitize objects for Firestore (removes/converts undefined to null or omits)
 */
export function sanitizeForFirestore<T extends Record<string, any>>(obj: T): Record<string, any> {
  const clean: Record<string, any> = {};
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val === undefined) {
      clean[key] = null;
    } else if (val !== null && typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date)) {
      clean[key] = sanitizeForFirestore(val);
    } else {
      clean[key] = val;
    }
  }
  return clean;
}

/**
 * Initialize user from Firebase Firestore or create initial document
 */
export async function initializeUserOnline(): Promise<{ state: UserGameState; offlineCoins: number; offlineSeconds: number }> {
  // One-time cleanup of pre-reset local caches so everyone truly starts from 0
  if (typeof window !== 'undefined') {
    try {
      if (localStorage.getItem(SEASON_RESET_KEY) !== SEASON_RESET_ID) {
        localStorage.removeItem('lenzy_user_game_state');
        localStorage.removeItem('lenzy_coin_game_state_v1');
        localStorage.removeItem('lenzy_coin_tasks_v1');
        localStorage.removeItem('lenzy_coin_friends_v1');
        localStorage.removeItem('lenzy_pending_ref');
        localStorage.removeItem(LEGACY_REF_CLAIMED_KEY);
        localStorage.setItem(SEASON_RESET_KEY, SEASON_RESET_ID);
      }
    } catch {
      // Ignore storage errors
    }
  }

  const { user: tgUser } = getTelegramData();
  const userId = getOrCreateUserId(tgUser);
  const userRefClaimedKey = getRefClaimedKey(userId);
  const alreadyClaimedForUser =
    typeof window !== 'undefined' && localStorage.getItem(userRefClaimedKey) === '1';
  // Always read URL/start_param so a brand-new user on a shared device never loses their ref
  const refCode = alreadyClaimedForUser ? null : getReferralCode(userId);

  const userDocRef = doc(db, 'users', userId);

  const tgUsername = tgUser?.username || (tgUser?.first_name ? tgUser.first_name.toLowerCase().replace(/[^a-z0-9_]/g, '') : undefined);
  const tgFirst = tgUser?.first_name;
  const tgLast = tgUser?.last_name || '';
  const tgPhoto = tgUser?.photo_url;

  let loadedState: UserGameState = {
    ...DEFAULT_USER_STATE,
    userId,
    telegramId: tgUser?.id ? String(tgUser.id) : (localStorage.getItem('lenzy_tg_id') || String(Date.now()).slice(-6)),
    username: tgUsername || localStorage.getItem('lenzy_tg_username') || `user_${userId.slice(-5)}`,
    firstName: tgFirst || localStorage.getItem('lenzy_tg_first_name') || 'Player',
    lastName: tgLast || localStorage.getItem('lenzy_tg_last_name') || '',
    photoUrl: tgPhoto || localStorage.getItem('lenzy_tg_photo') || undefined,
    avatarBg: getRandomAvatarBg(tgFirst || tgUsername || userId),
  };

  let offlineCoins = 0;
  let offlineSeconds = 0;

  try {
    const snap = await getDoc(userDocRef);

    if (snap.exists()) {
      const data = snap.data();

      // Existing user has already entered/played before: NEVER grant a referral bonus
      if (typeof window !== 'undefined') {
        try {
          localStorage.removeItem('lenzy_pending_ref');
          localStorage.setItem(userRefClaimedKey, '1');
        } catch {
          // Ignore storage errors
        }
      }
      
      // Update with latest real Telegram details if present
      const finalUsername = tgUsername || (data.username && data.username !== 'LenzyUser' && data.username !== 'LenzyPlayer' ? data.username : `user_${userId.slice(-5)}`);
      const finalFirstName = tgFirst || (data.firstName && data.firstName !== 'Lenzy' ? data.firstName : 'Player');
      const finalLastName = tgLast !== '' ? tgLast : (data.lastName ?? '');
      const finalPhoto = tgPhoto || data.photoUrl || undefined;

      loadedState = {
        ...DEFAULT_USER_STATE,
        ...data,
        userId,
        telegramId: tgUser?.id ? String(tgUser.id) : (data.telegramId || loadedState.telegramId),
        username: finalUsername,
        firstName: finalFirstName,
        lastName: finalLastName,
        photoUrl: finalPhoto,
        avatarBg: data.avatarBg || getRandomAvatarBg(finalFirstName || finalUsername || 'User'),
        referralCount: data.referralCount ?? 0,
        referredBy: data.referredBy ?? null,
      };

      const now = Date.now();
      const prevActiveTs = loadedState.lastActiveTimestamp || now;
      const elapsedSeconds = Math.max(0, Math.floor((now - prevActiveTs) / 1000));

      // Regenerate energy accumulated while away
      if (elapsedSeconds > 0 && loadedState.energy < loadedState.maxEnergy) {
        loadedState.energy = Math.min(
          loadedState.maxEnergy,
          loadedState.energy + elapsedSeconds * (loadedState.energyRechargeRate || 1)
        );
      }

      // Reset daily free boosters (Full Energy & Turbo Tap) on a new calendar day
      if (new Date(prevActiveTs).toDateString() !== new Date(now).toDateString()) {
        loadedState.fullEnergyRemaining = 3;
        loadedState.turboTapRemaining = 3;
      }

      // Calculate offline earnings from Auto Tap Bot if purchased
      if (loadedState.autoBotLevel > 0 && loadedState.lastActiveTimestamp) {
        // Max 3 hours offline earnings
        const cappedSeconds = Math.min(elapsedSeconds, 3 * 3600);
        if (cappedSeconds > 30) {
          const coinsPerSec = (loadedState.autoBotLevel * 3000) / 3600;
          offlineCoins = Math.floor(cappedSeconds * coinsPerSec);
          offlineSeconds = cappedSeconds;
          loadedState.coins += offlineCoins;
          loadedState.totalEarnedCoins += offlineCoins;
        }
      }

      loadedState.lastActiveTimestamp = now;

      // Update active timestamp and latest Telegram profile without overwriting server-side coin increments
      const profileUpdate: Record<string, any> = {
        lastActiveTimestamp: now,
        firstName: loadedState.firstName || 'Player',
        lastName: loadedState.lastName || '',
        username: loadedState.username || `user_${userId.slice(-5)}`,
        photoUrl: loadedState.photoUrl || null,
        avatarBg: loadedState.avatarBg,
        telegramId: loadedState.telegramId,
        energy: loadedState.energy,
        fullEnergyRemaining: loadedState.fullEnergyRemaining,
        turboTapRemaining: loadedState.turboTapRemaining,
        isOnline: true,
      };
      if (offlineCoins > 0) {
        profileUpdate.coins = increment(offlineCoins);
        profileUpdate.totalEarnedCoins = increment(offlineCoins);
      }
      await updateDoc(userDocRef, profileUpdate);

    } else {
      // New user registration in Firestore with atomic referral crediting!
      let candidateReferrer: { docId: string; data: Record<string, any> } | null = null;
      if (refCode && refCode !== userId) {
        try {
          const resolved = await resolveReferrer(refCode);
          if (resolved && resolved.docId !== userId) {
            candidateReferrer = resolved;
          }
        } catch (err) {
          console.warn('Referral resolve error:', err);
        }
      }

      let awardedReferral = false;
      let inviterTelegramId: string | null = null;

      let txSucceeded = false;
      let serverConfirmed = false;

      try {
        await runTransaction(db, async (tx) => {
          const existingUserSnap = await tx.get(userDocRef);
          if (existingUserSnap.exists()) {
            // Another tab/load (or bot /start) already created this user — do not double-credit referrer
            const existing = existingUserSnap.data();
            loadedState = {
              ...loadedState,
              ...existing,
              userId,
            };
            return;
          }

          let welcomeBonus = 0;
          let referredByVal: string | null = null;

          if (candidateReferrer) {
            const referrerDocRef = doc(db, 'users', candidateReferrer.docId);
            const referrerSnap = await tx.get(referrerDocRef);
            if (referrerSnap.exists() && referrerSnap.id !== userId) {
              const refData = referrerSnap.data();
              referredByVal = referrerSnap.id;
              welcomeBonus = 10000;
              awardedReferral = true;
              inviterTelegramId = refData.telegramId
                ? String(refData.telegramId)
                : (referrerSnap.id.startsWith('tg_') ? referrerSnap.id.replace(/^tg_/, '') : null);

              tx.update(referrerDocRef, {
                referralCount: increment(1),
                friendsCount: increment(1),
                coins: increment(10000),
                totalEarnedCoins: increment(10000),
              });
            }
          }

          loadedState.coins += welcomeBonus;
          loadedState.totalEarnedCoins += welcomeBonus;
          loadedState.referredBy = referredByVal;

          const firestoreData = sanitizeForFirestore({
            ...loadedState,
            photoUrl: loadedState.photoUrl || null,
            createdAt: Date.now(),
            lastActiveTimestamp: Date.now(),
            isOnline: true,
          });

          tx.set(userDocRef, firestoreData);
        });
        txSucceeded = true;
        serverConfirmed = true;
      } catch (txErr) {
        console.warn('Client referral transaction failed, trying server fallback:', txErr);
        // Server-side atomic fallback guarantees referral works even if mobile WebView blocks runTransaction
        if (refCode && refCode !== userId) {
          try {
            const creditRes = await fetch(apiUrl('/api/referral/credit'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                userId,
                telegramId: loadedState.telegramId,
                username: loadedState.username,
                firstName: loadedState.firstName,
                lastName: loadedState.lastName,
                photoUrl: loadedState.photoUrl || null,
                refCode,
              }),
            });
            const creditData = await creditRes.json().catch(() => null);
            if (creditRes.ok && creditData?.status === 'credited') {
              loadedState.coins += Number(creditData.welcomeBonus) || 10000;
              loadedState.totalEarnedCoins += Number(creditData.welcomeBonus) || 10000;
              loadedState.referredBy = creditData.referredBy || null;
              serverConfirmed = true;
              // Server already sent Telegram notification if BOT_TOKEN is configured
            } else if (creditData?.alreadyExists || creditData?.status === 'already_exists') {
              serverConfirmed = true;
              try {
                const freshSnap = await getDoc(userDocRef);
                if (freshSnap.exists()) {
                  loadedState = { ...loadedState, ...freshSnap.data(), userId };
                }
              } catch {
                // Keep loadedState
              }
            }
          } catch (fallbackErr) {
            console.warn('Server referral credit fallback error:', fallbackErr);
          }
        }
        if (!serverConfirmed) {
          throw txErr;
        }
      }

      if (txSucceeded && awardedReferral) {
        // Fire-and-forget Telegram notification to the inviter
        if (inviterTelegramId && /^\d{4,20}$/.test(inviterTelegramId)) {
          fetch(apiUrl('/api/referral/notify'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              inviterTelegramId,
              friendName: loadedState.firstName || loadedState.username || "Yangi do'st",
              friendId: userId,
            }),
          }).catch(() => {});
        }
      }

      if (serverConfirmed && typeof window !== 'undefined') {
        // Mark THIS user as initialized only after Firestore confirms creation
        localStorage.removeItem('lenzy_pending_ref');
        localStorage.setItem(userRefClaimedKey, '1');
      }
    }
  } catch (error) {
    logFirestoreError(error, OperationType.GET, `users/${userId}`, 'Firestore init fallback');
    // Fallback to local storage
    const local = localStorage.getItem('lenzy_user_game_state');
    if (local) {
      try {
        const parsed = JSON.parse(local);
        loadedState = { ...loadedState, ...parsed };
      } catch (e) {
        console.warn('Local parse error:', e);
      }
    }
  }

  return { state: loadedState, offlineCoins, offlineSeconds };
}

/**
 * Save user game state to Firestore with local cache
 */
export async function saveUserOnline(state: UserGameState): Promise<void> {
  // Always cache in localStorage instantly
  try {
    localStorage.setItem('lenzy_user_game_state', JSON.stringify(state));
  } catch (e) {
    // Ignore storage quota
  }

  if (!state.userId) return;

  try {
    const userDocRef = doc(db, 'users', state.userId);
    // Do not overwrite server-side referralCount/friendsCount/referredBy during routine saves
    await setDoc(userDocRef, {
      userId: state.userId,
      telegramId: state.telegramId,
      username: state.username,
      firstName: state.firstName,
      lastName: state.lastName || null,
      photoUrl: state.photoUrl || null,
      avatarBg: state.avatarBg,

      coins: state.coins,
      totalTappedCoins: state.totalTappedCoins,
      totalEarnedCoins: state.totalEarnedCoins,
      energy: state.energy,
      maxEnergy: state.maxEnergy,
      energyRechargeRate: state.energyRechargeRate,
      tapPower: state.tapPower,
      profitPerHour: state.profitPerHour,

      multitapLevel: state.multitapLevel,
      energyLimitLevel: state.energyLimitLevel,
      rechargingSpeedLevel: state.rechargingSpeedLevel,
      autoBotLevel: state.autoBotLevel,

      fullEnergyRemaining: state.fullEnergyRemaining,
      turboTapRemaining: state.turboTapRemaining,
      turboActiveUntil: state.turboActiveUntil,

      dailyStreak: state.dailyStreak,
      lastDailyClaimTimestamp: state.lastDailyClaimTimestamp,

      totalTapsCount: state.totalTapsCount,
      lastActiveTimestamp: Date.now(),
      isOnline: true,
    }, { merge: true });
  } catch (err) {
    logFirestoreError(err, OperationType.WRITE, `users/${state.userId}`, 'Error saving state to Firestore');
  }
}

/**
 * Update custom profile (e.g. for testing in browser without Telegram)
 */
export async function updateProfile(
  userId: string, 
  data: { firstName: string; lastName?: string; username: string; photoUrl?: string }
): Promise<void> {
  localStorage.setItem('lenzy_tg_first_name', data.firstName);
  localStorage.setItem('lenzy_tg_last_name', data.lastName || '');
  localStorage.setItem('lenzy_tg_username', data.username);
  if (data.photoUrl) {
    localStorage.setItem('lenzy_tg_photo', data.photoUrl);
  }

  const userDocRef = doc(db, 'users', userId);
  await updateDoc(userDocRef, {
    firstName: data.firstName,
    lastName: data.lastName || null,
    username: data.username,
    photoUrl: data.photoUrl || null,
  });
}

/**
 * Fetch real leaderboard from Firestore database (NO BOTS, only real registered users)
 */
export async function fetchOnlineLeaderboard(
  category: LeaderboardCategory,
  currentUser: UserGameState
): Promise<LeaderboardUser[]> {
  try {
    const usersCol = collection(db, 'users');
    
    // Sort by totalEarnedCoins, totalTapsCount, or referralCount
    let sortField = 'totalTapsCount';
    if (category === 'coins') {
      sortField = 'totalEarnedCoins';
    } else if (category === 'referrals') {
      sortField = 'referralCount';
    }
    
    const q = query(usersCol, orderBy(sortField, 'desc'), limit(100));
    
    const snap = await getDocs(q);
    const users: LeaderboardUser[] = [];

    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const isCurrentUser = docSnap.id === currentUser.userId;
      
      const displayName = d.firstName 
        ? `${d.firstName}${d.lastName ? ' ' + d.lastName : ''}`
        : (d.username || 'Lenzy Player');

      users.push({
        id: docSnap.id,
        rank: 0, // Assigned after sorting
        name: isCurrentUser ? `${displayName} (Siz)` : displayName,
        username: d.username ? `@${d.username}` : `@user_${docSnap.id.slice(-4)}`,
        photoUrl: isCurrentUser ? (currentUser.photoUrl || d.photoUrl) : d.photoUrl || undefined,
        avatarBg: d.avatarBg || getRandomAvatarBg(displayName),
        totalTapsCount: isCurrentUser ? Math.max(currentUser.totalTapsCount, d.totalTapsCount || 0) : (d.totalTapsCount || 0),
        totalEarnedCoins: isCurrentUser ? Math.max(currentUser.totalEarnedCoins, d.totalEarnedCoins || 0) : (d.totalEarnedCoins || 0),
        coins: isCurrentUser ? currentUser.coins : (d.coins || 0),
        referralCount: isCurrentUser ? Math.max(currentUser.referralCount, d.referralCount || 0) : (d.referralCount || 0),
        isCurrentUser
      });
    });

    // Ensure current user is included if database is brand new or current user has 0
    const hasCurrent = users.some(u => u.isCurrentUser);
    if (!hasCurrent && currentUser.userId) {
      const displayName = currentUser.firstName 
        ? `${currentUser.firstName}${currentUser.lastName ? ' ' + currentUser.lastName : ''}`
        : (currentUser.username || 'Lenzy Player');

      users.push({
        id: currentUser.userId,
        rank: 0,
        name: `${displayName} (Siz)`,
        username: currentUser.username ? `@${currentUser.username}` : `@user_${currentUser.userId.slice(-4)}`,
        photoUrl: currentUser.photoUrl,
        avatarBg: currentUser.avatarBg,
        totalTapsCount: currentUser.totalTapsCount,
        totalEarnedCoins: currentUser.totalEarnedCoins,
        coins: currentUser.coins,
        referralCount: currentUser.referralCount,
        isCurrentUser: true
      });
    }

    // Sort descending by selected category
    if (category === 'coins') {
      users.sort((a, b) => b.totalEarnedCoins - a.totalEarnedCoins || b.coins - a.coins || b.totalTapsCount - a.totalTapsCount);
    } else if (category === 'taps') {
      users.sort((a, b) => b.totalTapsCount - a.totalTapsCount || b.totalEarnedCoins - a.totalEarnedCoins);
    } else {
      users.sort((a, b) => b.referralCount - a.referralCount || b.totalEarnedCoins - a.totalEarnedCoins);
    }

    // Assign 1-indexed ranks
    return users.map((u, i) => ({ ...u, rank: i + 1 }));
  } catch (error) {
    logFirestoreError(error, OperationType.LIST, 'users', 'Error fetching online leaderboard');
    
    // Fallback: only current user
    const displayName = currentUser.firstName 
      ? `${currentUser.firstName}${currentUser.lastName ? ' ' + currentUser.lastName : ''}`
      : (currentUser.username || 'Lenzy Player');

    return [{
      id: currentUser.userId || 'current',
      rank: 1,
      name: `${displayName} (Siz)`,
      username: currentUser.username ? `@${currentUser.username}` : `@user`,
      photoUrl: currentUser.photoUrl,
      avatarBg: currentUser.avatarBg,
      totalTapsCount: currentUser.totalTapsCount,
      totalEarnedCoins: currentUser.totalEarnedCoins,
      coins: currentUser.coins,
      referralCount: currentUser.referralCount,
      isCurrentUser: true
    }];
  }
}

/**
 * Map a Firestore user doc into a FriendItem
 */
function mapDocToFriend(docId: string, d: Record<string, any>): FriendItem {
  const name = d.firstName
    ? `${d.firstName}${d.lastName ? ' ' + d.lastName : ''}`
    : (d.username || "Do'st");

  const dateStr = d.createdAt
    ? new Date(d.createdAt).toLocaleDateString('uz-UZ', { day: '2-digit', month: 'short' })
    : 'Bugun';

  return {
    id: docId,
    name,
    username: d.username ? `@${d.username}` : `@user_${docId.slice(-4)}`,
    photoUrl: d.photoUrl || undefined,
    avatarBg: d.avatarBg || getRandomAvatarBg(name),
    joinedDate: dateStr,
    coinsEarned: Math.max(d.totalEarnedCoins || 0, d.coins || 0),
    isPremium: false,
    bonusClaimed: true,
    bonusAmount: 10000,
  };
}

/**
 * Fetch real friends referred by current user from Firestore (NO BOTS, only real invited users)
 */
export async function fetchOnlineFriends(userId: string): Promise<FriendItem[]> {
  if (!userId) return [];

  try {
    const usersCol = collection(db, 'users');
    const q = query(usersCol, where('referredBy', '==', userId), limit(100));
    const snap = await getDocs(q);

    const friends: FriendItem[] = [];
    snap.forEach((docSnap) => {
      friends.push(mapDocToFriend(docSnap.id, docSnap.data()));
    });

    return friends;
  } catch (error) {
    logFirestoreError(error, OperationType.LIST, 'users', 'Error fetching online friends');
    return [];
  }
}

/**
 * Subscribe to real-time referred friends list from Firestore
 */
export function subscribeToOnlineFriends(
  userId: string,
  onUpdate: (friends: FriendItem[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!userId) return () => {};

  const usersCol = collection(db, 'users');
  const q = query(usersCol, where('referredBy', '==', userId), limit(100));

  return onSnapshot(
    q,
    (snap) => {
      const friends: FriendItem[] = [];
      snap.forEach((docSnap) => {
        friends.push(mapDocToFriend(docSnap.id, docSnap.data()));
      });
      onUpdate(friends);
    },
    (error) => {
      logFirestoreError(error, OperationType.LIST, 'users', 'Real-time friends listener error');
      if (onError) onError(error);
    }
  );
}

/**
 * Subscribe to the current user's live referral counter so new friend bonuses
 * appear immediately without overwriting them on tap sync.
 */
export function subscribeToUserReferrals(
  userId: string,
  onReferralUpdate: (data: {
    referralCount: number;
    friendsCount: number;
    coins: number;
    totalEarnedCoins: number;
  }) => void
): () => void {
  if (!userId) return () => {};
  const userDocRef = doc(db, 'users', userId);
  return onSnapshot(
    userDocRef,
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      onReferralUpdate({
        referralCount: typeof d.referralCount === 'number' ? d.referralCount : 0,
        friendsCount: typeof d.friendsCount === 'number' ? d.friendsCount : 0,
        coins: typeof d.coins === 'number' ? d.coins : 0,
        totalEarnedCoins: typeof d.totalEarnedCoins === 'number' ? d.totalEarnedCoins : 0,
      });
    },
    (err) => {
      console.warn('Referral counter listener warning:', err);
    }
  );
}

/**
 * Fetch public Telegram bot info (username & online status) from backend server
 */
export async function fetchBotInfo(): Promise<{
  username: string;
  online: boolean;
  admins: string[];
}> {
  try {
    const res = await fetch(apiUrl('/api/bot-info'));
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data.username === 'string' && data.username.trim()) {
        return {
          username: data.username.replace(/^@/, '').trim(),
          online: !!data.online,
          admins: Array.isArray(data.admins) ? data.admins : ['@lenzy_dev', '@Real_lenzy'],
        };
      }
    }
  } catch {
    // Fallback to default username if server info unavailable
  }
  return {
    username: 'lenzycoin_bot',
    online: false,
    admins: ['@lenzy_dev', '@Real_lenzy'],
  };
}

/**
 * Admin Panel: Fetch all registered users in Firestore
 */
export async function adminFetchAllUsers(): Promise<UserGameState[]> {
  try {
    const usersCol = collection(db, 'users');
    const snap = await getDocs(usersCol);
    const users: UserGameState[] = [];

    snap.forEach((docSnap) => {
      const data = docSnap.data();
      users.push({
        ...DEFAULT_USER_STATE,
        ...data,
        userId: docSnap.id
      } as UserGameState);
    });

    // Sort by totalEarnedCoins or coins descending
    users.sort((a, b) => (b.coins || 0) - (a.coins || 0));
    return users;
  } catch (error) {
    console.error('Admin fetch all users error:', error);
    return [];
  }
}

/**
 * Admin Panel: Update specific player data in Firestore
 */
export async function adminUpdateUser(userId: string, updates: Partial<UserGameState>): Promise<void> {
  if (!userId) return;
  const userDocRef = doc(db, 'users', userId);
  const clean = sanitizeForFirestore({
    ...updates,
    lastActiveTimestamp: Date.now()
  });
  await setDoc(userDocRef, clean, { merge: true });
}

/**
 * Admin Panel: Delete / ban a player from Firestore
 */
export async function adminDeleteUser(userId: string): Promise<void> {
  if (!userId) return;
  const userDocRef = doc(db, 'users', userId);
  await deleteDoc(userDocRef);
}

/**
 * Admin Panel: Give coin bonuses or airdrop to ALL users in Firestore
 */
export async function adminBonusToAllUsers(bonusAmount: number): Promise<number> {
  if (bonusAmount <= 0) return 0;
  try {
    const usersCol = collection(db, 'users');
    const snap = await getDocs(usersCol);
    let count = 0;

    const promises = snap.docs.map(async (docSnap) => {
      try {
        await updateDoc(docSnap.ref, {
          coins: increment(bonusAmount),
          totalEarnedCoins: increment(bonusAmount)
        });
        count++;
      } catch (err) {
        console.warn(`Could not add bonus to user ${docSnap.id}:`, err);
      }
    });

    await Promise.all(promises);
    return count;
  } catch (error) {
    console.error('Admin bonus to all error:', error);
    return 0;
  }
}

/**
 * Admin Panel: Get aggregated live stats
 */
export async function adminFetchStats(): Promise<{
  totalUsers: number;
  totalCoins: number;
  totalTaps: number;
  totalReferrals: number;
}> {
  try {
    const users = await adminFetchAllUsers();
    const totalUsers = users.length;
    let totalCoins = 0;
    let totalTaps = 0;
    let totalReferrals = 0;

    users.forEach((u) => {
      totalCoins += u.coins || 0;
      totalTaps += u.totalTapsCount || 0;
      totalReferrals += u.referralCount || 0;
    });

    return { totalUsers, totalCoins, totalTaps, totalReferrals };
  } catch (error) {
    console.error('Error fetching admin stats:', error);
    return { totalUsers: 0, totalCoins: 0, totalTaps: 0, totalReferrals: 0 };
  }
}

/**
 * Admin Panel: Reset ALL players' statistics to 0 in Firestore
 */
export async function adminResetAllUsersStats(): Promise<number> {
  try {
    const usersCol = collection(db, 'users');
    const snap = await getDocs(usersCol);
    let count = 0;

    const promises = snap.docs.map(async (docSnap) => {
      try {
        await updateDoc(docSnap.ref, {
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
          dailyStreak: 0,
          lastDailyClaimTimestamp: 0,
          fullEnergyRemaining: 3,
          turboTapRemaining: 3,
          turboActiveUntil: 0,
          lastActiveTimestamp: Date.now()
        });
        count++;
      } catch (err) {
        console.warn(`Could not reset user ${docSnap.id}:`, err);
      }
    });

    await Promise.all(promises);

    // Clear cached local state so the current device also starts fresh from 0
    try {
      localStorage.removeItem('lenzy_user_game_state');
      localStorage.removeItem('lenzy_coin_game_state_v1');
      localStorage.removeItem('lenzy_coin_tasks_v1');
      localStorage.removeItem('lenzy_pending_ref');
      localStorage.removeItem(LEGACY_REF_CLAIMED_KEY);
    } catch {}

    return count;
  } catch (error) {
    console.error('Admin reset all users stats error:', error);
    throw error;
  }
}

/**
 * Checks whether a user is a member of a Telegram channel/chat.
 * Always prefers the real Telegram WebApp user ID and surfaces exact backend error messages.
 */
export async function checkTelegramMembership(
  chatId: string,
  telegramId?: string
): Promise<{ isMember: boolean; verified: boolean; configured?: boolean; message?: string }> {
  try {
    // Prefer real Telegram WebApp user ID over any stale cached/fallback ID
    let tgId = '';
    if (typeof window !== 'undefined') {
      const { user } = getTelegramData();
      if (user?.id) {
        tgId = String(user.id);
      }
    }
    if (!tgId && telegramId) {
      tgId = String(telegramId).trim();
    }
    if (!tgId && typeof window !== 'undefined') {
      tgId = localStorage.getItem('lenzy_tg_id') || '';
    }

    if (!/^\d{4,20}$/.test(tgId)) {
      return {
        isMember: false,
        verified: false,
        configured: true,
        message: "Haqiqiy Telegram ID topilmadi. O'yinni @lenzycoin_bot orqali Telegram ichida oching.",
      };
    }

    const response = await fetch(apiUrl('/api/check-subscription'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chatId,
        telegramId: tgId,
      }),
    });

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        isMember: false,
        verified: false,
        configured: false,
        message: "Tekshirish serveriga ulanib bo'lmadi. O'yinni @lenzycoin_bot dagi rasmiy havola orqali oching.",
      };
    }

    const data = await response.json();
    if (data.configured === false) {
      return {
        isMember: false,
        verified: false,
        configured: false,
        message: data.message || "Bot token sozlanmagan. Iltimos, BOT_TOKEN ni server sozlamalariga qo'shing.",
      };
    }
    return {
      isMember: !!data.isMember,
      verified: !!data.verified,
      configured: data.configured !== false,
      message: data.message || (response.ok ? undefined : "Obunani tekshirib bo'lmadi. Qayta urinib ko'ring."),
    };
  } catch (err) {
    console.warn('Membership check server error:', err);
  }

  return {
    isMember: false,
    verified: false,
    configured: false,
    message: "Serverga ulanib bo'lmadi. Internetni tekshirib qayta urinib ko'ring.",
  };
}

/**
 * Redeems a promo code via the backend server (keeps codes hidden from client bundle).
 */
export async function redeemPromoCode(
  code: string,
  userId: string
): Promise<{
  ok: boolean;
  rewardCoins?: number;
  rewardEnergy?: number;
  updatedCoins?: number;
  updatedTotalEarnedCoins?: number;
  message: string;
}> {
  const cleanCode = code.replace(/[\s\u200B-\u200D\uFEFF]+/g, '').toUpperCase();
  const cleanUserId = (userId || '').replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
  if (!cleanCode) {
    return { ok: false, message: "Promo kodni kiriting." };
  }
  if (!cleanUserId) {
    return { ok: false, message: "Avval o'yinga kiring va qayta urinib ko'ring." };
  }

  try {
    const res = await fetch(apiUrl('/api/promo/redeem'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: cleanCode, userId: cleanUserId }),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        message: "Server bilan ulanishda xatolik. Rasmiy ilova havolasi orqali qayta urining.",
      };
    }
    const data = await res.json();
    if (res.ok && data.ok) {
      return {
        ok: true,
        rewardCoins: Number(data.rewardCoins) || 0,
        rewardEnergy: Number(data.rewardEnergy) || 0,
        updatedCoins: typeof data.updatedCoins === 'number' ? data.updatedCoins : undefined,
        updatedTotalEarnedCoins:
          typeof data.updatedTotalEarnedCoins === 'number'
            ? data.updatedTotalEarnedCoins
            : undefined,
        message: data.message || "Promo kod faollashtirildi!",
      };
    }
    return {
      ok: false,
      message: data.message || "Noto'g'ri promo kod.",
    };
  } catch {
    return {
      ok: false,
      message: "Server bilan aloqa uzildi. Qayta urinib ko'ring.",
    };
  }
}

export interface BotDiagnostics {
  botConfigured: boolean;
  botOnline: boolean;
  botUsername?: string;
  canJoinGroups?: boolean;
  canReadAllGroupMessages?: boolean;
  gameUrl?: string;
  webhookCleared: boolean;
  pendingUpdates?: number;
  channel: { username: string; botIsAdmin: boolean; status: string; detail?: string };
  community: { username: string; botIsAdmin: boolean; status: string; detail?: string };
}

export async function fetchBotDiagnostics(): Promise<BotDiagnostics | null> {
  try {
    const res = await fetch('/api/bot-diagnostics');
    if (!res.ok) return null;
    return (await res.json()) as BotDiagnostics;
  } catch {
    return null;
  }
}

export async function sendAdminBroadcast(
  username: string,
  message: string
): Promise<{
  ok: boolean;
  total?: number;
  sent?: number;
  blocked?: number;
  failed?: number;
  message: string;
}> {
  try {
    const res = await fetch('/api/admin/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, message }),
    });
    const data = await res.json();
    return {
      ok: Boolean(data?.ok),
      total: data?.total,
      sent: data?.sent,
      blocked: data?.blocked,
      failed: data?.failed,
      message: data?.message || (res.ok ? "E'lon yuborildi!" : "Xatolik yuz berdi."),
    };
  } catch {
    return { ok: false, message: "Server bilan aloqa uzildi." };
  }
}


