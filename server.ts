import crypto from 'crypto';
import express, {type NextFunction, type Request, type Response} from 'express';
import {getApp as getFirebaseAdminApp, getApps as getFirebaseAdminApps, initializeApp as initializeFirebaseAdminApp} from 'firebase-admin/app';
import {getAuth as getFirebaseAdminAuth} from 'firebase-admin/auth';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {createServer as createViteServer} from 'vite';

interface PlayerAdjustment {
  id: string;
  type: 'give_coins' | 'take_coins' | 'give_fighter' | 'take_fighter';
  amount?: number;
  fighterId?: string;
  createdAt: number;
}

interface FriendEntry {
  username: string;
  playerName: string;
  wins: number;
}

interface PlayerRecord {
  username: string;
  playerName: string;
  avatarFighter: string;
  bio: string;
  wins: number;
  losses: number;
  matchesPlayed: number;
  coins: number;
  bags: number;
  unlockedFighters: string[];
  unlockedZones: string[];
  unlockedAvatars?: string[];
  upgrades: Record<string, number>;
  highestRankClaimed: number;
  friends: FriendEntry[];
  pendingAdjustments: PlayerAdjustment[];
  appliedAdjIds: string[];
  fatmanFreeGranted: boolean;
  clownFreeGranted: boolean;
  proBags50Granted: boolean;
  proCoins1000Granted: boolean;
  roomCode: string;
  hideFromSearch?: boolean;
  createdAt: number;
  updatedAt: number;
  lastSeen: number;
  banned?: boolean;
}

interface InviteRecord {
  fromUser: string;
  fromName: string;
  roomCode: string;
  createdAt: number;
}

interface AuthAccountRecord {
  username: string;
  salt: string;
  hash: string;
  createdAt: number;
}

interface SessionRecord {
  username: string;
  isAdmin: boolean;
  expiresAt: number;
}

interface AnnouncementRecord {
  text: string;
  from: string;
  updatedAt: number;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const PLAYERS_FILE = path.join(DATA_DIR, 'players.json');
const AUTH_FILE = path.join(DATA_DIR, 'auth.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const GOOGLE_LINKS_FILE = path.join(DATA_DIR, 'google_links.json');
const FIREBASE_CONFIG_FILE = path.resolve(__dirname, 'firebase-applet-config.json');
const USERNAME_RE = /^[a-z0-9_-]{2,24}$/;
const ADMIN_USERNAME = 'amir_2013';
const ADMIN_EMAIL = 'azamatovamiralibek2013@gmail.com';
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

function isVerifiedAdminEmail(email: string | undefined, emailVerified: boolean | undefined): boolean {
  return Boolean(emailVerified === true && typeof email === 'string' && email.trim().toLowerCase() === ADMIN_EMAIL);
}
const VALID_FIGHTER_IDS = [
  'red',
  'hydro',
  'green',
  'yellow',
  'purple',
  'surgeon',
  'fatman',
  'dune',
  'phantom',
  'titanium',
  'clown',
  'necromancer',
  'prism',
] as const;
const VALID_FIGHTER_SET = new Set<string>(VALID_FIGHTER_IDS);
const VALID_ZONE_IDS = ['zone1', 'zone2', 'zone3', 'zone4', 'desert', 'graveyard', 'castle', 'crystal_cave'] as const;
const VALID_ZONE_SET = new Set<string>(VALID_ZONE_IDS);
const VALID_PROFILE_AVATAR_IDS = ['pfp_noir', 'pfp_bear', 'pfp_mask'] as const;
const VALID_PROFILE_AVATAR_SET = new Set<string>(VALID_PROFILE_AVATAR_IDS);
const DEFAULT_ZONES = ['zone1', 'zone4', 'desert', 'graveyard', 'castle', 'crystal_cave'];
const VALID_ADJUSTMENT_TYPES = new Set<string>([
  'give_coins',
  'take_coins',
  'give_fighter',
  'take_fighter',
]);

const players = new Map<string, PlayerRecord>();
const authAccounts = new Map<string, AuthAccountRecord>();
const googleLinks = new Map<string, string>();
const pendingInvites = new Map<string, InviteRecord[]>();
const sessions = new Map<string, SessionRecord>();
let announcement: AnnouncementRecord = {text: '', from: ADMIN_USERNAME, updatedAt: 0};

function readPublicFirebaseConfig(): Record<string, string> | null {
  try {
    if (!fs.existsSync(FIREBASE_CONFIG_FILE)) return null;
    const raw = fs.readFileSync(FIREBASE_CONFIG_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.projectId !== 'string' || !parsed.projectId || parsed.projectId === 'remixed-project-id') {
      return null;
    }
    return {
      projectId: String(parsed.projectId || ''),
      appId: String(parsed.appId || ''),
      apiKey: String(parsed.apiKey || ''),
      authDomain: String(parsed.authDomain || ''),
      firestoreDatabaseId: String(parsed.firestoreDatabaseId || ''),
      storageBucket: String(parsed.storageBucket || ''),
      messagingSenderId: String(parsed.messagingSenderId || ''),
    };
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureDataDir();
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

const publicFirebaseConfig = readPublicFirebaseConfig();
const firebaseAdminApp = publicFirebaseConfig?.projectId
  ? (getFirebaseAdminApps().length
      ? getFirebaseAdminApp()
      : initializeFirebaseAdminApp({projectId: publicFirebaseConfig.projectId}))
  : null;

function sanitizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_-]/g, '');
}

function sanitizeBio(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 140);
}

function sanitizeAvatarsList(raw: unknown, isAdminUser = false): string[] {
  const out: string[] = [];
  if (isAdminUser) {
    for (const id of VALID_PROFILE_AVATAR_IDS) out.push(id);
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      const clean = item.trim().toLowerCase();
      if (VALID_PROFILE_AVATAR_SET.has(clean) && !out.includes(clean)) {
        out.push(clean);
      }
    }
  }
  return out.slice(0, 20);
}

function sanitizeAvatarFighter(raw: unknown, unlockedFighters?: string[], unlockedAvatars?: string[], isAdminUser = false): string {
  const candidate = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (VALID_PROFILE_AVATAR_SET.has(candidate)) {
    if (isAdminUser || (unlockedAvatars && unlockedAvatars.includes(candidate))) {
      return candidate;
    }
  }
  if (VALID_FIGHTER_SET.has(candidate)) {
    if (!unlockedFighters || unlockedFighters.includes(candidate)) {
      return candidate;
    }
  }
  if (unlockedFighters && unlockedFighters.length > 0 && VALID_FIGHTER_SET.has(unlockedFighters[0])) {
    return unlockedFighters[0];
  }
  return 'red';
}

function sanitizeFightersList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return ['red'];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().toLowerCase() === 'black' ? 'hydro' : item.trim().toLowerCase();
    if (VALID_FIGHTER_SET.has(clean) && !out.includes(clean)) {
      out.push(clean);
    }
  }
  return out.slice(0, 20);
}

function sanitizeZonesList(raw: unknown): string[] {
  const out: string[] = [...DEFAULT_ZONES];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      const clean = item.trim().toLowerCase();
      if (VALID_ZONE_SET.has(clean) && !out.includes(clean)) {
        out.push(clean);
      }
    }
  }
  return out.slice(0, 16);
}

function createDefaultUpgrades(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const id of VALID_FIGHTER_IDS) {
    out[id] = 0;
  }
  return out;
}

function sanitizeUpgrades(raw: unknown): Record<string, number> {
  const out = createDefaultUpgrades();
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (const id of VALID_FIGHTER_IDS) {
      const lv = Math.floor(Number(obj[id]) || 0);
      out[id] = Math.max(0, Math.min(10, lv));
    }
  }
  return out;
}

