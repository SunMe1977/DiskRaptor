# 7 New Blog Posts for December 2026

---

## 1. Year-End Digital Cleanup: Start 2027 with a Fresh Drive

**Published: December 1, 2026**

The holidays are coming, and so is the new year. Before you dive into 2027, take 30 minutes to clear the digital clutter that's been accumulating since January. Old project archives, forgotten downloads, duplicate photos from summer vacations, and cached installers you'll never run again — they're all stealing gigabytes you could use for what matters next year.

**What to tackle this week:**
- **Downloads folder**: Sort by date, delete anything older than 90 days you haven't opened
- **Desktop & Documents**: Archive completed projects to external storage or cloud
- **Browser caches**: Chrome, Firefox, Edge — clear everything except passwords
- **Recycle Bin / Trash**: Actually empty it (Shift+Delete on Windows, Cmd+Shift+Delete on Mac)
- **Duplicate photos**: Run a content-hash scan — you'd be surprised how many copies of that sunset photo exist

**Pro tip**: DiskRaptor's "Top Files" view instantly shows the 100 largest files across your entire drive. Start there — the biggest wins take the least effort.

**New year, clean drive.**

---

## 2. Holiday Storage Crisis: Making Room for Photos, Videos & New Games

**Published: December 8, 2026**

Between 4K holiday videos, RAW photo bursts, and the latest 150 GB game release, December is when storage runs out. Here's how to make room fast without deleting memories.

**The triage method:**
1. **Move, don't delete** — Offload completed projects, old games, and archived folders to an external SSD or NAS
2. **Compress what stays** — Enable NTFS compression (Windows) or APFS compression (macOS) on folders you rarely access
3. **Clear the invisible** — Windows.old, macOS installer caches, Docker images, node_modules, Gradle caches
4. **Deduplicate media** — Holiday photos often get imported multiple times. A byte-for-byte duplicate scan finds them all

**DiskRaptor advantage**: The diagram view shows folder sizes proportionally. One glance tells you "Photos: 45 GB, Games: 120 GB, System: 30 GB" — so you know exactly what to move.

**Make space for memories, not clutter.**

---

## 3. Steam Deck & ROG Ally: Managing Storage on Handheld Gaming PCs

**Published: December 15, 2026**

Handheld PCs are amazing — until a 100 GB game update bricks your 512 GB SSD. Here's how to keep your Deck or Ally breathing.

**The handheld reality:**
- Steam Deck 64 GB eMMC: **Unusable for modern gaming** without microSD
- 256 GB / 512 GB NVMe: Fills fast with shader caches, Proton prefixes, and game updates
- microSD cards: Slow load times, but great for indie games and emulators

**What to clean (safely):**
- **Shader cache** (`~/steam/steamapp/shadercache/`) — regenerates on next launch
- **Proton prefixes** for uninstalled games — `steamapps/compatdata/` folders linger
- **Workshop downloads** for games you don't play — `steamapps/workshop/content/`
- **Desktop mode downloads** — they land in `/home/deck/Downloads`

**DiskRaptor on Steam Deck**: Run the Linux build in Desktop Mode. The diagram view works great with touch, and you can scan the internal SSD + microSD separately to see what's where.

**Game on, storage full? Not anymore.**

---

## 4. macOS Sequoia Storage: What's New, What's Hidden, What to Clean

**Published: December 18, 2026**

macOS 15 Sequoia brought Apple Intelligence, iPhone Mirroring, and a new Passwords app — plus new ways to eat your SSD.

**Sequoia-specific space eaters:**
- **Apple Intelligence models** — 4–7 GB on-device models for writing tools, Genmoji, Image Playground
- **iPhone Mirroring cache** — temporary screen data, cleared on reboot but accumulates
- **New Passwords app database** — small, but syncs across devices
- **Safari 18 cache** — smarter caching = bigger caches
- **System Data** — still the black box; now includes ML model caches

**What you can safely remove:**
- Old iOS backups in `~/Library/Application Support/MobileSync/Backup/`
- Xcode caches (`~/Library/Developer/Xcode/DerivedData/`) — 20+ GB common
- Time Machine local snapshots — `tmutil listlocalsnapshots /` then `tmutil deletelocalsnapshots`
- Mail downloads folder — `~/Library/Containers/com.apple.mail/Data/Library/Mail Downloads/`

**DiskRaptor on Mac**: The APFS-aware scanner sees through snapshots and clones. It shows actual unique data, not inflated "size on disk" numbers.

**Sequoia's smart. Your cleanup should be too.**

---

## 5. The Developer's December: Cleaning Docker, node_modules & Build Caches Before Break

**Published: December 20, 2026**

You're pushing the last commit before holiday break. Don't come back to a full disk in January.

