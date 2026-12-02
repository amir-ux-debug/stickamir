# Stickman Arena — Gravitron & Boss Fight

A fast-paced 2D HTML5 Canvas stickman fighting game featuring unique elemental & gravity fighters, multi-fighter team brawls, colossal non-stickman boss raids, upgradeable secret moves, loot bags, and peer-to-peer online multiplayer rooms.

## Features

- **6 Unique Fighters**:
  - **Blaze** — Crimson pyromancer with burn damage-over-time and Hellfire Nova (`[Q]` Lv.3)
  - **Hydro** — Tidal guardian with Glimmering Rain, Sea Turtle pet, and The Great Flood (`[Q]` Lv.5)
  - **Flora** — Emerald tempest with multi-lightning strikes and Verdant Tempest (`[Q]` Lv.4)
  - **Bolt** — Golden striker with passive Jon regeneration, blink teleport, and Thunder Zenith (`[Q]` Lv.6)
  - **Gravitron** — Gravity master with 10s Zero-Gravity shift, Gravity Lock orb, and Singular Void (`[Q]` Lv.8)
  - **Surgeon** — Combat medic with CleanFist, SelfHeal, ScalpelCut limb debuffs, Syringe Rain, and HeartRemoval (`[Q]` Lv.3)
- **Game Modes**: `1vBot`, `Online 1v1`, `2v1`, `2v2`, `3v3`, `4v4` (max 5 active fighters), and **Boss Fight** co-op raids against colossal bosses (*Omega Mech Titan*, *Void Leviathan Core*, *Solar Dreadnought*).
- **Progression & Customization**: Ranks from *Iron 1* to *Mythic Crown*, upgrade levels (`Lv.0`–`Lv.10`), Mystery Loot Bags, Coins, local login accounts, and 6 languages (`EN`, `RU`, `UZ`, `FR`, `ES`, `PT`).
- **Cross-Device Controls**: Dedicated PC keyboard controls and Mobile touch controls.

## Controls (PC)

| Key | Action |
| --- | --- |
| `A` / `D` or `←` / `→` | Move Left / Right |
| `W` / `Space` / `↑` | Jump (Double Jump) |
| `Z` | Basic Attack |
| `X` | Special 1 |
| `C` | Special 2 |
| `F` | Special 3 |
| `Q` | Secret Move (requires fighter upgrade level) |
| `Shift` / `E` | Dash |

## Run Locally

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```

## Deploy to GitHub Pages

This repository includes `.github/workflows/deploy.yml`. After pushing to GitHub:

1. Open your repository on GitHub and go to **Settings → Pages**.
2. Under **Build and deployment → Source**, select **GitHub Actions**.
3. Every push to `main` automatically builds and deploys the game to `https://<your-username>.github.io/<repo-name>/`.