function sanitizeFriendsList(raw: unknown): FriendEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: FriendEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const uname = sanitizeUsername(entry.username);
    if (!USERNAME_RE.test(uname) || seen.has(uname)) continue;
    seen.add(uname);
    const pName = typeof entry.playerName === 'string' && entry.playerName.trim()
      ? entry.playerName.trim().slice(0, 24)
      : uname;
    const wins = Math.max(0, Math.min(9_999_999, Math.floor(Number(entry.wins) || 0)));
    out.push({username: uname, playerName: pName, wins});
    if (out.length >= 100) break;
  }
  return out;
}

function sanitizeAdjIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const id of raw) {
    if (typeof id === 'string' && id && !out.includes(id)) {
      out.push(id.slice(0, 64));
    }
  }
  return out.slice(-100);
}

function sanitizeAdjustments(raw: unknown): PlayerAdjustment[] {
  if (!Array.isArray(raw)) return [];
  const out: PlayerAdjustment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const adj = item as Record<string, unknown>;
    if (typeof adj.id !== 'string' || !adj.id) continue;
    if (typeof adj.type !== 'string' || !VALID_ADJUSTMENT_TYPES.has(adj.type)) continue;
    const entry: PlayerAdjustment = {
      id: adj.id.slice(0, 64),
      type: adj.type as PlayerAdjustment['type'],
      createdAt: Number(adj.createdAt) || Date.now(),
    };
    if (adj.type === 'give_coins' || adj.type === 'take_coins') {
      const amt = Math.floor(Number(adj.amount) || 0);
      if (amt < 1 || amt > 10_000_000) continue;
      entry.amount = amt;
    } else {
      const fid = typeof adj.fighterId === 'string' ? adj.fighterId.trim().toLowerCase() : '';
      if (!VALID_FIGHTER_SET.has(fid)) continue;
      entry.fighterId = fid;
    }
    out.push(entry);
  }
  return out.slice(-50);
}

function applySpecialAccountGrants(rec: PlayerRecord): PlayerRecord {
  if (rec.username === 'devtesterone') {
    if (!rec.fatmanFreeGranted) {
      if (!rec.unlockedFighters.includes('fatman')) rec.unlockedFighters.push('fatman');
      rec.fatmanFreeGranted = true;
    }
    if (!rec.clownFreeGranted) {
      if (!rec.unlockedFighters.includes('clown')) rec.unlockedFighters.push('clown');
      rec.clownFreeGranted = true;
    }
  }
  if (rec.username === 'pro') {
    if (!rec.proBags50Granted) {
      rec.bags = Math.max(0, Math.min(999_999, Math.floor(rec.bags) + 50));
      rec.proBags50Granted = true;
    }
    if (!rec.proCoins1000Granted) {
      rec.coins = Math.max(0, Math.min(99_999_999, Math.floor(rec.coins) + 1000));
      rec.proCoins1000Granted = true;
    }
  }
  if (rec.username === ADMIN_USERNAME) {
    rec.unlockedAvatars = sanitizeAvatarsList(rec.unlockedAvatars, true);
  }
  return rec;
}

function createDefaultPlayerRecord(username: string, playerName: string, createdAt = Date.now()): PlayerRecord {
  const rec: PlayerRecord = {
    username,
    playerName: (playerName || username).slice(0, 24),
    avatarFighter: 'red',
    bio: '',
    wins: 0,
    losses: 0,
    matchesPlayed: 0,
    coins: 30,
    bags: 1,
    unlockedFighters: ['red'],
    unlockedZones: [...DEFAULT_ZONES],
    unlockedAvatars: username === ADMIN_USERNAME ? [...VALID_PROFILE_AVATAR_IDS] : [],
    upgrades: createDefaultUpgrades(),
    highestRankClaimed: 0,
    friends: [],
    pendingAdjustments: [],
    appliedAdjIds: [],
    fatmanFreeGranted: false,
    clownFreeGranted: false,
    proBags50Granted: false,
    proCoins1000Granted: false,
    roomCode: '',
    hideFromSearch: false,
    createdAt,
    updatedAt: createdAt,
    lastSeen: Date.now(),
    banned: false,
  };
  return applySpecialAccountGrants(rec);
}

function buildClientProfilePayload(rec: PlayerRecord) {
  return {
    username: rec.username,
    playerName: rec.playerName,
    avatarFighter: rec.avatarFighter,
    bio: rec.bio,
    wins: rec.wins,
    losses: rec.losses,
    matchesPlayed: rec.matchesPlayed,
    coins: rec.coins,
    bags: rec.bags,
    unlockedFighters: [...rec.unlockedFighters],
    unlockedZones: [...rec.unlockedZones],
    unlockedAvatars: sanitizeAvatarsList(rec.unlockedAvatars, rec.username === ADMIN_USERNAME),
    upgrades: {...rec.upgrades},
    highestRankClaimed: rec.highestRankClaimed,
    friends: rec.friends.map(f => ({...f})),
    appliedAdjIds: [...rec.appliedAdjIds],
    fatmanPriceInit: true,
    fatmanFreeGranted: rec.fatmanFreeGranted,
    clownFreeGranted: rec.clownFreeGranted,
    proBags50Granted: rec.proBags50Granted,
    proCoins1000Granted: rec.proCoins1000Granted,
    hideFromSearch: Boolean(rec.hideFromSearch),
    createdAt: rec.createdAt,
    profileUpdatedAt: rec.updatedAt,
  };
}

function buildPublicProfilePayload(rec: PlayerRecord, now = Date.now()) {
  return {
    username: rec.username,
    playerName: rec.playerName,
    avatarFighter: rec.avatarFighter,
    bio: rec.hideFromSearch ? '' : rec.bio,
    wins: rec.wins,
    losses: rec.losses,
    matchesPlayed: rec.matchesPlayed,
    unlockedFighters: [...rec.unlockedFighters],
    unlockedZones: [...rec.unlockedZones],
    upgrades: {...rec.upgrades},
    createdAt: rec.createdAt,
    online: now - rec.lastSeen < 65_000,
    roomCode: rec.hideFromSearch ? '' : rec.roomCode,
    isAdmin: rec.username === ADMIN_USERNAME,
  };
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, {recursive: true});
  }
}

function hashPasswordScrypt(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function loadAuthAccountsFromDisk(): void {
  try {
    if (!fs.existsSync(AUTH_FILE)) return;
    const raw = fs.readFileSync(AUTH_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (
          item &&
          typeof item.username === 'string' &&
          USERNAME_RE.test(item.username) &&
          typeof item.salt === 'string' &&
          typeof item.hash === 'string'
        ) {
          authAccounts.set(item.username, item as AuthAccountRecord);
        }
      }
    }
  } catch {
    // Ignore corrupt auth cache
  }
}

function saveAuthAccountsToDisk(): void {
  try {
    const list = Array.from(authAccounts.values()).slice(0, 5000);
    writeJsonAtomic(AUTH_FILE, list);
  } catch {
    // Ignore disk write issues on read-only environments
  }
}

function loadSessionsFromDisk(): void {
  try {
    if (!fs.existsSync(SESSIONS_FILE)) return;
    const raw = fs.readFileSync(SESSIONS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const now = Date.now();
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (
          item &&
          typeof item.token === 'string' &&
          typeof item.username === 'string' &&
          USERNAME_RE.test(item.username) &&
          Number(item.expiresAt) > now
        ) {
          sessions.set(item.token, {
            username: item.username,
            isAdmin: item.username === ADMIN_USERNAME || Boolean(item.isAdmin),
            expiresAt: Number(item.expiresAt),
          });
        }
      }
    }
  } catch {
    // Ignore corrupt session cache
  }
}

function saveSessionsToDisk(): void {
  try {
    const now = Date.now();
    const list: Array<{token: string; username: string; isAdmin: boolean; expiresAt: number}> = [];
    for (const [token, sess] of sessions.entries()) {
      if (sess.expiresAt > now) {
        list.push({token, username: sess.username, isAdmin: Boolean(sess.isAdmin), expiresAt: sess.expiresAt});
      }
    }
    writeJsonAtomic(SESSIONS_FILE, list.slice(-5000));
  } catch {
    // Ignore disk write issues on read-only environments
  }
}

