import express from 'express';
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
}

interface InviteRecord {
  fromUser: string;
  fromName: string;
  roomCode: string;
  createdAt: number;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const PLAYERS_FILE = path.join(DATA_DIR, 'players.json');
const USERNAME_RE = /^[a-z0-9_-]{2,24}$/;

const players = new Map<string, PlayerRecord>();
const pendingInvites = new Map<string, InviteRecord[]>();

function sanitizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_-]/g, '');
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
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, {recursive: true});
    }
    const list = Array.from(players.values()).slice(0, 5000);
    fs.writeFileSync(PLAYERS_FILE, JSON.stringify(list, null, 2), 'utf8');
  } catch {
    // Ignore disk write issues on read-only environments
  }
}

loadPlayersFromDisk();

async function startServer() {
  const app = express();
  app.use(express.json({limit: '32kb'}));

  app.post('/api/players/sync', (req, res) => {
    const username = sanitizeUsername(req.body?.username);
    if (!USERNAME_RE.test(username)) {
      res.status(400).json({error: 'Invalid username'});
      return;
    }

    const playerNameRaw = typeof req.body?.playerName === 'string' ? req.body.playerName.trim() : '';
    const playerName = (playerNameRaw || username).slice(0, 24);
    const wins = Math.max(0, Math.min(100000, Math.floor(Number(req.body?.wins) || 0)));
    const roomCode = typeof req.body?.roomCode === 'string'
      ? req.body.roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
      : '';
    const touchLastSeen = req.body?.touchLastSeen !== false;
    const prev = players.get(username);

    players.set(username, {
      username,
      playerName,
      wins: Math.max(wins, prev?.wins || 0),
      roomCode,
      lastSeen: touchLastSeen ? Date.now() : (prev?.lastSeen || 0),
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
    const matches: Array<PlayerRecord & {online: boolean; exact: boolean}> = [];
    for (const rec of players.values()) {
      if (exclude && rec.username === exclude) continue;
      const nameLower = rec.playerName.toLowerCase();
      if (rec.username.includes(q) || nameLower.includes(q)) {
        matches.push({
          ...rec,
          online: now - rec.lastSeen < 65_000,
          exact: rec.username === q,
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
      res.json({invites: []});
      return;
    }
    const cutoff = Date.now() - 5 * 60_000;
    const list = (pendingInvites.get(username) || []).filter(i => i.createdAt > cutoff);
    pendingInvites.delete(username);
    res.json({invites: list});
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
