# Game modules

MATH-POP helps children learn and practice math through games. Each game module defines its own learning goal, rules and interactions. The app provides shared settings, language support, installation, updates and offline access.

`src/app/App.vue` accepts an optional `gameComponent` of type [`GameComponent`](../contracts/game-host.ts) and defaults to `NumberQueueGame`. [Number Queue](#number-queue) is the only game currently included. There is no game catalog or runtime plugin installer.

Every game entry must accept the host props and expose the game API. Vue components satisfy this contract through their public types without inheriting a base class. Check a concrete entry with `satisfies GameComponent` so TypeScript preserves its own type. Future registry loaders must return a module whose default export meets the same contract.

Keep each game's model, rules, configuration, composables, components, styles and assets under `src/games/<game>/`. Use relative imports inside that game, `@/` for shared modules and explicit `.vue` extensions. Shared UI components must not depend on game state. If more games are added, the intended approach is to discover trusted descriptors at build time and lazy-load one game at a time. That would also require style isolation, cleanup and offline update tests.

## Number Queue

Children look for two numbers whose sum or difference equals a target from 1 to 10. The two operations and six illustrated themes are options within this game. The target range, moving pieces and track are specific to Number Queue.

`number-queue/model/` is independent of Vue. `rules.ts` computes valid pairs and the round profile, `track.ts` generates and samples SVG paths, `engine.ts` owns simulation state, `config.ts` holds tuning values and `types.ts` defines contracts. `composables/useGame.ts` connects the only simulation clock to the UI. A frame advances at most 250 ms and discards any excess.

The ready screen shows a deterministic example. `RoundSetupDialog.vue` edits a draft with `ThemePicker.vue`. Confirmation starts a round. Cancelling leaves the model unchanged. Restart and replay return to the ready screen with the last confirmed choices. Reloading restores addition, target 10 and the forest.

Both operands range from 0 to 10. Subtraction uses larger minus smaller. The number of valid unordered pairs determines the profile.

| Pairs     | Turns | Entry batch | Total pieces |
| --------- | ----- | ----------- | ------------ |
| 1–2       | 0     | 2           | 10           |
| 3         | 1     | 6           | 20           |
| 4         | 2     | 6           | 30           |
| 5         | 2     | 6           | 40           |
| 6 or more | 3     | 6           | 50           |

For subtraction targets 1–3 the engine splits the pieces into two finite pools and opens the second when the first runs out. It holds back any pair that could let a correct choice strand an unmatched piece, then tries it again in a later batch. Unopened stock counts toward `remainingToSpawn`. Progress is `clearedBalls / totalBalls`. Difficulty changes only the base speed. Normal travel can reach twice that speed and returns to the base speed in the last quarter.

## Presentation and input

Inside `number-queue`, name components and composables by responsibility, such as `useBoardScale` and `useAudio`. Reserve `queue` for the moving sequence of number balls. Keep the full game name in the entry point.

- `NumberQueueGame.vue` connects the model to the board and game dialogs. The mounted SVG provides the geometry before the first round.
- `GameBoard.vue` renders the track, entrance, exit and danger colors. `NumberBall.vue` renders each stable ID as a button with a separate numeric label.
- `GameHud.vue` presents progress, the equation and the settings or pause button. Zero is a valid operand. Only an absent operand leaves a blank.
- `GameDialogs.vue` handles pause and outcomes. Restart ends the paused round and opens the chooser directly with the previous selection. On loss, the model stops immediately and the board sweeps the visible balls along the track before showing the result. With reduced motion enabled, the board highlights the stationary balls and the exit for 1,200 ms. The board ignores input during either transition. Changing the motion preference during a transition ends it without replaying it. `useFocus` restores focus after DOM changes and checks stale requests. `UiModal` owns the keyboard focus loop.
- `useFeedback` manages temporary decoration and reduced motion. Cancel timers, observers, frame requests and event listeners when their owner unmounts. Decorations must never advance the model.

## Error feedback

Each theme has seven runtime SVGs mapped by `theme-assets.ts`. An incorrect pair activates a short cost measured in simulation time.

| Theme          | Effect                          | Duration |
| -------------- | ------------------------------- | -------- |
| Forest         | Delay new selections            | 1,500 ms |
| Orchard        | Freeze selection of the two IDs | 1,600 ms |
| Station        | Multiply normal speed by 1.75   | 1,800 ms |
| Energy station | Delay new selections            | 1,500 ms |
| Ocean          | Freeze selection of the two IDs | 1,600 ms |
| Workshop       | Multiply normal speed by 1.65   | 1,800 ms |

A countdown at the entrance shows how long the effect will last. It updates in four steps with reduced motion enabled. A selection delay grays out all balls. Ice and a lock mark each frozen ball. Arrows along the track show the direction of accelerated travel.

Each frozen ID keeps its own expiry. Frozen pieces keep moving. Repeated speed penalties refresh a deadline without stacking multipliers. Pausing suspends expiry. Restart and terminal states clear penalties. The UI reads `GameSnapshot.penalty` directly and keeps pause and restart accessible.

## Shared UI, language and offline recovery

The app shell renders its header, the active game and the open host dialog, either `PwaDialogs` or `SettingsDialog`, as siblings. The header owns the MATH-POP logo and the app status button. Each game keeps its own controls clear of the header and does not provide a slot for it.

`App.vue` creates one `usePwa()` instance. `PwaDialogs` receives it through the `pwa` prop and handles installation, updates, cache retries and navigation directly. The shell coordinates focus with [`usePwaFocus`](../app/composables/usePwaFocus.ts). Keep PWA services, components and cache logic out of `src/games/`. Game and host dialogs share `UiModal`.

Import `GameHostProps` and `GameHostApi` as types from [`@/contracts/game-host`](../contracts/game-host.ts) in each game entry.

- **Host to game.** Use `defineProps<GameHostProps>()`. While `obscuredByHost` is true, keep the game surface inert, yield focus, dismiss round setup, hide game dialogs and suppress new transitions and feedback. Apply these safeguards to every host panel.
- **Game to host.** Use `defineExpose<GameHostApi>()`. Report start-screen readiness through `ready`. Set `obscured` when a game dialog or transition covers the host controls. Provide `pauseReason` as a diagnostic string while play is paused and `null` otherwise. Implement the optional `escape()` if the game supports cancellation with the Escape key. Keep the game surface inert during dialogs and the final fall.
- During play, `pauseForStatus()` must pause the round and report success before the host opens app status. Closing it returns to the pause menu. Keep game focus in `useFocus`. On the start screen, closing app status restores focus to its button. Only the start screen offers updates, which require confirmation.

### App settings

The app shell owns the settings dialog and the shared language, sound and difficulty preferences. Each game maps difficulty to its own behavior. Number Queue changes speed on start or resume. The app reads the legacy `numberQueueDifficulty` when no valid `difficulty` exists. Only Save writes the shared fields, preserving existing keys.

Inject `APP_SETTINGS_KEY` from [the settings contract](../contracts/settings.ts) to read the current preferences through `settings.value`. The game owns the trigger. Call `openSettings()` when play is safe to interrupt. If it returns `true`, restore focus to the trigger after the shell releases focus. Number Queue reads `isOpen` to preserve the appearance of the inert start button behind the settings dialog. Expose `isSoundUnavailable` if the game detects an audio failure.

To supply game-specific fields, call `openSettings(ExtraFields)` with a component that satisfies `SettingsExtension`. It must mount without required props. Keep edits in a local draft and expose a synchronous `save()` method to commit them. The shell renders the component inside its existing dialog and invokes its method once on Save, even if the user retries a failed storage write. Cancel and Escape discard the unsaved draft by unmounting it. Number Queue supplies no extra fields.

### Translation ownership

- Keep the app shell, orientation hint, PWA, recovery text, shared settings and common actions such as Cancel in [the app catalogs](../i18n/locales/).
- Keep each game's copy in `src/games/<game>/i18n/locales/`. [Number Queue](number-queue/i18n/locales/) owns its instructions, controls, progress, themes, feedback and results. Any fields added by a game use that game's catalog.
- Use one UTF-8 JSON file per language in each scope. Match the English keys and named placeholders in every translation. App catalogs contain `lang` and `messages`. Game files start directly with message groups. Keep game keys local so another game can reuse the same names without modifying shared catalogs or other games.

`src/main.ts` installs one Vue I18n instance. In Number Queue, use `useGameI18n()` and call `gameT` for game keys and `t` for shared keys when rendering. Keep keys in static configuration. The game passes the selected text and named values to Vue I18n's `rt`, falling back to its own English entry for a missing key. Never merge game messages into the global composer.

`resolveBrowserLocale` selects a catalog independently of the full locale used by `n` for numbers. For example, preferences `['fr-CA', 'de']` select German text and Canadian French number formatting with the current catalogs. Follow the selected catalog even when the number locale stays the same. The page title and document language follow the actual translation.

Bundle both sets of messages for offline use. The worker and `src/pwa/recovery/` read only the shared catalogs and must not import any game. The worker serves escaped static HTML with a native retry action. The independently cached Vue entry enhances it only after successful mounting.
