import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  inMemoryPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

let resolvedAuth: Auth;
try {
  resolvedAuth = initializeAuth(app, {
    persistence: [
      indexedDBLocalPersistence,
      browserLocalPersistence,
      browserSessionPersistence,
      inMemoryPersistence,
    ],
    popupRedirectResolver: browserPopupRedirectResolver,
  });
} catch {
  resolvedAuth = getAuth(app);
}
export const auth = resolvedAuth;

const googleProvider = new GoogleAuthProvider();
googleProvider.addScope('email');
googleProvider.addScope('profile');
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Pre-warm Firebase Auth initialization so signInWithPopup executes synchronously on click
void auth.authStateReady().catch(() => {});

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map(provider => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export interface GooglePopupResult {
  idToken: string;
  uid: string;
  email: string;
  displayName: string;
  user: User;
}

export function isMobileDevice(): boolean {
  try {
    const ua = navigator.userAgent || '';
    if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua)) return true;
    if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return true;
    return Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches && window.innerWidth <= 1024);
  } catch {
    return false;
  }
}

export function isInAppBrowser(): boolean {
  try {
    const ua = navigator.userAgent || '';
    if (/FBAN|FBAV|FB_IAB|Instagram|Telegram|Line\/|Snapchat|TikTok|BytedanceWebview|WhatsApp|KAKAOTALK|MicroMessenger|\bwv\)/i.test(ua)) {
      return true;
    }
    const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isIos && /AppleWebKit/i.test(ua) && !/Safari|CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isTopLevelWindow(): boolean {
  try {
    return window.self === window.top;
  } catch {
    return false;
  }
}

function exitFullscreenSync(): void {
  try {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      if (typeof doc.exitFullscreen === 'function') {
        void doc.exitFullscreen().catch(() => {});
      } else if (typeof doc.webkitExitFullscreen === 'function') {
        void doc.webkitExitFullscreen();
      }
    }
    const ori = (screen as Screen & { orientation?: { unlock?: () => void } }).orientation;
    if (ori && typeof ori.unlock === 'function') {
      ori.unlock();
    }
  } catch {
    // Ignore browser restrictions
  }
}

export function formatFirebaseAuthError(err: unknown): string {
  const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : '';
  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before finishing. On phones, try Redirect Sign-In or open the game in your main browser.';
    case 'auth/cancelled-popup-request':
      return 'Another sign-in popup was opened. Please try again.';
    case 'auth/popup-blocked':
      return 'Popup was blocked by your mobile browser. Allow popups, try Redirect Sign-In, or open the game in a new tab.';
    case 'auth/redirect-cancelled-by-user':
      return 'Google redirect sign-in was cancelled. Please try again.';
    case 'auth/redirect-operation-pending':
      return 'A Google sign-in is already in progress. Please wait a moment.';
    case 'auth/missing-initial-state':
      return 'Your phone browser blocked sign-in session storage. Please open the game in Chrome/Safari directly and try again.';
    case 'auth/unauthorized-domain':
      return `Domain (${window.location.hostname}) is not authorized for Google Sign-In. Add it in Firebase Console → Authentication → Settings → Authorized domains.`;
    case 'auth/operation-not-allowed':
      return 'Google Sign-In is not enabled in Firebase Authentication.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method.';
    case 'auth/user-disabled':
      return 'This Google account has been disabled.';
    case 'auth/invalid-credential':
      return 'Google sign-in credential was rejected. Please try again.';
    case 'auth/too-many-requests':
      return 'Too many sign-in attempts. Please wait a moment and try again.';
    case 'auth/web-storage-unsupported':
      return 'Browser storage is blocked in this view. Open the game in your main phone browser (Chrome or Safari) and try again.';
    case 'auth/network-request-failed':
      return 'Network error while connecting to Google Sign-In. Please check your connection.';
    case 'auth/internal-error':
      return 'Google sign-in encountered a browser restriction. Try Redirect Sign-In or open the game in your main phone browser.';
    default: {
      const msg = err instanceof Error && err.message ? err.message : 'Google sign-in failed';
      return code ? `${msg} (${code})` : msg;
    }
  }
}

