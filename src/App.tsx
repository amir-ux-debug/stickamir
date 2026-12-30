import {useEffect, useMemo, useRef, useState} from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FolderGit2,
  Gamepad2,
  Github,
  Globe,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import {
  consumeGoogleRedirectResult,
  deleteCurrentGoogleUserFirestoreData,
  isInAppBrowser,
  isMobileDevice,
  isTopLevelWindow,
  listAllPlayersFromFirestore,
  loadUserProfileFromFirestore,
  refreshCurrentGoogleIdToken,
  saveUserProfileToFirestore,
  signInWithGooglePopup,
  signInWithGoogleRedirect,
  signOutGoogle,
  type GooglePopupResult,
} from './firebase';

const GAME_ASSET_PATH = './assets/aistudio/index_d99e411b.html?v=45';

const README_CONTENT = `# Stickman Arena — Gravitron & Boss Fight

A fast-paced 2D HTML5 Canvas stickman fighting game featuring elemental & gravity fighters, multi-fighter team brawls, colossal boss raids, upgradeable secret moves, mystery loot bags, and peer-to-peer online multiplayer rooms.

## Features

- **6 Unique Fighters**: Blaze, Hydro, Flora, Bolt, Gravitron, and Surgeon
- **Game Modes**: 1vBot, Online 1v1, 2v1, 2v2, 3v3, 4v4, and Co-op Boss Fight (Max 5 active)
- **Progression**: Ranks (Iron 1 to Mythic Crown), Lv.0-10 upgrades, Coins, Mystery Bags, and 6 languages
- **Controls**: PC keyboard & Mobile touch controls

## Controls (PC)

- \`A\` / \`D\` or \`←\` / \`→\`: Move
- \`W\` / \`Space\` / \`↑\`: Jump (Double Jump)
- \`Z\`: Basic Attack
- \`X\`, \`C\`, \`F\`: Special Moves
- \`Q\`: Secret Move (unlocked by fighter upgrade level)
- \`Shift\` / \`E\`: Dash

## Live Hosting on GitHub Pages

1. Push \`index.html\` and \`README.md\` to your GitHub repository.
2. Open **Settings → Pages**.
3. Set Source to **Deploy from a branch** → \`main\` / \`(root)\` (or **GitHub Actions** if using the Vite build workflow).
`;

const LICENSE_CONTENT = `MIT License

Copyright (c) 2026 Stickman Arena Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

const GITIGNORE_CONTENT = `node_modules/
dist/
build/
.DS_Store
*.log
.env*
!.env.example
`;

const WORKFLOW_CONTENT = `name: Deploy to GitHub Pages

