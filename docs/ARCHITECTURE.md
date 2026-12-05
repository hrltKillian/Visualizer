# Architecture — Visualizer

> Plan du visualizer musical YouTube (Vite + TypeScript + three.js WebGPU) approuvé le 2026-12-05 : c'est la référence de chaque phase ; les décisions ultérieures vont dans [`decisions.md`](decisions.md).

## 1. Contexte

Le dossier `Visualizer/` est vide. Objectif : coller un lien YouTube (ou déposer un fichier audio) et obtenir un visualizer 3D plein écran de très haute qualité. Le visuel doit être cohérent avec les sons du morceau, entièrement personnalisable et simple à utiliser. Principes non négociables : **KISS, DRY, SRP**.

Tout est planifié avant d'écrire la moindre ligne de code. Ce plan sert de base au fichier `docs/ARCHITECTURE.md`, écrit en phase 0. La livraison se fait par phases testables : 1 branche et 1 PR par phase, squash-mergée automatiquement quand la CI est verte.

Sources du plan :

- **Recherche technique** (décembre 2026) : 8 agents, 4 domaines, chaque rapport revérifié par un agent sceptique.
- **Conception** : 3 architectes indépendants (minimaliste, évolutivité, qualité visuelle), 2 juges, une synthèse, puis un critique de complétude. Ses corrections sont intégrées ci-dessous.
- **Détails techniques complets** (notes TSL par variante, formules DSP, arguments yt-dlp…) : conservés dans le journal de conception local de l'auteur ; les décisions qui en découlent sont reportées dans `docs/decisions.md`.

## 2. Décisions validées

| Sujet             | Décision                                                                                                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Usage             | Local, perso, Mac M4, navigateurs Chromium (Chrome, Arc, Brave, Edge). Safari/Firefox en best-effort via le repli WebGL2. UI en anglais.                                     |
| Audio YouTube     | Plugin Vite (même process, même origine) qui lance `yt-dlp`. Récupère la piste audio seule (webm/opus ou m4a, sans ffmpeg) + métadonnées + miniature, mises en cache disque. |
| Autres sources    | Fichier audio local (glisser-déposer + bouton), même pipeline.                                                                                                               |
| Affichage         | Visualizer plein écran, pas de vidéo. Titre, artiste et miniature en surimpression.                                                                                          |
| Analyse           | Le morceau entier est analysé à l'avance dans un Worker (1 à 3 s). La lecture échantillonne ensuite une timeline précalculée. Normalisation relative au morceau.             |
| Structure (drops) | Director en phase 9. Emplacements réservés dès la phase 0.                                                                                                                   |
| Profils           | Auto, Electronic, Hip-hop, Rock/Pop, Calm. Auto = calibration à partir des statistiques du morceau, sans IA.                                                                 |
| Rendu             | three.js r187 `three/webgpu` + shaders TSL + post-process officiel (repli WebGL2 automatique).                                                                               |
| Qualité           | Sélecteur manuel Max/High/Medium/Low, défaut Max, plafond DPR.                                                                                                               |
| Composition       | Couches empilables (5 types, 19 variantes) + presets.                                                                                                                        |
| Son → visuel      | Une source + une intensité par paramètre animable, avec des défauts soignés.                                                                                                 |
| Couleurs          | Palettes prédéfinies, éditeur, palette auto depuis la miniature, couleurs vivantes (la teinte évolue).                                                                       |
| Sauvegarde        | Auto-save, bibliothèque de presets nommés, export/import JSON, lien partageable.                                                                                             |
| Extras            | Plein écran, UI et curseur auto-masqués, raccourcis (AZERTY-safe), file d'attente + historique, Media Session, Wake Lock.                                                    |
| Export vidéo      | Un seul exporteur, rendu image par image HQ. MP4 H.264+AAC (repli WebM). Formats 16:9, 9:16, 1:1, jusqu'à 4K, 30 ou 60 fps.                                                  |
| UI                | Shell sur-mesure (sombre, verre dépoli) + panneau Tweakpane thémé pour l'avancé.                                                                                             |
| Outillage         | Node 24 LTS, pnpm, Vite 8.4, TypeScript 7 strict, Biome 2.6, Vitest 5.                                                                                                       |
| Git               | `github.com/hrltKillian/Visualizer` (public). PR par phase, squash auto quand le check `check` est vert.                                                                     |

## 3. Les 10 règles qui tiennent l'architecture (un seul mécanisme par besoin)

1. **Un seul pipeline audio.** Analyse hors ligne → `FeatureTimeline` → échantillonnage sans état au temps entendu, plus enveloppes basées sur `dt`. Pas d'`AnalyserNode`.
2. **Un seul moteur de schéma** (`ParamDef`, 4 types : `number`, `rate`, `select`, `toggle`). Il produit les défauts, la validation (`sanitize`), les uniforms GPU, les contrôles natifs et les lignes Tweakpane. Il sert pour les couches, le post-process, la palette et les réglages utilisateur.
3. **Une seule formule de modulation** : `v = clamp(base + amount·(max−min)·signal·k, min, max)`.
4. **Les couches ne réagissent à l'audio que par** leurs paramètres modulés, les tableaux partagés (spectre, waveform, historique), l'horloge de beat, et des événements choisis via un paramètre `trigger` remappable. Aucune lecture brute cachée.
5. **Un seul mécanisme de composition.** Chaque couche a sa passe HalfFloat. Un compositeur TSL fusionne les passes (mode de fusion et opacité en uniforms). Le graphe crossfade à 2 emplacements est permanent. Puis une seule chaîne de post-process.
6. **Une seule palette** : `palette(t)` lit une LUT 256×1 interpolée en OKLab. Les « couleurs vivantes » sont de simples paramètres de palette modulés.
7. **Un seul sérialiseur** : `parsePreset = sanitize(migrate(json))`. Il sert à l'auto-save, à la bibliothèque, aux fichiers et au lien partagé.
8. **Un seul exporteur** (mediabunny, hors ligne, image par image). Il réutilise le moteur live en mode taille verrouillée.
9. **Déterminisme par construction.** Clock (temps réel ou pas fixe), RNG seedé, pulses analytiques, texture d'historique, traînées dérivées de `dt`, grain seedé par numéro d'image. Pas de TSL `time` ni `film()`. Biome et un test d'architecture l'imposent.
10. **Un preset = le LOOK uniquement** (couches, post, palette, seed). Profil, intensité, réactivité, vitesse, qualité, décalage AV et sécurité sont des **réglages utilisateur**.

## 4. Architecture

### 4.1 Arborescence

```
Visualizer/
├─ .github/workflows/ci.yml        # job id ET name "check" (= check requis par la ruleset)
├─ .github/pull_request_template.md
├─ .nvmrc (24) · .gitignore · biome.json · package.json · pnpm-lock.yaml
├─ tsconfig.json (client) · tsconfig.node.json (server, shared, vite.config.ts)
├─ vite.config.ts                  # plugins [localApi()], server.cors false, worker es, test config
├─ index.html                      # <div id="app"><div id="stage"/><div id="ui"/></div>
├─ README.md                       # prérequis (brew install yt-dlp), commandes, dépannage par ErrorCode, note usage perso
├─ docs/ARCHITECTURE.md            # ce plan : concepts, contrats, règles, recettes d'extension, abstractions rejetées
├─ docs/decisions.md               # journal : versions figées, résultats des spikes, ms GPU mesurés
├─ spikes/                         # phase 0 uniquement, jamais importé par src, supprimé par la phase qui le remplace
├─ shared/                         # isomorphe (ni DOM, ni Node) : youtube.ts errors.ts api.ts limits.ts (+ tests)
├─ server/                         # Node, dans le process Vite : plugin router guard config health ytdlpArgs ytdlp ytdlpOutput cache load jobs (+ tests, fixtures)
├─ src/
│  ├─ main.ts                      # racine de composition : câblage uniquement
│  ├─ core/                        # pur : math rng clock store storage debounce
│  ├─ app/                         # state settings actions session frameStep loop bindings trackSwitch playerSync persist toasts backend queue (director en phase 9)
│  ├─ audio/                       # apiClient sources decode player mediaClock
│  ├─ analysis/                    # DSP pur, en Worker : types fft hann bands stft normalize onsets beats stats analyzeTrack analyze.worker runAnalysis (sections en phase 9)
│  ├─ features/                    # échantillonnage pur : sources types sampling envelope waveform flashLimiter profiles sampler demoTimeline
│  ├─ params/                      # pur : schema modulation paramSet sanitize
│  ├─ color/                       # pur : oklab bake extract palettes palette.params resolve
│  ├─ presets/                     # pur : types migrate sanitize serialize changes library shareUrl builtins + fixtures/
│  ├─ engine/                      # seul endroit (avec gpu/ et layers/*.ts) qui importe three
│  │  └─ types renderer viewport quality debugStats sharedNodes paramUniforms paletteTexture timelineTexture layerStack compositor post.params post engine
│  ├─ gpu/tsl/                     # helpers TSL sans état : audio palette space noise sdf shading raymarch fullscreen blend sample post
│  ├─ layers/                      # types common.params catalog (pur) registry + background/ spectrum/ particles/ terrain/ abstract/
│  │                               # chaque variante = <nom>.params.ts (pur) + <nom>.ts (TSL)
│  ├─ export/                      # chunk chargé à la demande, seul import de mediabunny : types formats codecs grab exporter
│  ├─ platform/                    # fullscreen wakeLock mediaSession reducedMotion
│  └─ ui/                          # styles/ dom toasts errorCard landing loading transport trackInfo dropzone startGate
│                                  # linkField pasteLink recentRow healthBanner backendHealth copyButton
│                                  # controls/{fromSchema,simpleControls,presetPicker,palettePicker} shortcuts helpOverlay autoHide queueDrawer exportDialog
│                                  # panel/tweakpane.ts (SEUL import de tweakpane) + panelHost + {layers,post,palette,settings,library,debug}Section.ts
└─ tests/architecture.test.ts      # frontières d'import, tokens interdits, parité catalog↔registry, presets intégrés stables, limites
```