export async function signInWithGooglePopup(): Promise<GooglePopupResult> {
  // Exit fullscreen synchronously on phones so the OAuth window isn't trapped or blocked
  exitFullscreenSync();
  try {
    const credential = await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
    const idToken = await credential.user.getIdToken();
    return {
      idToken,
      uid: credential.user.uid,
      email: credential.user.email || '',
      displayName: credential.user.displayName || '',
      user: credential.user,
    };
  } catch (err) {
    const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : '';
    const wrapped = new Error(formatFirebaseAuthError(err)) as Error & { code?: string };
    if (code) wrapped.code = code;
    throw wrapped;
  }
}

export async function signInWithGoogleRedirect(): Promise<void> {
  exitFullscreenSync();
  try {
    await signInWithRedirect(auth, googleProvider, browserPopupRedirectResolver);
  } catch (err) {
    const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : '';
    const wrapped = new Error(formatFirebaseAuthError(err)) as Error & { code?: string };
    if (code) wrapped.code = code;
    throw wrapped;
  }
}

export async function consumeGoogleRedirectResult(): Promise<GooglePopupResult | null> {
  try {
    await auth.authStateReady().catch(() => {});
    const credential = await getRedirectResult(auth, browserPopupRedirectResolver);
    if (!credential || !credential.user) return null;
    const idToken = await credential.user.getIdToken();
    return {
      idToken,
      uid: credential.user.uid,
      email: credential.user.email || '',
      displayName: credential.user.displayName || '',
      user: credential.user,
    };
  } catch (err) {
    const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : '';
    const wrapped = new Error(formatFirebaseAuthError(err)) as Error & { code?: string };
    if (code) wrapped.code = code;
    throw wrapped;
  }
}

export async function refreshCurrentGoogleIdToken(forceRefresh = true): Promise<string | null> {
  await auth.authStateReady().catch(() => {});
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function signOutGoogle(): Promise<void> {
  await signOut(auth);
}

const knownUserDocs = new Set<string>();
const knownPublicDocs = new Set<string>();

function sanitizeFirestoreProfilePayload(uid: string, raw: Record<string, unknown>) {
  const cleanUser =
    typeof raw.username === 'string'
      ? raw.username.trim().toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_-]/g, '').slice(0, 24)
      : '';
  const username = cleanUser.length >= 2 ? cleanUser : `p_${uid.slice(0, 12).toLowerCase()}`;
  const rawName = typeof raw.playerName === 'string' ? raw.playerName.trim().slice(0, 24) : '';
  const playerName = rawName || username;
  const rawAvatar =
    typeof raw.avatarFighter === 'string'
      ? raw.avatarFighter.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24)
      : '';
  const avatarFighter = rawAvatar || 'red';
  const bio = typeof raw.bio === 'string' ? raw.bio.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 140) : '';
  const wins = Math.max(0, Math.min(9_999_999, Math.floor(Number(raw.wins) || 0)));
  const losses = Math.max(0, Math.min(9_999_999, Math.floor(Number(raw.losses) || 0)));
  const matchesPlayed = Math.max(wins + losses, Math.min(9_999_999, Math.floor(Number(raw.matchesPlayed) || 0)));
  const coins = Math.max(0, Math.min(99_999_999, Math.floor(Number(raw.coins) || 0)));
  const bags = Math.max(0, Math.min(999_999, Math.floor(Number(raw.bags) || 0)));
  const unlockedFighters = Array.isArray(raw.unlockedFighters)
    ? raw.unlockedFighters.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(0, 32)
    : ['red'];
  if (unlockedFighters.length === 0) unlockedFighters.push('red');
  const unlockedZones = Array.isArray(raw.unlockedZones)
    ? raw.unlockedZones.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(0, 24)
    : ['zone1', 'zone4', 'desert', 'graveyard', 'castle', 'crystal_cave'];

  const upgrades: Record<string, number> = {};
  if (raw.upgrades && typeof raw.upgrades === 'object') {
    for (const [k, v] of Object.entries(raw.upgrades as Record<string, unknown>).slice(0, 32)) {
      if (typeof k === 'string' && k) {
        upgrades[k.slice(0, 24)] = Math.max(0, Math.min(10, Math.floor(Number(v) || 0)));
      }
    }
  }

  const highestRankClaimed = Math.max(0, Math.min(25, Math.floor(Number(raw.highestRankClaimed) || 0)));
  const friends = Array.isArray(raw.friends)
    ? raw.friends
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
        .slice(0, 100)
        .map(f => ({
          username: String(f.username || '').slice(0, 24),
          playerName: String(f.playerName || f.username || '').slice(0, 24),
          wins: Math.max(0, Math.min(9_999_999, Math.floor(Number(f.wins) || 0))),
        }))
    : [];
  const appliedAdjIds = Array.isArray(raw.appliedAdjIds)
    ? raw.appliedAdjIds.filter((x): x is string => typeof x === 'string').slice(-100)
    : [];
  const langRaw = typeof raw.lang === 'string' ? raw.lang.trim().slice(0, 8) : 'en';
  const lang = langRaw.length >= 2 ? langRaw : 'en';

  return {
    ownerId: uid,
    username,
    playerName,
    avatarFighter,
    bio,
    wins,
    losses,
    matchesPlayed,
    coins,
    bags,
    unlockedFighters,
    unlockedZones,
    upgrades,
    highestRankClaimed,
    friends,
    appliedAdjIds,
    fatmanFreeGranted: Boolean(raw.fatmanFreeGranted),
    clownFreeGranted: Boolean(raw.clownFreeGranted),
    proBags50Granted: Boolean(raw.proBags50Granted),
    proCoins1000Granted: Boolean(raw.proCoins1000Granted),
    lang,
    muted: Boolean(raw.muted),
    musicEnabled: raw.musicEnabled !== false,
    sfxEnabled: raw.sfxEnabled !== false,
  };
}