function issueSessionToken(username: string, forceAdmin = false): string {
  const now = Date.now();
  for (const [tok, sess] of sessions.entries()) {
    if (sess.expiresAt <= now) sessions.delete(tok);
  }
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, {
    username,
    isAdmin: username === ADMIN_USERNAME || forceAdmin,
    expiresAt: now + TOKEN_TTL_MS,
  });
  saveSessionsToDisk();
  return token;
}

function extractBearerToken(req: Request): string {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string') return '';
  if (!authHeader.startsWith('Bearer ')) return '';
  return authHeader.slice(7).trim();
}

function getAuthenticatedSession(req: Request): SessionRecord | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  const sess = sessions.get(token);
  if (!sess) return null;
  if (sess.expiresAt <= Date.now()) {
    sessions.delete(token);
    return null;
  }
  return sess;
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const sess = getAuthenticatedSession(req);
  if (!sess || !sess.isAdmin) {
    res.status(401).json({error: 'Admin session required. Sign in as admin.'});
    return;
  }
  next();
}

function loadPlayersFromDisk(): void {
  try {
    if (!fs.existsSync(PLAYERS_FILE)) return;
    const raw = fs.readFileSync(PLAYERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && typeof item.username === 'string' && USERNAME_RE.test(item.username)) {
          const unlockedFighters = Array.isArray(item.unlockedFighters)
            ? sanitizeFightersList(item.unlockedFighters)
            : ['red'];
          const unlockedAvatars = sanitizeAvatarsList(item.unlockedAvatars, item.username === ADMIN_USERNAME);
          const wins = Math.max(0, Math.min(9_999_999, Math.floor(Number(item.wins) || 0)));
          const losses = Math.max(0, Math.min(9_999_999, Math.floor(Number(item.losses) || 0)));
          const matchesPlayed = Math.max(wins + losses, Math.min(9_999_999, Math.floor(Number(item.matchesPlayed) || 0)));
          const createdAt = Number(item.createdAt) || authAccounts.get(item.username)?.createdAt || Number(item.lastSeen) || Date.now();
          const rec: PlayerRecord = {
            username: item.username,
            playerName: typeof item.playerName === 'string' && item.playerName.trim() ? item.playerName.trim().slice(0, 24) : item.username,
            avatarFighter: sanitizeAvatarFighter(item.avatarFighter, unlockedFighters, unlockedAvatars, item.username === ADMIN_USERNAME),
            bio: sanitizeBio(item.bio),
            wins,
            losses,
            matchesPlayed,
            coins: typeof item.coins === 'number' && Number.isFinite(item.coins)
              ? Math.max(0, Math.min(99_999_999, Math.floor(item.coins)))
              : 30,
            bags: typeof item.bags === 'number' && Number.isFinite(item.bags)
              ? Math.max(0, Math.min(999_999, Math.floor(item.bags)))
              : 1,
            unlockedFighters,
            unlockedZones: sanitizeZonesList(item.unlockedZones),
            unlockedAvatars,
            upgrades: sanitizeUpgrades(item.upgrades),
            highestRankClaimed: Math.max(0, Math.min(25, Math.floor(Number(item.highestRankClaimed) || 0))),
            friends: sanitizeFriendsList(item.friends),
            pendingAdjustments: sanitizeAdjustments(item.pendingAdjustments),
            appliedAdjIds: sanitizeAdjIds(item.appliedAdjIds),
            fatmanFreeGranted: Boolean(item.fatmanFreeGranted),
            clownFreeGranted: Boolean(item.clownFreeGranted),
            proBags50Granted: Boolean(item.proBags50Granted),
            proCoins1000Granted: Boolean(item.proCoins1000Granted),
            roomCode: typeof item.roomCode === 'string' ? item.roomCode.slice(0, 10) : '',
            hideFromSearch: Boolean(item.hideFromSearch),
            createdAt,
            updatedAt: Number(item.updatedAt) || createdAt,
            lastSeen: Number(item.lastSeen) || 0,
            banned: Boolean(item.banned),
          };
          players.set(item.username, applySpecialAccountGrants(rec));
        }
      }
    }
  } catch {
    // Ignore corrupt disk cache
  }
}

function savePlayersToDisk(): void {
  try {
    const list = Array.from(players.values()).slice(0, 5000);
    writeJsonAtomic(PLAYERS_FILE, list);
  } catch {
    // Ignore disk write issues on read-only environments
  }
}

function loadGoogleLinksFromDisk(): void {
  try {
    if (!fs.existsSync(GOOGLE_LINKS_FILE)) return;
    const raw = fs.readFileSync(GOOGLE_LINKS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && typeof item.uid === 'string' && typeof item.username === 'string' && USERNAME_RE.test(item.username)) {
          googleLinks.set(item.uid, item.username);
        }
      }
    }
  } catch {
    // Ignore corrupt Google links cache
  }
}

function saveGoogleLinksToDisk(): void {
  try {
    const list = Array.from(googleLinks.entries()).map(([uid, username]) => ({uid, username})).slice(0, 5000);
    writeJsonAtomic(GOOGLE_LINKS_FILE, list);
  } catch {
    // Ignore disk write issues on read-only environments
  }
}

function isUsernameLinkedToGoogle(username: string): boolean {
  for (const linked of googleLinks.values()) {
    if (linked === username) return true;
  }
  return false;
}

function isUsernameTaken(username: string): boolean {
  return authAccounts.has(username) || isUsernameLinkedToGoogle(username);
}

function getAvailableUsernameSuggestions(rawBase: string): string[] {
  const base = sanitizeUsername(rawBase).slice(0, 18) || 'player';
  const suggestions: string[] = [];
  for (let i = 2; i < 100 && suggestions.length < 2; i++) {
    const candidate = `${base}_${i}`.slice(0, 24);
    if (USERNAME_RE.test(candidate) && candidate.length >= 3 && !isUsernameTaken(candidate) && !players.has(candidate)) {
      suggestions.push(candidate);
    }
  }
  for (let attempt = 0; attempt < 20 && suggestions.length < 3; attempt++) {
    const num = 100 + Math.floor(Math.random() * 899);
    const candidate = `${base.slice(0, 19)}_${num}`;
    if (USERNAME_RE.test(candidate) && !suggestions.includes(candidate) && !isUsernameTaken(candidate) && !players.has(candidate)) {
      suggestions.push(candidate);
    }
  }
  return suggestions;
}

function deriveGoogleUsername(email: string, displayName: string, uid: string, preferredRaw?: string): string {
  const preferred = sanitizeUsername(preferredRaw);
  if (USERNAME_RE.test(preferred) && preferred.length >= 3 && !players.has(preferred) && !isUsernameTaken(preferred)) {
    return preferred;
  }
  const emailLocal = email.includes('@') ? email.split('@')[0] : '';
  let base = sanitizeUsername(emailLocal || displayName || '');
  if (base.length < 3) {
    base = `player_${uid.slice(0, 5).toLowerCase()}`;
  }
  base = base.slice(0, 20);
  if (!players.has(base) && !isUsernameTaken(base)) {
    return base;
  }
  for (let i = 2; i < 500; i++) {
    const candidate = `${base.slice(0, 18)}_${i}`;
    if (!players.has(candidate) && !isUsernameTaken(candidate)) {
      return candidate;
    }
  }
  return `g_${uid.slice(0, 12).toLowerCase()}`;
}

loadAuthAccountsFromDisk();
loadPlayersFromDisk();
loadSessionsFromDisk();
loadGoogleLinksFromDisk();