### 4.2 Flux de données

**Chargement :**

1. URL ou fichier → `session.load(source)` (avec `AbortController`).
2. YouTube : `POST /api/tracks {id}` renvoie un flux NDJSON (étapes, progression, fin) → récupération des octets audio + `TrackMeta`. Fichier : `file.arrayBuffer()`.
3. Vérification de durée sur `loadedmetadata` **avant** décodage.
4. `decodeForAnalysis` : mono 32 kHz.
5. Worker `analyzeTrack` → `FeatureTimeline`.
6. `createSampler(timeline, profile)` + `engine.setTimeline`.
7. Lecture.

**Chaque image** (`frameStep.step(tick)`, la même en live et en export) :

1. `sampler.sample(tick)` → `FeatureFrame`.
2. Hooks (le Director viendra ici).
3. `engine.render({tick, frame, settings, profile})`, qui fait :
   - évaluation des `ParamSet` (modulation) → uniforms ;
   - `update()` des couches ;
   - passes des couches → compositeur → post-process → canvas.

**Édition :** UI → `actions` → `store` → `bindings` → `engine.apply(preset)`.

- `classifyChange` renvoie `values` ou `structure`.
- `values` : `setState` des `ParamSet`, effet à l'image suivante, sans recompilation.
- `structure` : `prepare` (build + compile + warm) puis `transition` (crossfade).

**Export :** pause → `lockSize` → `reset` → `FixedStepClock` → la même boucle `frameStep` → `grab` → encodeur mediabunny → fichier.

## 5. Contrats clés (écrits en phase 0, en fichiers type-only)

