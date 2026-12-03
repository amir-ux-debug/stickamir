import crypto from 'crypto';
import express, {type NextFunction, type Request, type Response} from 'express';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {createServer as createViteServer} from 'vite';

interface PlayerRecord {
  username: string;
  playerName: string;
  wins: number;
  roomCode: string;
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
const USERNAME_RE = /^[a-z0-9_-]{2,24}$/;
const ADMIN_USERNAME = 'amir_2013';
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

const players = new Map<string, PlayerRecord>();
const authAccounts = new Map<string, AuthAccountRecord>();
const pendingInvites = new Map<string, InviteRecord[]>();
const sessions = new Map<string, SessionRecord>();
let announcement: AnnouncementRecord = {text: '', from: ADMIN_USERNAME, updatedAt: 0};

function sanitizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_-]/g, '');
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
    ensureDataDir();
    const list = Array.from(authAccounts.values()).slice(0, 5000);
    fs.writeFileSync(AUTH_FILE, JSON.stringify(list, null, 2), 'utf8');
  } catch {
    // Ignore disk write issues on read-only environments
  }
}

function issueSessionToken(username: string): string {
  const now = Date.now();
  for (const [tok, sess] of sessions.entries()) {
    if (sess.expiresAt <= now) sessions.delete(tok);
  }
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, {
    username,
    isAdmin: username === ADMIN_USERNAME,
    expiresAt: now + TOKEN_TTL_MS,
  });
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
  if (!sess || !sess.isAdmin || sess.username !== ADMIN_USERNAME) {
    res.status(401).json({error: 'Admin session required. Sign in as @amir_2013.'});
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
          players.set(item.username, {
            username: item.username,
            playerName: typeof item.playerName === 'string' ? item.playerName.slice(0, 24) : item.username,
            wins: Math.max(0, Number(item.wins) || 0),
            roomCode: typeof item.roomCode === 'string' ? item.roomCode.slice(0, 10) : '',
            lastSeen: Number(item.lastSeen) || 0,
            banned: Boolean(item.banned),
          });
        }
      }
    }
  } catch {
    // Ignore corrupt disk cache
  }
}

function savePlayersToDisk(): void {
  try {
    ensureDataDir();
    const list = Array.from(players.values()).slice(0, 5000);
    fs.writeFileSync(PLAYERS_FILE, JSON.stringify(list, null, 2), 'utf8');
  } catch {
    // Ignore disk write issues on read-only environments
  }
}

loadAuthAccountsFromDisk();
loadPlayersFromDisk();

