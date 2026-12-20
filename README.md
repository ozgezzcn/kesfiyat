<p align="center">
  <img src="docs/images/hero.jpg" alt="Keşfiyat — From measurements to payments. A manual 420 cm measurement on a kitchen photo, the approved quote built from it, and the deposit recorded on the same job." width="100%">
</p>

Keşfiyat is an offline-first mobile application for tradespeople and small service businesses. It connects
photo-based manual measurements, quotations, payments and installation planning in a single workflow.

<p align="center">
  <a href="https://kesfiyat.kesfiyat.workers.dev"><img src="docs/images/try-live-demo.svg" alt="Try Live Demo" width="232" height="52"></a>
</p>
<p align="center">
  <strong>Try Keşfiyat directly in your browser.</strong><br>
  No installation or sign-up required. <sub>(<a href="https://kesfiyat.kesfiyat.workers.dev">kesfiyat.kesfiyat.workers.dev</a>)</sub>
</p>

## Overview

The app is built for kitchen fitters, carpenters and similar trades. They visit a site, take measurements,
send a quote, and then follow the job until it is paid. These steps usually end up spread across a notebook,
a calculator, a photo gallery and a messaging app. Keşfiyat keeps them on the phone, in one place, with no account
or internet connection needed.

A typical job:

1. Create the customer and the job, and plan the site visit.
2. Take or import a photo, draw a line on it and type the measured value, for example `420 cm`.
3. Turn that measurement into a quote line priced per metre, square metre or piece.
4. Add discount, VAT and a requested deposit. Preview the customer document and share it as a PDF.
5. Mark the quote as sent and approved, record payments against it, and plan the installation.
6. Back everything up to a single file and restore it from that file when needed.

The user interface is in Turkish. Amounts use Turkish lira and Turkish number and date formats.

## Product walkthrough

All screens below come from one sample job: a countertop replacement for the same customer. The 420 cm
measurement becomes a 14,700.00 TRY quote line. The approved quote totals 23,040.00 TRY, and a
6,912.00 TRY deposit is recorded against it.

<table>
  <tr>
    <td width="25%"><img src="docs/images/dashboard-light.jpg" alt="Dashboard"></td>
    <td width="25%"><img src="docs/images/measurement-editor.jpg" alt="Photo measurement editor"></td>
    <td width="25%"><img src="docs/images/measurement-to-quote.jpg" alt="Measurement to quote line"></td>
    <td width="25%"><img src="docs/images/quote-preview.jpg" alt="Customer quote preview"></td>
  </tr>
  <tr>
    <td align="center"><sub>Dashboard: outstanding balance, overdue jobs and today's plan</sub></td>
    <td align="center"><sub>Manual measurements drawn on the original photo</sub></td>
    <td align="center"><sub>A measurement becomes a quote line (4.20 m × 0.60 m = 2.52 m²)</sub></td>
    <td align="center"><sub>Customer document before it is shared as a PDF</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/payment.jpg" alt="Payment collection"></td>
    <td><img src="docs/images/finance.jpg" alt="Financial overview"></td>
    <td><img src="docs/images/backup.jpg" alt="Backup and restore"></td>
    <td><img src="docs/images/dashboard-dark.jpg" alt="Dashboard in dark theme"></td>
  </tr>
  <tr>
    <td align="center"><sub>Recording the requested 30% deposit against the approved quote</sub></td>
    <td align="center"><sub>Receivables, overdue amounts and quotes awaiting approval</sub></td>
    <td align="center"><sub>Local backup with a per-file integrity check</sub></td>
    <td align="center"><sub>Light, dark and system themes</sub></td>
  </tr>
</table>

<sub>Screenshots are web previews of the app (React Native Web, 390 × 844), not photos of a phone. They use
fictional sample data and a CC0 kitchen photo.</sub>

## Live demo