Conventions : `erasableSyntaxOnly` (pas d'enum, namespace ni parameter properties), unions dérivées de tableaux `as const`, imports `.ts`, `import type` autorisé partout (seuls les imports de valeurs sont contrôlés).

```ts
// shared/youtube.ts
type VideoId = string & { readonly __brand: 'VideoId' };   // /^[A-Za-z0-9_-]{11}$/
parseYouTubeInput(input): { ok: true; id: VideoId; start?: number } | { ok: false; reason: 'empty'|'not-youtube'|'no-video-id'|'playlist-only' }
// watch?v= · youtu.be · shorts · embed · live · v/ · music. · m. · nocookie · ID nu · t=/start= ; list/si/index ignorés
// shared/errors.ts — ERROR_CODES as const + ERROR_TEXT {title, message, action: copy|retry|back}
// INVALID_URL PLAYLIST_ONLY FORBIDDEN NOT_FOUND BACKEND_DOWN YTDLP_MISSING JS_RUNTIME_MISSING YTDLP_OUTDATED YT_BLOCKED
// BOT_CHECK VIDEO_UNAVAILABLE VIDEO_PRIVATE AGE_RESTRICTED TOO_LONG_OR_LIVE NETWORK UNSUPPORTED_FILE DECODE_FAILED
// ANALYSIS_FAILED GPU_UNAVAILABLE DEVICE_LOST STORAGE_FULL EXPORT_UNSUPPORTED EXPORT_FAILED CANCELLED UNKNOWN
// shared/limits.ts — MAX_DURATION_S=1200, HISTORY_TEX_MAX_ROWS=8192 (relation testée), CACHE_CAP_BYTES=2 Gio, AV_OFFSET_MS=250, MAX_LAYERS=8
// shared/api.ts — ROUTES, TrackMeta, HealthResponse, LoadTrackEvent (step|progress|done|error)

// core
interface Tick { time: number /* temps entendu du morceau */; dt: number /* pas d'horloge ≤0.1, continue en pause */;
  frame: number; seeked: boolean; playing: boolean }
interface Clock { next(): Tick }  // createRealtimeClock(heard) | createFixedStepClock(start, fps, { holdS })
interface Rng { next(): number; int(n: number): number }  // createRng(seed), hashSeed(...parts)
interface Store<T> { get(): T; set(patch): void; select<K>(sel, cb): () => void }

// analysis/types.ts — ANALYSIS_RATE=32000 FFT_SIZE=2048 HOP=320 (10 ms) BAND_COUNT=64 WAVE_SIZE=512
CURVE_IDS = ['level','energy','bass','mid','high','brightness','flux']; HIT_IDS = ['kick','snare','hat']
interface FeatureTimeline { version: 1; hop; frames; duration; bandEdgesHz: Float32Array;
  spectrum: Float32Array /* frames×64, 0..1 */; curves: Record<CurveId, Float32Array>;
  onsets: Record<HitId, { times: Float64Array; strengths: Float32Array }> /* tous candidats ≥0.05 */;
  beats: { times: Float64Array; bpm; confidence; downbeat: 0|1|2|3 }; stats: TrackStats;
  sections: readonly Section[] | null /* RÉSERVÉ phase 9 */ }

// features
FEATURE_IDS = [...CURVE_IDS, 'kick','snare','hat','beat', 'beatPhase','barPhase']  // phase 9 ajoute 'build','drop'
interface FeatureFrame { time; dt; seeked; values: Record<FeatureId, number> /* 0..1 */;
  safe: Record<FeatureId, number> /* vue anti-flash */; hits / safeHits: Record<PulseId, number>;
  recent / recentSafe: Record<PulseId, Float32Array>; spectrum; waveform; beat: BeatClock;
  section: SectionState | null /* RÉSERVÉ */ }
interface FeatureSampler { sample(tick): Readonly<FeatureFrame>; setProfile(p: Profile): void /* re-filtre, sans ré-analyse */ }
// Profils = surcharges d'un profil de base explicite (pas de trous dans les Records)

// params
type ParamDef = NumberParam | RateParam | SelectParam | ToggleParam
// communs : label, advanced?, hint? ; number : min max step default mod? safety?('lum'|'motion') rebuild?
// rate : intégré (phase += v·dt·speed) ; select : options, rebuild?, trigger?, safety? ; toggle
interface Modulation { source: FeatureId | 'none'; amount: number /* −1..1 */ }
interface ParamState { values: Record<string, ParamValue>; mods: Record<string, Modulation> }
type ValuesOf<S extends ParamSchema> = …  // Settings = ValuesOf<typeof SETTINGS_SCHEMA> (dérivé, jamais réécrit à la main)

// layers/types.ts
LAYER_TYPES = ['background','spectrum','particles','terrain','abstract']; BLEND_MODES = ['normal','add','screen','multiply','lighten']
interface LayerMeta { id: `${LayerType}.${string}`; type; label; description; params: ParamSchema;
  render: { scale; msaa; depth; cost: 1|2|3; defaultBlend; stateful } }
interface LayerContext { renderer /* dispatch compute uniquement */; backend; quality: QualityProfile; rng;
  shared: SharedNodes; palette(t): Node /* déjà décalée du paletteShift de la couche */; u: Record<string, UniformNode> }
interface FrameContext { tick; motion: number; beat: BeatClock; params: { get(key): number };
  width; height; reducedMotion; events(triggerParam: string): { hit: number; recent: Float32Array } }  // pas de FeatureFrame brut
interface LayerInstance { scene; camera; update?(ctx: FrameContext); resize?(w, h); reset?(); dispose() }
interface LayerImpl { meta: LayerMeta; create(ctx: LayerContext, initial): LayerInstance | Promise<LayerInstance> }

// presets/types.ts — le LOOK uniquement
interface Preset { format: 'visualizer-preset'; version: number; name: string; seed: number;
  layers: { uid; variant; enabled; state: ParamState }[] /* bas→haut, ≤8 */; post: ParamState;
  palette: { source: 'library'|'cover'|'custom'; libraryId /* palettes intégrées uniquement */;
             custom: { stops; background; accent } | null; state: ParamState } }

// engine/types.ts
interface Engine { readonly backend: 'webgpu'|'webgl2'; get canvas(): HTMLCanvasElement;
  prepare(p: Preset): Promise<StackHandle>;                    // build + compileAsync + warm, sans affichage ; latest-wins
  transition(h: StackHandle, o: { startTime: number; duration: number }): void;  // mix calculé dans render() via Tick
  apply(p: Preset, crossfadeS?: number): Promise<void>;        // values → setState ; structure → prepare + transition
  setPalette(r: ResolvedPalette, fadeS?: number): void; setTimeline(t: FeatureTimeline | null): void;
  setQuality(q: QualityLevel): Promise<void>; lockSize(w, h): () => void; reset(): void;
  render(i: RenderInput): void; stats(): DebugStats; dispose(): void }   // device lost géré EN INTERNE
// app/types.ts
interface FrameStep { step(t: Tick): void; setSampler(s: FeatureSampler): void; addHook(h: FrameHook): () => void }
interface AppState { status: 'idle'|'loading'|'ready'|'error'; step; progress; error; track; preset; presetOriginId;
  dirty; settings; coverPalette; queue; history; exporting: boolean; ui: { drawer; panel; help } }
interface Actions { load, cancelLoad, togglePlay, seek, setVolume, nudgeAvOffset, applyPreset, nextPreset, prevPreset,
  editPreset, savePreset, savePresetAs, renamePreset, deletePreset, favouritePreset, importFile, exportPresets,
  copyShareLink, setSetting, nextPalette, savePalette, enqueue, playNext, dequeue, moveInQueue, deleteHistory,
  toggleFullscreen, toggleUi, openDrawer, openPanel, openHelp, closeOverlay, startExport, cancelExport }
// export/types.ts — ExportOptions {aspect, shortSide 720|1080|1440|2160, fps 30|60, quality, start, end}, ExportPlan, Exporter
// ui — PanelApi (folder/param/modulation/color/button/monitor/refresh/clear/dispose), Shortcut {id, group, label, match, action: keyof Actions}
```

## 6. Audio

### 6.1 Serveur local (`server/`, Node natif uniquement, environ 350 lignes)

**Plugin** `localApi()` :

- `apply: (_, env) => env.command === 'serve' && env.mode !== 'test'`, donc jamais actif pendant le build ni sous Vitest.
- Monté dans `configureServer` et `configurePreviewServer`.
- Rien à l'enregistrement : le cache et la vérification de santé se créent au premier usage.
- `killAll` à la fermeture.
- Config Vite : `server.cors: false`, jamais `--host`, `allowedHosts` par défaut (Vite protège déjà du DNS rebinding).

**Garde** (`guard.ts`, pur, appliqué à toutes les routes `/api`) :

- `Sec-Fetch-Site` ∈ {same-origin, none}, ou `Origin` = `http://<Host>`. Sinon 403.
- Les POST exigent `Content-Type: application/json`.
- Chaque id est revalidé par regex. Le serveur n'accepte jamais d'URL venant du client.

**Routes :**

| Route                           | Rôle                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------ |
| `GET /api/health`               | Version de yt-dlp + runtime JS (deno, sinon node). Mémoïsé 30 s, invalidé sur échec. |
| `GET /api/tracks`               | Historique : `listEntries`, tri par `lastPlayedAt`.                                  |
| `POST /api/tracks {id}`         | Flux NDJSON d'événements `LoadTrackEvent`.                                           |
| `GET /api/tracks/:id/audio`     | Octets audio, avec le bon Content-Type.                                              |
| `GET /api/tracks/:id/thumbnail` | Miniature, même origine (lisible en canvas).                                         |
| `DELETE /api/tracks/:id`        | Supprime l'entrée.                                                                   |

**Désabonnement :** `res.on('close', () => { if (!res.writableEnded) unsubscribe() })`. **Pas** `req.on('close')`, qui tuerait chaque téléchargement dès la lecture du corps de la requête. Testé par un abort réel en plein flux.

**yt-dlp** (`buildArgs` est pur et testé par snapshot) :

- Lancé avec `spawn(path, args, { shell: false, detached: true })`. Pour l'arrêter : kill du **groupe** de processus (`process.kill(-pid)`), puis SIGKILL après 2 s, ce qui atteint aussi les enfants deno/node.
- Arguments : `--ignore-config [--config-locations $VISUALIZER_YTDLP_CONFIG] --no-playlist --newline --progress --no-mtime --progress-template "download:VZP …" -f "bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio" --match-filters "!is_live & duration <=? 1200" --write-thumbnail -o <part>/audio.%(ext)s -o thumbnail:<part>/thumb.%(ext)s --print "after_move:VZM %(.{id,title,artist,track,creator,uploader,channel,duration,ext})j" [--js-runtimes node] -- <URL canonique>`.
- `parseLine` lit les lignes VZP/VZM sur stdout **et** stderr.
- `classifyFailure` transforme stderr en `ErrorCode` à l'aide d'une table de regex et de fixtures.

**Cache** dans `~/Library/Caches/visualizer` (hors racine Vite) :

- Disposition : `tracks/<id>/{audio.<ext>, thumb.<ext>, meta.json}`.
- Téléchargement dans `<id>.<pid>.part/`, puis `rename` atomique.
- Éviction LRU au-delà de 2 Gio (`planEviction` pur). Nettoyage des `.part` des processus morts au premier usage.

**Jobs :** déduplication des requêtes en vol, diffusion aux abonnés, cycle de vie du processus enfant.

### 6.2 Analyse hors ligne (`analysis/`, Worker module, TypeScript pur testé sur signaux synthétiques)

- **Décodage :** `new OfflineAudioContext(1, 1, 32000).decodeAudioData`, puis moyenne mono (environ 7,7 Mo/min). Les octets d'origine restent dans `<audio>` pour la lecture.
- **STFT :** Hann 2048, hop 320 (10 ms), FFT radix-2 réelle avec buffers préalloués.
- **Bandes :**
  - 64 bandes de 30 Hz à 16 kHz, log-espacées, **largeur minimale 1 bin** (linéaire sous environ 150 Hz).
  - Moyenne de puissance en dB, pente +3 dB/octave.
  - Macro-bandes : bass 30–150 Hz, mid 150–2000 Hz, high 2–16 kHz.
  - Détecteurs : kick 40–120 Hz, snare 1–4 kHz, hat 7–16 kHz (heuristiques, affichées comme low/mid/high hits).
- **Normalisation relative au morceau :**
  - spectre : une seule référence p98 et une fenêtre de 48 dB ;
  - courbes : p5 → 0, p98 → 1, percentiles pris sur les seules images audibles (≥ −70 dB), avec un plancher à 48 dB sous le niveau fort et une plage minimale de 12 dB pour les courbes en dB (voir decisions.md, phase 2) ;
  - energy : lissage de 2 s de (level + bass) ;
  - brightness : centroïde, en échelle log de 200 Hz à 8 kHz.
- **Onsets :** log-flux par bande, picking non causal à la librosa (fenêtres max 30 ms, moyenne 100 ms, attente 120/100/60 ms). Tous les candidats ≥ 0,05 sont stockés ; le profil filtre à l'exécution.
- **Beats :**
  - tempo : autocorrélation × prior log-gaussien centré sur 120 BPM ;
  - **tracker par programmation dynamique (Ellis 2007)** → tableau de temps de beats (suit la dérive de tempo) ;
  - BPM = médiane des intervalles entre beats ; confiance calculée ;
  - downbeat : heuristique sur les offsets 0 à 3.
- **Stats** pour le profil Auto : taux d'onsets, plage dynamique, ratio de basses, niveau moyen, flux moyen.
- **Objectif mesuré :** 4 minutes décodées + analysées en < 2,5 s sur M4, inscrit dans `decisions.md`.

### 6.3 Échantillonnage et temps entendu

**`sampler`** : un seul `FeatureFrame` préalloué, zéro allocation par image.

- **Courbes :** interpolation linéaire, puis enveloppe attack/release basée sur `dt`, aux temps du profil. Recalage instantané en cas de seek.
- **Vue `safe` :** attack ≥ 120 ms et release ≥ 250 ms, pulses limités par `keepFlashOnsets` (≤ 3 flashs par fenêtre glissante d'une seconde, WCAG 2.3.1, non désactivable).
- **Pulses analytiques :** `s·exp(−âge/τ)`.
- **BeatClock :** phase, compteur, mesure.
- **Waveform :** fenêtre déclenchée sur le mono décodé.

**`mediaClock`** : `heard = mediaTime lissé − (baseLatency + outputLatency) + avOffset`.

- Latence relue environ une fois par seconde (suit le passage en Bluetooth).
- Correction douce de 10 % si l'écart reste < 50 ms ; au-delà, saut + `seeked`.

**Pause** : `tick.playing = false`. Le temps du morceau, le mouvement et les phases des paramètres `rate` sont gelés : l'image est figée. `dt` continue quand même, donc les crossfades et les modifications de réglages restent visibles en direct.

**Autoplay** : si l'`AudioContext` n'est pas en état `running`, ou si `play()` est rejeté (lien partagé, drop sans clic préalable), on affiche un écran « Click to start ».

### 6.4 Profils (`features/profiles.ts`, surcharges d'un profil de base)

| Profil     | Enveloppes    | τ kick | Seuils kick/snare/hat | Réactivité |
| ---------- | ------------- | ------ | --------------------- | ---------- |
| electronic | bass 5/120 ms | 180 ms | 0,20 / 0,25 / 0,30    | 1,0        |
| hiphop     | bass 8/180 ms | 220 ms | base / 0,20 / base    | 1,0        |
| rockpop    | 12/220 ms     | base   | base / 0,18 / 0,35    | 0,9        |
| calm       | 80/600 ms     | 400 ms | 0,45 / 0,45 / 0,50    | 0,6        |

**Auto** :

1. Choisit un profil de base à partir des stats (règles BPM, confiance, ratio de basses, taux de kicks, plage dynamique).
2. Calibre les seuils : kicks acceptés ≤ 1,1·bpm/60 par seconde, hats ≤ 8 par seconde.

Changer de profil prend quelques millisecondes, sans ré-analyse.

## 7. Rendu

### 7.1 Moteur et composition

- **Renderer :** `WebGPURenderer` importé depuis `three/webgpu`.
  - Options : `alpha: true` (clear alpha 0, sinon les passes sont noires opaques), `antialias: false`, `forceWebGL` avec `?webgl`.
  - Tone mapping AgX. `RenderPipeline` avec `outputColorTransform = false`.
- **Passes :** une `pass()` HalfFloat par couche.
  - `samples` toujours explicite.
  - Échelle de résolution = `hints.scale × quality.layerScale`.
  - Les couches sortent du HDR linéaire prémultiplié.
  - Chaque couche fullscreen est un quad + caméra ortho (`createFullscreenLayer`), ce qui donne la même forme à toutes les couches.
- **Compositeur :** fond `paletteBg`, puis pour chaque couche `blendLayer(acc, sample·opacity, blendIndex)`.
  - Formules prémultipliées : normal, add, screen, multiply, lighten.
  - Le mode de fusion est choisi par un uniform int, donc changer la fusion ou l'opacité ne recompile jamais.
  - Échantillonnage bicubique quand l'échelle < 0,8.
- **Changement de structure :**
  1. `prepare` construit la pile B (avec `setRenderTarget(pass.renderTarget)` puis `compileAsync`) et la réchauffe.
  2. `transition` fait évoluer l'uniform `mix` du graphe crossfade **permanent** à 2 emplacements. Les rôles A/B s'échangent par uniform, donc aucune recompilation du graphe de sortie.
  3. Dispose de l'ancienne pile.
  - Durées : 600 ms pour un changement de preset, 200 ms pour une édition, coupe franche en reduced motion.
  - Les `apply` sont sérialisés en « latest-wins ». Les éditions marquées `rebuild` sont debouncées à 150 ms.
- **Post-process** (nœuds créés **une seule fois**, `build` ne fait que repointer l'entrée) :
  1. **Traînées :** nœud ping-pong maison (environ 30 lignes, décroissance exponentielle depuis `dt`, `clear()` explicite). `AfterImageNode` est banni : il n'a pas de reset et applique un masque dur à 0,1.
  2. **Bloom** (BloomNode officiel), force × `settings.intensity`.
  3. **`chromaticAberration`** (paramètre `motion`).
  4. **Grade :** exposition, flash, saturation 1,15.
  5. **`renderOutput`** (AgX + sRGB).
  6. **Finition :** vignette, grain seedé par `frameSeed` et dither anti-banding. `film()` est banni.
- **Entrées GPU partagées** (`sharedNodes`, écrites uniquement par le moteur) :
  - `uniformArray` spectre (64) et waveform (512), packés en vec4 ;
  - texture d'historique R32F du morceau entier, lue par `historyAt(t, bande)` (déterministe, compatible seek, permet le look-ahead) ;
  - uniforms `time`, `motion`, `beatCount`, `beatPhase`, `glow`, `frameSeed`, `resolution` ;
  - LUT palette.
- **Unités d'écran :** toute taille est exprimée relativement au petit côté (`px(n) = n·min(res)/1080`, dans `gpu/tsl/space.ts`). Un export 720p et un export 2160p ont ainsi le même rendu.
- **Robustesse :**
  - `ResizeObserver` (contentRect) regroupé sur rAF → `setPixelRatio` → `setSize(w, h, false)` ;
  - onglet caché → rendu stoppé ;
  - **perte du GPU gérée dans `engine.ts`** : il recrée le renderer et le canvas dans le même `#stage` puis réapplique preset, palette, timeline et qualité, donc les références externes restent valides. Pendant un export, une perte provoque `EXPORT_FAILED`.

### 7.2 Qualité (manuel, défaut Max)

| Niveau | Plafond DPR | Pixels max | Échelle couches | MSAA | Particules | Pas raymarch | Détail mesh |
| ------ | ----------- | ---------- | --------------- | ---- | ---------- | ------------ | ----------- |
| max    | 2           | 8,3 M      | 1,0             | 4    | 1,0 (262k) | 96           | 1,0         |
| high   | 1,75        | 6 M        | 0,85            | 4    | 0,5        | 72           | 0,75        |
| medium | 1,5         | 4 M        | 0,7             | 2    | 0,25       | 56           | 0,5         |
| low    | 1           | 2 M        | 0,5             | 0    | 0,125      | 40           | 0,35        |

- WebGL2 plafonne les particules à 32k.
- Budget : ≤ 10 ms GPU par preset intégré au niveau Max, environ 8 ms pendant un crossfade (deux piles rendues en même temps).
- Fps plafonnés à 60 par défaut (réglable sur « display »).

### 7.3 Sécurité et déterminisme

- **Flashs :**
  - limiteur partagé côté features ;
  - tout paramètre qui change la luminosité ou la taille **sur une grande surface** est marqué `safety: 'lum'` (vérifié par la revue du catalogue) ;
  - plafonds globaux : flash ≤ 0,6, exposition ≤ +0,5 stop.
- **Reduced motion** (réglage système ou forcé) : paramètres `motion` × 0, vitesse × 0,5, crossfades remplacés par des coupes franches.
- **Interdits** dans layers, gpu, features, params, color, analysis et engine :
  - `Math.random`, `Date.now`, `performance.now`, `new Date` (autorisés seulement dans `loop`, `viewport`, `debugStats`, `mediaClock`) ;
  - TSL `time`, `deltaTime`, `frameId`, y compris via le namespace `TSL.*` et les `osc*()` ;
  - Vérifié par Biome `noRestrictedImports` et par le scan de tokens du test d'architecture.

## 8. Paramètres, modulation, palettes

- **Réglages utilisateur** (`SETTINGS_SCHEMA`, type `Settings` dérivé du schéma) :
  - `profile` ;
  - `intensity` (0..2, éclat : glow/bloom ; libellé « Intensity ») ;
  - `reactivity` (0..2, multiplie toutes les modulations) ;
  - `speed` (0..2, mouvement et paramètres `rate`) ;
  - `quality` ; `fpsCap` ('60' | 'display') ; `volume` ; `avOffsetMs` ;
  - `reducedMotion` ('system' | 'on' | 'off') ; `debug`.
  - La source audio « energy » (libellé « Energy (2 s) ») est bien distincte du réglage « Intensity ».
- **Formule :** `k = settings.reactivity × profile.reactivity × (param motion et reduced motion ? 0 : 1)`.
  - Le signal vient de `safe[source]` si le paramètre est `lum`, de `values[source]` sinon.
  - Une seule source par paramètre (pas de courbes ni de LFO).
- **Sources** (`features/sources.ts`, toutes 0..1) : level, energy, bass, mid, high, brightness, flux, kick, snare, hat, beat, beatPhase, barPhase.
  - Groupées Energy / Rhythm / Timbre dans l'UI, par libellés préfixés.
  - Guide pour les défauts : environ 60 % stable et 40 % réactif ; courbes à 0,15–0,40 ; pulses à 0,30–0,60 (≤ 0,55 sur les paramètres lum) ; un seul « mapping héros » clair par couche.
- **Paramètres communs à toutes les couches :** `opacity` (lum), `blend` (défaut = `meta.render.defaultBlend`, imposé par `fullSchema`), `paletteShift`.
- **`POST_SCHEMA`** :

  | Paramètre      | Défaut        | Modulation par défaut |
  | -------------- | ------------- | --------------------- |
  | exposure       | 1,0           | —                     |
  | bloomStrength  | 0,9           | ← energy +0,15        |
  | bloomRadius    | 0,5           | —                     |
  | bloomThreshold | 0,9           | —                     |
  | trails         | 0,1           | —                     |
  | chromatic      | 0,08 (motion) | ← kick +0,25          |
  | saturation     | 1,15          | —                     |
  | vignette       | 0,35          | —                     |
  | grain          | 0,05          | —                     |

- **Palettes :** `{ id, name, stops (3 à 7, du sombre au clair), background, accent }`, interpolées en OKLab dans une LUT 256 en ping-pong.
  - 10 palettes intégrées : Neon Night, Sunset Synth, Aurora, Ember, Ice, Acid, Vaporwave, Ocean, Mono, Paper.
  - `color/resolve.ts` (pur) : `resolvePalette(config, coverPalette)` → `{ stops, background, accent }`. Utilisé par le moteur, les aperçus de presets et `--accent`.
  - Choisir une palette perso **copie** ses couleurs dans le preset (`source: 'custom'`), qui reste autonome ; `libraryId` ne désigne que des palettes intégrées.
  - Palettes perso stockées dans `viz:v1:palettes`.
- **Couleurs vivantes** (`PALETTE_SCHEMA`, tout est modulable) :

  | Paramètre              | Rôle                                                             | Plage / défaut | Modulation par défaut |
  | ---------------------- | ---------------------------------------------------------------- | -------------- | --------------------- |
  | `shift`                | position dans la palette                                         | 0..1           | ← brightness +0,20    |
  | `drift` (rate)         | dérive, un pas de teinte doux à chaque snare                     | défaut 0,3     | ← snare +0,30         |
  | `hueShift` (rate, °/s) | rotation de teinte OKLCh : la teinte sort vraiment de la palette | défaut 0       | —                     |
  | `spread`               | étalement                                                        | —              | —                     |
  | `saturation`           | saturation                                                       | —              | —                     |
  | `brightness`           | luminosité                                                       | —              | ← level +0,10         |
  | `flash` (lum)          | flash                                                            | ≤ 0,6          | ← kick +0,25          |

- **Palette depuis la miniature** (`color/extract.ts`, déterministe) :
  1. 64×64 pixels convertis en OKLab, pondérés par la chroma.
  2. k-means++ seedé avec k = 6, trié par luminance.
  3. Fond = cluster le plus sombre (L ≤ 0,12) ; accent = max C·L ; garde de contraste.
  - Résultat gardé dans `AppState.coverPalette`, jamais dans un preset.

## 9. Catalogue des couches (5 types, 19 variantes) et presets intégrés

| Variante             | Rendu                                                                                 | Réactions par défaut (← source +amount)                                                                                       | Effort |
| -------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------ |
| background.aurora    | Rideaux lumineux en fbm à domaine déformé                                             | warp ← energy +0.30 · brightness[lum] ← level +0.15 · flow(rate) ← energy +0.25 · colorPos ← brightness +0.25                 | S      |
| background.nebula    | Nuages de gaz + étoiles en parallaxe                                                  | density ← energy +0.25 · glow[lum] ← bass +0.20 · twinkle ← hat +0.60 · colorPos ← brightness +0.20                           | S      |
| background.warpStars | Traînées d'hyperespace                                                                | speed(rate) ← energy +0.45 · streak ← level +0.35 · brightness[lum] ← kick +0.25                                              | S      |
| background.glow      | Halo radial doux                                                                      | radius ← bass +0.15 · brightness[lum] ← level +0.15 · colorPos ← brightness +0.30                                             | S      |
| spectrum.radialBars  | 128 capsules en anneau, pointes HDR, disque fresnel                                   | barLength ← level +0.20 · radius ← bass +0.12 · discGlow[lum] ← kick +0.55 · tipBoost ← hat +0.30 · spin(rate) ← energy +0.20 | M      |
| spectrum.ringWave    | Courbe fermée fine = spectre en miroir + échos                                        | amplitude ← level +0.35 · radius ← bass +0.10 · lineWidth ← high +0.25 · trigger = kick                                       | S      |
| spectrum.dots        | Matrice polaire de points                                                             | dotSize ← high +0.30 · brightness[lum] ← level +0.30 · rotation(rate) ← energy +0.15                                          | S      |
| spectrum.scope       | Oscilloscope néon (ligne ou cercle)                                                   | amplitude ← level +0.30 · thickness ← bass +0.25 · glow[lum] ← snare +0.30                                                    | S      |
| particles.kickBursts | Gerbes d'étincelles par événement (compute GPU)                                       | trigger = kick (lum) · speed ← energy +0.30 · turbulence ← flux +0.40 · sparkle ← hat +0.50                                   | M      |
| particles.flowField  | Rivière de particules en bruit de curl                                                | speed(rate) ← level +0.40 · turbulence ← flux +0.30 · brightness[lum] ← hat +0.25                                             | M      |
| particles.galaxy     | Galaxie spirale d'environ 250k étoiles (orbites analytiques, sans état)               | twist ← bass +0.20 · rotation(rate) ← energy +0.30 · coreGlow[lum] ← kick +0.50                                               | M      |
| terrain.synthwave    | Grille néon + soleil. Le relief est la timeline : l'horizon montre la musique à venir | height ← level +0.25 · gridGlow[lum] ← hat +0.35 · sunPulse[lum] ← kick +0.50 · camBob[motion] ← bass +0.30                   | M      |
| terrain.mountains    | Montagnes filaires qui défilent                                                       | height ← energy +0.40 · lineGlow[lum] ← hat +0.30 · speed(rate) ← level +0.30                                                 | M      |
| terrain.ridgelines   | Crêtes empilées façon « Unknown Pleasures »                                           | height ← level +0.25 · lineGlow[lum] ← kick +0.30                                                                             | M      |
| abstract.tunnel      | Tunnel néon, une nervure par beat                                                     | twist ← mid +0.25 · ribGlow[lum] ← snare +0.40 · fog ← energy −0.30 · shake[motion] ← kick +0.20                              | M      |
| abstract.liquid      | Fluide marbré (fbm déformé)                                                           | warp ← bass +0.35 · flow(rate) ← energy +0.35 · contrast ← flux +0.15                                                         | S      |
| abstract.orb         | Sphère liquide irisée                                                                 | displacement ← bass +0.40 · size[motion] ← kick +0.15 · ripple ← hat +0.30 · rimGlow[lum] ← level +0.20                       | M      |
| abstract.metaballs   | 6 à 8 blobs SDF en raymarching                                                        | radius ← bass +0.25 · merge ← kick +0.35 · surfaceNoise ← high +0.30                                                          | L      |
| abstract.kaleido     | Kaléidoscope d'un champ liquide                                                       | rotation ← beatPhase +0.25 · zoom ← bass +0.20 · segments (select)                                                            | S      |

**Presets intégrés** (2 à 4 couches chacun) :

- Phase 1 : Halo, Ring Pulse.
- Phase 5 : Scope Lab, Nebula Drift, Calm Aurora, Dot Matrix, Galaxy.
- Phase 6 : Synthwave Drive, Peaks, Pleasures, Hyperdrive, Liquid Orb, Blob Lab, Kaleido.

## 10. Presets, persistance, partage

- **Format :** valeurs et modulations **complètes**, jamais un diff, pour que les vieux presets ne changent pas quand on retouche les défauts. `PRESET_VERSION = 1`.
  - `sanitizePreset` est total (ne lève jamais d'erreur) et piloté par le catalogue pur (`catalog.ts` n'importe que des `*.params.ts`, donc pas de three).
  - Changer la variante d'une couche conserve les paramètres communs et les paramètres de même nom.
- **Évolution :** ajouter ou retirer un paramètre, une variante, une source ou une palette ne demande **aucun** changement de version. Renommer ou changer le sens d'un paramètre demande `PRESET_VERSION + 1`, une migration et un test sur fixture.
- **Stockage** (`core/storage.ts`, try/catch, debounce 500 ms, flush sur `pagehide`) :
  - clés `viz:v1:settings`, `current`, `library`, `palettes`, `queue` ;
  - seuls les éléments YouTube de la file sont persistés ; les fichiers sont abandonnés au rechargement, avec un toast.
  - En cas d'erreur de stockage : toast `STORAGE_FULL`, l'application continue en mémoire.
- **Bibliothèque :**
  - presets intégrés en lecture seule (`builtin:<slug>`) ;
  - presets perso : enregistrer sous, écraser, renommer, dupliquer, supprimer, favoris (accessibles par les touches 1 à 9) ;
  - export `<nom>.visualizer.json` (un preset ou un bundle) ; import par sélecteur ou par drop d'un `.json`.
- **Lien partageable :** `#yt=<id>&t=<s>&p=<base64url(JSON)>`.
  - Pendant la lecture, seuls `yt` et `t` sont écrits (debounce 1 s), ce qui permet de reprendre après un rechargement.
  - `p` n'est ajouté que par « Copy link ».
  - Priorité au démarrage : `p` du lien, sinon le preset auto-sauvé, sinon le preset par défaut.

## 11. UI / UX

- **Principes :** chaque fichier `ui/*.ts` exporte `mount(root, store, actions)` et ne fait qu'appeler des actions (jamais le moteur ni le player). Tout l'essentiel reste accessible sans Tweakpane.
- **Style :** fond `#07070b` ; verre dépoli (`backdrop-filter: blur(18px)`) ; bordures fines ; police system-ui ; `--accent` suit la palette ; transitions de 160 à 240 ms.
- **Écrans :**
  1. **Accueil.**
     - Le preset par défaut tourne en fond sur une timeline de démo.
     - Carte centrale : champ autofocus « Paste a YouTube link… » (coller n'importe où charge aussi), drop de fichier + bouton, rangée « Recent » (historique, suppression au survol).
     - Bandeau `brew install yt-dlp` copiable si yt-dlp manque.
  2. **Chargement.** 4 étapes (Fetching → Downloading % → Decoding → Analyzing %), chacune avec son temps ; bouton Cancel (et Échap) ; région `aria-live`.
  3. **Lecteur.**
     - En haut à gauche : miniature, titre, artiste, puce BPM.
     - En bas, barre de transport : lecture/pause, temps, **barre de seek qui dessine la courbe d'énergie** (on voit les drops à venir), sélection A–B avec Shift+glisser (utilisée par l'export), volume, boutons.
     - Auto-masquage après 2,5 s, jamais quand un panneau est ouvert ou que la souris est sur l'UI.
  4. **Carte d'erreur** générée depuis `ERROR_TEXT`.
  5. **Toasts.**
- **Tiroir simple** (contrôles natifs générés par `fromSchema`) :
  - presets en grille de cartes (crossfade au clic), avec point « modifié » et Save / Save as ;
  - palettes en pastilles + « From cover » + curseur « Living colors » ;
  - Profile en contrôle segmenté ; curseurs Intensity, Reactivity, Speed ; sélecteur Quality.
- **Panneau avancé** (Tweakpane 4.0.5 + `@tweakpane/plugin-essentials` pour la grille de boutons ↑ ↓ ⧉ ✕ et le graphe FPS ; uniquement via `PanelApi`) :
  - **Couches** : ajouter, retirer, réordonner, activer, changer de variante, régler les paramètres, et pour chaque paramètre une ligne Mod (source + amount + reset) ; triggers.
  - **Post** et **Palette** (éditeur de couleurs).
  - **Settings** : décalage AV, reduced motion, plafond fps, volume, debug.
  - **Library**.
  - **Debug** : fps, ms CPU/GPU, backend, courbes des features, BPM, sonde de déterminisme.
  - Écriture à chaque changement (l'auto-save est déjà debouncé) ; les dossiers ne se reconstruisent que sur un changement de structure.
- **Raccourcis** (une seule table, qui génère aussi l'aide `?`) :
  - les lettres sont lues via `event.key` et les chiffres via `event.code` (AZERTY) ; aucune touche crochet ou accolade ;
  - ignorés dans les champs de saisie et dans Tweakpane.

  | Groupe   | Touches                                                                                                                            |
  | -------- | ---------------------------------------------------------------------------------------------------------------------------------- |
  | Playback | Espace : lecture/pause · ←/→ : ±5 s (Shift : ±30 s) · ↑/↓ : volume · M : muet · N : morceau suivant · Alt+←/→ : décalage AV ±10 ms |
  | View     | F : plein écran · H : cacher l'UI                                                                                                  |
  | Visuals  | P / Shift+P : preset suivant/précédent · C : palette suivante · 1 à 9 : presets favoris                                            |
  | App      | S : tiroir simple · A : panneau avancé · E : export · ? : aide · Échap : fermer / annuler                                          |

- **Plateforme :**
  - plein écran sur `#app` ;
  - Media Session (pochette envoyée en `blob:` pour éviter le refus de la garde serveur) ;
  - Wake Lock pendant la lecture ;
  - avis « Visuals calmed » quand reduced motion est actif.

## 12. Export vidéo (`export/`, chunk chargé à la demande)

- **Plan :**
  - choix : aspect (16:9, 9:16, 1:1) × petit côté (720, 1080, 1440, 2160) × fps (30, 60) × qualité × plage (morceau entier ou sélection A–B) ;
  - codecs **par détection de capacités** : MP4 avc+aac, sinon WebM vp9/av1/vp8 + opus, sinon on descend en taille ;
  - débit = w·h·fps·0,10 bpp, borné à 8–120 Mbps ;
  - estimation de taille et de durée affichée, recalculée à chaque changement d'option.
- **Clic sur Export :**
  - le **premier** `await` est `showSaveFilePicker` (geste utilisateur préservé) → `StreamTarget` en morceaux (la 4K ne passe jamais en RAM) ;
  - repli `BufferTarget` + lien de téléchargement si le fichier fait moins de 1 Go.
- **Préparation :**
  - `AppState.exporting = true` : `loop.start()` refuse de démarrer, ce qui empêche une double boucle si l'onglet redevient visible ;
  - Wake Lock tenu pendant tout l'export ;
  - `lockSize(W, H)` (aperçu letterbox) → `setQuality` → `reset` → nouveau sampler → `createFixedStepClock(start − preRoll, fps, { holdS: start === 0 ? 1 : 0 })` ;
  - pré-roll de 2 s non encodé, pour que particules, traînées et enveloppes soient stabilisées.
- **Boucle :** pour chaque image, `frameStep.step(clock.next())` (le même code qu'en direct) puis `await grab.add()` (contre-pression). Progression, fps de rendu, ETA et annulation vérifiés toutes les 30 images.
- **Capture d'image :** stratégie fixée par le spike de la phase 0.
  - A : `CanvasSource(engine.canvas)` juste après le rendu.
  - B (repli) : `readRenderTargetPixelsAsync` → `VideoSample`.
  - Seul `grab.ts` sait laquelle est utilisée.
- **Audio :** `decodeForExport` (48 kHz stéréo, transitoire) → `AudioBufferSource`, puis `finalize()`.
- **Annulation ou erreur :** `output.cancel()` + `writable.abort()`, donc aucun fichier partiel. Dans le `finally` : déverrouillage, restauration de la qualité, `reset`, sampler live, boucle relancée en pause, toast.
- **Note affichée :** la vidéo contient de l'audio protégé, usage personnel uniquement.
- **Director :** les cues sont planifiées à partir des sections. L'exporteur `await prepare()` chaque preset de cue avant l'image qui en a besoin, ce qui rend les coupes identiques à chaque export.

## 13. Outillage, qualité, Git

- **Versions** (figées au scaffold, vérifiées le 5 décembre 2026) :
  - dépendances : `three ~0.187.0`, `tweakpane 4.0.5`, `@tweakpane/plugin-essentials 0.2.x`, `mediabunny ^1.66` (version mineure figée après le spike) ;
  - devDependencies : `vite ^8.4.1`, `typescript ^7.0.2`, `vitest ^5.1.2`, `@biomejs/biome 2.6.10` (exacte), `@types/three ~0.187.0`, `@types/node ^24`, `@tweakpane/core` ;
  - non utilisés : ESLint, Prettier, zod, framework UI, husky.
- **Scripts :** `dev`, `build`, `preview`, `typecheck` (tsc sur les deux configs), `test`, `check` (`biome ci . && pnpm typecheck && vitest run`), `fix`.
- **TypeScript :**
  - `strict`, `noEmit`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noUncheckedIndexedAccess`, `noUnused*`, `allowImportingTsExtensions` ;
  - 2 configurations : client (DOM) et node.
- **Biome :**
  - `noRestrictedImports` : `three` (utiliser `three/webgpu`), `WebGLRenderer`, TSL `time`/`deltaTime`/`frameId`, FilmNode, AfterImageNode ;
  - `tweakpane` et `mediabunny` autorisés uniquement dans leur fichier adaptateur.
- **Test d'architecture :**
  - dossiers purs sans three, DOM ni `node:*` ;
  - `src` n'importe jamais `server` ;
  - scan des tokens interdits ;
  - parité catalog ↔ registry, défauts dans les bornes ;
  - chaque preset intégré est un point fixe de `sanitize` ;
  - relation des limites (`MAX_DURATION_S` ↔ `HISTORY_TEX_MAX_ROWS`).
- **Tests unitaires** (logique pure uniquement) :
  - table d'URL YouTube (environ 30 cas, y compris les id qui commencent par `-`) ;
  - garde, `buildArgs`, `parseLine`, `classifyFailure`, `planEviction` ;
  - DSP sur signaux synthétiques (FFT contre DFT ; click à 128 BPM → beats à ±10 ms et BPM à ±0,5 ; rampe de tempo ; bursts à ±15 ms ; silence sans NaN) ;
  - enveloppes, pulses, invariant anti-flash, `autoProfile` ;
  - `sanitize`, migrations, aller-retour du sérialiseur et du lien, fixtures ;
  - modulation, LUT, `extractPalette` ;
  - file d'attente ; raccourcis (fixtures AZERTY, pas de doublons) ; formats et codecs d'export.
- **Vérification visuelle** guidée par la checklist du template de PR : ms GPU au niveau Max, `?webgl`, cadrages 9:16 et 1:1, reduced motion, seek, silence.
- **CI** (`.github/workflows/ci.yml`) :
  - sur `pull_request` et `push` sur main ;
  - un job dont l'id et le nom sont `check` (pas de matrice) : checkout → pnpm/action-setup → setup-node (`.nvmrc`, cache pnpm) → `pnpm install --frozen-lockfile` → `pnpm check` → `pnpm build` ;
  - versions majeures des actions vérifiées au scaffold (les v4 utilisent un runtime Node 20 déprécié).
- **Processus Git / GitHub (autonome)** :
  - État en place (depuis la phase 0) : dépôt public ; ruleset `main` **active** (PR obligatoire, check `check` requis, squash uniquement) ; `allow_auto_merge` et `delete_branch_on_merge` activés.
  1. `git init -b main`, commit initial (README, `.gitignore`, `.nvmrc`), push direct sur `main` tant que la ruleset est inactive.
  2. Réglages du dépôt via `gh api` (validés avec ce plan) :
     - activer la ruleset et limiter les méthodes de merge au squash ;
     - activer `allow_auto_merge` et `delete_branch_on_merge`.
  3. Pour chaque phase :
     - branche `phase/NN-<slug>`, commits Conventional Commits avec la ligne `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` ;
     - `gh pr create` (titre « Phase NN: … », corps issu du template + `🤖 Generated with [Claude Code](https://claude.com/claude-code)`) ;
     - rattachement de la PR à la session, Auto-fix activé (je suis réveillé si la CI échoue, s'il y a un conflit ou un commentaire) ;
     - auto-merge en **squash** : GitHub merge dès que `check` est vert ;
     - aucun push direct sur `main` après le commit initial.
  4. Tag `v1.0.0` après la phase 8. Les phases 9 et 10 sont des versions mineures.
- **Prérequis système :** `brew install yt-dlp` (installe aussi deno), que je lance au début de la phase 0. Node 24 et pnpm sont déjà installés.

## 14. Phases de livraison (une PR chacune)

Les modules grandissent par **ajout** : `state`, `actions`, `main`, `shortcuts` et les sections du panneau reçoivent de nouvelles entrées à chaque phase, sans refonte.

**Phase 0 — Fondations, contrats, CI, spikes.**

- Contenu :
  - bootstrap Git et réglages GitHub ;
  - scaffold complet (package, deux tsconfig, `biome.json`, `vite.config.ts` avec un emplacement de plugin vide, `index.html`, `main.ts` placeholder sombre, `tokens.css`) ;
  - CI `check`, template de PR, README, `docs/ARCHITECTURE.md` (ce plan + recettes d'extension), `docs/decisions.md` ;
  - `shared/*` + tests ; `core/*` + tests ; noyau `params/*` + tests ; `features/sources.ts` ;
  - **tous les contrats en fichiers type-only**, y compris `engine/types.ts`, `app/types.ts` (AppState, Actions, FrameStep) et `export/types.ts` ;
  - `tests/architecture.test.ts`.
- **Spike A (rendu)** :
  - 3 passes de couches (fbm plein écran, barres instanciées, particules compute) + compositeur à 2 emplacements + crossfade ;
  - bloom + traînées maison + AgX + grain ;
  - vérifie `alpha: true`, `compileAsync` sur la cible de passe, l'absence d'accroc au changement de graphe, les mises à jour `uniformArray`, les ms GPU au niveau Max et la parité `?webgl`.
- **Spike B (export)** : canvas WebGPU → `CanvasSource` mediabunny → MP4 1080p60 de 3 s avec son ; met en place la stratégie B si besoin ; fige la version de mediabunny.
- **Spike C (yt-dlp)** : `buildArgs` final sur un id public, un id privé et un id trop long ; parsing VZP/VZM ; kill du groupe de processus.
- **Spike D** : import de `three/webgpu` et `three/tsl` sous Vitest.
- **Vérification :**
  - `pnpm check` et `pnpm build` verts en local et en CI ; la PR est squash-mergée automatiquement ;
  - ajouter `import 'three'` ou `Math.random()` dans `src/layers` fait échouer le check ;
  - à l'œil sur le M4 : les 3 couches tournent à 60 fps ; le MP4 du spike se lit dans QuickTime avec des images non noires ; un id privé donne `VIDEO_PRIVATE` ;
  - résultats inscrits dans `decisions.md`.

**Phase 1 — Moteur de rendu et composition** (sur la timeline de démo).

- Contenu :
  - `engine/*` complet (prepare/transition, perte du GPU interne, nœuds de post créés une seule fois) ;
  - `gpu/tsl/*` de base, `color/{oklab, bake, palettes(3), palette.params, resolve}` ;
  - `features/*` (sampler, enveloppes, limiteur de flashs, profils, demoTimeline) ;
  - `layers/{common.params, catalog, registry}` + `particleSystem` ;
  - variantes background.aurora, spectrum.ringWave, spectrum.radialBars, particles.kickBursts ;
  - `presets/{migrate, sanitize, serialize, changes, builtins}` + fixtures ; presets Halo et Ring Pulse ;
  - `app/{state, actions, frameStep, loop, bindings}` ; `platform/reducedMotion` ;
  - panneau `debugSection` + thème Tweakpane ;
  - suppression du spike A.
- **Vérification :**
  - tests : aller-retour des presets, fixtures, `classifyChange`, LUT, invariants du sampler et des flashs, parité du catalogue ;
  - à l'œil : Halo et Ring Pulse nets en DPR 2 sans banding ; ≤ 10 ms GPU ; crossfade sans accroc (graphe fps plat) ; `?webgl` équivalent ; resize et plein écran nets ; onglet caché = rendu stoppé ; perte du GPU forcée → récupération ; reduced motion → coupes franches et pas d'aberration chromatique.

**Phase 2 — Analyse hors ligne et lecture d'un fichier local.**

- Contenu :
  - `analysis/*` + tests synthétiques ;
  - `audio/{decode, player, mediaClock, sources (fichier)}` ; `app/session` (vérification de durée avant décodage, annulation) ;
  - `ui/{dom, landing, dropzone, loading, transport, trackInfo, errorCard, toasts}` + styles ;
  - `shortcuts` (Playback et View) + `helpOverlay` ; `platform/fullscreen` ;
  - `settingsSection` (profil, décalage AV) ; `app/persist` pour les réglages ; écran « Click to start ».
- **Vérification :**
  - tests DSP (FFT, bandes ≥ 1 bin, click à 128 BPM, rampe de tempo, bursts, silence, `autoProfile`) ; fixtures AZERTY ;
  - benchmark < 2,5 s pour 4 minutes ;
  - à l'oreille et à l'œil sur un click track et sur des morceaux électro, hip-hop et acoustique : échos et gerbes tombent sur les kicks ; seek propre ; décalage AV perceptible ; changement de profil instantané ;
  - drop d'un fichier sans clic préalable → « Click to start ».

**Phase 3 — Backend YouTube et flux de chargement.**

- Contenu :
  - `server/*` + fixtures + tests ; `localApi()` enregistré dans Vite ;
  - `audio/apiClient` ; branche youtube de `sources` ;
  - accueil complet (champ URL, coller n'importe où, bandeau santé, rangée Recent) ;
  - étapes Fetching/Downloading ; miniature ; `platform/mediaSession` ;
  - suppression du spike C.
- **Vérification :**
  - tests : table de vérité de la garde (same-site rejeté), snapshot de `buildArgs`, `parseLine`, `classifyFailure`, `planEviction`, plugin inactif en mode test, abort en plein flux → job tué, flux complet → job non tué ;
  - manuel : un lien neuf montre les 4 étapes puis joue ; un rechargement sort du cache instantanément ; Cancel tue yt-dlp (`ps` vide) et ne laisse pas de `.part` ;
  - les cas id privé, URL invalide, live, vidéo de plus de 20 min et `YTDLP_PATH=/nope` affichent la bonne carte d'erreur ;
  - `curl` avec une Origin étrangère → 403 ; le cache évince le moins récemment joué ; les touches média fonctionnent.

**Phase 4 — Personnalisation et persistance.**

- Contenu :
  - `ui/controls/*` ; sections `layers`, `post`, `palette`, `library` du panneau ;
  - `presets/{library, shareUrl}` ; `persist` complet (priorité au démarrage, auto-save, hash, Copy link) ;
  - import `.json` ; `color/extract` + palette depuis la miniature + `--accent` ; palettes perso.
- **Vérification :**
  - tests : CRUD de la bibliothèque sur un stockage simulé, quota → `STORAGE_FULL`, aller-retour du lien avec des noms unicode, JSON corrompu → preset valide, version plus récente refusée, `extractPalette` sur images synthétiques ;
  - manuel : construire un preset de 4 couches de zéro ; changer une modulation se voit en direct avec un graphe fps plat ; réordonner change l'ordre de fusion ; un rechargement restaure tout ; un JSON exporté se réimporte à l'identique ; un lien copié, ouvert dans un profil vierge, restaure tout après un clic ; « From cover » est cohérent sur 5 miniatures.

**Phase 5 — Catalogue I.**

- Contenu : background.{nebula, warpStars, glow}, spectrum.{dots, scope}, particles.{flowField, galaxy} ; les 10 palettes ; presets Scope Lab, Nebula Drift, Calm Aurora, Dot Matrix, Galaxy.
- **Vérification (galerie par variante, au niveau Max et en `?webgl`) :** ≤ 10 ms GPU ; cadrages 9:16 et 1:1 justes ; réactions musicales sur 4 morceaux de référence (un par profil) ; ≤ 3 grands flashs par seconde sur une drum'n'bass rapide (capture d'écran vidéo).

**Phase 6 — Catalogue II.**

- Contenu : terrain.{synthwave, mountains, ridgelines}, abstract.{tunnel, liquid, orb, metaballs, kaleido} ; `gpu/tsl/raymarch` ; presets Synthwave Drive, Peaks, Pleasures, Hyperdrive, Liquid Orb, Blob Lab, Kaleido.
- **Vérification :** les rangées de Synthwave atteignent la caméra exactement sur les clicks ; les nervures du tunnel passent sur les beats ; le terrain reste correct après un seek ; les metaballs tiennent 60 fps au niveau Max ; tout fonctionne en `?webgl`.

**Phase 7 — Confort et file d'attente.**

- Contenu :
  - `autoHide` ; `wakeLock` ; plafond fps ;
  - `app/queue` + `queueDrawer` (file + historique) ;
  - coller ou déposer pendant la lecture propose « Play now » ou « Add to queue » ; enchaînement automatique ;
  - Media Session next/prev ; raccourcis complets.
- **Vérification :** tests de la file et des raccourcis ; sur AZERTY, tous les raccourcis fonctionnent ; une file de 3 liens s'enchaîne ; supprimer un élément de l'historique libère le disque ; l'écran ne se met pas en veille pendant la lecture.

**Phase 8 — Export vidéo HQ.**

- Contenu : `export/*` ; `decodeForExport` ; `exportDialog` (options, plage A–B, estimation, progression, annulation) ; raccourci E ; sonde de déterminisme ; suppression du spike B ; tag `v1.0.0`.
- **Vérification :**
  - un MP4 1080p60 de 10 s, synchronisé à l'image près sur un click track, se lit dans QuickTime et Chrome ;
  - cadrages 9:16 (2160×3840) et 1:1 justes ;
  - un export 4K60 de 4 minutes s'écrit en flux, taille à ±25 % de l'estimation ;
  - WebM forcé valide ; annuler ne laisse aucun fichier et restaure tout ;
  - les empreintes de la sonde de déterminisme sont identiques ; la mémoire reste stable sur 3 exports.

**Phase 9 — Structure du morceau et Director.**

- Contenu :
  - `analysis/sections` (nouveauté de Foote, bornes calées sur 8 mesures, labels build/drop/break) ;
  - `frame.section` ; sources `build` et `drop` ajoutées (le drop entre dans le limiteur de flashs) ;
  - `app/director` comme FrameHook (cues calées sur les mesures, `prepare` au moins une mesure à l'avance, ne modifie jamais le preset de travail) ;
  - interrupteur dans le tiroir.
- **Vérification :** segmentation synthétique à ±1 mesure ; planification des cues pure et déterministe ; sur 3 morceaux EDM et 1 pop, les changements tombent sur les drops et les débuts de phrase ; un export reproduit les mêmes coupes ; le diff est essentiellement additif.

**Phase 10 (optionnelle) — Finitions.** Qualité auto (gouverneur, désactivé par défaut) ; variantes et palettes supplémentaires ; cache IndexedDB des timelines.

## 15. Risques et parades

| Risque                                                         | Parade                                                                                                                                                       |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| YouTube change ses protections (SABR, PO tokens, bot check)    | Codes d'erreur avec la commande de correction (`brew upgrade yt-dlp`, plugin PO-token via `VISUALIZER_YTDLP_CONFIG`) ; le fichier local fonctionne toujours. |
| TSL et WebGPU encore jeunes (API mouvante, débogage difficile) | Version figée, tout ce qui touche three isolé dans `engine/`, `gpu/` et `layers/`, spike A, montées de version volontaires notées dans `decisions.md`.       |
| Capture d'un canvas WebGPU pour l'export                       | Spike B dès la phase 0, avec la stratégie de repli par readback.                                                                                             |
| Accroc au changement de scène                                  | Graphe crossfade permanent + `prepare` (compile et warm) avant affichage ; mesuré dans le spike A.                                                           |
| Coût GPU (raymarching, 4K)                                     | Budget par preset mesuré dans chaque PR, échelle par couche, niveaux de qualité.                                                                             |
| Photosensibilité                                               | Limiteur partagé non désactivable, paramètres `lum`, reduced motion, QA sur une drum'n'bass.                                                                 |
| Heuristiques kick/snare/hat imparfaites                        | Présentées comme low/mid/high hits ; triggers remappables ; profils.                                                                                         |
| Droits d'auteur et CGU YouTube                                 | Usage local et personnel uniquement, rappel dans le README et dans le dialogue d'export.                                                                     |

## 16. Vérification de bout en bout (à la fin de la phase 8)

1. `pnpm install && pnpm dev` → ouvrir `http://localhost:5173` dans Chrome.
2. Coller un lien YouTube → les 4 étapes de chargement → lecture synchronisée ; les kicks déclenchent les gerbes et les échos.
3. Passer d'un preset à l'autre (P) : crossfade fluide, 60 fps dans le panneau debug. Modifier une couche, une modulation et la palette « From cover ».
4. Recharger : tout est restauré. « Copy link » → nouvel onglet : même état après un clic.
5. Mettre 2 autres liens en file → enchaînement automatique. Historique visible dans « Recent ».
6. Exporter en 9:16 1080p60, puis en 16:9 4K60, sur une plage A–B : les fichiers se lisent dans QuickTime avec un son synchronisé.
7. `pnpm check` vert. La CI `check` est verte sur chaque PR, et les PR sont squash-mergées automatiquement.

## 17. Rejeté volontairement (KISS)

| Rejeté                                | Raison                                                             |
| ------------------------------------- | ------------------------------------------------------------------ |
| `AnalyserNode` / analyse temps réel   | Un seul pipeline hors ligne.                                       |
| Meyda, essentia.js                    | Projets à l'arrêt ou sous licence AGPL.                            |
| Framework UI, zod, lz-string, i18n    | Inutiles ici.                                                      |
| ESLint / Prettier                     | Biome les remplace ; typescript-eslint est incompatible avec TS 7. |
| pmndrs/postprocessing, EffectComposer | Incompatibles avec WebGPU.                                         |
| `AfterImageNode`, `film()`            | Non déterministes, non réinitialisables.                           |
| Capture d'onglet, micro               | Non demandés.                                                      |
| Second exporteur temps réel           | Un seul exporteur suffit.                                          |
| Gouverneur de qualité auto            | Repoussé en phase 10.                                              |
| Modulation experte (courbes, LFO)     | Non demandée.                                                      |
| Serveur séparé, proxy, `concurrently` | Le plugin Vite suffit.                                             |

## 18. Recettes d'extension

Chaque extension est un **ajout** dans quelques fichiers connus, sans refonte. `pnpm check` reste vert à chaque étape.

### 18.1 Ajouter une variante de couche

1. `src/layers/<type>/<variante>.params.ts` (pur, sans three) : exporter le `LayerMeta` — id `<type>.<variante>`, label, description, `params` via `defineSchema`, indices `render` (scale, msaa, depth, cost, defaultBlend, stateful). Marquer `safety: 'lum'` tout paramètre qui change la luminosité ou la taille d'une grande surface, `safety: 'motion'` ce qui bouge l'image ; modulations par défaut selon le guide du §8 (un seul mapping héros).
2. `src/layers/<type>/<variante>.ts` (TSL) : exporter le `LayerImpl` (`meta` importé du `.params.ts` + `create(ctx, initial)`). L'audio n'arrive que par `ctx.u`, `ctx.shared`, `ctx.palette` et le `FrameContext` ; l'aléatoire par `ctx.rng` ; le temps par `shared.time` ou le `tick` (jamais `time` TSL ni `Math.random`).
3. `src/layers/catalog.ts` : ajouter le meta (catalogue pur, lu par `sanitize` et l'UI).
4. `src/layers/registry.ts` : ajouter l'impl sous le même id (parité catalog ↔ registry testée).
5. Optionnel : un preset intégré qui la met en valeur (§18.4).
6. Vérifier dans la galerie : niveau Max et `?webgl`, ≤ 10 ms GPU, cadrages 9:16 et 1:1, reduced motion.

### 18.2 Ajouter une source de modulation

1. `src/features/sources.ts` : ajouter l'id à `FEATURE_IDS` (ou à la liste dont il dérive : `CURVE_IDS`, `PULSE_IDS`, `PHASE_IDS`) et son entrée dans `FEATURE_SOURCES` (label, groupe, kind, hint). Le `Record<FeatureId, …>` rend l'oubli impossible à la compilation.
2. Produire la valeur 0..1 : une courbe vient de l'analyse (`FeatureTimeline.curves`), puis le sampler (`src/features/sampler.ts`) remplit `values` **et** `safe` à chaque image, sans allocation.
3. Compléter le profil de base (`src/features/profiles.ts` : enveloppe ou τ) : les Records n'ont pas de trous.
4. Tests : bornes 0..1, seek, silence sans NaN ; invariant anti-flash si c'est un pulse.

### 18.3 Ajouter une palette intégrée

1. `src/color/palettes.ts` : ajouter `{ id, name, stops (3 à 7, du sombre au clair), background, accent }` en hex sRGB.
2. Vérifier la LUT (pas de banding) et le contraste fond/accent ; ids uniques (testé).

### 18.4 Ajouter un preset intégré

1. Le composer dans l'app (panneau avancé), puis l'exporter en JSON.
2. `src/presets/builtins.ts` : ajouter l'entrée (`builtin:<slug>`, 2 à 4 couches, valeurs et modulations complètes, seed fixe).
3. Il doit être un **point fixe de `sanitize`** (`sanitizePreset(p)` égal à `p` en profondeur, vérifié par le test d'architecture) : aucune valeur hors bornes, aucune clé manquante ni inconnue.
4. Mesurer ≤ 10 ms GPU au niveau Max et ≤ 3 grands flashs par seconde sur une drum'n'bass.

### 18.5 Ajouter une migration de preset

Uniquement pour un renommage ou un changement de sens (§18.8).

1. `src/presets/types.ts` : `PRESET_VERSION + 1`.
2. `src/presets/migrate.ts` : ajouter à `MIGRATIONS` l'étape `vN → vN+1`, pure et totale, sur le JSON brut.
3. `src/presets/fixtures/` : ajouter un preset `vN` réel et son test (`parsePreset(fixture)` donne le résultat attendu) ; les fixtures plus anciennes passent toujours.
4. Ne jamais modifier une migration déjà publiée.

### 18.6 Ajouter un raccourci

1. `src/ui/shortcuts.ts` : **une** entrée dans la table (`id`, `group`, `label`, `keys`, `match`, `run(actions)`) ; l'aide `?` est générée depuis la table.
2. Lettres via `match.key` (`event.key`), chiffres via `match.code` (`event.code`, AZERTY) ; aucune touche crochet ou accolade. Le test des raccourcis refuse les doublons.
3. S'il faut une nouvelle action : l'ajouter à `Actions` (`src/app/types.ts`) et à `src/app/actions.ts`.

### 18.7 Ajouter un réglage utilisateur

1. `src/app/settings.ts` : **une** entrée dans `SETTINGS_SCHEMA`. Le type `Settings` est dérivé (`ValuesOf`), jamais réécrit à la main ; défauts, validation et contrôles (`fromSchema`, Tweakpane) suivent.
2. Le consommer là où il sert (`RenderInput.settings` pour le moteur, sinon un binding). Un réglage n'entre jamais dans un preset (règle 10).

### 18.8 Règle de version

- **Aucun** changement de `PRESET_VERSION` pour ajouter ou retirer un paramètre, une variante, une source, une palette ou un preset intégré, ni pour changer une plage : `sanitize` complète les défauts, retire l'inconnu et borne les valeurs.
- Renommer un paramètre ou en changer le sens : `PRESET_VERSION + 1` + migration + fixture (§18.5).
