// Builds the GameContext and runs the loop.
//
// Per frame:  mouse look -> N fixed ticks -> camera (interpolated eye + punch)
//             -> system.render -> HUD -> draw
// Per tick:   sample UserCmd -> stepPlayer -> system.fixedUpdate
//
// Mouse look is applied before the ticks, so a tick simulated this frame already
// uses this frame's view angles, and the camera rotation is never interpolated.

import * as THREE from 'three';
import GUI from 'lil-gui';
import {
  ARENA,
  ARENA_DECOR,
  DEFAULT_MODIFIERS,
  LOADOUT,
  MOVEMENT_PRESETS,
  Match,
  POWERS,
  StudySession,
  TICK_DT,
  buildCollisionWorld,
  clonePlayerState,
  copy,
  createPlayerState,
  createRng,
  emptyCmd,
  getEyePosition,
  lengthXZ,
  lerp,
  matchWorldBrushes,
  stepPlayer,
  vec3,
  type MapTeleport,
  type MovementConfig,
  type PlayerState,
  type QuestionSet,
  type Vec3,
} from '@splat/shared';
import { createBench, type LoopDriver } from '../bench/bench.ts';
import { PerfGraph } from '../hud/perfGraph.ts';
import { AdaptiveScale } from '../render/adaptiveScale.ts';
import { prewarm } from '../render/prewarm.ts';
import type { DevPanel } from '../dev/panel.ts';
import { createShootingSystem } from '../shooting/index.ts';
import { buildDevPanel } from '../dev/panel.ts';
import { Hud } from '../hud/hud.ts';
import { createMatchView } from '../match/view.ts';
import { StudyPanel } from '../study/panel.ts';
import { Menu, type PlayConfig } from '../ui/menu.ts';
import { Input } from '../input/input.ts';
import { applyMouseLook } from '../input/look.ts';
import { createRenderRig } from '../render/renderer.ts';
import { buildMapView, mapBounds } from '../render/mapMesh.ts';
import {
  SETTINGS_OPTIONS,
  defaultQuality,
  defaultSettings,
  loadSettings,
  saveSettings,
  type ClientSettings,
  type Quality,
} from '../settings.ts';
import { planSteps, stepAlpha, type FixedStep } from './fixedStep.ts';
import { createFrameProfile } from './profile.ts';
import type { ClientSystem, GameContext, SystemFactory } from './types.ts';

/** Systems registered at startup; the match view must run after shooting, which steps the match. */
const SYSTEMS: [string, SystemFactory][] = [['shooting', createShootingSystem]];

const COUNTDOWN = 3;
// bots alone reach about 9 (easy) to 13 (hard) a minute per team, and 8 for the best solo
const TEAM_TARGET_PER_MINUTE = 12;
const SOLO_TARGET_PER_MINUTE = 8;
/** answers in one study-only session */
const STUDY_LENGTH = 15;
/** the arena keeps running this long under the final banner */
const END_HOLD = 2.6;
/** floor grid strength in a match; practice uses the player's setting to read speed */
const MATCH_GRID = 0.2;

type Screen = 'menu' | 'match' | 'practice' | 'study' | 'results';

/** Below this the player has fallen out of the map: put them back. */
const KILL_Y = -1000;

export interface Game {
  ctx: GameContext;
  start(): void;
  stop(): void;
}

function isVec(v: unknown): v is Vec3 {
  return !!v && typeof v === 'object' && 'x' in v && 'y' in v && 'z' in v;
}

/** Overwrite `dst` with `src` in place (vector fields copied, not replaced), so references to ctx.player stay valid. */
function assignState(dst: PlayerState, src: PlayerState): void {
  const d = dst as unknown as Record<string, unknown>;
  const s = src as unknown as Record<string, unknown>;
  for (const k of Object.keys(s)) {
    const sv = s[k];
    const dv = d[k];
    if (isVec(sv) && isVec(dv)) copy(dv, sv);
    else d[k] = sv;
  }
}

