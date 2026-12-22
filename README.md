# MATH-POP

MATH-POP helps children aged 4–9 learn and practice math through play. Each game focuses on a math skill and gives children immediate feedback as they try different answers.

The app works in English, German and Simplified Chinese. It is designed for portrait screens and can be installed as a progressive web app (PWA). Once the app has finished preparing for offline play, children can use it without an internet connection.

## Current game: Number Queue

MATH-POP currently includes one game, [Number Queue](src/games/README.md#number-queue). Children explore how different pairs of numbers can produce the same result.

1. Choose one of six illustrated scenes, a target from 1 to 10, and addition or subtraction.
2. Tap two moving numbers to complete the equation. For a target of 5, try **2 + 3** or **8 − 3**, depending on the operation. For subtraction, tap in either order. The larger number appears first.
3. Clear all the pairs before the leading number reaches the exit.

## Settings and sound

Open the gear beside the equation before starting, or open Settings from the pause menu. Language, sound and difficulty are [app-wide preferences](src/games/README.md#app-settings). In Number Queue, Easy, Medium and Hard change the speed on start or resume without changing the route or number of balls. The default is Medium. Choose Automatic to follow browser preferences, or select a language directly.

The app saves these preferences in local storage for this site. Clearing site data resets them. If storage is unavailable, the app applies the choices for the current session and displays a warning.

Sound effects are on by default. Number Queue uses Web Audio to synthesize short, original tones for arrivals, matches, mistakes and the end of the track. Each theme has its own arrival sound. The game uses no external sound recordings, music tracks or audio downloads.

## Run locally

This repository includes the Vue 3 and TypeScript app, runtime assets, Vite build tools and tests. No account, backend, design files, companion repository or environment file is required to play locally.

Use the Node.js and npm major versions listed in the `engines` field of [`package.json`](package.json). Local installs accept other minor and patch releases within each supported major.

CI uses the exact Node.js version from [`.node-version`](.node-version) and the exact npm version from `packageManager` in `package.json`. To match CI locally with nvm, run `nvm install "$(cat .node-version)"` and `nvm use "$(cat .node-version)"`. If needed, install the npm release specified by `packageManager` in that Node environment.

Run these commands from the directory containing `package.json` after cloning.

```sh
node --version
npm --version
npm ci
npm run dev
```

Open the local URL printed by Vite. Choose **Tap to start**, confirm your choices and play. Stop the server with Ctrl+C. The first dependency install requires registry access or a populated npm cache.

## Build and preview the PWA

The `version` field in [`package.json`](package.json) identifies the `math-pop-game` release. Each production build also has an ID shared by the HTML and service worker. By default, Vite hashes the application sources, public assets, package metadata, lockfile, HTML entry, Vite configuration and [`tsconfig.json`](tsconfig.json), which defines the shared `@/*` source alias. A change to these inputs can trigger a PWA update without a version bump.

```sh
npm run build
npm run preview
```

Open the preview URL printed by Vite. Use the production preview to test service workers. Open **App status** in the top right and wait for the offline-ready message before disconnecting and reloading the same origin. **Back** from installation instructions returns to app status. Opening app status during play pauses the round. Close the panel and select **Keep playing** to resume. Updates are offered only on the start screen. Installation depends on browser and platform support. For hosting, serve `dist/` at the origin root over HTTPS. The manifest, worker and recovery paths assume `/`.

If offline setup stalls, open **App status** and choose **Try again** when it appears. The game remains playable online while offline setup runs.

- **First setup.** The app waits up to 15 seconds for registration lookup and registration together, then up to 60 seconds for the first worker to become active. These limits release the interface. The browser may still finish registration in the background. Checking for an update does not invalidate a working offline copy.
- **Opening the game.** Once the service worker controls the page, cache repair and replacement page checks share an 8-second deadline. If no usable page is available, the worker serves the local recovery page. A separate request for a missing precached asset also has an 8-second network limit.
- **Installation, updates and manual repair.** Each resource download has a 45-second limit, including the response body. Manual repair can take longer than a minute overall. Each completed resource check renews the client's 60-second inactivity deadline for manifests of up to 256 resources. Only a final reply for the current build can confirm readiness. Older workers that send no progress must reply within 60 seconds.

For a controlled build, set `APP_BUILD_ID` in the build process, for example `APP_BUILD_ID=local-build npm run build`. Use 1–80 ASCII letters, digits, dots, underscores or hyphens. An unset or empty value selects the default content hash. Use a distinct ID for each different build. Serve the entire output together at the same origin and scope. Check the `math-pop-build` meta tag in `dist/index.html` to identify the build.

## npm scripts

| Command                         | Purpose and prerequisites                                                                                                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run dev`                   | Start Vite with hot reload.                                                                                                                                                                |
| `npm run build`                 | Type-check and create `dist/`, including the service worker and the independent recovery entry.                                                                                            |
| `npm run preview`               | Serve the existing production build locally. Run the build first.                                                                                                                          |
| `npm run check`                 | Run lint, formatting verification and type checking in order. Does not run tests.                                                                                                          |
| `npm run lint`                  | Run Oxlint, inspect embedded JavaScript in HTML and source files, then check Promise handling with type information. Warnings fail the run.                                                |
| `npm run format -- src/main.ts` | Rewrite the specified file or directory with Prettier. Supply paths after `--`.                                                                                                            |
| `npm run format:check`          | Check formatting without writing files.                                                                                                                                                    |
| `npm run typecheck`             | Check Vue and TypeScript, then check `src/sw.ts` and `src/pwa/worker/` with WebWorker types and no DOM globals. Neither step emits JavaScript.                                             |
| `npm test`                      | Run the Vitest suites once, including model, component, lifecycle, localization, PWA and tooling tests.                                                                                    |
| `npm run test:coverage`         | Run Vitest with V8 coverage for Number Queue's `model/rules.ts` and `model/engine.ts` only. The percentage excludes the rest of the project.                                               |
| `npm run test:foundation`       | Check tool versions, dependency pins, lockfile, scripts and project structure.                                                                                                             |
| `npm run test:build`            | Check the production files in `dist/` after `npm run build`. The check reads the build ID automatically.                                                                                   |
| `npm run test:e2e`              | Run Playwright against a production preview. See the browser prerequisites below.                                                                                                          |
| `npm run i18n:registry`         | Show help without writing files. Pass `-- --remote` or `-- ./language-subtag-registry.txt` to regenerate the checked-in offline snapshot. See the [registry guide](docs/i18n-registry.md). |

## Testing

Choose the runner first, then the feature under test.

| Path                         | What goes here                                                                                                                                     | How to run                        |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `tests/unit/`                | Vitest `*.test.ts` files. Use `app/`, `i18n/` or `pwa/` for shared features, `architecture/` for module boundaries and `tooling/` for build tools. | `npm test`                        |
| `tests/unit/games/<id>/`     | Tests for one game. For example, Number Queue has `model/`, `composables/`, `ui/`, `contracts/`, `assets/` and `i18n/`.                            | `npm test`                        |
| `tests/e2e/`                 | Playwright `*.spec.ts` files. Put startup and shared browser flows in `app/`, and gameplay in `games/<id>/`.                                       | `npm run test:e2e` after building |
| `tests/fixtures/shared/`     | App-wide samples and helpers, such as PWA servers and dialog assertions. Keep these independent of individual games.                               | Imported by tests or scripts      |
| `tests/fixtures/games/<id>/` | Game-specific data and helpers, including combined reference files that contain expectations for that game.                                        | Imported by tests                 |
| `scripts/checks/`            | Standalone Node.js checks for the project and production output.                                                                                   | See below                         |
| `scripts/manual/`            | Optional checks for an installed PWA in a visible Chromium window.                                                                                 | Run separately                    |

For a new game, use its `src/games/<id>/` directory name in both test trees and in the fixture tree. Create only the folders you need. Keep each fixture in one place, even when both runners use it. Game fixtures can import shared fixtures. Neither runner collects the standalone or manual checks.

### Standalone and manual checks

- `npm run test:foundation` runs [`scripts/checks/foundation.mjs`](scripts/checks/foundation.mjs) to check the toolchain and repository structure. CI runs this command too. The release version must be valid SemVer and match both the top-level version and the root package in `package-lock.json`.
- Pin direct dependencies to exact stable versions. Update both the manifest and lockfile together. The check compares each declaration with the lockfile root and its resolved package. The `typescript` development dependency pins the official npm alias. The underlying compiler must be a stable release of the major version named by that alias.
- After `npm run build`, run `npm run test:build`. The [build check](scripts/checks/build.mjs) reads `math-pop-build` from `dist/index.html` and checks the application bundle and service worker against it. It also checks the manifest, icons, local resources and recovery bundle. To inspect another output directory, run `npm run test:build -- <directory>`. Installation and offline launch still need browser tests.
- With Playwright Chromium installed and a graphical session available, run `node scripts/manual/install-check.mjs dist OUTPUT NEW_PROFILE BUILD_ID` to inspect installation and offline launch. Use a separate output directory for reports and screenshots and a fresh, nonexistent profile path. Never pass a personal browser profile. The script imports `paint-check.mjs` to sample the rendered board.

### Lint and automated checks

The two Promise rules live in [`.oxlint-promises.json`](.oxlint-promises.json). The main Oxlint configuration extends this file and keeps the full correctness category enabled. The type-aware passes use it directly to check only those two rules. They use `oxlint-tsgolint` to check `src`, `tests` and `scripts/manual` for `typescript/no-floating-promises` and `typescript/no-misused-promises`. This catches missing `await` on asynchronous Playwright and Vitest assertions and Promise-returning callbacks passed to void parameters. The full regular lint pass runs separately.

For Vue components, `scripts/lint-vue-promises.mjs` applies both rules to the virtual TypeScript generated by the language plugin bundled with `vue-tsc`. This includes the script blocks and template expressions represented by the plugin. The check runs in a temporary project and reports the original Vue source line when available. Diagnostics on generated wrappers show a virtual line instead.

Vue observes rejections returned by native event handlers. If a generated event wrapper expects a void callback, use a typed listener object with `v-on` to preserve the returned Promise. In a multi-statement handler, handle any Promise whose result is discarded.

The normal local checks are `npm run check`, `npm test`, `npm run test:foundation`, `npm run build` and `npm run test:build`. Browser tests are separate.

```sh
npx playwright install chromium firefox webkit
npm run build
npm run test:e2e
```

Vite and Playwright share the local host and ports in [`server.config.json`](server.config.json). Stop any stale preview before running it. Select a spec and browser with `npm run test:e2e -- tests/e2e/games/number-queue/geometry.spec.ts --project=chromium`. Use `npm run test:e2e -- --list` to inspect test discovery.

The [CI workflow](.github/workflows/ci.yml) runs these checks and all three browsers on pushes to `main` and on pull requests. On Linux, use `npx playwright install --with-deps chromium firefox webkit` to install browser system dependencies too. If the browser suite fails in CI, download the `playwright-report` artifact within seven days to inspect the report and traces.

The browser suite runs without manual build variables. Rebuild `dist/` after changing the application.

- `short-pwa-focus.spec.ts` checks the served page against the `math-pop-build` tag in the local `dist/index.html`. Set `QA_APP_BUILD` to require a specific ID.
- `pwa.spec.ts` serves two production builds on one loopback origin. Build B is your current `dist/`. Each PWA test worker builds A from a temporary copy of the current application with a distinct ID and icon metadata. Vite generates both workers and cache revisions. The test removes the temporary copy on teardown. This checks an update between compatible builds of the current game.
- To test a specific upgrade, supply all four variables together. Set `QA_PWA_DIST_A` and `QA_PWA_DIST_B` to the build directories and `QA_PWA_BUILD_A` and `QA_PWA_BUILD_B` to their exact HTML build IDs. Both builds must support the current setup dialog, default 50-ball round and cleared-count progress bar. The six icon files must have different revisions between builds.

## Code map

- [Game architecture](src/games/README.md) explains the model, UI, theme rules and lifecycle.
- `src/app/App.vue` owns the shell and the single PWA controller. See the [game boundary](src/games/README.md#shared-ui-language-and-offline-recovery) before changing an entry component.
- `src/i18n/locales/` holds the shared messages for the app, PWA and recovery page. Each game keeps its own messages in `src/games/<game>/i18n/locales/`. Both use one bundled JSON file per language. See [translation ownership](src/games/README.md#translation-ownership). The [example registry](docs/examples/language-subtag-registry.example.txt) is only a format sample.
- `src/services/pwa.ts` exposes the app's `usePwa` API. `src/pwa/client/` handles installation prompts, worker messaging, registration, offline checks and safe reloads after updates.
- `src/sw.ts` registers routes and handles messages. `src/pwa/worker/` validates resources, checks and repairs the cache, fetches a replacement shell and handles updates. `src/pwa/recovery/` provides the fallback page.
- `tests/` contains executable tests and independent reference data. `public/icons/` contains the install and browser icons.

The npm package is marked `private` to prevent accidental publication to npm. This does not affect a Git checkout or a static web build.

## How this project was built

This is an agent-first project. AI agents wrote most of the code, working in defined roles such as product, design, engineering and QA, with a human setting the direction and making the final decisions. The roles, skills and workflow are available in [math-pop-agents](https://github.com/sunweiye/math-pop-agents). You do not need that repository to run or change this app.

## License

MATH-POP is released under the [MIT License](LICENSE). Third-party dependencies keep their own licenses.