async function startServer() {
  const app = express();
  app.use(express.json({limit: '32kb'}));

  app.get('/api/announcement', (_req, res) => {
    res.json(announcement);
  });

  app.get('/api/auth/status', (req, res) => {
    const sess = getAuthenticatedSession(req);
    res.json({
      authenticated: Boolean(sess),
      username: sess?.username || null,
      isAdmin: Boolean(sess?.isAdmin),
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
    if (authAccounts.has(username)) {
      res.status(409).json({error: 'This username already exists. Please use Login.'});
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    authAccounts.set(username, {
      username,
      salt,
      hash: hashPasswordScrypt(password, salt),
      createdAt: Date.now(),
    });
    saveAuthAccountsToDisk();

    if (!players.has(username)) {
      players.set(username, {
        username,
        playerName,
        wins: 0,
        roomCode: '',
        lastSeen: Date.now(),
        banned: false,
      });
      savePlayersToDisk();
    }

    const token = issueSessionToken(username);
    res.json({
      ok: true,
      username,
      isAdmin: username === ADMIN_USERNAME,
      token,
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
    const rec = players.get(username);
    if (rec?.banned) {
      res.status(403).json({error: 'Account banned by admin'});
      return;
    }

    const token = issueSessionToken(username);
    res.json({
      ok: true,
      username,
      isAdmin: username === ADMIN_USERNAME,
      token,
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) sessions.delete(token);
    res.json({ok: true});
  });

  app.get('/api/admin/players', requireAdmin, (_req, res) => {
    const now = Date.now();
    const list = Array.from(players.values())
      .map(rec => ({
        ...rec,
        online: now - rec.lastSeen < 65_000,
        isAdmin: rec.username === ADMIN_USERNAME,
      }))
      .sort((a, b) => {
        if (a.isAdmin !== b.isAdmin) return a.isAdmin ? -1 : 1;
        if (a.online !== b.online) return a.online ? -1 : 1;
        return b.wins - a.wins;
      });
    res.json({players: list});
  });

  app.post('/api/admin/players/update', requireAdmin, (req, res) => {
    const username = sanitizeUsername(req.body?.username);
    if (!USERNAME_RE.test(username)) {
      res.status(400).json({error: 'Invalid username'});
      return;
    }
    const prev = players.get(username) || {
      username,
      playerName: username,
      wins: 0,
      roomCode: '',
      lastSeen: 0,
      banned: false,
    };
    const nextName =
      typeof req.body?.playerName === 'string' && req.body.playerName.trim()
        ? req.body.playerName.trim().slice(0, 24)
        : prev.playerName;
    const nextWins =
      req.body?.wins !== undefined
        ? Math.max(0, Math.min(9999999, Math.floor(Number(req.body.wins) || 0)))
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
      username,
      playerName: nextName,
      wins: nextWins,
      roomCode: nextRoomCode,
      lastSeen: prev.lastSeen,
      banned: nextBanned,
    };
    players.set(username, updated);
    savePlayersToDisk();
    res.json({ok: true, player: updated});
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
    savePlayersToDisk();
    saveAuthAccountsToDisk();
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
    if (username === ADMIN_USERNAME && (!sess || !sess.isAdmin)) {
      if (prev) {
        res.json({ok: true, protected: true});
        return;
      }
    }

    const playerNameRaw = typeof req.body?.playerName === 'string' ? req.body.playerName.trim() : '';
    const playerName = (playerNameRaw || username).slice(0, 24);
    const wins = Math.max(0, Math.min(9999999, Math.floor(Number(req.body?.wins) || 0)));
    const roomCode = typeof req.body?.roomCode === 'string'
      ? req.body.roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
      : '';
    const touchLastSeen = req.body?.touchLastSeen !== false;

    players.set(username, {
      username,
      playerName,
      wins: Math.max(wins, prev?.wins || 0),
      roomCode,
      lastSeen: touchLastSeen ? Date.now() : (prev?.lastSeen || 0),
      banned: Boolean(prev?.banned),
    });
    savePlayersToDisk();
    res.json({ok: true});
  });

  app.get('/api/players/search', (req, res) => {
    const q = sanitizeUsername(req.query.q);
    const exclude = sanitizeUsername(req.query.exclude);
    if (q.length < 1) {
      res.json({players: []});
      return;
    }

    const now = Date.now();
    const matches: Array<PlayerRecord & {online: boolean; exact: boolean; isAdmin: boolean}> = [];
    for (const rec of players.values()) {
      if (rec.banned) continue;
      if (exclude && rec.username === exclude) continue;
      const nameLower = rec.playerName.toLowerCase();
      if (rec.username.includes(q) || nameLower.includes(q)) {
        matches.push({
          ...rec,
          online: now - rec.lastSeen < 65_000,
          exact: rec.username === q,
          isAdmin: rec.username === ADMIN_USERNAME,
        });
      }
    }

    matches.sort((a, b) => {
      if (a.exact !== b.exact) return a.exact ? -1 : 1;
      if (a.online !== b.online) return a.online ? -1 : 1;
      return b.wins - a.wins;
    });

    res.json({
      players: matches.slice(0, 15).map(({exact: _exact, ...rest}) => rest),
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
      res.json({invites: [], announcement});
      return;
    }
    const cutoff = Date.now() - 5 * 60_000;
    const list = (pendingInvites.get(username) || []).filter(i => i.createdAt > cutoff);
    pendingInvites.delete(username);
    res.json({invites: list, announcement});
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
    console.log(`Stickman Arena server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