The [live demo](https://kesfiyat.kesfiyat.workers.dev) is the same application code, built for the browser with Expo Web and
published as static files.

- **Interactive browser demo**: the real screens, repositories and finance engine, not a recording or a mock-up.
- **Fictional sample data**: a sample business with customers, jobs, measurements, quotes and payments is created
  on the first visit. Please do not enter real customer or financial information.
- **Local browser storage**: data stays in your browser (SQLite compiled to WebAssembly on the Origin Private
  File System, photos in IndexedDB). Nothing is sent to a server; there is no backend and no analytics.
- **Mobile and desktop support**: phones open the app full screen; on a desktop browser it runs inside a phone
  frame next to a short introduction.
- **Resettable demo environment**: *Reset Demo* on desktop, or *Ayarlar → Demo verilerini sıfırla* in the app,
  restores the sample data. Only this demo's data is removed.
- **Turkish application interface**: the introduction page is in English, the app itself is in Turkish.

How the web demo differs from the native app:

| | Native app (Expo, iOS and Android) | Web demo |
|---|---|---|
| Database | SQLite file on the device | SQLite (WebAssembly) on the browser's Origin Private File System |
| Photos | Camera or gallery | Browser file picker, or the bundled sample kitchen photo |
| Quote PDF | Generated with `expo-print` and shared from the share sheet | Browser print dialog (*Save as PDF*) |
| Call, WhatsApp, directions | Open the phone app | Disabled; the demo explains why |
| Data | Stays on the device until deleted | Stays in this browser profile; clearing site data removes it |
| Sessions | One app | One browser tab at a time (a second tab shows a message instead of opening the database) |

The demo needs a browser that provides the Origin Private File System, such as current Chrome, Edge, Firefox
or Safari. Some private or restricted browsing modes do not, and the demo then says so instead of loading.
Demo-only code is excluded from the native bundles.

## Key features

- **Customers and jobs**: job status pipeline, due dates, history, and call, WhatsApp and directions shortcuts.
- **Photos and measurements**: camera or gallery import; manual lines in metres, centimetres or millimetres;
  move, rename, delete, undo and redo; pinch zoom.
- **Quotes**: lines from measurements or typed in, discount, VAT, requested deposit, revisions and PDF sharing.
  Internal costs and margins never appear on the customer document.
- **Payments**: deposit, partial and final payments; refunds linked to the original payment; voiding with a
  reason; outstanding and overdue balances.
- **Planning**: site visit and installation dates, and today's plan on the dashboard.
- **Backup and restore**: one `.kesfiyat` file containing the database and the original photos.

## Engineering highlights

**SQLite is the source of truth.** All business data lives in a local SQLite database (`expo-sqlite`). Screens
read through small query hooks. Writes go through repository functions that run in transactions. Zustand
holds only UI state: the theme preference, the current toast, and a data-version counter that tells focused
screens to re-read after a write. There is no server and no sync layer.

**One serialized connection.** The database wrapper queues every statement on a single connection. A
transaction is one queue entry (`BEGIN IMMEDIATE … COMMIT`, with `ROLLBACK` on error), so other writes cannot
interleave with it. The backup snapshot (`VACUUM INTO`) waits in the same queue, so it never captures half
a transaction.

**Money is integer arithmetic.** Amounts are stored in kuruş (1/100 lira), rates in basis points, and
quantities in thousandths. Multiplication and division go through one helper. It computes the intermediate
product with `BigInt`, rounds half-up once, and throws rather than lose precision silently. Money never
uses floating-point numbers.

**Measurements are manual and keep their value.** The user draws a line and types the real-world value.
The app does not estimate lengths from pixels, and there is no AI or LiDAR measurement. Line endpoints are
stored in the pixel space of the upright original photo. The editor maps them to the screen
(`screen = image × scale + translation`), so they stay attached to the photo at any zoom level. Drag handles
keep a fixed on-screen size. Moving a line never changes the value the user typed.

**Autosave with undo and redo.** The measurement editor keeps a bounded history of small measurement objects,
never image data. Each drag is one undo step. A serialized save queue writes the changes: one write at a time,
with newer states merged in. "Saved" appears only after SQLite commits. Pending changes are flushed when the
user leaves the editor or the app goes to the background.

**Quotes cannot change silently.** When a quote is sent or approved, the app stores a frozen snapshot of the
lines, the totals, and the company and customer details. Database triggers reject updates to the priced fields
of a locked quote. Changes go into a new revision, and the previously approved revision stays valid until the
new one is approved. Only an approved quote creates a receivable, and one job cannot have two approved quotes.

**Payments are idempotent.** Each payment form carries a request id. A retried request returns the existing
record instead of creating a second one; the same request id with different details is rejected. Before saving, the form's view of the balance is compared with the
database, so two screens that saw the same balance cannot both record the same payment. A payment that has
been refunded cannot be voided while the refund is still valid.

**Schema migrations.** Six versioned migrations run in order. Each one runs inside a transaction together
with its `PRAGMA user_version` update. Migrations are append-only and do not drop user data: when a table has
to be rebuilt, its rows are copied with the same ids and amounts. The app refuses to open a database created by
a newer version.

## Architecture

```mermaid
flowchart TD
  Router["Expo Router screens<br/>src/app"] --> Features["Feature modules<br/>src/features"]
  Features --> Hooks["Query and action hooks<br/>useDbQuery · useAction"]
  Features --> Domain["Domain logic, pure TypeScript<br/>money · quotes · payments · measurements · dates"]
  Features --> Store["Zustand<br/>theme · toast · data version"]
  Hooks --> Repos["Repositories<br/>src/database/repositories"]
  Hooks -. "re-read after writes" .-> Store
  Repos --> Domain
  Repos --> Db["Database wrapper<br/>serialized queue · transactions · migrations"]
  Db --> SQLite[("SQLite<br/>expo-sqlite")]
  Features --> Photos["Photo import<br/>expo-image-picker · expo-image-manipulator"]
  Photos --> Files[("App document storage<br/>original photo, preview, thumbnail")]
  Features --> Pdf["Quote PDF<br/>expo-print · expo-sharing"]
  Features --> Backup["Backup and restore<br/>src/backup"]
  Backup --> Db
  Backup --> Files
  Store --> Kv[("Theme preference<br/>expo-sqlite/kv-store · localStorage on web")]
```

The domain folder has no React Native imports and is covered by plain unit tests. Screens and feature modules
contain no SQL; they pass repository functions to the query and action hooks. Native services such as the file system, printing and sharing sit behind small platform adapters,
so the backup and photo logic also runs in Node during tests.

The web demo is a thin layer on top of the same code. Demo modules live in `src/demo/` and are reached only
through `.web.ts` platform files when `EXPO_PUBLIC_DEMO_MODE=true`, so the native bundles do not contain them.
The layer seeds the sample data through the production repositories, adds the desktop introduction page and an
accessible web dialog, and guards actions that would leave the browser. The build scripts are in
`scripts/demo/`, including a Metro asset plugin that publishes package assets under `/assets/vendor/`, because
Wrangler does not upload folders named `node_modules`.

## Data integrity and financial calculations

A countertop measured at `420 cm` and priced at `3,500.00 TRY` per metre:

```text
420 cm                         = 4.20 m
4.20 m × 3,500.00 TRY          = 14,700.00 TRY excluding VAT
VAT 20%                        =  2,940.00 TRY
Total                          = 17,640.00 TRY
```

Area is not rounded early. The exact product is kept in millionths and rounded once, at the line total:

```text
1,234 mm × 567 mm              = 0.699678 m²
0.699678 m² × 10,000.00 TRY    = 6,996.78 TRY   (not 7,000.00)
```

Business rules enforced by the code:

- The **requested deposit** is a term of the quote. **Received payments** are separate records, and neither
  one updates the other.
- An approved quote is locked. Only a new revision can change it.
- Measurements keep the value the user entered. If a measurement changes after it was used in a quote, the
  quote line is not updated silently: the user chooses whether to update it or keep the current value.
- All amounts are integer minor units. Rounding is half-up: once per line, then once each for the discount,
  the VAT on the discounted subtotal, and the requested deposit.

## Backup and recovery

A backup is a single uncompressed `.kesfiyat` file in POSIX tar format. It contains:
- a consistent database snapshot;
- the original photos with their previews and thumbnails;
- a `manifest.json` with the size and SHA-256 hash of every file.

Backups made by earlier versions of the app can still be restored.

Restoring a backup:

1. The file is read in chunks and checked:
   - archive structure, allowed paths and regular files only;
   - every hash, the manifest and the record counts;
   - the database schema against the app's own migrations.
2. Older backups are migrated in a staging area. Nothing is written to live data until every check passes.
3. A safety backup of the current data is created first. If that fails, the restore does not start. From the
   safety backup until the swap, new changes are refused with a clear message, so none can be lost.
4. The swap is recorded in a journal. If the app is killed in the middle, the next launch rolls back to the
   old data or completes the new state, depending on how far the swap got.

If some original photos were missing when the backup was made, the backup is marked as incomplete, and
restoring it requires a second, explicit confirmation.

SHA-256 is used **only to detect corruption**. Backups are not encrypted or signed, and the app tells the user
so before exporting.

## Tech stack

| Area | Libraries |
|---|---|
| App | Expo SDK 58, React Native 0.88, React 19, TypeScript (strict) |
| Navigation | Expo Router |
| Storage | expo-sqlite, expo-file-system |
| UI state | Zustand |
| Gestures and animation | react-native-gesture-handler, react-native-reanimated, react-native-svg |
| Photos, PDF, sharing | expo-image-picker, expo-image-manipulator, expo-print, expo-sharing |
| Tests | Jest (jest-expo), React Native Testing Library, Node's built-in `node:sqlite` |
| Web demo | Expo Web, expo-sqlite (wa-sqlite WebAssembly on OPFS), Cloudflare Workers static assets |
| Visual review | Expo Web + Playwright (playwright-core with a locally installed Chrome or Edge) |

## Getting started

Requirements:

- Node.js 24 LTS with npm. The project was last verified with Node.js 24.11 and npm 11.6. The database tests
  use the built-in `node:sqlite` module, which needs Node.js 22.13 or later.
- To run it on a phone: the Expo Go app, on the same Wi-Fi network as the computer.

```bash
npm ci
npm start          # Metro on port 8083
npm run lan        # same, reachable from a phone on the local network
```

Scan the QR code in the terminal with Expo Go on Android, or with the camera on an iPhone.

Web demo:

```bash
npm run demo:web      # Expo Web development server in demo mode (port 8085)
npm run demo:export   # production web build in dist-demo/ (not committed)
npm run demo:serve    # serves dist-demo/ locally with the same headers and routing as the hosted demo
```

The hosted demo is deployed from `dist-demo/` as an assets-only Cloudflare Worker
(`npx wrangler@4 deploy --config scripts/demo/wrangler.jsonc`). It has no Worker script and no backend.

The app uses only modules that ship with Expo Go, so the whole workflow is meant to run there. Testing on a
phone so far has been manual and partial; see [Current limitations](#current-limitations) for what has not been
verified on a device. The app icon, the native splash screen and the installed app name only take effect in a
development or production build, and this project has not produced one yet. The `ios/` and `android/` folders
are generated by Expo prebuild and are not committed.

## Testing

```bash
npm run typecheck                     # TypeScript
npm run lint                          # ESLint (expo lint)
npm test -- --runInBand               # Jest
npm run doctor                        # Expo Doctor
```

Performance benchmarks are skipped by default. Run them on demand:

```bash
KESFIYAT_PERF=1 npx jest --runInBand src/database/perf.bench                 # bash
$env:KESFIYAT_PERF=1; npx jest --runInBand src/database/perf.bench           # PowerShell
```

Tests for repositories, migrations, finance and backups run against a real SQLite engine (`node:sqlite`) and
real files on disk, not mocks. The backup suite simulates the app being killed at each step of a restore.

`npm run review:visual -- --flows=<names>` starts Expo Web on a free port and drives the app with Playwright,
one flow at a time in a single browser. The flows cover:
- the end-to-end scenario, quotes and PDFs;
- backups: complete, incomplete, six kinds of invalid files, and files from earlier versions;
- the launch screen and small screens.

On the web, browser-based adapters replace the file system, file picker, camera and share sheet. PDFs are
printed from the production template with Chromium instead of `expo-print`.

The web demo has its own checks, which run against the production build (`npm run demo:export`), either served
locally by `npm run demo:serve` or at the hosted URL. Response headers are never added by the test browser.

```bash
node scripts/demo/verify-assets.mjs --base=<url>   # every file: HTTP 200, same SHA-256 as the build; WASM type and bytes
node scripts/demo/e2e.mjs --base=<url>             # Playwright: Chromium and Firefox, mobile and desktop, light and dark
node scripts/demo/perf.mjs --base=<url>            # first-open timing, cold and warm
```

The end-to-end run covers the sample job, a new customer and job, the sample photo, measurements with units,
undo and redo, adding a measurement to a quote, the PDF preview, approval and deposit, installation planning,
persistence after reload, reset, isolation between browser profiles, and a second tab. It fails on any console
error or warning.

Results of the last full verification (20 December 2026):

| Check | Result |
|---|---|
| TypeScript, ESLint, Expo Doctor (20 checks), `expo install --check` | passed |
| Jest | 809 passed, 3 skipped (performance) |
| Performance benchmarks | 3 passed (Node, synthetic data) |
| Visual review (Expo Web, light and dark) | All 18 flows passed across verification runs (18 December 2026) |
| iOS and Android production export | bundles built; no web demo code in them |
| Web demo assets at the hosted URL (`verify-assets`) | 8 of 8 checks passed |
| Web demo end-to-end at the hosted URL (Chromium and Firefox) | 50 of 50 steps passed, no console errors or warnings |

A production export only checks that the JavaScript bundles build. It is not a native build. **This
verification did not include testing on a physical device or an emulator.**

## Current limitations

- Data is stored only on the device. There is no account, no cloud sync and no multi-device use; backups are
  the only way to move data.
- Measurements are entered manually. The app does not measure anything from the photo.
- Backup files are not encrypted, so anyone who has the file can read it.
- The following have not been verified on a physical device or an emulator: the app icon and splash screen,
  the camera, PDF printing and sharing, backup and restore through the system file picker, and moving data
  from databases created before the current identifiers were introduced. On the web they are replaced by
  test adapters.
- The user interface is available in Turkish only.
- The web demo was checked by hand on one iPhone in Safari (opening the demo, a measurement, creating a customer,
  data after reload). Automated browser tests do not cover Safari: the WebKit build available to the test
  setup on Windows has no Origin Private File System. Other phones and tablets have not been tested.
- The web demo keeps its data in one browser profile. Clearing site data, or a browser that removes storage,
  resets it to the sample data.

## Third-party acknowledgements

- [Inter](https://github.com/rsms/inter) typeface, SIL Open Font License 1.1. The wordmark outlines are
  derived from Inter.
- [Feather](https://feathericons.com) icons via `@expo/vector-icons`, MIT License.
- Kitchen photo used in the screenshots and visual tests:
  [NeONBRAND on Unsplash](https://unsplash.com/photos/kdwahpWYfQo), released under CC0 1.0
  ([Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Blue_white_kitchen_interior_(Unsplash).jpg)).

Details are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The Keşfiyat logo and app icon are original
artwork made for this project.