on:
  push:
    branches: ["main"]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "20"
          cache: "npm"
      - run: npm ci
      - run: npm run build
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with:
          path: "./dist"
  deploy:
    environment:
      name: github-pages
      url: \${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    needs: build
    steps:
      - id: deployment
        uses: actions/deploy-pages@v4
`;

export default function App() {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [activeTab, setActiveTab] = useState<'play' | 'github'>('play');
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [phoneMode, setPhoneMode] = useState(false);
  const [inMatch, setInMatch] = useState(false);
  const [githubUser, setGithubUser] = useState('your-username');
  const [repoName, setRepoName] = useState('stickman-arena');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [downloadingHtml, setDownloadingHtml] = useState(false);

  useEffect(() => {
    let pendingRedirect: {ok: true; result: GooglePopupResult} | {ok: false; error: string; code: string} | null = null;
    let redirectChecked = false;
    const redirectPromise = consumeGoogleRedirectResult()
      .then(result => {
        redirectChecked = true;
        if (!result) return null;
        pendingRedirect = {ok: true, result};
        iframeRef.current?.contentWindow?.postMessage(
          {
            type: 'STICKMAN_GOOGLE_REDIRECT_RESULT',
            ok: true,
            idToken: result.idToken,
            uid: result.uid,
            email: result.email,
            displayName: result.displayName,
          },
          window.location.origin,
        );
        return pendingRedirect;
      })
      .catch(err => {
        redirectChecked = true;
        const error = err instanceof Error ? err.message : 'Google sign-in failed';
        const code = typeof (err as {code?: unknown})?.code === 'string' ? (err as {code: string}).code : '';
        pendingRedirect = {ok: false, error, code};
        iframeRef.current?.contentWindow?.postMessage(
          {
            type: 'STICKMAN_GOOGLE_REDIRECT_RESULT',
            ok: false,
            error,
            code,
          },
          window.location.origin,
        );
        return pendingRedirect;
      });

    const consumePendingRedirectResult = async () => {
      if (!redirectChecked) {
        await redirectPromise;
      }
      const out = pendingRedirect;
      pendingRedirect = null;
      return out;
    };

    (
      window as Window & {
        __stickmanFirebaseBridge?: {
          signInWithGooglePopup: typeof signInWithGooglePopup;
          signInWithGoogleRedirect: typeof signInWithGoogleRedirect;
          consumePendingRedirectResult: typeof consumePendingRedirectResult;
          isMobileDevice: typeof isMobileDevice;
          isInAppBrowser: typeof isInAppBrowser;
          isTopLevelWindow: typeof isTopLevelWindow;
          refreshCurrentGoogleIdToken: typeof refreshCurrentGoogleIdToken;
          signOutGoogle: typeof signOutGoogle;
          loadUserProfileFromFirestore: typeof loadUserProfileFromFirestore;
          saveUserProfileToFirestore: typeof saveUserProfileToFirestore;
          deleteCurrentGoogleUserFirestoreData: typeof deleteCurrentGoogleUserFirestoreData;
          listAllPlayersFromFirestore: typeof listAllPlayersFromFirestore;
        };
      }
    ).__stickmanFirebaseBridge = {
      signInWithGooglePopup,
      signInWithGoogleRedirect,
      consumePendingRedirectResult,
      isMobileDevice,
      isInAppBrowser,
      isTopLevelWindow,
      refreshCurrentGoogleIdToken,
      signOutGoogle,
      loadUserProfileFromFirestore,
      saveUserProfileToFirestore,
      deleteCurrentGoogleUserFirestoreData,
      listAllPlayersFromFirestore,
    };

    const enterFullscreenLandscape = async () => {
      try {
        const docEl = document.documentElement as HTMLElement & {
          webkitRequestFullscreen?: () => Promise<void> | void;
        };
        if (!document.fullscreenElement) {
          if (docEl.requestFullscreen) {
            await docEl.requestFullscreen().catch(() => {});
          } else if (docEl.webkitRequestFullscreen) {
            docEl.webkitRequestFullscreen();
          }
        }
        const ori = (screen as Screen & { orientation?: { lock?: (mode: string) => Promise<void> } }).orientation;
        if (ori && typeof ori.lock === 'function') {
          await ori.lock('landscape').catch(() => {});
        }
      } catch {
        // Ignore fullscreen / orientation lock restrictions
      }
    };

    const toggleFullscreenLandscape = async () => {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen().catch(() => {});
        } else {
          await enterFullscreenLandscape();
        }
      } catch {
        // Ignore fullscreen toggle errors
      }
    };

    const handleMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const payload = event.data;
      if (!payload || typeof payload !== 'object') return;

      if (payload.type === 'STICKMAN_GOOGLE_LOGIN') {
        const targetWin = iframeRef.current?.contentWindow || (event.source as Window | null);
        try {
          const result = await signInWithGooglePopup();
          targetWin?.postMessage(
            {
              type: 'STICKMAN_GOOGLE_LOGIN_RESULT',
              ok: true,
              idToken: result.idToken,
              uid: result.uid,
              email: result.email,
              displayName: result.displayName,
            },
            window.location.origin,
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Google sign-in failed';
          const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : '';
          targetWin?.postMessage(
            {
              type: 'STICKMAN_GOOGLE_LOGIN_RESULT',
              ok: false,
              error: message,
              code,
            },
            window.location.origin,
          );
        }
      } else if (payload.type === 'STICKMAN_GOOGLE_REDIRECT_LOGIN') {
        const targetWin = iframeRef.current?.contentWindow || (event.source as Window | null);
        try {
          await signInWithGoogleRedirect();
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Google sign-in failed';
          const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : '';
          targetWin?.postMessage(
            {
              type: 'STICKMAN_GOOGLE_LOGIN_RESULT',
              ok: false,
              error: message,
              code,
            },
            window.location.origin,
          );
        }
      } else if (payload.type === 'STICKMAN_FIRESTORE_LOAD') {
        const targetWin = iframeRef.current?.contentWindow || (event.source as Window | null);
        try {
          const profile = await loadUserProfileFromFirestore();
          targetWin?.postMessage(
            {
              type: 'STICKMAN_FIRESTORE_LOAD_RESULT',
              requestId: payload.requestId || '',
              ok: true,
              profile,
            },
            window.location.origin,
          );
        } catch (err) {
          targetWin?.postMessage(
            {
              type: 'STICKMAN_FIRESTORE_LOAD_RESULT',
              requestId: payload.requestId || '',
              ok: false,
              error: err instanceof Error ? err.message : 'Failed to load profile from Firestore',
            },
            window.location.origin,
          );
        }
      } else if (payload.type === 'STICKMAN_FIRESTORE_SAVE') {
        const targetWin = iframeRef.current?.contentWindow || (event.source as Window | null);
        try {
          const saved = await saveUserProfileToFirestore(
            payload.profile && typeof payload.profile === 'object'
              ? (payload.profile as Record<string, unknown>)
              : {},
          );
          targetWin?.postMessage(
            {
              type: 'STICKMAN_FIRESTORE_SAVE_RESULT',
              requestId: payload.requestId || '',
              ok: saved,
            },
            window.location.origin,
          );
        } catch (err) {
          targetWin?.postMessage(
            {
              type: 'STICKMAN_FIRESTORE_SAVE_RESULT',
              requestId: payload.requestId || '',
              ok: false,
              error: err instanceof Error ? err.message : 'Failed to save profile to Firestore',
            },
            window.location.origin,
          );
        }
      } else if (payload.type === 'STICKMAN_FIRESTORE_DELETE') {
        const targetWin = iframeRef.current?.contentWindow || (event.source as Window | null);
        try {
          const deleted = await deleteCurrentGoogleUserFirestoreData();
          targetWin?.postMessage(
            {
              type: 'STICKMAN_FIRESTORE_DELETE_RESULT',
              requestId: payload.requestId || '',
              ok: deleted,
            },
            window.location.origin,
          );
        } catch (err) {
          targetWin?.postMessage(
            {
              type: 'STICKMAN_FIRESTORE_DELETE_RESULT',
              requestId: payload.requestId || '',
              ok: false,
              error: err instanceof Error ? err.message : 'Failed to delete Firestore profile',
            },
            window.location.origin,
          );
        }
      } else if (payload.type === 'STICKMAN_FIRESTORE_LIST_PLAYERS') {
        const targetWin = iframeRef.current?.contentWindow || (event.source as Window | null);
        try {
          const playersList = await listAllPlayersFromFirestore();
          targetWin?.postMessage(
            {
              type: 'STICKMAN_FIRESTORE_LIST_PLAYERS_RESULT',
              requestId: payload.requestId || '',
              ok: true,
              players: playersList,
            },
            window.location.origin,
          );
        } catch (err) {
          targetWin?.postMessage(
            {
              type: 'STICKMAN_FIRESTORE_LIST_PLAYERS_RESULT',
              requestId: payload.requestId || '',
              ok: false,
              players: [],
              error: err instanceof Error ? err.message : 'Failed to list Firestore players',
            },
            window.location.origin,
          );
        }
      } else if (payload.type === 'STICKMAN_OPEN_PRIVACY') {
        setPrivacyOpen(true);
      } else if (payload.type === 'STICKMAN_GOOGLE_LOGOUT') {
        signOutGoogle().catch(() => {});
      } else if (payload.type === 'STICKMAN_DEVICE_MODE') {
        const isPhone = payload.device === 'phone';
        setPhoneMode(isPhone);
        if (isPhone) {
          setActiveTab('play');
        }
      } else if (payload.type === 'STICKMAN_ARENA_STATE') {
        setInMatch(Boolean(payload.active));
      } else if (payload.type === 'STICKMAN_ENTER_FULLSCREEN') {
        void enterFullscreenLandscape();
      } else if (payload.type === 'STICKMAN_TOGGLE_FULLSCREEN') {
        void toggleFullscreenLandscape();
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const cleanUser = githubUser.trim().replace(/[^a-zA-Z0-9-]/g, '') || 'your-username';
  const cleanRepo = repoName.trim().replace(/[^a-zA-Z0-9._-]/g, '') || 'stickman-arena';

  const gitCommands = useMemo(
    () =>
      [
        `git init -b main`,
        `git add .`,
        `git commit -m "Initial commit: Stickman Arena"`,
        `git remote add origin https://github.com/${cleanUser}/${cleanRepo}.git`,
        `git push -u origin main`,
      ].join('\n'),
    [cleanUser, cleanRepo],
  );

  const pagesUrl = `https://${cleanUser}.github.io/${cleanRepo}/`;

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Fallback ignored if clipboard permissions are restricted
    }
  };

  const downloadTextFile = (filename: string, content: string, mime = 'text/plain;charset=utf-8') => {
    const blob = new Blob([content], {type: mime});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const downloadStandaloneIndexHtml = async () => {
    setDownloadingHtml(true);
    try {
      const response = await fetch(GAME_ASSET_PATH, {cache: 'no-store'});
      const htmlText = await response.text();
      downloadTextFile('index.html', htmlText, 'text/html;charset=utf-8');
    } finally {
      setDownloadingHtml(false);
    }
  };

  const hideHeaderForPhone = activeTab === 'play' && (phoneMode || inMatch);

  return (
    <div className="flex h-[100dvh] w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Compact Header Switcher (hidden in full-screen Phone gameplay) */}
      {!hideHeaderForPhone && (
        <header className="flex h-11 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/95 px-3 sm:px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
              <Gamepad2 className="h-4 w-4" />
            </div>
            <span className="truncate text-sm font-bold tracking-wide text-slate-100">
              Stickman Arena
            </span>
          </div>

          <nav className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('play')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition ${
                activeTab === 'play'
                  ? 'bg-sky-500 text-slate-950 shadow-sm'
                  : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Gamepad2 className="h-3.5 w-3.5" />
              <span>Play Game</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('github')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition ${
                activeTab === 'github'
                  ? 'bg-emerald-400 text-slate-950 shadow-sm'
                  : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Github className="h-3.5 w-3.5" />
              <span>GitHub Repo</span>
            </button>

            <button
              type="button"
              onClick={() => setPrivacyOpen(true)}
              className="flex items-center gap-1.5 rounded-lg bg-slate-800/80 px-3 py-1 text-xs font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-sky-400" />
              <span>Privacy</span>
            </button>
          </nav>
        </header>
      )}

      {/* Main Content */}
      <main className="relative flex-1 overflow-hidden">
        {/* Game Viewport */}
        <iframe
          ref={iframeRef}
          src={GAME_ASSET_PATH}
          title="Stickman Arena — Gravitron & Boss Fight"
          className={`h-full w-full border-0 ${activeTab === 'play' ? 'block' : 'hidden'}`}
          allow="autoplay; fullscreen; identity-credentials-get"
        />

        {/* GitHub Repository Setup & Export Panel */}
        {activeTab === 'github' && (
          <div className="h-full overflow-y-auto bg-slate-950 px-4 py-6 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-4xl space-y-6">
              {/* Hero Banner */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="inline-flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-300">
                      <FolderGit2 className="h-3.5 w-3.5" />
                      <span>Repository Ready</span>
                    </div>
                    <h1 className="mt-2 text-xl font-bold text-white sm:text-2xl">
                      Publish Stickman Arena to GitHub
                    </h1>
                    <p className="mt-1 text-sm text-slate-400">
                      This project is pre-configured with README.md, LICENSE, .gitignore, and GitHub Pages automation. Download the standalone files or push with Git below.
                    </p>
                  </div>
                  <a
                    href="https://github.com/new"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-slate-200"
                  >
                    <Github className="h-4 w-4" />
                    <span>New GitHub Repo</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>

              {/* Method 1: One-Click Files for Drag & Drop */}
              <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6">
                <div className="flex items-center gap-2 text-base font-bold text-white">
                  <Download className="h-4 w-4 text-sky-400" />
                  <h2>Method 1: Upload Files Directly on GitHub.com (Fastest)</h2>
                </div>
                <p className="mt-1 text-sm text-slate-400">
                  Download your game renamed as <code className="rounded bg-slate-800 px-1.5 py-0.5 text-sky-300">index.html</code> plus the repo files, then drag-and-drop them into your new GitHub repository.
                </p>

                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <button
                    type="button"
                    onClick={downloadStandaloneIndexHtml}
                    disabled={downloadingHtml}
                    className="flex items-center justify-between rounded-xl border border-sky-500/40 bg-sky-500/10 p-3.5 text-left transition hover:bg-sky-500/20 disabled:opacity-60"
                  >
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-bold text-sky-300">
                        <FileCode2 className="h-4 w-4" />
                        <span>index.html</span>
                      </div>
                      <div className="mt-0.5 text-xs text-slate-400">
                        Standalone game file
                      </div>
                    </div>
                    <Download className="h-4 w-4 text-sky-300" />
                  </button>

                  <button
                    type="button"
                    onClick={() => downloadTextFile('README.md', README_CONTENT)}
                    className="flex items-center justify-between rounded-xl border border-slate-700 bg-slate-800/70 p-3.5 text-left transition hover:border-slate-600 hover:bg-slate-800"
                  >
                    <div>
                      <div className="text-sm font-bold text-slate-100">README.md</div>
                      <div className="mt-0.5 text-xs text-slate-400">Project docs &amp; controls</div>
                    </div>
                    <Download className="h-4 w-4 text-slate-300" />
                  </button>

                  <button
                    type="button"
                    onClick={() => downloadTextFile('LICENSE', LICENSE_CONTENT)}
                    className="flex items-center justify-between rounded-xl border border-slate-700 bg-slate-800/70 p-3.5 text-left transition hover:border-slate-600 hover:bg-slate-800"
                  >
                    <div>
                      <div className="text-sm font-bold text-slate-100">LICENSE</div>
                      <div className="mt-0.5 text-xs text-slate-400">MIT Open Source License</div>
                    </div>
                    <Download className="h-4 w-4 text-slate-300" />
                  </button>

                  <button
                    type="button"
                    onClick={() => downloadTextFile('.gitignore', GITIGNORE_CONTENT)}
                    className="flex items-center justify-between rounded-xl border border-slate-700 bg-slate-800/70 p-3.5 text-left transition hover:border-slate-600 hover:bg-slate-800"
                  >
                    <div>
                      <div className="text-sm font-bold text-slate-100">.gitignore</div>
                      <div className="mt-0.5 text-xs text-slate-400">Ignore build artifacts</div>
                    </div>
                    <Download className="h-4 w-4 text-slate-300" />
                  </button>

                  <button
                    type="button"
                    onClick={() => downloadTextFile('deploy.yml', WORKFLOW_CONTENT)}
                    className="flex items-center justify-between rounded-xl border border-slate-700 bg-slate-800/70 p-3.5 text-left transition hover:border-slate-600 hover:bg-slate-800 sm:col-span-2 lg:col-span-2"
                  >
                    <div>
                      <div className="text-sm font-bold text-slate-100">.github/workflows/deploy.yml</div>
                      <div className="mt-0.5 text-xs text-slate-400">
                        Auto-deploys Vite build to GitHub Pages on every push
                      </div>
                    </div>
                    <Download className="h-4 w-4 text-slate-300" />
                  </button>
                </div>
              </section>

              {/* Method 2: Git CLI Generator */}
              <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6">
                <div className="flex items-center gap-2 text-base font-bold text-white">
                  <Terminal className="h-4 w-4 text-emerald-400" />
                  <h2>Method 2: Push via Git CLI</h2>
                </div>
                <p className="mt-1 text-sm text-slate-400">
                  Enter your GitHub username and repository name to generate ready-to-run terminal commands.
                </p>

                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      GitHub Username
                    </span>
                    <input
                      type="text"
                      value={githubUser}
                      onChange={e => setGithubUser(e.target.value)}
                      placeholder="your-username"
                      className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-sky-400"
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Repository Name
                    </span>
                    <input
                      type="text"
                      value={repoName}
                      onChange={e => setRepoName(e.target.value)}
                      placeholder="stickman-arena"
                      className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-sky-400"
                    />
                  </label>
                </div>

                <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950 p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-400">Terminal Commands</span>
                    <button
                      type="button"
                      onClick={() => copyText('git', gitCommands)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
                    >
                      {copiedKey === 'git' ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy Commands</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-emerald-300">
                    {gitCommands}
                  </pre>
                </div>

                <div className="mt-4 flex flex-col gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2 text-xs text-slate-300">
                    <Globe className="h-4 w-4 shrink-0 text-sky-400" />
                    <span>
                      Live GitHub Pages URL:{' '}
                      <code className="font-mono text-sky-300">{pagesUrl}</code>
                    </span>
                  </div>
                  <span className="text-xs text-slate-400">
                    Enable in Settings → Pages
                  </span>
                </div>
              </section>
            </div>
          </div>
        )}
      </main>

      {privacyOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="app-privacy-title"
          onClick={() => setPrivacyOpen(false)}
        >
          <div
            className="flex max-h-[85dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-sky-500/35 bg-slate-900 text-slate-200 shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-sky-400" />
                <h2 id="app-privacy-title" className="text-base font-bold text-white">
                  Privacy Policy — Stickman Arena
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close privacy policy"
                onClick={() => setPrivacyOpen(false)}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 overflow-y-auto px-5 py-4 text-sm leading-relaxed text-slate-300">
              <p className="text-xs text-slate-400">Effective Date: December 2026</p>
              <section className="space-y-1">
                <h3 className="font-bold text-sky-300">1. Information We Collect</h3>
                <p>
                  When you sign in with Google, we receive your unique account ID, verified email address, and display name. When you register with a username and password, we store your username, nickname, and a salted password hash (never your plain password). We also save your game stats, coins, bags, unlocked fighters, upgrades, friends list, avatar, bio, and audio/language settings.
                </p>
              </section>
              <section className="space-y-1">
                <h3 className="font-bold text-sky-300">2. How We Use Your Data</h3>
                <p>
                  Your data is used only to save your progress across sessions, authenticate your account, support friend search and multiplayer invites, and display public player profiles (username, nickname, bio, avatar, wins/losses, and unlocked fighters). Your email address and password hash are never shown to other players.
                </p>
              </section>
              <section className="space-y-1">
                <h3 className="font-bold text-sky-300">3. Storage &amp; Security</h3>
                <p>
                  Progress is saved in your browser (local storage and IndexedDB backup), on the app server, and — for Google accounts — in Firebase Firestore protected by per-user access rules. Guest mode stores data strictly on your device.
                </p>
              </section>
              <section className="space-y-1">
                <h3 className="font-bold text-sky-300">4. Your Privacy Controls</h3>
                <p>
                  Inside the game&apos;s Settings → Privacy menu, you can hide yourself from player search, export a copy of your profile data, clear your local device data, or permanently delete your account.
                </p>
              </section>
              <section className="space-y-1">
                <h3 className="font-bold text-sky-300">5. Data Sharing</h3>
                <p>
                  We do not sell your personal information or share it with advertisers. Authentication and cloud storage are processed through Google Firebase under Google&apos;s privacy terms.
                </p>
              </section>
            </div>
            <div className="flex justify-end border-t border-slate-800 px-5 py-3">
              <button
                type="button"
                onClick={() => setPrivacyOpen(false)}
                className="rounded-xl bg-sky-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-sky-400"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