**The "git clean" for disk space:**
```bash
# Docker — nuclear option (removes everything not running)
docker system prune -a --volumes

# Docker — surgical (keep base images, drop build cache)
docker builder prune -a

# Node — the classics
npx npkill                    # interactive node_modules cleaner
pnpm store prune              # if you use pnpm
yarn cache clean

# Python — pip & poetry
pip cache purge
poetry cache clear --all pypi

# Rust — cargo loves cache
cargo clean                   # per project
rm -rf ~/.cargo/registry/cache/*

# Go — module cache grows silently
go clean -modcache

# Gradle / Maven
rm -rf ~/.gradle/caches/
rm -rf ~/.m2/repository/     # careful: re-downloads on next build

# IDE caches
# VS Code: rm -rf ~/Library/Application Support/Code/CachedData/
# JetBrains: rm -rf ~/Library/Caches/JetBrains/
```

**Automate it**: Add a `clean:disk` script to your package.json / Makefile / justfile. Run it every Friday.

**DiskRaptor for devs**: Scan your home directory, filter by `node_modules`, `target`, `.next`, `dist`, `build`, `vendor` — see exactly which project owns the bloat.

**Happy holidays. Your January self will thank you.**

---

## 6. External Drive Audit: Trust But Verify Your Backups

**Published: December 22, 2026**

That external drive you bought for backups? When did you last check if it actually has the files you think it does?

**The silent failures:**
- **Bit rot** — files silently corrupt on aging HDDs
- **Incomplete copies** — drag-and-drop "completed" but skipped locked files
- **Filesystem errors** — exFAT on Mac/Windows cross-platform is fragile
- **Cable/port issues** — intermittent connection = incomplete writes

**December audit checklist:**
1. **Mount and scan** — Run DiskRaptor on the external drive. Compare total size / file count to source
2. **Spot-check critical folders** — Open 5 random photos, 3 documents, 1 video from the backup
3. **Check SMART** — DiskRaptor's S.M.A.R.T. view shows Reallocated Sectors, Pending Sectors, UDMA CRC Errors
4. **Verify duplicates** — Are you backing up the same 50 GB of photos to three different drives?
5. **Test restore** — Pick one folder, copy it back to internal SSD. Does it open?

**Pro tip**: Label drives with purchase date. HDDs > 3 years = replace. SSDs > 5 years = replace.

**A backup you haven't verified is just a wish.**

---

## 7. New Year, New Drive: SSD Upgrade Guide for 2027

**Published: December 29, 2026**

Cleaning buys time. A bigger SSD buys peace of mind. Here's what to buy in January 2027.

**Form factors & where they fit:**
| Form Factor | Laptop | Desktop | Handheld | Price/GB |
|-------------|--------|---------|----------|----------|
| M.2 2280 NVMe | ✅ Most | ✅ All | ❌ | $0.06 |
| M.2 2230 NVMe | ✅ Thin/Steam Deck | ❌ | ✅ Deck/Ally | $0.09 |
| 2.5" SATA | ✅ Older | ✅ All | ❌ | $0.08 |
| microSD | ❌ | ❌ | ✅ Deck/Ally | $0.12 |

**2027 sweet spots:**
- **Budget king**: 2 TB NVMe (PCIe 4.0) — ~$120 — Crucial P3 Plus, WD Blue SN580
- **Performance king**: 2 TB NVMe (PCIe 5.0) — ~$180 — Samsung 990 Pro, WD Black SN850X
- **Steam Deck/Ally**: 1 TB 2230 — ~$90 — Sabrent Rocket 2230, Corsair MP600 Mini
- **External**: 4 TB portable SSD — ~$280 — Samsung T9, WD My Passport SSD

**Before you buy:**
1. Check your laptop's slot (M.2 2280 vs 2230, PCIe 3.0 vs 4.0 vs 5.0)
2. Clone don't clean-install — Macrium Reflect (Win), Carbon Copy Cloner (Mac), Clonezilla (Linux)
3. Keep the old drive as external backup — $15 USB enclosure

**DiskRaptor migration workflow**: Scan old drive → note top folders → clone → scan new drive → verify totals match.

**Start 2027 with 2 TB of breathing room.**

---

---

## Publishing Schedule

| Date | Post |
|------|------|
| Dec 1 | Year-End Digital Cleanup |
| Dec 8 | Holiday Storage Crisis |
| Dec 15 | Steam Deck & ROG Ally Storage |
| Dec 18 | macOS Sequoia Storage |
| Dec 20 | Developer's December Cleanup |
| Dec 22 | External Drive Audit |
| Dec 29 | New Year SSD Upgrade Guide |

---

## SEO Keywords per Post

1. `year end disk cleanup`, `free up disk space 2027`, `digital declutter`
2. `holiday storage full`, `make room for photos`, `4K video storage`
3. `Steam Deck storage management`, `ROG Ally SSD`, `handheld PC disk space`
4. `macOS Sequoia storage`, `Apple Intelligence disk space`, `System Data cleanup`
5. `developer disk cleanup`, `Docker prune`, `node_modules cleanup`, `build cache`
6. `external drive backup verify`, `bit rot detection`, `SMART drive health`
7. `SSD upgrade 2027`, `best NVMe SSD`, `Steam Deck 2230 SSD`, `clone drive`