async function startServer() {
  const app = express();
  app.use(express.json({limit: '64kb'}));

  app.get('/api/announcement', (_req, res) => {
    res.json(announcement);
  });

  app.get('/api/auth/status', (req, res) => {
    const sess = getAuthenticatedSession(req);
    let rec = sess ? players.get(sess.username) : null;
    if (sess) {
      const now = Date.now();
      if (!rec) {
        rec = createDefaultPlayerRecord(sess.username, sess.username, now);
        players.set(sess.username, rec);
      }
      rec.lastSeen = now;
      savePlayersToDisk();
    }
    res.json({
      authenticated: Boolean(sess),
      username: sess?.username || null,
      isAdmin: Boolean(sess?.isAdmin),
      profile: rec ? buildClientProfilePayload(rec) : null,
      adjustments: rec ? rec.pendingAdjustments : [],
    });
  });

  app.post('/api/auth/register', (req, res) => {
    const username = sanitizeUsername(req.body?.username);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const playerNameRaw = typeof req.body?.playerName === 'string' ? req.body.playerName.trim() : '';
    const playerName = (playerNameRaw || username).slice(0, 24);

    if (!USERNAME_RE.test(username) || username.length < 3) {
      res.status(400).json({error: 'Username must be 3-24 letters, numbers, _ or -'});
      return;
    }
    if (password.length < 3 || password.length > 64) {
      res.status(400).json({error: 'Password must be 3-64 characters'});
      return;
    }
    if (isUsernameTaken(username)) {
      res.status(409).json({
        error: isUsernameLinkedToGoogle(username)
          ? 'This username is linked to a Google account. Sign in with Google or choose another username.'
          : 'This username is already taken. Use Login if it is yours, or choose another username.',
        code: 'USERNAME_EXISTS',
        suggestions: getAvailableUsernameSuggestions(username),
      });
      return;
    }

    const now = Date.now();
    const salt = crypto.randomBytes(16).toString('hex');
    authAccounts.set(username, {
      username,
      salt,
      hash: hashPasswordScrypt(password, salt),
      createdAt: now,
    });
    saveAuthAccountsToDisk();

    let rec = players.get(username);
    if (!rec) {
      rec = createDefaultPlayerRecord(username, playerName, now);
    } else {
      rec.playerName = playerName || rec.playerName;
      rec.lastSeen = now;
      applySpecialAccountGrants(rec);
    }
    players.set(username, rec);
    savePlayersToDisk();

    const token = issueSessionToken(username);
    res.json({
      ok: true,
      username,
      isAdmin: username === ADMIN_USERNAME,
      token,
      profile: buildClientProfilePayload(rec),
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const username = sanitizeUsername(req.body?.username);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!USERNAME_RE.test(username) || password.length < 3) {
      res.status(400).json({error: 'Enter valid username and password'});
      return;
    }

    const account = authAccounts.get(username);
    if (!account) {
      res.status(404).json({error: 'Account not registered on server'});
      return;
    }
    const candidate = hashPasswordScrypt(password, account.salt);
    if (!safeEqualHex(candidate, account.hash)) {
      res.status(401).json({error: 'Invalid login or password'});
      return;
    }

    let rec = players.get(username);
    if (rec?.banned) {
      res.status(403).json({error: 'Account banned by admin'});
      return;
    }
    if (!rec) {
      rec = createDefaultPlayerRecord(username, username, account.createdAt || Date.now());
    } else {
      applySpecialAccountGrants(rec);
    }
    rec.lastSeen = Date.now();
    players.set(username, rec);
    savePlayersToDisk();

    const token = issueSessionToken(username);
    res.json({
      ok: true,
      username,
      isAdmin: username === ADMIN_USERNAME,
      token,
      profile: buildClientProfilePayload(rec),
    });
  });

  app.get('/api/auth/firebase-config', (_req, res) => {
    if (!publicFirebaseConfig) {
      res.status(404).json({error: 'Firebase not configured'});
      return;
    }
    res.json(publicFirebaseConfig);
  });

  app.post('/api/auth/google', async (req, res) => {
    if (!firebaseAdminApp) {
      res.status(503).json({error: 'Google login is not configured on the server.'});
      return;
    }
    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    if (!idToken) {
      res.status(400).json({error: 'Missing Google ID token'});
      return;
    }

    try {
      const adminAuth = getFirebaseAdminAuth(firebaseAdminApp);
      let decoded: {uid: string; email?: string; email_verified?: boolean; name?: string} | null = null;
      try {
        decoded = await adminAuth.verifyIdToken(idToken);
      } catch (firstErr) {
        const firstCode = typeof (firstErr as {code?: unknown})?.code === 'string' ? (firstErr as {code: string}).code : '';
        const firstMsg = firstErr instanceof Error ? firstErr.message : '';
        const transientCertErr =
          !firstCode.startsWith('auth/') ||
          firstMsg.includes('fetch') ||
          firstMsg.includes('ECONN') ||
          firstMsg.includes('ETIMEDOUT') ||
          firstMsg.includes('certificate');
        if (!transientCertErr) {
          throw firstErr;
        }
        await new Promise(resolve => setTimeout(resolve, 350));
        try {
          decoded = await adminAuth.verifyIdToken(idToken);
        } catch (secondErr) {
          // Verified server-side fallback via Firebase Auth Identity Toolkit REST API
          // when certificate metadata fetch is temporarily blocked or unavailable
          if (!publicFirebaseConfig?.apiKey) throw secondErr;
          const lookupRes = await fetch(
            `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(publicFirebaseConfig.apiKey)}`,
            {
              method: 'POST',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({idToken}),
            },
          );
          if (!lookupRes.ok) throw secondErr;
          const lookupData = (await lookupRes.json()) as {
            users?: Array<{localId?: string; email?: string; emailVerified?: boolean; displayName?: string; disabled?: boolean}>;
          };
          const userObj = lookupData?.users?.[0];
          if (!userObj || !userObj.localId || userObj.disabled) {
            throw secondErr;
          }
          decoded = {
            uid: userObj.localId,
            email: userObj.email,
            email_verified: Boolean(userObj.emailVerified),
            name: userObj.displayName,
          };
        }
      }

      const uid = decoded.uid;
      const email = typeof decoded.email === 'string' ? decoded.email : '';
      const emailVerified = Boolean(decoded.email_verified);
      const tokenName = typeof decoded.name === 'string' ? decoded.name.trim() : '';
      const bodyName = typeof req.body?.playerName === 'string' ? req.body.playerName.trim() : '';
      const googleName = typeof req.body?.googleName === 'string' ? req.body.googleName.trim() : '';
      const preferredUsername = typeof req.body?.preferredUsername === 'string' ? req.body.preferredUsername : '';

      let username = googleLinks.get(uid) || '';
      if (!username || !USERNAME_RE.test(username)) {
        username = deriveGoogleUsername(email, tokenName || bodyName || googleName, uid, preferredUsername);
        googleLinks.set(uid, username);
        saveGoogleLinksToDisk();
      }

      const now = Date.now();
      let rec = players.get(username);
      if (rec?.banned) {
        res.status(403).json({error: 'Account banned by admin'});
        return;
      }

      const displayPlayerName = (bodyName || googleName || tokenName || username).slice(0, 24);
      if (!rec) {
        rec = createDefaultPlayerRecord(username, displayPlayerName, now);
      } else {
        if (bodyName && bodyName !== rec.playerName) {
          rec.playerName = bodyName.slice(0, 24);
        }
        applySpecialAccountGrants(rec);
      }
      rec.lastSeen = now;
      players.set(username, rec);
      savePlayersToDisk();

      const isAdminUser = username === ADMIN_USERNAME || isVerifiedAdminEmail(email, emailVerified);
      const token = issueSessionToken(username, isAdminUser);
      res.json({
        ok: true,
        uid,
        username,
        email,
        isAdmin: isAdminUser,
        token,
        profile: buildClientProfilePayload(rec),
      });
    } catch (err) {
      const code = typeof (err as {code?: unknown})?.code === 'string' ? (err as {code: string}).code : '';
      const rawMsg = err instanceof Error ? err.message : String(err);
      console.error('Google auth verification failed:', code || rawMsg);
      if (code === 'auth/id-token-expired') {
        res.status(401).json({error: 'Google session expired. Please sign in with Google again.', code});
        return;
      }
      if (code === 'auth/id-token-revoked') {
        res.status(401).json({error: 'Google session was revoked. Please sign in with Google again.', code});
        return;
      }
      res.status(401).json({
        error: 'Could not verify Google sign-in token. Please try again.',
        code: code || undefined,
      });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      sessions.delete(token);
      saveSessionsToDisk();
    }
    res.json({ok: true});
  });

  app.delete('/api/auth/me', (req, res) => {
    const sess = getAuthenticatedSession(req);
    if (!sess) {
      res.status(401).json({error: 'Sign in required to delete your account.'});
      return;
    }
    const username = sess.username;
    if (username === ADMIN_USERNAME) {
      res.status(400).json({error: 'Admin account cannot be deleted from here.'});
      return;
    }
    players.delete(username);
    authAccounts.delete(username);
    pendingInvites.delete(username);
    let removedGoogleLink = false;
    for (const [uid, linkedUser] of googleLinks.entries()) {
      if (linkedUser === username) {
        googleLinks.delete(uid);
        removedGoogleLink = true;
      }
    }
    for (const [tok, s] of sessions.entries()) {
      if (s.username === username) sessions.delete(tok);
    }
    savePlayersToDisk();
    saveAuthAccountsToDisk();
    saveSessionsToDisk();
    if (removedGoogleLink) saveGoogleLinksToDisk();
    res.json({ok: true, deletedUsername: username});
  });

  app.get('/api/admin/players', requireAdmin, (_req, res) => {
    const now = Date.now();
    const activeSessionCounts = new Map<string, number>();
    const googleAdminUsers = new Set<string>();
    for (const [tok, sess] of sessions.entries()) {
      if (sess.expiresAt <= now) {
        sessions.delete(tok);
        continue;
      }
      activeSessionCounts.set(sess.username, (activeSessionCounts.get(sess.username) || 0) + 1);
      if (sess.isAdmin) googleAdminUsers.add(sess.username);
    }

    const googleUserSet = new Set<string>(googleLinks.values());
    const allUsernames = new Set<string>();
    for (const u of players.keys()) allUsernames.add(u);
    for (const u of authAccounts.keys()) allUsernames.add(u);
    for (const u of googleLinks.values()) allUsernames.add(u);
    for (const u of activeSessionCounts.keys()) allUsernames.add(u);

    const list = Array.from(allUsernames)
      .map(uname => {
        const existing = players.get(uname);
        const authAcc = authAccounts.get(uname);
        const rec = existing || createDefaultPlayerRecord(uname, uname, authAcc?.createdAt || now);
        const {pendingAdjustments, appliedAdjIds: _aa, ...publicFields} = rec;
        const activeSessions = activeSessionCounts.get(uname) || 0;
        const online = now - rec.lastSeen < 65_000;
        const loggedIn = activeSessions > 0 || online;
        const isGoogle = googleUserSet.has(uname);
        const isPassword = Boolean(authAcc);
        const authType = isGoogle ? 'google' : (isPassword ? 'password' : 'synced');
        return {
          ...publicFields,
          pendingCount: pendingAdjustments.length,
          activeSessions,
          online,
          loggedIn,
          authType,
          source: 'server',
          isAdmin: uname === ADMIN_USERNAME || googleAdminUsers.has(uname),
        };
      })
      .sort((a, b) => {
        if (a.isAdmin !== b.isAdmin) return a.isAdmin ? -1 : 1;
        if (a.online !== b.online) return a.online ? -1 : 1;
        if (a.loggedIn !== b.loggedIn) return a.loggedIn ? -1 : 1;
        if (a.lastSeen !== b.lastSeen) return b.lastSeen - a.lastSeen;
        return b.wins - a.wins;
      });

    const onlineCount = list.filter(p => p.online).length;
    const loggedInCount = list.filter(p => p.loggedIn).length;
    res.json({players: list, totalCount: list.length, onlineCount, loggedInCount});
  });

  app.post('/api/admin/players/update', requireAdmin, (req, res) => {
    const username = sanitizeUsername(req.body?.username);
    if (!USERNAME_RE.test(username)) {
      res.status(400).json({error: 'Invalid username'});
      return;
    }
    const prev = players.get(username) || createDefaultPlayerRecord(username, username);
    const nextName =
      typeof req.body?.playerName === 'string' && req.body.playerName.trim()
        ? req.body.playerName.trim().slice(0, 24)
        : prev.playerName;
    const nextWins =
      req.body?.wins !== undefined
        ? Math.max(0, Math.min(9_999_999, Math.floor(Number(req.body.wins) || 0)))
        : prev.wins;
    const nextBanned =
      username === ADMIN_USERNAME
        ? false
        : typeof req.body?.banned === 'boolean'
          ? req.body.banned
          : Boolean(prev.banned);
    const nextRoomCode =
      typeof req.body?.roomCode === 'string'
        ? req.body.roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
        : prev.roomCode;

    const updated: PlayerRecord = {
      ...prev,
      username,
      playerName: nextName,
      wins: nextWins,
      matchesPlayed: Math.max(prev.matchesPlayed, nextWins + prev.losses),
      roomCode: nextRoomCode,
      updatedAt: Date.now(),
      banned: nextBanned,
    };
    players.set(username, updated);
    savePlayersToDisk();
    const {pendingAdjustments: _pa, appliedAdjIds: _aa, ...safePlayer} = updated;
    res.json({ok: true, player: safePlayer});
  });

  app.post('/api/admin/players/inventory', requireAdmin, (req, res) => {
    const username = sanitizeUsername(req.body?.username);
    if (!USERNAME_RE.test(username)) {
      res.status(400).json({error: 'Invalid username'});
      return;
    }
    const action = typeof req.body?.action === 'string' ? req.body.action.trim() : '';
    if (!VALID_ADJUSTMENT_TYPES.has(action)) {
      res.status(400).json({error: 'Invalid inventory action'});
      return;
    }
    const prev = players.get(username);
    if (!prev) {
      res.status(404).json({error: 'Player not found'});
      return;
    }

    const updated: PlayerRecord = {
      ...prev,
      unlockedFighters: [...prev.unlockedFighters],
      unlockedZones: [...prev.unlockedZones],
      upgrades: {...prev.upgrades},
      friends: prev.friends.map(f => ({...f})),
      pendingAdjustments: [...prev.pendingAdjustments],
      appliedAdjIds: [...prev.appliedAdjIds],
      updatedAt: Date.now(),
    };
    const adjId = crypto.randomUUID();

    if (action === 'give_coins' || action === 'take_coins') {
      const amount = Math.floor(Number(req.body?.amount));
      if (!Number.isFinite(amount) || amount < 1 || amount > 10_000_000) {
        res.status(400).json({error: 'Enter a valid coin amount (1 - 10,000,000)'});
        return;
      }
      updated.coins =
        action === 'give_coins'
          ? Math.min(99_999_999, updated.coins + amount)
          : Math.max(0, updated.coins - amount);
      updated.pendingAdjustments.push({
        id: adjId,
        type: action,
        amount,
        createdAt: Date.now(),
      });
    } else {
      const fighterId = typeof req.body?.fighterId === 'string' ? req.body.fighterId.trim().toLowerCase() : '';
      if (!VALID_FIGHTER_SET.has(fighterId)) {
        res.status(400).json({error: 'Invalid fighter selected'});
        return;
      }
      if (action === 'give_fighter') {
        if (!updated.unlockedFighters.includes(fighterId)) {
          updated.unlockedFighters.push(fighterId);
        }
      } else {
        updated.unlockedFighters = updated.unlockedFighters.filter(id => id !== fighterId);
        updated.avatarFighter = sanitizeAvatarFighter(updated.avatarFighter, updated.unlockedFighters, updated.unlockedAvatars, updated.username === ADMIN_USERNAME);
      }
      updated.pendingAdjustments.push({
        id: adjId,
        type: action as 'give_fighter' | 'take_fighter',
        fighterId,
        createdAt: Date.now(),
      });
    }

    if (updated.pendingAdjustments.length > 50) {
      updated.pendingAdjustments = updated.pendingAdjustments.slice(-50);
    }

    players.set(username, updated);
    savePlayersToDisk();
    const {pendingAdjustments, appliedAdjIds: _aa, ...rest} = updated;
    res.json({
      ok: true,
      adjustmentId: adjId,
      player: {
        ...rest,
        pendingCount: pendingAdjustments.length,
        online: Date.now() - updated.lastSeen < 65_000,
        isAdmin: updated.username === ADMIN_USERNAME,
      },
    });
  });

  app.delete('/api/admin/players/:username', requireAdmin, (req, res) => {
    const username = sanitizeUsername(req.params.username);
    if (!USERNAME_RE.test(username)) {
      res.status(400).json({error: 'Invalid username'});
      return;
    }
    if (username === ADMIN_USERNAME) {
      res.status(400).json({error: 'Cannot remove admin account'});
      return;
    }
    players.delete(username);
    authAccounts.delete(username);
    pendingInvites.delete(username);
    let removedGoogleLink = false;
    for (const [uid, linkedUser] of googleLinks.entries()) {
      if (linkedUser === username) {
        googleLinks.delete(uid);
        removedGoogleLink = true;
      }
    }
    savePlayersToDisk();
    saveAuthAccountsToDisk();
    if (removedGoogleLink) saveGoogleLinksToDisk();
    res.json({ok: true});
  });

  app.post('/api/admin/announcement', requireAdmin, (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 180) : '';
    announcement = {
      text,
      from: ADMIN_USERNAME,
      updatedAt: text ? Date.now() : 0,
    };
    res.json({ok: true, announcement});
  });

  app.post('/api/players/sync', (req, res) => {
    const username = sanitizeUsername(req.body?.username);
    if (!USERNAME_RE.test(username)) {
      res.status(400).json({error: 'Invalid username'});
      return;
    }

    const prev = players.get(username);
    if (prev?.banned) {
      res.status(403).json({error: 'Account banned by admin'});
      return;
    }

    const sess = getAuthenticatedSession(req);
    const isRegistered = authAccounts.has(username);
    const isAuthorizedOwner = Boolean(sess && (sess.username === username || sess.isAdmin));

    if (username === ADMIN_USERNAME && (!sess || !sess.isAdmin)) {
      if (prev) {
        res.json({ok: true, protected: true, adjustments: []});
        return;
      }
    }

    if (isRegistered && prev && !isAuthorizedOwner) {
      res.json({
        ok: true,
        protected: true,
        adjustments: [],
      });
      return;
    }

    const now = Date.now();
    const base = prev || createDefaultPlayerRecord(username, username, now);
    const ackIds = Array.isArray(req.body?.ackAdjustmentIds)
      ? new Set(
          req.body.ackAdjustmentIds
            .filter((id: unknown): id is string => typeof id === 'string')
            .slice(0, 60),
        )
      : null;

    let remainingAdjustments = [...base.pendingAdjustments];
    if (ackIds && ackIds.size > 0) {
      remainingAdjustments = remainingAdjustments.filter(adj => !ackIds.has(adj.id));
    }

    const profileObj =
      req.body?.profile && typeof req.body.profile === 'object'
        ? (req.body.profile as Record<string, unknown>)
        : null;

    const playerNameRaw =
      typeof profileObj?.playerName === 'string'
        ? profileObj.playerName.trim()
        : typeof req.body?.playerName === 'string'
          ? req.body.playerName.trim()
          : '';
    const nextPlayerName = (playerNameRaw || base.playerName || username).slice(0, 24);

    const winsRaw = profileObj?.wins ?? req.body?.wins;
    const wins = Math.max(0, Math.min(9_999_999, Math.floor(Number(winsRaw) || 0)));
    const lossesRaw = profileObj?.losses ?? req.body?.losses;
    const losses = Math.max(0, Math.min(9_999_999, Math.floor(Number(lossesRaw) || 0)));
    const matchesRaw = profileObj?.matchesPlayed ?? req.body?.matchesPlayed;
    const matchesPlayed = Math.max(0, Math.min(9_999_999, Math.floor(Number(matchesRaw) || 0)));

    const roomCode = typeof req.body?.roomCode === 'string'
      ? req.body.roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
      : base.roomCode;
    const touchLastSeen = req.body?.touchLastSeen !== false;

    const canAcceptClientInventory = remainingAdjustments.length === 0;
    const rawCoins = profileObj?.coins ?? req.body?.coins;
    const ungrantedClientCoinsOffset =
      username === 'pro' && base.proCoins1000Granted && profileObj && !profileObj.proCoins1000Granted ? 1000 : 0;
    const nextCoins =
      canAcceptClientInventory && typeof rawCoins === 'number' && Number.isFinite(rawCoins)
        ? Math.max(0, Math.min(99_999_999, Math.floor(rawCoins) + ungrantedClientCoinsOffset))
        : base.coins;

    const rawBags = profileObj?.bags ?? req.body?.bags;
    const nextBags =
      canAcceptClientInventory && typeof rawBags === 'number' && Number.isFinite(rawBags)
        ? Math.max(0, Math.min(999_999, Math.floor(rawBags)))
        : base.bags;

    const rawFighters = profileObj?.unlockedFighters ?? req.body?.unlockedFighters;
    const nextUnlockedFighters =
      canAcceptClientInventory && Array.isArray(rawFighters)
        ? sanitizeFightersList(rawFighters)
        : base.unlockedFighters;

    const nextUnlockedZones =
      profileObj && Array.isArray(profileObj.unlockedZones)
        ? sanitizeZonesList(profileObj.unlockedZones)
        : base.unlockedZones;

    const nextUpgrades =
      profileObj && profileObj.upgrades && typeof profileObj.upgrades === 'object'
        ? sanitizeUpgrades(profileObj.upgrades)
        : base.upgrades;

    const nextBio =
      profileObj && typeof profileObj.bio === 'string'
        ? sanitizeBio(profileObj.bio)
        : typeof req.body?.bio === 'string'
          ? sanitizeBio(req.body.bio)
          : base.bio;

    const isAdminAccount = username === ADMIN_USERNAME || Boolean(sess && sess.isAdmin && sess.username === username);
    const nextUnlockedAvatars = sanitizeAvatarsList(
      [
        ...(Array.isArray(base.unlockedAvatars) ? base.unlockedAvatars : []),
        ...(profileObj && Array.isArray(profileObj.unlockedAvatars) ? profileObj.unlockedAvatars : []),
        ...(Array.isArray(req.body?.unlockedAvatars) ? req.body.unlockedAvatars : []),
      ],
      isAdminAccount,
    );

    const rawAvatar = profileObj?.avatarFighter ?? req.body?.avatarFighter ?? base.avatarFighter;
    const nextAvatar = sanitizeAvatarFighter(rawAvatar, nextUnlockedFighters, nextUnlockedAvatars, isAdminAccount);

    const nextHighestRank = profileObj && profileObj.highestRankClaimed !== undefined
      ? Math.max(base.highestRankClaimed, Math.min(25, Math.floor(Number(profileObj.highestRankClaimed) || 0)))
      : base.highestRankClaimed;

    const nextFriends =
      profileObj && Array.isArray(profileObj.friends)
        ? sanitizeFriendsList(profileObj.friends)
        : base.friends;

    const nextAppliedAdjIds =
      profileObj && Array.isArray(profileObj.appliedAdjIds)
        ? sanitizeAdjIds([...base.appliedAdjIds, ...profileObj.appliedAdjIds])
        : base.appliedAdjIds;

    const updatedRecord: PlayerRecord = applySpecialAccountGrants({
      ...base,
      username,
      playerName: nextPlayerName,
      avatarFighter: nextAvatar,
      bio: nextBio,
      wins: Math.max(wins, base.wins),
      losses: Math.max(losses, base.losses),
      matchesPlayed: Math.max(matchesPlayed, base.matchesPlayed, wins + losses, base.wins + base.losses),
      coins: nextCoins,
      bags: nextBags,
      unlockedFighters: nextUnlockedFighters,
      unlockedZones: nextUnlockedZones,
      unlockedAvatars: nextUnlockedAvatars,
      upgrades: nextUpgrades,
      highestRankClaimed: nextHighestRank,
      friends: nextFriends,
      pendingAdjustments: remainingAdjustments,
      appliedAdjIds: nextAppliedAdjIds,
      fatmanFreeGranted: Boolean(base.fatmanFreeGranted || profileObj?.fatmanFreeGranted),
      clownFreeGranted: Boolean(base.clownFreeGranted || profileObj?.clownFreeGranted),
      proBags50Granted: Boolean(base.proBags50Granted || profileObj?.proBags50Granted),
      proCoins1000Granted: Boolean(base.proCoins1000Granted || profileObj?.proCoins1000Granted),
      roomCode,
      hideFromSearch:
        typeof profileObj?.hideFromSearch === 'boolean'
          ? profileObj.hideFromSearch
          : Boolean(base.hideFromSearch),
      updatedAt: now,
      lastSeen: touchLastSeen ? now : base.lastSeen,
      banned: Boolean(base.banned),
    });

    players.set(username, updatedRecord);
    savePlayersToDisk();
    res.json({
      ok: true,
      adjustments: remainingAdjustments,
      profile: isAuthorizedOwner ? buildClientProfilePayload(updatedRecord) : undefined,
    });
  });

  app.get('/api/players/profile/:username', (req, res) => {
    const username = sanitizeUsername(req.params.username);
    if (!USERNAME_RE.test(username)) {
      res.status(400).json({error: 'Invalid username'});
      return;
    }
    let rec = players.get(username);
    if (!rec) {
      const authAcc = authAccounts.get(username);
      const isGoogleUser = Array.from(googleLinks.values()).includes(username);
      if (authAcc || isGoogleUser) {
        rec = createDefaultPlayerRecord(username, username, authAcc?.createdAt || Date.now());
      }
    }
    if (!rec || rec.banned) {
      res.status(404).json({error: 'Player profile not found'});
      return;
    }
    res.json({
      ok: true,
      profile: buildPublicProfilePayload(rec),
    });
  });

  app.get('/api/players/search', (req, res) => {
    const rawQ = String(req.query.q ?? '')
      .trim()
      .toLowerCase()
      .replace(/^@+/, '')
      .slice(0, 48);
    const cleanQ = sanitizeUsername(rawQ);
    const exclude = sanitizeUsername(req.query.exclude);
    if (rawQ.length < 1 && cleanQ.length < 1) {
      res.json({players: []});
      return;
    }

    const now = Date.now();
    const knownUsernames = new Set<string>();
    for (const u of players.keys()) knownUsernames.add(u);
    for (const u of authAccounts.keys()) knownUsernames.add(u);
    for (const u of googleLinks.values()) knownUsernames.add(u);

    const matches: Array<
      ReturnType<typeof buildPublicProfilePayload> & {
        rank: number;
      }
    > = [];

    for (const uname of knownUsernames) {
      if (exclude && uname === exclude) continue;
      const existing = players.get(uname);
      if (existing?.banned || existing?.hideFromSearch) continue;
      const authAcc = authAccounts.get(uname);
      const rec = existing || createDefaultPlayerRecord(uname, uname, authAcc?.createdAt || now);
      const nameLower = String(rec.playerName || uname).toLowerCase();
      const nameCompact = nameLower.replace(/[^a-z0-9_-]/g, '');

      const exactUser = Boolean(cleanQ && rec.username === cleanQ);
      const exactName = Boolean(rawQ && nameLower === rawQ);
      const userPrefix = Boolean(cleanQ && rec.username.startsWith(cleanQ));
      const namePrefix = Boolean(rawQ && nameLower.startsWith(rawQ));
      const userContains = Boolean((cleanQ && rec.username.includes(cleanQ)) || (rawQ && rec.username.includes(rawQ)));
      const nameContains = Boolean(
        (rawQ && nameLower.includes(rawQ)) || (cleanQ.length >= 2 && nameCompact.includes(cleanQ)),
      );

      if (!exactUser && !exactName && !userContains && !nameContains) continue;

      let rank = 5;
      if (exactUser) rank = 0;
      else if (exactName) rank = 1;
      else if (userPrefix) rank = 2;
      else if (namePrefix) rank = 3;
      else if (userContains) rank = 4;

      matches.push({
        ...buildPublicProfilePayload(rec, now),
        rank,
      });
    }

    matches.sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.online !== b.online) return a.online ? -1 : 1;
      return b.wins - a.wins;
    });

    res.json({
      players: matches.slice(0, 20).map(({rank: _rank, ...rest}) => rest),
    });
  });

  app.post('/api/players/invite', (req, res) => {
    const toUser = sanitizeUsername(req.body?.toUser);
    const fromUser = sanitizeUsername(req.body?.fromUser) || 'player';
    const fromName = typeof req.body?.fromName === 'string' ? req.body.fromName.trim().slice(0, 24) : fromUser;
    const roomCode = typeof req.body?.roomCode === 'string'
      ? req.body.roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
      : '';

    const senderRec = players.get(fromUser);
    if (senderRec?.banned) {
      res.status(403).json({error: 'Account banned by admin'});
      return;
    }

    if (!USERNAME_RE.test(toUser) || roomCode.length < 4) {
      res.status(400).json({error: 'Invalid invite payload'});
      return;
    }

    const list = pendingInvites.get(toUser) || [];
    const cutoff = Date.now() - 5 * 60_000;
    const fresh = list.filter(i => i.createdAt > cutoff).slice(-5);
    fresh.push({fromUser, fromName, roomCode, createdAt: Date.now()});
    pendingInvites.set(toUser, fresh);
    res.json({ok: true});
  });

  app.get('/api/players/invites', (req, res) => {
    const username = sanitizeUsername(req.query.username);
    if (!USERNAME_RE.test(username)) {
      res.json({invites: [], announcement, adjustments: []});
      return;
    }
    const cutoff = Date.now() - 5 * 60_000;
    const list = (pendingInvites.get(username) || []).filter(i => i.createdAt > cutoff);
    pendingInvites.delete(username);
    const rec = players.get(username);
    const sess = getAuthenticatedSession(req);
    const adjustments =
      username === ADMIN_USERNAME
        ? sess && sess.isAdmin
          ? rec?.pendingAdjustments || []
          : []
        : rec?.pendingAdjustments || [];
    res.json({invites: list, announcement, adjustments});
  });

  interface MatchQueueEntry {
    ticketId: string;
    username: string;
    playerName: string;
    fighter: string;
    upgrade: number;
    wins: number;
    zone: string;
    createdAt: number;
    lastHeartbeat: number;
  }

  interface MatchAssignment {
    ticketId: string;
    role: 'host' | 'guest';
    roomCode: string;
    zone: string;
    opponent: {
      username: string;
      playerName: string;
      fighter: string;
      upgrade: number;
      wins: number;
    };
    matchedAt: number;
  }

  interface RoomRelayEvent {
    seq: number;
    from: string;
    data: Record<string, unknown>;
    ts: number;
  }

  interface RoomRelayChannel {
    seq: number;
    events: RoomRelayEvent[];
    updatedAt: number;
  }

  const TICKET_RE = /^[a-zA-Z0-9_-]{8,64}$/;
  const ROOM_CODE_RE = /^[A-Z0-9]{4,8}$/;
  const matchmakingQueue: MatchQueueEntry[] = [];
  const matchmakingAssignments = new Map<string, MatchAssignment>();
  const roomRelays = new Map<string, RoomRelayChannel>();

  function generateServerRoomCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let attempt = 0; attempt < 12; attempt++) {
      let code = '';
      for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
      if (!roomRelays.has(code)) return code;
    }
    return `R${Date.now().toString(36).slice(-5).toUpperCase()}`;
  }

  function pruneMatchmakingState(now = Date.now()): void {
    for (let i = matchmakingQueue.length - 1; i >= 0; i--) {
      if (now - matchmakingQueue[i].lastHeartbeat > 18_000) {
        matchmakingQueue.splice(i, 1);
      }
    }
    for (const [ticketId, assign] of matchmakingAssignments.entries()) {
      if (now - assign.matchedAt > 120_000) {
        matchmakingAssignments.delete(ticketId);
      }
    }
    for (const [code, ch] of roomRelays.entries()) {
      if (now - ch.updatedAt > 10 * 60_000) {
        roomRelays.delete(code);
      }
    }
  }

  function sanitizeDisplayName(raw: unknown, fallback: string): string {
    if (typeof raw !== 'string') return fallback;
    const clean = raw.replace(/[\r\n\t<>]+/g, ' ').trim().slice(0, 24);
    return clean || fallback;
  }

  app.get('/api/ping', (_req, res) => {
    res.json({ok: true, serverTime: Date.now()});
  });

  app.post('/api/matchmaking/join', (req, res) => {
    try {
      const now = Date.now();
      pruneMatchmakingState(now);
      const body = req.body && typeof req.body === 'object' ? req.body : {};

      const ticketId = typeof body.ticketId === 'string' ? body.ticketId.trim() : '';
      if (!TICKET_RE.test(ticketId)) {
        res.status(400).json({error: 'Invalid matchmaking ticket'});
        return;
      }

      const existingAssign = matchmakingAssignments.get(ticketId);
      if (existingAssign) {
        res.json({status: 'matched', ...existingAssign});
        return;
      }

      const cleanUser = sanitizeUsername(body.username);
      const username = USERNAME_RE.test(cleanUser) ? cleanUser : '';
      const fallbackName = username || `Player_${ticketId.slice(-4).toUpperCase()}`;
      const playerName = sanitizeDisplayName(body.playerName, fallbackName);
      const rawFighter = typeof body.fighter === 'string' ? body.fighter.trim().toLowerCase() : 'red';
      const fighter = VALID_FIGHTER_SET.has(rawFighter) ? rawFighter : 'red';
      const rawZone = typeof body.zone === 'string' ? body.zone.trim().toLowerCase() : 'zone1';
      const zone = VALID_ZONE_SET.has(rawZone) ? rawZone : 'zone1';
      const upgrade = Math.max(0, Math.min(10, Math.floor(Number(body.upgrade) || 0)));
      const wins = Math.max(0, Math.min(9_999_999, Math.floor(Number(body.wins) || 0)));

      // Refresh if already queued
      const existingIdx = matchmakingQueue.findIndex(e => e.ticketId === ticketId);
      if (existingIdx >= 0) {
        const e = matchmakingQueue[existingIdx];
        e.username = username;
        e.playerName = playerName;
        e.fighter = fighter;
        e.upgrade = upgrade;
        e.wins = wins;
        e.zone = zone;
        e.lastHeartbeat = now;
        res.json({status: 'waiting', queueCount: matchmakingQueue.length});
        return;
      }

      // Match oldest waiting opponent with a distinct ticketId (prevents same-tab self-match while allowing multi-device/tab tests)
      const oppIdx = matchmakingQueue.findIndex(e => e.ticketId !== ticketId);
      if (oppIdx >= 0) {
        const opp = matchmakingQueue.splice(oppIdx, 1)[0];
        const roomCode = generateServerRoomCode();
        const chosenZone = opp.zone || zone || 'zone1';

        const oppAssign: MatchAssignment = {
          ticketId: opp.ticketId,
          role: 'host',
          roomCode,
          zone: chosenZone,
          opponent: {username, playerName, fighter, upgrade, wins},
          matchedAt: now,
        };
        const meAssign: MatchAssignment = {
          ticketId,
          role: 'guest',
          roomCode,
          zone: chosenZone,
          opponent: {
            username: opp.username,
            playerName: opp.playerName,
            fighter: opp.fighter,
            upgrade: opp.upgrade,
            wins: opp.wins,
          },
          matchedAt: now,
        };

        matchmakingAssignments.set(opp.ticketId, oppAssign);
        matchmakingAssignments.set(ticketId, meAssign);
        roomRelays.set(roomCode, {seq: 0, events: [], updatedAt: now});

        res.json({status: 'matched', ...meAssign});
        return;
      }

      matchmakingQueue.push({
        ticketId,
        username,
        playerName,
        fighter,
        upgrade,
        wins,
        zone,
        createdAt: now,
        lastHeartbeat: now,
      });
      res.json({status: 'waiting', queueCount: matchmakingQueue.length});
    } catch (err) {
      console.error('[matchmaking/join] error:', err);
      res.status(500).json({error: 'Matchmaking server error'});
    }
  });

  app.get('/api/matchmaking/status', (req, res) => {
    const now = Date.now();
    pruneMatchmakingState(now);
    const ticketId = typeof req.query.ticketId === 'string' ? req.query.ticketId.trim() : '';
    if (!TICKET_RE.test(ticketId)) {
      res.status(400).json({error: 'Invalid matchmaking ticket'});
      return;
    }

    const assign = matchmakingAssignments.get(ticketId);
    if (assign) {
      res.json({status: 'matched', ...assign});
      return;
    }

    const queued = matchmakingQueue.find(e => e.ticketId === ticketId);
    if (queued) {
      queued.lastHeartbeat = now;
      res.json({status: 'waiting', queueCount: matchmakingQueue.length});
      return;
    }

    res.json({status: 'idle', queueCount: matchmakingQueue.length});
  });

  app.post('/api/matchmaking/cancel', (req, res) => {
    const ticketId = typeof req.body?.ticketId === 'string' ? req.body.ticketId.trim() : '';
    if (TICKET_RE.test(ticketId)) {
      const idx = matchmakingQueue.findIndex(e => e.ticketId === ticketId);
      if (idx >= 0) matchmakingQueue.splice(idx, 1);
      matchmakingAssignments.delete(ticketId);
    }
    res.json({ok: true});
  });

  app.post('/api/rooms/:code/send', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!ROOM_CODE_RE.test(code)) {
      res.status(400).json({error: 'Invalid room code'});
      return;
    }
    const from = typeof req.body?.from === 'string' ? req.body.from.trim().slice(0, 64) : '';
    const data = req.body?.data;
    if (!from || !data || typeof data !== 'object') {
      res.status(400).json({error: 'Invalid room event'});
      return;
    }
    const serialized = JSON.stringify(data);
    if (serialized.length > 8192) {
      res.status(413).json({error: 'Payload too large'});
      return;
    }
    const now = Date.now();
    let ch = roomRelays.get(code);
    if (!ch) {
      ch = {seq: 0, events: [], updatedAt: now};
      roomRelays.set(code, ch);
    }
    ch.seq += 1;
    ch.updatedAt = now;
    ch.events.push({seq: ch.seq, from, data: data as Record<string, unknown>, ts: now});
    if (ch.events.length > 140) {
      ch.events.splice(0, ch.events.length - 140);
    }
    res.json({ok: true, seq: ch.seq});
  });

  app.get('/api/rooms/:code/poll', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!ROOM_CODE_RE.test(code)) {
      res.status(400).json({error: 'Invalid room code'});
      return;
    }
    const from = typeof req.query.from === 'string' ? req.query.from.trim().slice(0, 64) : '';
    const since = Math.max(0, Math.floor(Number(req.query.since) || 0));
    const ch = roomRelays.get(code);
    if (!ch) {
      res.json({seq: since, events: [], serverTime: Date.now()});
      return;
    }
    ch.updatedAt = Date.now();
    const events = ch.events.filter(ev => ev.seq > since && (!from || ev.from !== from));
    res.json({seq: ch.seq, events, serverTime: Date.now()});
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Stickman arena server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
