# Third-Party Notices

This repository includes the following third-party assets. npm dependencies are listed in
`package.json` / `package-lock.json` and keep their own licenses inside `node_modules`.

## Inter typeface

- Files: `assets/fonts/Inter_400Regular.ttf`, `Inter_500Medium.ttf`, `Inter_600SemiBold.ttf`, `Inter_700Bold.ttf`
- Copyright 2020 The Inter Project Authors (https://github.com/rsms/inter)
- License: SIL Open Font License 1.1 — full text in `assets/fonts/OFL.txt`

## Feather icons

- Rendered through `@expo/vector-icons/Feather` (Feather by Cole Bemis, MIT License).

## Sample and test photo

- File: `scripts/review-visual/fixtures/kitchen.jpg` (1280 × 853, JPEG). Input for the automated visual QA
  scenario, and the sample photo of the web demo (bundled only in the web demo build, `npm run demo:export`).
  It is not part of the native app bundles.
- Source: https://commons.wikimedia.org/wiki/File:Blue_white_kitchen_interior_(Unsplash).jpg
  (original: https://unsplash.com/photos/kdwahpWYfQo, author NeONBRAND)
- License: CC0 1.0 Universal (Public Domain Dedication) — https://creativecommons.org/publicdomain/zero/1.0/

## App icon, splash and brand artwork

- `assets/icon*.png`, `assets/android-icon-*.png`, `assets/splash-icon*.png`, `assets/favicon.png` and
  `assets/brand/kesfiyat.svg` and the vector sources in `assets/brand/source/` are original Keşfiyat artwork
  made for this project (no third-party icons). The wordmark outlines in these SVGs and in
  `src/components/brand/brandPaths.ts` are drawn from Inter (SIL Open Font License 1.1, see above).
- `docs/images/*` are screenshots of this app; the kitchen photo visible in them is the CC0 test photo listed above.