export async function loadUserProfileFromFirestore(): Promise<Record<string, unknown> | null> {
  await auth.authStateReady().catch(() => {});
  const user = auth.currentUser;
  if (!user) return null;
  const docPath = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    knownUserDocs.add(user.uid);
    const data = snap.data();
    const createdAtMs = data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : Date.now();
    const updatedAtMs = data.updatedAt instanceof Timestamp ? data.updatedAt.toMillis() : createdAtMs;
    return {
      ...data,
      createdAt: createdAtMs,
      profileUpdatedAt: updatedAtMs,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }
}

export async function saveUserProfileToFirestore(rawProfile: Record<string, unknown>): Promise<boolean> {
  await auth.authStateReady().catch(() => {});
  const user = auth.currentUser;
  if (!user) return false;
  const payload = sanitizeFirestoreProfilePayload(user.uid, rawProfile);
  const userDocPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);

  try {
    let exists = knownUserDocs.has(user.uid);
    if (!exists) {
      const snap = await getDoc(userRef);
      exists = snap.exists();
      if (exists) knownUserDocs.add(user.uid);
    }

    if (exists) {
      const { ownerId: _ownerId, ...updatable } = payload;
      await updateDoc(userRef, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(userRef, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      knownUserDocs.add(user.uid);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userDocPath);
  }

  const publicDocPath = `publicPlayers/${user.uid}`;
  const publicRef = doc(db, 'publicPlayers', user.uid);
  const publicPayload = {
    ownerId: payload.ownerId,
    username: payload.username,
    playerName: payload.playerName,
    avatarFighter: payload.avatarFighter,
    bio: rawProfile.hideFromSearch ? '' : payload.bio,
    wins: payload.wins,
    losses: payload.losses,
    matchesPlayed: payload.matchesPlayed,
    unlockedFighters: payload.unlockedFighters,
  };

  try {
    let pubExists = knownPublicDocs.has(user.uid);
    if (!pubExists) {
      const pubSnap = await getDoc(publicRef);
      pubExists = pubSnap.exists();
      if (pubExists) knownPublicDocs.add(user.uid);
    }
    if (pubExists) {
      const { ownerId: _ownerId, ...pubUpdatable } = publicPayload;
      await updateDoc(publicRef, {
        ...pubUpdatable,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(publicRef, {
        ...publicPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      knownPublicDocs.add(user.uid);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, publicDocPath);
  }

  return true;
}

export async function deleteCurrentGoogleUserFirestoreData(): Promise<boolean> {
  await auth.authStateReady().catch(() => {});
  const user = auth.currentUser;
  if (!user) return false;
  const userDocPath = `users/${user.uid}`;
  const publicDocPath = `publicPlayers/${user.uid}`;
  try {
    await deleteDoc(doc(db, 'users', user.uid));
    knownUserDocs.delete(user.uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, userDocPath);
  }
  try {
    await deleteDoc(doc(db, 'publicPlayers', user.uid));
    knownPublicDocs.delete(user.uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, publicDocPath);
  }
  return true;
}

const ADMIN_EMAIL = 'azamatovamiralibek2013@gmail.com';

export async function listAllPlayersFromFirestore(): Promise<Array<Record<string, unknown>>> {
  await auth.authStateReady().catch(() => {});
  const user = auth.currentUser;
  if (!user) return [];

  const isFsAdmin =
    Boolean(user.emailVerified) &&
    typeof user.email === 'string' &&
    user.email.trim().toLowerCase() === ADMIN_EMAIL;

  const mapDoc = (d: { id: string; data: () => Record<string, unknown> }, fromAdminCol: boolean) => {
    const data = d.data();
    const createdAtMs = data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : 0;
    const updatedAtMs = data.updatedAt instanceof Timestamp ? data.updatedAt.toMillis() : createdAtMs;
    return {
      username: String(data.username || '').trim().toLowerCase(),
      playerName: String(data.playerName || data.username || ''),
      avatarFighter: String(data.avatarFighter || 'red'),
      bio: String(data.bio || ''),
      wins: Number(data.wins) || 0,
      losses: Number(data.losses) || 0,
      matchesPlayed: Number(data.matchesPlayed) || 0,
      coins: fromAdminCol ? Number(data.coins) || 0 : 0,
      bags: fromAdminCol ? Number(data.bags) || 0 : 0,
      unlockedFighters: Array.isArray(data.unlockedFighters) ? data.unlockedFighters : ['red'],
      createdAt: createdAtMs,
      updatedAt: updatedAtMs,
      lastSeen: updatedAtMs,
      authType: 'google',
      source: 'firestore',
      uid: d.id,
    };
  };

  const merged = new Map<string, Record<string, unknown>>();
  const cols: Array<{ name: string; adminCol: boolean }> = isFsAdmin
    ? [
        { name: 'users', adminCol: true },
        { name: 'publicPlayers', adminCol: false },
      ]
    : [{ name: 'publicPlayers', adminCol: false }];

  let anySucceeded = false;
  let lastError: unknown = null;
  let lastCol = cols[0].name;

  for (const col of cols) {
    lastCol = col.name;
    try {
      const q = query(collection(db, col.name), limit(200));
      const snap = await getDocs(q);
      anySucceeded = true;
      for (const d of snap.docs) {
        const rec = mapDoc(d, col.adminCol);
        const key = String(rec.uid || rec.username || '');
        if (!key) continue;
        const prev = merged.get(key);
        if (!prev) {
          merged.set(key, rec);
        } else if (col.adminCol) {
          merged.set(key, { ...prev, ...rec });
        } else {
          merged.set(key, {
            ...rec,
            ...prev,
            lastSeen: Math.max(Number(prev.lastSeen) || 0, Number(rec.lastSeen) || 0),
          });
        }
      }
    } catch (err) {
      lastError = err;
      console.warn(`[firestore] list ${col.name} failed:`, err);
    }
  }

  if (!anySucceeded && lastError) {
    handleFirestoreError(lastError, OperationType.LIST, lastCol);
  }

  return Array.from(merged.values());
}