function readNumber(cfg: MovementConfig, key: string, fallback: number): number {
  const v = (cfg as unknown as Record<string, unknown>)[key];
  return typeof v === 'number' ? v : fallback;
}

function topDownCamera(bounds: { min: THREE.Vector3; max: THREE.Vector3 }, aspect: number): THREE.OrthographicCamera {
  const cx = (bounds.min.x + bounds.max.x) / 2;
  const cz = (bounds.min.z + bounds.max.z) / 2;
  let hw = (bounds.max.x - bounds.min.x) / 2 + 32;
  let hh = (bounds.max.z - bounds.min.z) / 2 + 32;
  if (hw / hh < aspect) hw = hh * aspect;
  else hh = hw / aspect;
  const cam = new THREE.OrthographicCamera(-hw, hw, hh, -hh, 1, 6000);
  cam.up.set(0, 0, -1); // north (-z) at the top of the screen
  cam.position.set(cx, 3000, cz);
  cam.lookAt(cx, 0, cz);
  return cam;
}

export function createGame(container: HTMLElement): Game {
  const params = new URLSearchParams(location.search);
  const benchMode = params.has('bench') && params.get('bench') !== '0';
  // the bench ignores saved settings so runs are comparable; ?quality= picks the preset
  const qualityParam = params.get('quality') as Quality | null;
  const settings: ClientSettings = benchMode
    ? defaultSettings(qualityParam && SETTINGS_OPTIONS.quality.includes(qualityParam) ? qualityParam : defaultQuality())
    : loadSettings();
  if (benchMode) {
    // A/B knobs for the bench: ?scale=0.5 fixes the render scale, ?adaptive=0|1
    const sc = Number(params.get('scale'));
    if (params.has('scale') && sc > 0) settings.renderScale = sc;
    if (params.has('adaptive')) settings.adaptiveResolution = params.get('adaptive') !== '0';
  }
  const map = ARENA;
  const decor = ARENA_DECOR;
  const teleports: MapTeleport[] = decor.teleports.length
    ? decor.teleports
    : map.spawns.map((s, i) => ({ name: `spawn ${i}`, pos: s.pos, yaw: s.yaw }));
  const bounds = mapBounds(map);

  const rig = createRenderRig(container, settings, bounds);
  const { renderer, scene, camera } = rig;
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const mapView = buildMapView(map, decor, settings.quality === 'high' ? Math.min(8, maxAniso) : Math.min(2, maxAniso));
  scene.add(mapView.group);
  scene.updateMatrixWorld(true);

  let input: Input | null = null;
  const hud = new Hud(container);
  hud.applySettings(settings);
  const perf = new PerfGraph(hud.root);
  perf.setVisible(settings.perfGraph);

  // the user's render scale is the ceiling; adaptive resolution may go below it
  const adaptive = new AdaptiveScale(settings.renderScale);
  const applyScale = () => rig.setRenderScale(settings.adaptiveResolution ? adaptive.scale : settings.renderScale);
  applyScale();

  const tpParam = Number(params.get('tp'));
  if (params.has('tp') && Number.isInteger(tpParam) && tpParam >= 0 && tpParam < teleports.length) settings.spawnAt = tpParam;
  if (settings.spawnAt >= teleports.length) settings.spawnAt = 0;
  const spawn = teleports[settings.spawnAt]!;

  // a mutable copy: the dev panel edits it in place, the preset stays pristine
  const firstPreset = Object.values(MOVEMENT_PRESETS)[0] as MovementConfig;
  const movement = structuredClone(firstPreset);
  const player = createPlayerState(spawn.pos);
  const practiceWorld = buildCollisionWorld(map);
  const matchWorld = buildCollisionWorld({ brushes: matchWorldBrushes() });
  const gui = new GUI({ title: 'Splatcademy dev (F1)', width: 310 });

  // previous-tick state for interpolation; mirrored to ctx.prevPlayer
  let prev = clonePlayerState(player);
  const ctx: GameContext = {
    scene,
    camera,
    renderer,
    map,
    world: practiceWorld,
    player,
    movement,
    view: { yaw: spawn.yaw, pitch: 0 },
    viewPunch: { yaw: 0, pitch: 0 },
    hud: hud.root,
    gui,
    tick: 0,
    prevPlayer: prev,
    modifiers: { ...DEFAULT_MODIFIERS },
    settings,
    inputActive: false,
    aimSpreadDeg: 0,
    match: null,
    playing: false,
    trauma: 0,
    audio: null,
    markerDefs: null,
  };
  const deg = (k: string) => (params.has(k) ? (Number(params.get(k)) * Math.PI) / 180 : null);
  ctx.view.yaw = deg('yaw') ?? ctx.view.yaw;
  ctx.view.pitch = deg('pitch') ?? 0;

  // jump stats for the HUD
  let takeoffSpeed = 0;
  let landSpeed = 0;

  const teleportTo = (index: number) => {
    const tp = teleports[index] ?? teleports[0]!;
    assignState(ctx.player, createPlayerState(tp.pos));
    ctx.prevPlayer = prev = clonePlayerState(ctx.player);
    ctx.view.yaw = tp.yaw;
    ctx.view.pitch = 0;
    takeoffSpeed = landSpeed = 0;
  };
  const respawn = () => {
    if (screen === 'practice') teleportTo(settings.spawnAt);
  };

  let panelVisible = params.get('panel') === '1';
  gui.show(panelVisible);
  let panel: DevPanel | null = null;

  // --- screens ----------------------------------------------------------------------
  let screen: Screen = 'practice';
  let countdown = 0;
  let endHold = 0;
  let session: StudySession | null = null;
  let lastPlay: { cfg: PlayConfig; set: QuestionSet } | null = null;
  let orbit = 0.6;

  const study = new StudyPanel(container, {
    answered(correct, streak) {
      ctx.audio?.engine.play(correct ? 'correct' : 'wrong', { rate: correct ? Math.pow(2, Math.min(7, streak - 1) / 12) : 1 });
      const me = ctx.match?.local;
      if (!correct) return '';
      if (!me || screen !== 'match') return 'Correct!';
      const r = ctx.match!.reward(me, streak);
      return r.paint > 0 ? `Correct! +${Math.round(r.paint)} paint` : 'Correct! Your tank is full.';
    },
    choosePower(i) {
      const m = ctx.match;
      const id = m?.local && m.choosePower(m.local, i);
      if (!id) return;
      ctx.audio?.engine.play('power');
      study.setOffer(null);
      study.setOpen(false);
      view.hud.announce(POWERS[id].name, POWERS[id].blurb, 1.8);
    },
  });

  const menu = new Menu(container, settings, {
    play: (cfg, set) => play(cfg, set),
    resume: () => void input?.requestLock(),
    quit: () => toMenu(),
    fullscreen: () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => menu.setMessage('This browser did not allow fullscreen.')),
    settingChanged: (key) => {
      saveSettings(settings);
      applySetting(key);
      panel?.refresh();
    },
    volume: () => ctx.audio!.settings,
    volumeChanged: () => ctx.audio!.saveVolume(),
  });

  /** Swap the running match (null = the practice sandbox). */
  const setMatch = (m: Match | null) => {
    ctx.match = m;
    ctx.world = m ? matchWorld : practiceWorld;
    ctx.modifiers.speedScale = 1;
    mapView.setPractice(!m);
    mapView.grid.uGridStrength.value = m ? MATCH_GRID : settings.gridStrength;
    for (const s of systems) s.matchChanged?.();
  };

  /** Bots playing behind the menus. */
  const backdrop = () =>
    setMatch(new Match({ mode: 'team', difficulty: 'normal', players: 8, seconds: 1e9, target: 1e9, seed: Date.now() >>> 0, human: false }, map, matchWorld, ctx.movement));

  const toMenu = () => {
    screen = 'menu';
    study.setOpen(false);
    backdrop();
    menu.showTitle();
  };

  function play(cfg: PlayConfig, set: QuestionSet): void {
    lastPlay = { cfg, set };
    const seed = Date.now() >>> 0;
    ctx.trauma = 0;
    study.setOpen(false);
    if (cfg.mode === 'practice') {
      screen = 'practice';
      setMatch(null);
      teleportTo(settings.spawnAt);
      void input?.requestLock();
      return;
    }
    session = new StudySession(set, createRng(seed));
    study.start(session);
    if (cfg.mode === 'study') {
      screen = 'study';
      menu.hide();
      study.setOpen(true);
      return;
    }
    screen = 'match';
    const target = cfg.minutes * (cfg.mode === 'team' ? TEAM_TARGET_PER_MINUTE : SOLO_TARGET_PER_MINUTE);
    const m = new Match(
      { mode: cfg.mode, difficulty: cfg.difficulty, players: 8, seconds: cfg.minutes * 60, target, seed, human: true },
      map,
      matchWorld,
      ctx.movement,
      ctx.player,
      ctx.markerDefs ?? undefined,
      ctx.modifiers,
    );
    setMatch(m);
    snapToSpawn(m);
    countdown = COUNTDOWN;
    endHold = END_HOLD;
    void input?.requestLock();
  }

  /** The match moved the player to a spawn: no interpolating across the jump. */
  const snapToSpawn = (m: Match) => {
    ctx.prevPlayer = prev = clonePlayerState(ctx.player);
    ctx.view.yaw = m.local!.yaw;
    ctx.view.pitch = 0;
  };

  const showResults = () => {
    const m = screen === 'match' ? ctx.match : null;
    screen = 'results';
    study.setOpen(false);
    input!.release();
    const total = m ? m.opts.seconds - m.timeLeft : study.timeOpen;
    menu.showResults({ match: m, session: session!, studyTime: study.timeOpen, totalTime: total }, () => lastPlay && play(lastPlay.cfg, lastPlay.set));
  };

  const onKey = (code: string, down: boolean): boolean => {
    if (screen === 'study') {
      if (down && code === 'Escape') {
        if (session!.answered) showResults();
        else toMenu();
        return true;
      }
      return down && study.key(code);
    }
    if (screen !== 'match' || !ctx.inputActive) return false;
    if (code === 'Tab') {
      view.hud.setBoard(down ? ctx.match : null);
      return true;
    }
    if (!down) return false;
    if (code === 'KeyQ') {
      if (!ctx.match!.over) study.setOpen(!study.open);
      return true;
    }
    return study.key(code);
  };

  input = new Input(renderer.domElement, settings, {
    key: onKey,
    respawn,
    togglePanel: () => {
      panelVisible = !panelVisible;
      gui.show(panelVisible);
    },
    togglePerf: () => {
      settings.perfGraph = !settings.perfGraph;
      perf.setVisible(settings.perfGraph);
      saveSettings(settings);
      panel?.refresh();
    },
    activeChange: (active) => {
      ctx.inputActive = active;
      if (active) menu.hide();
      else if (screen === 'match' || screen === 'practice') {
        view.hud.setBoard(null);
        menu.showPause(screen === 'practice');
      }
    },
    message: (text) => menu.setMessage(text),
  }, LOADOUT.length);
  if (input.dragFallback) menu.setMessage('Mouse lock is not available here: drag with the mouse to look.');

  function applySetting(key: keyof ClientSettings): void {
      switch (key) {
        case 'fov':
          rig.setFov(settings.fov);
          break;
        case 'quality': {
          rig.applyQuality(settings.quality);
          // quality is a preset: it brings its own resolution defaults
          const d = defaultSettings(settings.quality);
          settings.renderScale = d.renderScale;
          settings.adaptiveResolution = d.adaptiveResolution;
          saveSettings(settings);
          adaptive.reset(settings.renderScale);
          applyScale();
          panel?.refresh();
          break;
        }
        case 'renderScale':
        case 'adaptiveResolution':
          adaptive.reset(settings.renderScale);
          applyScale();
          break;
        case 'perfGraph':
          perf.setVisible(settings.perfGraph);
          break;
        case 'gridStrength':
          if (!ctx.match) mapView.grid.uGridStrength.value = settings.gridStrength;
          break;
        case 'opposingKeys':
          input!.cmd.opposingKeys = settings.opposingKeys;
          break;
        default:
          hud.applySettings(settings);
      }
  }

  panel = buildDevPanel(gui, ctx.movement, settings, teleports, {
    settingChanged: applySetting,
    respawn,
    fullscreen: () => void input!.enterFullscreen(),
    antialias: rig.antialias,
    lowLatency: settings.lowLatency,
  });

  const systems: ClientSystem[] = [];
  for (const [name, factory] of SYSTEMS) {
    try {
      systems.push(factory(ctx));
    } catch (err) {
      // keep the movement sandbox usable while a feature system is broken
      console.error(`[game] system "${name}" failed to start`, err);
    }
  }

  const view = createMatchView(ctx);
  systems.push(view);

  if (benchMode || params.has('tp') || params.has('practice')) {
    setMatch(null);
    if (benchMode) menu.hide();
    else menu.showPause(true);
  } else toMenu();

  // compile every shader and draw every mesh once now, behind the overlay, instead
  // of hitching the first time each one comes into view
  const prewarmMs = prewarm(renderer, scene, camera);

  const topCam = params.get('view') === 'top' ? topDownCamera(bounds, window.innerWidth / window.innerHeight) : null;

  // --- loop -----------------------------------------------------------------
  const cmd = emptyCmd();
  const stepper: FixedStep = { acc: 0 };
  const look = { dx: 0, dy: 0 };
  const eyePrev = vec3();
  const eyeCur = vec3();
  const eye = vec3();
  const prof = createFrameProfile();
  let raf = 0;
  let last = 0;
  let debugAt = 0;

  // A hidden tab gets no frames. Coming back must not run a burst of catch-up ticks
  // (up to MAX_FRAME_DT of sim with input released): restart the clock instead.
  const loopEvents = new AbortController();
  document.addEventListener(
    'visibilitychange',
    () => {
      if (!document.hidden) return;
      last = 0;
      stepper.acc = 0;
    },
    { signal: loopEvents.signal },
  );
  if (benchMode && params.get('hud') === '0') hud.root.style.display = 'none';

  let driver: LoopDriver | null = null;
  if (benchMode) {
    driver = createBench(
      {
        ctx,
        teleport: teleportTo,
        describe: () => ({
          quality: settings.quality,
          renderScale: rig.renderScale,
          adaptiveResolution: settings.adaptiveResolution,
          adaptiveChanges: adaptive.changes,
          prewarmMs: Math.round(prewarmMs),
          hud: params.get('hud') !== '0',
          pixelRatio: renderer.getPixelRatio(),
          canvas: [renderer.domElement.clientWidth, renderer.domElement.clientHeight],
          drawingBuffer: [renderer.domElement.width, renderer.domElement.height],
          antialias: rig.antialias,
          shadows: renderer.shadowMap.enabled,
        }),
      },
      params,
    );
  }

  const isPlaying = (): boolean => {
    if (screen === 'practice') return true;
    const me = ctx.match?.local;
    return screen === 'match' && !!me?.alive && !ctx.match!.over;
  };

  const endMatch = (m: Match) => {
    const w = m.winner();
    const me = m.local!;
    const won = m.opts.mode === 'team' ? w === me.side : m.ranking()[0] === me;
    study.setOpen(false);
    view.hud.announce(w < 0 && m.opts.mode === 'team' ? 'Tie game' : won ? 'You win!' : 'Match over', '', END_HOLD);
    ctx.audio?.engine.play(won ? 'win' : 'lose');
  };

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const camAt = new THREE.Vector3();
  const lookAt = new THREE.Vector3();
  /** Place the camera: eyes in play, a slow orbit behind menus, above the puddle when splatted. */
  const placeCamera = (alpha: number, dt: number, now: number): void => {
    const me = ctx.match?.local;
    if (screen === 'menu' || screen === 'study' || screen === 'results') {
      if (!reducedMotion) orbit += dt * 0.045;
      camera.position.set(Math.sin(orbit) * 1120, 430, Math.cos(orbit) * 700);
      // look left of center on wide windows, so the action sits beside the menu panel
      lookAt.set(0, 40, 0);
      camera.lookAt(lookAt);
      if (screen !== 'study' && window.innerWidth > 900) camera.rotateY(0.24);
      return;
    }
    if (me && !me.alive) {
      camAt.set(me.state.pos.x, 230, me.state.pos.z + 150);
      camera.position.lerp(camAt, 1 - Math.exp(-dt * 3));
      lookAt.set(me.state.pos.x, me.state.pos.y, me.state.pos.z);
      camera.lookAt(lookAt);
      return;
    }
    getEyePosition(prev, ctx.movement, eyePrev);
    getEyePosition(ctx.player, ctx.movement, eyeCur);
    lerp(eye, eyePrev, eyeCur, alpha);
    camera.position.set(eye.x, eye.y, eye.z);
    ctx.trauma = Math.max(0, ctx.trauma - dt * 1.7);
    const shake = reducedMotion ? 0 : ctx.trauma * ctx.trauma * 0.045;
    camera.rotation.set(
      ctx.view.pitch + ctx.viewPunch.pitch + Math.sin(now * 0.071) * shake,
      ctx.view.yaw + ctx.viewPunch.yaw + Math.sin(now * 0.083 + 2) * shake,
      Math.sin(now * 0.061 + 4) * shake,
    );
  };

  /** Match flow that runs on frame time: countdown, notebook, power offers, the end. */
  const updateFlow = (dt: number): void => {
    ctx.playing = isPlaying();
    hud.setMode(ctx.playing && ctx.inputActive && !study.open, screen === 'practice');
    if (screen === 'study') {
      study.setNote(`Question ${Math.min(STUDY_LENGTH, session!.answered + 1)} of ${STUDY_LENGTH} · Esc to finish`);
      study.tick(dt);
      if (session!.answered >= STUDY_LENGTH && !study.busy) showResults();
      return;
    }
    const m = ctx.match;
    if (screen !== 'match' || !m?.local) return;
    if (m.over) {
      endHold -= dt;
      if (endHold <= 0) showResults();
      return;
    }
    if (!ctx.inputActive) return;
    if (countdown > 0) {
      const before = Math.ceil(countdown);
      if (countdown === COUNTDOWN) ctx.audio?.engine.play('tick');
      countdown -= dt;
      const n = Math.ceil(countdown);
      if (n > 0) view.hud.announce(String(n), m.opts.mode === 'team' ? 'You are on the orange team' : 'Everyone for themselves', 1);
      else view.hud.announce('Go!', '', 0.8);
      if (n !== before) ctx.audio?.engine.play(n > 0 ? 'tick' : 'go');
      return;
    }
    study.setOffer(m.local.offer);
    study.setNote(m.local.inBooth ? 'Study booth: safe, and 1.5x paint' : 'Notebook · Q to close');
    study.tick(dt);
  };

  const tick = () => {
    const t0 = performance.now();
    input!.cmd.sample(cmd, ctx.tick, ctx.view.yaw, ctx.view.pitch);
    driver?.beforeTick(cmd);
    if (!ctx.inputActive) {
      cmd.forward = 0;
      cmd.side = 0;
      cmd.buttons = 0;
    }
    ctx.prevPlayer = prev = clonePlayerState(ctx.player);
    const wasOnGround = ctx.player.onGround;
    const m = ctx.match;
    if (m?.local) m.setStudying(m.local, study.open && screen === 'match');
    if (!m || ctx.playing) stepPlayer(ctx.player, cmd, ctx.movement, ctx.world, TICK_DT, ctx.modifiers);
    if (wasOnGround && !ctx.player.onGround) takeoffSpeed = lengthXZ(ctx.player.vel);
    if (!wasOnGround && ctx.player.onGround && takeoffSpeed > 0) landSpeed = lengthXZ(ctx.player.vel);
    if (ctx.player.pos.y < KILL_Y) teleportTo(settings.spawnAt);
    const t1 = performance.now();
    for (const s of systems) s.fixedUpdate(cmd, TICK_DT);
    if (m?.local) {
      for (const e of m.events) if (e.type === 'respawn' && e.who === m.local) snapToSpawn(m);
      for (const e of m.events) if (e.type === 'end') endMatch(m);
    }
    ctx.playing = isPlaying();
    ctx.tick++;
    const t2 = performance.now();
    prof.simMs += t1 - t0;
    prof.fixedMs += t2 - t1;
  };

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const tStart = performance.now();
    const frameMs = last ? now - last : 0;
    last = now;
    prof.frameMs = frameMs;
    prof.simMs = prof.fixedMs = 0;

    input!.consumeLook(look);
    if (look.dx || look.dy) applyMouseLook(ctx.view, look.dx, look.dy, settings.sensitivity, settings.invertY);

    // capped: a stall must not eat the countdown or a wrong-answer hold
    const flowDt = Math.min(0.1, frameMs / 1000);
    if (!benchMode) updateFlow(flowDt);
    else ctx.playing = true;
    const paused = screen === 'match' && (!ctx.inputActive || countdown > 0);
    const steps = paused ? 0 : planSteps(stepper, frameMs / 1000, TICK_DT);
    for (let i = 0; i < steps; i++) tick();
    prof.ticks = steps;
    const alpha = stepAlpha(stepper, TICK_DT);
    driver?.frame(alpha);

    placeCamera(alpha, flowDt, now);
    camera.updateMatrixWorld();

    const tSys = performance.now();
    for (const s of systems) s.render(alpha, frameMs / 1000);
    const tHud = performance.now();
    prof.systemsMs = tHud - tSys;

    const p = ctx.player;
    hud.update({
      speed: lengthXZ(p.vel),
      verticalSpeed: p.vel.y,
      maxSpeed: readNumber(ctx.movement, 'maxSpeed', 320),
      takeoffSpeed,
      landSpeed,
      spreadDeg: ctx.aimSpreadDeg,
      fovDeg: camera.fov,
      dt: frameMs / 1000,
      now,
    });
    hud.countFrame(now, frameMs);
    if (settings.showDebug && now - debugAt > 66) {
      debugAt = now;
      hud.setDebug(
        `tick ${ctx.tick}  ${p.onGround ? 'ground' : 'air'}  ${p.ducked ? 'ducked' : 'standing'}\n` +
          `pos ${p.pos.x.toFixed(0)} ${p.pos.y.toFixed(1)} ${p.pos.z.toFixed(0)}  ` +
          `yaw ${((ctx.view.yaw * 180) / Math.PI).toFixed(1)}  pitch ${((ctx.view.pitch * 180) / Math.PI).toFixed(1)}\n` +
          `raw input ${input!.raw}  draw calls ${renderer.info.render.calls}`,
      );
    }

    const tDraw = performance.now();
    prof.hudMs = tDraw - tHud;
    renderer.render(scene, topCam ?? camera);
    const tEnd = performance.now();
    prof.drawMs = tEnd - tDraw;
    prof.cpuMs = tEnd - tStart;
    prof.calls = renderer.info.render.calls;
    prof.triangles = renderer.info.render.triangles;
    driver?.endFrame(prof, now);

    if (settings.adaptiveResolution && adaptive.frame(frameMs)) applyScale();
    perf.push(prof, now, {
      renderScale: rig.renderScale,
      adaptive: settings.adaptiveResolution,
      bufferW: renderer.domElement.width,
      bufferH: renderer.domElement.height,
    });
  };

  return {
    ctx,
    start() {
      if (!raf) raf = requestAnimationFrame(frame);
    },
    stop() {
      cancelAnimationFrame(raf);
      raf = 0;
      loopEvents.abort();
      for (const s of systems) s.dispose?.();
      input?.dispose();
      perf.dispose();
      study.dispose();
      menu.dispose();
      hud.dispose();
    },
  };
}
