import {
  agentInfo,
  agentPlays,
  AI_AUDIT_VERSION,
  BASELINE_INFO,
  DEFAULT_WATCH_AGENT,
  WATCH_BOARDS,
} from '../ai/catalog';
import { Sfx } from '../audio/sfx';
import type { Dir, GameConfig, GameEvent, GameState, PresetId } from '../engine';
import { arcadeEnabled } from './flags';
import { BUILT, FEATURES, MIXES, mixFor, mixLabel, mixReady, modsFor } from './mixes';
import type { FeatureId } from './mixes';
import { dailyFor, dayNumber, msUntilNextDay, shareText } from '../daily/daily';
import { PRESETS, PRESET_ORDER } from '../game/presets';
import { createDpad } from '../input/dpad';
import { bindKeyboard } from '../input/keyboard';
import { bindSwipe } from '../input/swipe';
import { BoardRenderer } from '../render/renderer';
import { drawLogoSnake } from '../render/sprites';
import { EFFECT_COLORS, ITEM_LABELS } from '../render/items';
import { DASH_COOLDOWN_US, DASH_MAX_US, EFFECT_US } from '../engine/arcade/rules';
import type { EffectKind } from '../engine';
import { isPlayable } from '../replay';
import type { Replay } from '../replay';
import { Store } from '../storage/store';
import type { ControlStyle } from '../storage/store';
import { getTheme, THEMES } from '../themes';
import { h } from '../ui/dom';
import { formatCountdown } from '../ui/format';
import { copyText, downloadText, shareOrCopy } from '../ui/share';
import {
  decodeShareCode,
  encodeShareCode,
  shareCodeFromUrl,
  shareUrl,
  ShareLinkError,
} from '../replay/share';
import type { SharedRun } from '../replay/share';
import { configFor, randomSeed } from './modes';
import type { Mode } from './modes';
import { setupPwa } from './pwa';
import { GameSession, lastSecondsTick } from './session';

/** Which screen is up. Menus cover the whole app; in-game states sit on the board. */
type Screen =
  'title' | 'picker' | 'arcade' | 'settings' | 'best' | 'game' | 'replay' | 'shared' | 'ai';
type GameView = 'ready' | 'playing' | 'paused' | 'countdown' | 'over';

const COUNTDOWN_STEP_MS = 600;
const CLIP_MS = 3000;
const SPEEDS = [1, 2, 4, 16, 64] as const;

/** What the Watch AI screen has picked. */
interface AiChoice {
  agentId: string;
  size: number;
  /** `classic`, or a named Arcade mix (20x20 only). */
  mix: string;
  seedKind: 'daily' | 'random' | 'number';
  seed: number;
}

/** How a replay is being watched: its label and, for AI runs, the run to share. */
interface WatchOptions {
  clip?: boolean;
  exit: () => void;
  /** Shown in the HUD instead of REPLAY, like SURVIVAL for an AI run. */
  label?: string;
  /** An AI run: adds Share and "Last 3s" to the replay controls. */
  ai?: SharedRun;
}

interface OverInfo {
  state: GameState;
  newBest: boolean;
  previousBest: number;
  replay: Replay;
}

/**
 * The app shell: layout, HUD, screens and input wiring around one
 * GameSession at a time.
 */
export class App {
  private readonly store = Store.browser();
  private readonly sfx = new Sfx();
  private lastOver: OverInfo | null = null;
  /** Set when a new version is waiting; shown only outside a run. */
  private pendingUpdate: (() => void) | null = null;
  private replayExit: () => void = () => this.showTitle();
  private watching: WatchOptions | null = null;
  /** The session playing a replay, stopped as soon as the replay screen is left. */
  private replaySession: GameSession | null = null;
  private aiChoice: AiChoice = {
    agentId: DEFAULT_WATCH_AGENT,
    size: 20,
    mix: 'classic',
    seedKind: 'daily',
    seed: 1,
  };
  private aiWorker: Worker | null = null;
  private readonly renderer: BoardRenderer;
  private session!: GameSession;
  private mode: Mode = { kind: 'classic', preset: 'normal' };
  /** The Arcade screen's Custom switches, kept while the app is open. */
  private customFeatures = new Set<FeatureId>();
  private screen: Screen = 'title';
  private gameView: GameView = 'ready';
  private countdownTimer = 0;
  private lastFrame = 0;
  private readonly reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  private readonly el: {
    root: HTMLElement;
    stage: HTMLElement;
    overlay: HTMLElement;
    menu: HTMLElement;
    score: HTMLElement;
    best: HTMLElement;
    modeLabel: HTMLElement;
    pause: HTMLButtonElement;
    toast: HTMLElement;
    replayBar: HTMLElement;
    fxBar: HTMLElement;
    dash: HTMLButtonElement;
  };
  /** What the effect chips last showed, so they're only redrawn when it changes. */
  private fxKey = '';

  constructor(mount: HTMLElement) {
    const canvas = h('canvas', { class: 'board', 'aria-label': 'Game board', role: 'img' });
    const overlay = h('div', { class: 'overlay', 'aria-live': 'polite' });
    const score = h('span', { class: 'hud-value' }, '0');
    const best = h('span', { class: 'hud-value dim' }, '0');
    const modeLabel = h('div', { class: 'hud-mode' }, 'NORMAL');
    const pause = h(
      'button',
      {
        class: 'icon-btn',
        type: 'button',
        'aria-label': 'Pause',
        onclick: () => this.pauseOrResume(),
      },
      h('span', { class: 'icon-pause', 'aria-hidden': 'true' }),
    );
    const hud = h(
      'header',
      { class: 'hud' },
      h('div', { class: 'hud-item' }, h('span', { class: 'hud-label' }, 'SCORE'), score),
      h('div', { class: 'hud-item' }, h('span', { class: 'hud-label' }, 'BEST'), best),
      modeLabel,
      pause,
    );
    // Arcade effect chips sit on the board's top edge.
    const fxBar = h('div', { class: 'fx-bar', 'aria-live': 'polite' });
    const stage = h(
      'main',
      { class: 'stage' },
      h('div', { class: 'board-wrap' }, canvas, fxBar, overlay),
    );
    // Replay controls live under the board, so they never hide part of it.
    const replayBar = h('div', { class: 'replay-bar' });
    const controls = h(
      'div',
      { class: 'controls' },
      createDpad((d) => this.onDir(d)),
      replayBar,
    );
    // Arcade's dash button: hold to dash. Shown only in a run with dash on.
    const dash = h(
      'button',
      { class: 'dash-btn', type: 'button', 'aria-label': 'Dash (hold)', tabindex: -1 },
      h('span', { class: 'dash-label', 'aria-hidden': 'true' }, 'DASH'),
    );
    const menu = h('div', { class: 'menu-layer' });
    const toast = h('div', { class: 'toast', role: 'status' });
    const root = h('div', { class: 'app' }, hud, stage, controls, dash, menu, toast);
    mount.replaceChildren(root);
    this.el = {
      root,
      stage,
      overlay,
      menu,
      score,
      best,
      modeLabel,
      pause,
      toast,
      replayBar,
      fxBar,
      dash,
    };
    const dashDown = (e: PointerEvent) => {
      e.preventDefault();
      dash.setPointerCapture?.(e.pointerId);
      dash.classList.add('pressed');
      this.setDash(true);
    };
    const dashUp = () => {
      dash.classList.remove('pressed');
      this.setDash(false);
    };
    dash.addEventListener('pointerdown', dashDown);
    dash.addEventListener('pointerup', dashUp);
    dash.addEventListener('pointercancel', dashUp);
    dash.addEventListener('lostpointercapture', dashUp);
    dash.addEventListener('contextmenu', (e) => e.preventDefault());

    this.renderer = new BoardRenderer(canvas);
    this.renderer.setTheme(getTheme(this.store.settings.theme));
    this.renderer.setBoard(20, 20);
    this.applySettings();

    // Audio may only start after a user gesture.
    window.addEventListener(
      'pointerdown',
      () => {
        root.classList.remove('kbd');
        this.sfx.unlock();
      },
      { capture: true },
    );
    window.addEventListener(
      'keydown',
      () => {
        root.classList.add('kbd');
        this.sfx.unlock();
      },
      { capture: true },
    );
    root.addEventListener('click', (e) => {
      if ((e.target as Element | null)?.closest('.btn, .preset-card, .segmented button')) {
        this.sfx.play('click');
      }
    });

    bindKeyboard(window, {
      onDir: (d) => this.onDir(d),
      onPause: () => this.pauseOrResume(),
      onRestart: () => {
        if (this.screen === 'game' && this.gameView === 'over') this.startRun();
      },
      onBack: () => this.back(),
      onDash: (held) => this.setDash(held),
      dashActive: () => this.dashOn(),
    });
    bindSwipe(root, {
      enabled: () =>
        this.screen === 'game' && (this.gameView === 'ready' || this.gameView === 'playing'),
      onDir: (d) => this.onDir(d),
    });

    new ResizeObserver(() => this.layout()).observe(stage);
    window.addEventListener('resize', () => this.layout());
    const autoPause = () => this.autoPause();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        autoPause();
        this.sfx.suspend();
      } else {
        this.sfx.unlock();
      }
    });
    window.addEventListener('blur', autoPause);
    window.addEventListener('pagehide', autoPause);
    screen.orientation?.addEventListener?.('change', autoPause);
    this.reducedMotionQuery.addEventListener?.('change', () => this.applySettings());

    this.newSession();
    this.showTitle();
    void this.openSharedFromUrl();
    this.removeSavedAiRuns();
    window.addEventListener('hashchange', () => void this.openSharedFromUrl());
    setupPwa((apply) => {
      this.pendingUpdate = apply;
      this.maybeShowUpdate();
    });

    const frame = (t: number) => {
      const dt = this.lastFrame === 0 ? 16 : Math.min(100, t - this.lastFrame);
      this.lastFrame = t;
      this.session.frame(t, dt);
      this.drawEffectChips();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /** True in a live Arcade run with the dash switch on. */
  private dashOn(): boolean {
    return (
      this.screen === 'game' &&
      this.mode.kind === 'arcade' &&
      this.mode.mods.dash &&
      !this.session.watching
    );
  }

  private setDash(held: boolean): void {
    if (!held || (this.dashOn() && this.gameView === 'playing')) this.session.setDash(held);
  }

  /** Shows or hides the dash button, on the side the settings pick (away from the D-pad). */
  private placeDash(): void {
    const s = this.store.settings;
    const dpadShown = s.controls !== 'swipe';
    const side =
      dpadShown && s.dpadSide === s.dashSide
        ? s.dashSide === 'left'
          ? 'right'
          : 'left'
        : s.dashSide;
    this.el.root.dataset.dashSide = side;
    this.el.root.dataset.dash = this.dashOn() ? 'on' : 'off';
  }

  /**
   * Arcade's effect chips: one per running effect, with a bar that empties
   * as it runs out. Redrawn only when what they show changes.
   */
  private drawEffectChips(): void {
    const ar = this.session.state.arcade;
    const active: { kind: EffectKind; left: number }[] = [];
    if (ar && this.session.state.status === 'playing') {
      for (const kind of ['coffee', 'ice', 'mushroom', 'cloak'] as const) {
        const end = ar.effects[kind];
        const held = kind === 'cloak' && ar.cloakHeld;
        if (end > ar.clockUs || held) {
          active.push({ kind, left: held ? 0 : (end - ar.clockUs) / EFFECT_US[kind] });
        }
      }
    }
    this.drawDashRing();
    const key = active.map((a) => `${a.kind}:${Math.ceil(a.left * 20)}`).join(' ');
    if (key === this.fxKey) return;
    this.fxKey = key;
    this.el.fxBar.replaceChildren(
      ...active.map(({ kind, left }) =>
        h(
          'span',
          {
            class: `fx-chip fx-${kind}`,
            style: `--fx:${EFFECT_COLORS[kind]};--left:${Math.max(0, left)}`,
          },
          ITEM_LABELS[kind].toUpperCase(),
        ),
      ),
    );
  }

  /** The dash button's ring: empties while dashing, refills during the cooldown. */
  private drawDashRing(): void {
    const ar = this.session.state.arcade;
    if (!ar || this.el.root.dataset.dash !== 'on') return;
    const d = ar.dash;
    let fill = 1;
    if (d.phase === 'on') fill = Math.max(0, (d.untilUs - ar.clockUs) / DASH_MAX_US);
    else if (d.phase === 'cool')
      fill = 1 - Math.max(0, (d.untilUs - ar.clockUs) / DASH_COOLDOWN_US);
    const b = this.el.dash;
    b.style.setProperty('--dash', fill.toFixed(3));
    if (b.dataset.phase !== d.phase) {
      if (d.phase === 'ready' && b.dataset.phase === 'cool') this.sfx.play('dashReady');
      b.dataset.phase = d.phase;
    }
  }

  // ---------- settings and layout ----------

  private get reducedMotion(): boolean {
    const s = this.store.settings.reducedMotion;
    return s === null ? this.reducedMotionQuery.matches : s;
  }

  private applySettings(): void {
    const s = this.store.settings;
    this.el.root.dataset.controls = s.controls;
    this.el.root.dataset.dpadSide = s.dpadSide;
    this.el.root.classList.toggle('reduced-motion', this.reducedMotion);
    this.renderer.effects.reducedMotion = this.reducedMotion;
    this.sfx.muted = s.muted;
    const theme = getTheme(s.theme);
    this.sfx.setTheme(theme.sounds);
    const css = document.documentElement.style;
    css.setProperty('--page', theme.colors.page);
    css.setProperty('--panel', theme.colors.panel);
    css.setProperty('--accent', theme.colors.accent);
    css.setProperty('--accent-dark', theme.colors.accentDark);
    css.setProperty('--text', theme.colors.text);
    css.setProperty('--text-dim', theme.colors.textDim);
    css.setProperty('--danger', theme.colors.danger);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.colors.page);
    requestAnimationFrame(() => this.layout());
  }

  private layout(): void {
    const s = this.el.stage;
    this.renderer.resize(s.clientWidth, s.clientHeight, window.devicePixelRatio || 1);
  }

  private toast(text: string): void {
    const t = this.el.toast;
    t.textContent = text;
    t.classList.remove('show');
    void t.offsetWidth;
    t.classList.add('show');
  }

  // ---------- runs ----------

  private newSession(): void {
    const config = configFor(this.mode);
    this.renderer.effects.clear();
    this.renderer.setBoard(config.width, config.height);
    // Only the player's own live run may reach game over and be saved.
    let session: GameSession | null = null;
    const own = (): boolean => session !== null && this.session === session && !session.watching;
    session = new GameSession(
      config,
      this.renderer,
      {
        onEvents: (events, state) => {
          if (own()) this.onEvents(events, state);
        },
        onOver: (state, replay) => {
          if (own() && this.screen === 'game') this.onOver(state, replay);
        },
      },
      { reducedMotion: this.reducedMotion },
    );
    this.session = session;
    this.el.score.textContent = '0';
    this.el.best.textContent = String(this.currentBest());
    this.el.best.classList.remove('beaten');
    this.el.modeLabel.textContent = this.modeLabel(true);
    this.placeDash();
    this.layout();
  }

  /** The HUD's mode label, like NORMAL, DAILY #3 or PARTY · NORMAL. */
  private modeLabel(withSeed: boolean): string {
    const m = this.mode;
    if (m.kind === 'daily') return `DAILY #${m.daily.number}`;
    const speed = PRESETS[m.preset].label.toUpperCase();
    const seed = withSeed && m.seed !== undefined ? ' · SEED' : '';
    if (m.kind === 'arcade') return `${mixLabel(mixFor(m.mods)).toUpperCase()} · ${speed}${seed}`;
    return `${speed}${seed}`;
  }

  private currentBest(): number {
    if (this.mode.kind === 'daily') return this.store.daily(this.mode.daily.number)?.best ?? 0;
    if (this.mode.kind === 'arcade') {
      const mix = mixFor(this.mode.mods);
      return mix === 'custom' ? 0 : this.store.arcadeBest(mix, this.mode.preset);
    }
    return this.store.best(this.mode.preset, 20, 20);
  }

  private startRun(mode: Mode = this.mode): void {
    window.clearTimeout(this.countdownTimer);
    if (mode.kind === 'daily') {
      // Refresh in case midnight UTC passed while the app was open.
      mode = { kind: 'daily', daily: dailyFor(new Date()) };
    }
    this.mode = mode;
    if (mode.kind !== 'daily') this.store.updateSettings({ lastPreset: mode.preset });
    this.newSession();
    this.setScreen('game');
    this.setGameView('ready');
  }

  private onDir(dir: Dir): void {
    if (this.screen !== 'game') return;
    if (this.gameView === 'ready' || this.gameView === 'playing') {
      this.session.input(dir);
      if (this.gameView === 'ready' && this.session.state.status === 'playing') {
        this.setGameView('playing');
      }
    }
  }

  private onEvents(events: readonly GameEvent[], state: GameState): void {
    for (const e of events) {
      if (e.type === 'turned') this.sfx.play('turn');
      else if (e.type === 'died') this.sfx.play('crash');
      else if (e.type === 'won') this.sfx.play('win');
      else if (e.type === 'ate') this.sfx.play('eat', { score: state.score });
      else if (e.type === 'teleported') this.sfx.play('warp');
      else if (e.type === 'powerup') this.sfx.play('powerup');
      else if (e.type === 'effectEnded') this.sfx.play('effectEnd');
      else if (e.type === 'dashStarted') this.sfx.play('dash');
      else if (e.type === 'extraEaten') this.sfx.play('eat', { score: state.score });
      else if (e.type === 'portalsOpened') this.sfx.play('portalOpen');
      if (e.type !== 'ate' && e.type !== 'extraEaten') continue;
      if (this.screen === 'replay') {
        this.el.score.textContent = String(state.score);
        continue;
      }
      this.el.score.textContent = String(state.score);
      bump(this.el.score);
      const best = this.currentBest();
      if (state.score > best) {
        this.el.best.textContent = String(state.score);
        if (!this.el.best.classList.contains('beaten')) {
          this.el.best.classList.add('beaten');
          if (best > 0) bump(this.el.best);
        }
      }
    }
  }

  /** The player's run ended: the only place a score is saved. Never for a replay or an AI run. */
  private onOver(state: GameState, replay: Replay): void {
    if (this.session.watching) return;
    const previousBest = this.currentBest();
    const m = this.mode;
    let newBest: boolean;
    if (m.kind === 'daily') newBest = this.store.recordDaily(m.daily.number, m.daily.key, replay);
    else if (m.kind === 'arcade') {
      // Only named mixes keep bests; Custom is practice.
      const mix = mixFor(m.mods);
      newBest = mix !== 'custom' && this.store.recordArcadeRun(mix, replay, new Date());
    } else newBest = this.store.recordRun(replay, new Date());
    this.el.best.classList.remove('beaten');
    this.el.best.textContent = String(this.currentBest());
    this.lastOver = { state, newBest, previousBest, replay };
    if (newBest) window.setTimeout(() => this.sfx.play('newBest'), 250);
    this.setGameView('over', this.lastOver);
  }

  // ---------- pause ----------

  private pauseOrResume(): void {
    if (this.screen === 'replay') {
      this.toggleReplayPause();
      return;
    }
    if (this.screen !== 'game') return;
    if (this.gameView === 'playing') {
      this.session.pause();
      this.sfx.play('pause');
      this.setGameView('paused');
    } else if (this.gameView === 'paused') {
      this.beginCountdown();
    }
  }

  private autoPause(): void {
    if (this.screen === 'replay') {
      this.session.pause();
      this.renderReplayBar();
      return;
    }
    if (this.screen !== 'game') return;
    if (this.gameView === 'playing' && this.session.isRunning) {
      this.session.pause();
      this.setGameView('paused');
    } else if (this.gameView === 'countdown') {
      window.clearTimeout(this.countdownTimer);
      this.setGameView('paused');
    }
  }

  private beginCountdown(): void {
    this.setGameView('countdown');
    let n = 3;
    const step = () => {
      if (this.gameView !== 'countdown') return;
      if (n === 0) {
        this.sfx.play('go');
        this.setGameView('playing');
        this.session.resume();
        return;
      }
      this.sfx.play('count');
      this.el.overlay.replaceChildren(h('div', { class: 'countdown' }, String(n)));
      n--;
      this.countdownTimer = window.setTimeout(step, COUNTDOWN_STEP_MS);
    };
    step();
  }

  private back(): void {
    if (this.screen === 'replay') {
      this.replayExit();
      return;
    }
    if (this.screen === 'game') {
      if (this.gameView === 'playing') this.pauseOrResume();
      else if (this.gameView !== 'countdown') this.showTitle();
    } else if (this.screen !== 'title') {
      this.showTitle();
    }
  }

  // ---------- screens ----------

  /** Offers a waiting update, but only on a menu, never during a run. */
  private maybeShowUpdate(): void {
    const apply = this.pendingUpdate;
    const old = this.el.root.querySelector('.update-banner');
    if (!apply || this.screen === 'game' || this.screen === 'replay') {
      old?.remove();
      return;
    }
    if (old) return;
    this.el.root.append(
      h(
        'div',
        { class: 'update-banner', role: 'status' },
        h('span', {}, 'A new version is ready'),
        h('button', { class: 'chip', type: 'button', onclick: () => apply() }, 'Update'),
      ),
    );
  }

  private setScreen(screen: Screen): void {
    // Leaving a replay ends it, so it can't keep playing (and sounding) behind
    // the menus, or reach game over and be taken for the player's own run.
    if (screen !== 'replay') this.stopReplay();
    this.screen = screen;
    this.el.root.dataset.screen = screen;
    this.placeDash();
    if (screen !== 'replay') this.el.replayBar.replaceChildren();
    this.maybeShowUpdate();
    if (screen === 'game' || screen === 'replay') this.el.menu.replaceChildren();
  }

  private menu(...children: (Node | string | null | false)[]): HTMLElement {
    const panel = h('section', { class: 'screen' }, ...children);
    this.el.menu.replaceChildren(panel);
    (panel.querySelector('button') as HTMLButtonElement | null)?.focus({ preventScroll: true });
    return panel;
  }

  private showTitle(): void {
    window.clearTimeout(this.countdownTimer);
    if (this.screen === 'game' && this.session.state.status === 'playing') this.session.pause();
    this.setScreen('title');
    this.el.overlay.replaceChildren();
    const daily = dailyFor(new Date());
    const today = this.store.daily(daily.number);
    const sub = h('span', { class: 'btn-sub' }, '');
    const updateSub = () => {
      sub.textContent = today
        ? `Best ${today.best} · new in ${formatCountdown(msUntilNextDay(new Date()))}`
        : 'Same board for everyone';
    };
    updateSub();
    const timer = window.setInterval(() => {
      if (!sub.isConnected) window.clearInterval(timer);
      else updateSub();
    }, 1000);
    this.menu(
      h(
        'h1',
        { class: 'logo', 'aria-label': 'Snacks' },
        this.logoSnake(),
        h('span', { class: 'logo-text', 'aria-hidden': 'true' }, 'SNACKS'),
      ),
      h('p', { class: 'tagline' }, 'A tiny snake with a big appetite'),
      h(
        'div',
        { class: 'menu-buttons' },
        h('button', { class: 'btn', type: 'button', onclick: () => this.showPicker() }, 'Play'),
        arcadeEnabled()
          ? h(
              'button',
              { class: 'btn arcade', type: 'button', onclick: () => this.showArcade() },
              h('span', {}, 'Arcade'),
              h('span', { class: 'btn-sub' }, 'Power-ups, dash, maze, fog, portals'),
            )
          : null,
        h(
          'button',
          {
            class: 'btn daily',
            type: 'button',
            onclick: () => this.startRun({ kind: 'daily', daily }),
          },
          h('span', {}, `Daily #${daily.number}`),
          sub,
        ),
        h(
          'button',
          { class: 'btn secondary', type: 'button', onclick: () => this.showBest() },
          'Best runs',
        ),
        h(
          'button',
          { class: 'btn secondary', type: 'button', onclick: () => this.showWatchAi() },
          'Watch AI',
        ),
        h(
          'button',
          { class: 'btn secondary', type: 'button', onclick: () => this.showSettings() },
          'Settings',
        ),
      ),
      h('p', { class: 'footer' }, `v${__APP_VERSION__}`),
    );
  }

  private logoSnake(): HTMLElement {
    const c = drawLogoSnake(getTheme(this.store.settings.theme));
    c.className = 'logo-snake';
    c.setAttribute('aria-hidden', 'true');
    return c;
  }

  private showPicker(): void {
    this.setScreen('picker');
    const last = this.store.settings.lastPreset;
    const cards = PRESET_ORDER.map((id: PresetId) => {
      const p = PRESETS[id];
      const best = this.store.best(id, 20, 20);
      return h(
        'button',
        {
          class: `preset-card preset-${id}`,
          type: 'button',
          'aria-label': `${p.label}. ${p.blurb}. Best ${best}`,
          onclick: () => this.startRun({ kind: 'classic', preset: id }),
        },
        h('span', { class: 'preset-name' }, p.label.toUpperCase()),
        h('span', { class: 'preset-speed', 'aria-hidden': 'true' }, speedPips(id)),
        h('span', { class: 'preset-blurb' }, p.blurb),
        h('span', { class: 'preset-best' }, `BEST ${best}`),
      );
    });
    const panel = this.menu(
      h('h2', {}, 'CHOOSE SPEED'),
      h('div', { class: 'preset-list' }, ...cards),
      h(
        'button',
        { class: 'btn secondary', type: 'button', onclick: () => this.showTitle() },
        'Back',
      ),
    );
    (panel.querySelector(`.preset-${last}`) as HTMLButtonElement | null)?.focus({
      preventScroll: true,
    });
  }

  /**
   * Arcade: the named mixes (with their bests at the chosen speed) and a
   * Custom set of switches. Switches for features that aren't built yet are
   * greyed out, and so are the mixes that need them.
   */
  private showArcade(): void {
    this.setScreen('arcade');
    let preset = this.store.settings.lastPreset;
    const list = h('div', { class: 'preset-list' });
    const play = (features: Iterable<FeatureId>) =>
      this.startRun({ kind: 'arcade', preset, mods: modsFor(features) });
    const draw = () => {
      const cards = MIXES.map((mix) => {
        const ready = mixReady(mix);
        const best = this.store.arcadeBest(mix.id, preset);
        const needs = mix.features.filter((f) => !BUILT.has(f));
        return h(
          'button',
          {
            class: `preset-card mix-card mix-${mix.id}`,
            type: 'button',
            disabled: !ready,
            'aria-label': `${mix.label}. ${mix.blurb}. Best ${best}`,
            onclick: () => play(mix.features),
          },
          h('span', { class: 'preset-name' }, mix.label.toUpperCase()),
          h('span', { class: 'preset-blurb' }, mix.blurb),
          h(
            'span',
            { class: 'preset-best' },
            ready
              ? `BEST ${best}`
              : `SOON: ${needs.map((f) => FEATURES.find((x) => x.id === f)?.label ?? f).join(', ')}`,
          ),
        );
      });
      const switches = FEATURES.map((f) => {
        const built = BUILT.has(f.id);
        const on = this.customFeatures.has(f.id);
        return h(
          'button',
          {
            class: `switch${on ? ' on' : ''}`,
            type: 'button',
            role: 'switch',
            'aria-checked': String(on),
            disabled: !built,
            onclick: () => {
              if (on) this.customFeatures.delete(f.id);
              else this.customFeatures.add(f.id);
              draw();
            },
          },
          h('span', { class: 'switch-name' }, f.label),
          h('span', { class: 'switch-line' }, built ? f.line : 'Coming soon'),
        );
      });
      const chosen = [...this.customFeatures].filter((f) => BUILT.has(f));
      const named = mixFor(modsFor(chosen));
      list.replaceChildren(
        ...cards,
        h(
          'div',
          { class: 'custom-card' },
          h('span', { class: 'preset-name' }, 'CUSTOM'),
          h(
            'span',
            { class: 'preset-blurb' },
            named === 'custom'
              ? 'Practice: no bests, but you can share it'
              : `Same as ${mixLabel(named)}, so it counts for its best`,
          ),
          h('div', { class: 'switches' }, ...switches),
          h('button', { class: 'btn', type: 'button', onclick: () => play(chosen) }, 'Play custom'),
        ),
      );
    };
    draw();
    this.menu(
      h('h2', {}, 'ARCADE'),
      setting(
        'Speed',
        PRESET_ORDER.map((id) => [id, PRESETS[id].label] as [PresetId, string]),
        preset,
        (v) => {
          preset = v;
          this.store.updateSettings({ lastPreset: v });
          draw();
        },
      ),
      list,
      h(
        'button',
        { class: 'btn secondary', type: 'button', onclick: () => this.showTitle() },
        'Back',
      ),
    );
  }

  private showSettings(): void {
    this.setScreen('settings');
    const s = this.store.settings;
    const motion = s.reducedMotion === null ? 'auto' : s.reducedMotion ? 'on' : 'off';
    this.menu(
      h('h2', {}, 'SETTINGS'),
      setting(
        'Sound',
        [
          ['on', 'On'],
          ['off', 'Off'],
        ],
        s.muted ? 'off' : 'on',
        (v) => this.store.updateSettings({ muted: v === 'off' }),
      ),
      setting(
        'Reduce motion',
        [
          ['auto', 'Auto'],
          ['on', 'On'],
          ['off', 'Off'],
        ],
        motion,
        (v) => {
          this.store.updateSettings({ reducedMotion: v === 'auto' ? null : v === 'on' });
          this.applySettings();
        },
      ),
      setting<ControlStyle>(
        'Controls',
        [
          ['swipe', 'Swipe'],
          ['dpad', 'D-pad'],
          ['both', 'Both'],
        ],
        s.controls,
        (v) => {
          this.store.updateSettings({ controls: v });
          this.applySettings();
        },
      ),
      setting(
        'D-pad side',
        [
          ['left', 'Left'],
          ['right', 'Right'],
        ],
        s.dpadSide,
        (v) => {
          this.store.updateSettings({ dpadSide: v });
          this.applySettings();
        },
      ),
      arcadeEnabled()
        ? setting(
            'Dash button side',
            [
              ['left', 'Left'],
              ['right', 'Right'],
            ],
            s.dashSide,
            (v) => this.store.updateSettings({ dashSide: v }),
          )
        : null,
      setting(
        'Theme',
        THEMES.map((t) => [t.id, t.name] as [string, string]),
        s.theme,
        (v) => {
          this.store.updateSettings({ theme: v });
          this.renderer.setTheme(getTheme(v));
          this.applySettings();
        },
      ),
      h(
        'button',
        { class: 'btn secondary', type: 'button', onclick: () => this.showTitle() },
        'Back',
      ),
    );
  }

  private showBest(): void {
    this.setScreen('best');
    const back = () => this.showBest();
    const watchBtn = (replay: Replay | null) =>
      replay
        ? h(
            'button',
            {
              class: 'chip',
              type: 'button',
              'aria-label': 'Watch replay',
              onclick: () => this.watch(replay, { exit: back }),
            },
            '▶',
          )
        : h('span', { class: 'chip-space', 'aria-hidden': 'true' });
    const presetRows = PRESET_ORDER.map((id) =>
      h(
        'li',
        {},
        h('span', {}, PRESETS[id].label),
        h('span', { class: 'num' }, String(this.store.best(id, 20, 20))),
        watchBtn(this.store.bestReplay(id, 20, 20)),
      ),
    );
    const history = this.store.dailyHistory();
    const dailyRows = history.length
      ? history.map(({ dayNumber, entry }) =>
          h(
            'li',
            {},
            h('span', {}, `#${dayNumber}`),
            h('span', { class: 'dim small' }, `first ${entry.first} · ${tries(entry.attempts)}`),
            h('span', { class: 'num' }, String(entry.best)),
            watchBtn(this.store.dailyReplay(dayNumber)),
          ),
        )
      : [h('li', { class: 'dim small empty' }, 'No dailies played yet')];
    const arcadeRows = MIXES.flatMap((mix) =>
      PRESET_ORDER.filter((id) => this.store.arcadeBest(mix.id, id) > 0).map((id) =>
        h(
          'li',
          {},
          h('span', {}, `${mix.label} · ${PRESETS[id].label}`),
          h('span', { class: 'num' }, String(this.store.arcadeBest(mix.id, id))),
          watchBtn(this.store.arcadeBestReplay(mix.id, id)),
        ),
      ),
    );
    const arcadeSection =
      arcadeEnabled() || arcadeRows.length > 0
        ? [
            h('h3', {}, 'Arcade'),
            h(
              'ul',
              { class: 'score-list' },
              ...(arcadeRows.length
                ? arcadeRows
                : [h('li', { class: 'dim small empty' }, 'No Arcade bests yet')]),
            ),
          ]
        : [];
    this.menu(
      h('h2', {}, 'BEST RUNS'),
      h('h3', {}, 'Classic'),
      h('ul', { class: 'score-list' }, ...presetRows),
      ...arcadeSection,
      h('h3', {}, 'Daily'),
      h('ul', { class: 'score-list scroll' }, ...dailyRows),
      h(
        'button',
        { class: 'btn secondary', type: 'button', onclick: () => this.showTitle() },
        'Back',
      ),
    );
  }

  private setGameView(view: GameView, over?: OverInfo): void {
    this.gameView = view;
    this.el.root.dataset.game = view;
    if (view !== 'playing') this.session.setDash(false);
    this.el.pause.disabled = view !== 'playing' && view !== 'paused';
    this.el.pause.setAttribute('aria-label', view === 'paused' ? 'Resume' : 'Pause');
    const o = this.el.overlay;
    if (view === 'countdown') return;
    o.replaceChildren();
    if (view === 'ready') {
      const touch = window.matchMedia('(pointer: coarse)').matches;
      const dpadOnly = this.store.settings.controls === 'dpad';
      o.append(
        h(
          'div',
          { class: 'hint' },
          h('div', { class: 'hint-keys', 'aria-hidden': 'true' }, '◀ ▲ ▼ ▶'),
          h(
            'p',
            {},
            touch
              ? dpadOnly
                ? 'Tap a direction to start'
                : 'Swipe to start'
              : 'Press an arrow to start',
          ),
        ),
      );
    } else if (view === 'paused') {
      const panel = h(
        'div',
        { class: 'panel pop' },
        h('h2', {}, 'PAUSED'),
        h(
          'button',
          { class: 'btn', type: 'button', onclick: () => this.beginCountdown() },
          'Resume',
        ),
        h(
          'button',
          { class: 'btn secondary', type: 'button', onclick: () => this.startRun() },
          'Restart',
        ),
        h(
          'button',
          { class: 'btn secondary', type: 'button', onclick: () => this.showTitle() },
          'Menu',
        ),
      );
      o.append(panel);
      (panel.querySelector('button') as HTMLButtonElement).focus({ preventScroll: true });
    } else if (view === 'over' && over) {
      o.append(this.gameOverPanel(over));
      (o.querySelector('.btn') as HTMLButtonElement | null)?.focus({ preventScroll: true });
    }
  }

  private gameOverPanel({ state, newBest, previousBest, replay }: OverInfo): HTMLElement {
    const won = state.status === 'won';
    const daily = this.mode.kind === 'daily' ? this.mode.daily : null;
    const entry = daily ? this.store.daily(daily.number) : null;
    const lines: HTMLElement[] = [];
    if (daily && entry) {
      lines.push(
        h('p', { class: 'stat-line' }, `Best today ${entry.best} · First ${entry.first}`),
        h(
          'p',
          { class: 'stat-line dim' },
          `${tries(entry.attempts)} · next in ${formatCountdown(msUntilNextDay(new Date()))}`,
        ),
      );
    } else if (this.mode.kind === 'arcade' && mixFor(this.mode.mods) === 'custom') {
      lines.push(h('p', { class: 'stat-line dim' }, 'Custom mix: practice, no best'));
    } else {
      lines.push(
        h(
          'p',
          { class: 'stat-line' },
          newBest && previousBest > 0 ? `Old best ${previousBest}` : `Best ${this.currentBest()}`,
        ),
      );
    }
    const buttons: HTMLElement[] = [
      h(
        'button',
        { class: 'btn', type: 'button', onclick: () => this.startRun() },
        daily ? 'Try again' : 'Retry',
      ),
    ];
    const backToOver = () => this.returnToOver();
    buttons.push(
      h(
        'div',
        { class: 'btn-row' },
        h(
          'button',
          {
            class: 'btn secondary',
            type: 'button',
            onclick: () => this.watch(replay, { clip: true, exit: backToOver }),
          },
          'Last 3s',
        ),
        h(
          'button',
          {
            class: 'btn secondary',
            type: 'button',
            onclick: () => this.watch(replay, { exit: backToOver }),
          },
          'Replay',
        ),
      ),
      h(
        'div',
        { class: 'btn-row' },
        h(
          'button',
          {
            class: 'btn share',
            type: 'button',
            onclick: () => void this.shareRun(this.runFor(replay)),
          },
          'Share',
        ),
        h(
          'button',
          { class: 'btn secondary', type: 'button', onclick: () => this.showTitle() },
          'Menu',
        ),
      ),
      this.dataLinks(this.runFor(replay)),
    );
    return h(
      'div',
      { class: 'panel pop over' },
      newBest ? h('div', { class: 'badge' }, 'NEW BEST!') : null,
      h('h2', { class: won ? 'win' : '' }, won ? 'BOARD CLEARED!' : 'GAME OVER'),
      h('p', { class: 'big-score' }, String(state.score)),
      ...lines,
      h('div', { class: 'panel-buttons' }, ...buttons),
    );
  }

  // ---------- replays ----------

  /** Watches a replay on the board. `clip` plays only the last few seconds. */
  private watch(replay: Replay, opts: WatchOptions): void {
    if (!isPlayable(replay)) {
      this.toast('This replay is from an older version');
      return;
    }
    window.clearTimeout(this.countdownTimer);
    this.replayExit = opts.exit;
    this.watching = opts;
    const fromTick = opts.clip ? lastSecondsTick(replay, CLIP_MS) : 0;
    this.stopReplay();
    this.renderer.effects.clear();
    this.renderer.setBoard(replay.config.width, replay.config.height);
    // Hooks act only while this session is still the replay on screen.
    // (The constructor already applies the first input, before `session` is set; the
    // HUD is reset below, so those first events can safely be skipped.)
    let session: GameSession | null = null;
    const live = (): boolean =>
      session !== null && this.replaySession === session && this.screen === 'replay';
    session = new GameSession(
      replay.config,
      this.renderer,
      {
        onEvents: (events, state) => {
          if (live()) this.onEvents(events, state);
        },
        onOver: () => {
          if (live()) this.replayEnded();
        },
      },
      { reducedMotion: this.reducedMotion, replay: { replay, fromTick, speed: 1 } },
    );
    this.session = session;
    this.replaySession = session;
    this.setScreen('replay');
    this.el.root.dataset.game = 'replay';
    this.el.pause.disabled = false;
    this.el.score.textContent = String(this.session.state.score);
    this.el.best.textContent = String(replay.score);
    this.el.modeLabel.textContent = opts.label ?? (opts.clip ? 'LAST 3S' : 'REPLAY');
    this.layout();
    this.renderReplayBar();
  }

  private renderReplayBar(): void {
    const s = this.session;
    const speedBtn = h(
      'button',
      {
        class: 'chip',
        type: 'button',
        'aria-label': 'Playback speed',
        onclick: () => {
          const i = SPEEDS.indexOf(s.speed as (typeof SPEEDS)[number]);
          s.speed = SPEEDS[(i + 1) % SPEEDS.length] ?? 1;
          speedBtn.textContent = `${s.speed}x`;
        },
      },
      `${s.speed}x`,
    );
    this.el.overlay.replaceChildren();
    this.el.replayBar.replaceChildren(
      h(
        'div',
        { class: `replay-bar-inner${this.watching?.ai ? ' ai' : ''}` },
        h(
          'span',
          { class: `rec${s.isPaused ? ' paused' : ''}` },
          h('span', { class: 'rec-dot', 'aria-hidden': 'true' }),
          s.isPaused ? 'PAUSED' : this.watching?.ai ? 'AI REPLAY' : 'REPLAY',
        ),
        h(
          'button',
          { class: 'chip', type: 'button', onclick: () => this.toggleReplayPause() },
          s.isPaused ? 'Play' : 'Pause',
        ),
        speedBtn,
        ...this.aiReplayChips(),
        h('button', { class: 'chip', type: 'button', onclick: () => this.replayExit() }, 'Exit'),
      ),
    );
  }

  /** Share and "Last 3s" for an AI run. Its games can be long: a Hamiltonian win is about 40,000 moves. */
  private aiReplayChips(): HTMLElement[] {
    const w = this.watching;
    if (!w?.ai) return [];
    const run = w.ai;
    const chips = [
      h(
        'button',
        { class: 'chip', type: 'button', onclick: () => void this.shareRun(run) },
        'Share',
      ),
    ];
    if (!w.clip) {
      chips.push(
        h(
          'button',
          {
            class: 'chip',
            type: 'button',
            'aria-label': 'Skip to the last 3 seconds',
            onclick: () => this.watch(run.replay, { ...w, clip: true }),
          },
          'Last 3s',
        ),
      );
    }
    return chips;
  }

  private stopReplay(): void {
    this.replaySession?.stop();
    this.replaySession = null;
  }

  private toggleReplayPause(): void {
    if (this.session.state.status !== 'playing') return;
    if (this.session.isPaused) this.session.resume();
    else this.session.pause();
    this.renderReplayBar();
  }

  private replayEnded(): void {
    const panel = h(
      'div',
      { class: 'panel pop' },
      h('h2', {}, 'END OF REPLAY'),
      h('p', { class: 'big-score' }, String(this.session.state.score)),
      h('button', { class: 'btn', type: 'button', onclick: () => this.replayExit() }, 'Back'),
    );
    this.el.replayBar.replaceChildren();
    this.el.overlay.replaceChildren(panel);
    (panel.querySelector('button') as HTMLButtonElement).focus({ preventScroll: true });
  }

  /** Back to the game-over screen of the run that was just watched. */
  private returnToOver(): void {
    const over = this.lastOver;
    if (!over) {
      this.showTitle();
      return;
    }
    // Show the run's final board behind the panel again.
    this.renderer.effects.clear();
    this.renderer.setBoard(over.replay.config.width, over.replay.config.height);
    this.session = new GameSession(
      over.replay.config,
      this.renderer,
      {},
      {
        reducedMotion: true,
        replay: { replay: over.replay, fromTick: over.replay.ticks },
      },
    );
    this.newSessionHud();
    this.el.score.textContent = String(over.state.score);
    this.setScreen('game');
    this.setGameView('over', over);
    this.layout();
  }

  private newSessionHud(): void {
    this.el.best.textContent = String(this.currentBest());
    this.el.best.classList.remove('beaten');
    this.el.modeLabel.textContent = this.modeLabel(false);
  }

  // ---------- watch AI ----------

  private showWatchAi(): void {
    this.stopAiWorker();
    this.setScreen('ai');
    this.el.overlay.replaceChildren();
    const c = this.aiChoice;
    const about = h('p', { class: 'stat-line dim ai-about' }, agentInfo(c.agentId)?.summary ?? '');
    const seedInput = h('input', {
      class: 'seed-input',
      type: 'number',
      min: 0,
      max: 0xffffffff,
      step: 1,
      inputmode: 'numeric',
      value: String(c.seed),
      'aria-label': 'Seed number',
    });
    seedInput.hidden = c.seedKind !== 'number';
    seedInput.addEventListener('input', () => {
      const v = Number(seedInput.value);
      if (Number.isInteger(v) && v >= 0 && v <= 0xffffffff) c.seed = v;
    });
    const agentSetting = setting(
      'Agent',
      BASELINE_INFO.map((e) => [e.id, e.label] as [string, string]),
      c.agentId,
      (v) => {
        c.agentId = v;
        about.textContent = agentInfo(v)?.summary ?? '';
      },
    );
    agentSetting.querySelector('.segmented')?.classList.add('wrap');
    const boardSetting = setting(
      'Board',
      WATCH_BOARDS.map((n) => [String(n), `${n}x${n}`] as [string, string]),
      String(c.size),
      (v) => {
        c.size = Number(v);
      },
    );
    boardSetting.hidden = c.mix !== 'classic';
    // Arcade mixes need Arcade (behind ?arcade=1 until the release) and play on 20x20.
    if (!arcadeEnabled()) c.mix = 'classic';
    const mixSetting = arcadeEnabled()
      ? setting(
          'Mode',
          [['classic', 'Classic'], ...MIXES.map((m) => [m.id, m.label] as [string, string])],
          c.mix,
          (v) => {
            c.mix = v;
            boardSetting.hidden = v !== 'classic';
          },
        )
      : null;
    mixSetting?.querySelector('.segmented')?.classList.add('wrap');
    this.menu(
      h('h2', {}, 'WATCH AI'),
      agentSetting,
      about,
      mixSetting,
      boardSetting,
      setting(
        'Seed',
        [
          ['daily', 'Daily'],
          ['random', 'Random'],
          ['number', 'Number'],
        ],
        c.seedKind,
        (v) => {
          c.seedKind = v;
          seedInput.hidden = v !== 'number';
        },
      ),
      seedInput,
      h(
        'div',
        { class: 'menu-buttons' },
        h('button', { class: 'btn', type: 'button', onclick: () => this.startAiRun() }, 'Watch'),
        h(
          'button',
          { class: 'btn secondary', type: 'button', onclick: () => this.showTitle() },
          'Back',
        ),
      ),
      h('p', { class: 'footer' }, 'AI runs never count toward your best scores or dailies.'),
    );
  }

  /** Works the whole run out in a Web Worker, then plays it in the replay viewer. */
  private startAiRun(): void {
    const c = this.aiChoice;
    const seed =
      c.seedKind === 'daily'
        ? dailyFor(new Date()).config.seed
        : c.seedKind === 'random'
          ? randomSeed()
          : c.seed;
    const mix = c.mix === 'classic' ? undefined : MIXES.find((m) => m.id === c.mix);
    const size = mix ? 20 : c.size;
    const config: GameConfig = {
      width: size,
      height: size,
      preset: 'normal',
      seed,
      ...(mix ? { mods: modsFor(mix.features) } : {}),
    };
    const { agentId } = c;
    const label = this.agentLabel(agentId);
    if (!agentPlays(agentId, size, size, config.mods)) {
      this.toast(`${label} can't play ${mix ? mix.label : 'this board'}`);
      return;
    }
    this.menu(
      h('h2', {}, 'WATCH AI'),
      h('p', { class: 'stat-line' }, `${label} is playing ${mix ? mix.label : `${size}x${size}`}`),
      h('div', { class: 'thinking', role: 'progressbar', 'aria-label': 'Working out the run' }),
      h(
        'button',
        { class: 'btn secondary', type: 'button', onclick: () => this.showWatchAi() },
        'Cancel',
      ),
    );
    const done = (replay: Replay, error: string | null): void => {
      this.stopAiWorker();
      if (this.screen !== 'ai') return;
      if (error) this.toast(`${label} stopped: ${error}`);
      this.watch(replay, {
        exit: () => this.showWatchAi(),
        label: label.toUpperCase(),
        ai: { replay, mode: { kind: 'ai', agentId } },
      });
    };
    const worker = new Worker(new URL('./aiWorker.ts', import.meta.url), { type: 'module' });
    this.aiWorker = worker;
    worker.onmessage = (e: MessageEvent<{ replay: Replay; error: { message: string } | null }>) =>
      done(e.data.replay, e.data.error?.message ?? null);
    worker.onerror = () => {
      this.stopAiWorker();
      this.toast('The AI could not run');
      this.showWatchAi();
    };
    worker.postMessage({ type: 'play', agentId, config });
  }

  /** An agent's menu name, or its id for one this version doesn't know. */
  private agentLabel(id: string): string {
    return agentInfo(id)?.label ?? id;
  }

  /**
   * Once per device: finds saved bests and daily runs that an AI played (1.1.0
   * could save them by mistake) and removes them. Runs in the worker, since it
   * replays each agent on each saved run's board.
   */
  private removeSavedAiRuns(): void {
    if (this.store.aiAudit >= AI_AUDIT_VERSION) return;
    const items = this.store.auditItems();
    if (items.length === 0) {
      this.store.removeAiRuns([], AI_AUDIT_VERSION);
      return;
    }
    const worker = new Worker(new URL('./aiWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ ids: string[] }>) => {
      worker.terminate();
      const removed = this.store.removeAiRuns(e.data.ids, AI_AUDIT_VERSION);
      if (removed === 0) return;
      this.toast(`Removed ${removed} AI ${removed === 1 ? 'run' : 'runs'} from your bests`);
      if (this.screen === 'title') this.showTitle();
      else if (this.screen === 'best') this.showBest();
    };
    worker.onerror = () => worker.terminate(); // try again next visit
    worker.postMessage({ type: 'audit', items });
  }

  private stopAiWorker(): void {
    this.aiWorker?.terminate();
    this.aiWorker = null;
  }

  // ---------- sharing ----------

  /** The run behind a replay, with the mode it was played in. */
  private runFor(replay: Replay): SharedRun {
    const m = this.mode;
    if (m.kind === 'daily') return { replay, mode: { kind: 'daily', dayKey: m.daily.key } };
    if (m.kind === 'arcade' && replay.config.mods) {
      return { replay, mode: { kind: 'arcade', mix: mixFor(replay.config.mods) } };
    }
    return { replay, mode: { kind: 'classic' } };
  }

  private runTitle(run: SharedRun): string {
    if (run.mode.kind === 'ai') {
      return `Snacks AI ${this.agentLabel(run.mode.agentId)} · ${run.replay.score}`;
    }
    if (run.mode.kind === 'daily')
      return `Snacks Daily #${dayNumber(run.mode.dayKey)} · ${run.replay.score}`;
    if (run.mode.kind === 'arcade') {
      const speed = PRESETS[run.replay.config.preset].label;
      return `Snacks Arcade ${mixLabel(run.mode.mix)} ${speed} · ${run.replay.score}`;
    }
    return `Snacks ${PRESETS[run.replay.config.preset].label} · ${run.replay.score}`;
  }

  /** Shares a run as a link that opens its replay. */
  private async shareRun(run: SharedRun): Promise<void> {
    try {
      const code = await encodeShareCode(run);
      const url = shareUrl(`${location.origin}${import.meta.env.BASE_URL}`, code);
      const text =
        run.mode.kind === 'daily'
          ? shareText(dayNumber(run.mode.dayKey), run.replay.score)
          : this.runTitle(run);
      const result = await shareOrCopy(text, url);
      if (result === 'copied') this.toast('Link copied');
      else if (result === 'failed') this.toast('Could not share');
    } catch {
      this.toast('Could not make the link');
    }
  }

  /** Small debug links: copy the replay as JSON, or download it as a file. */
  private dataLinks(run: SharedRun): HTMLElement {
    const json = () => JSON.stringify(run, null, 2);
    const name = () => {
      const c = run.replay.config;
      const when = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const tag =
        run.mode.kind === 'daily'
          ? `daily-${run.mode.dayKey}`
          : run.mode.kind === 'arcade'
            ? `arcade-${run.mode.mix}-${c.preset}`
            : c.preset;
      return `snacks-${tag}-${run.replay.score}-${when}.json`;
    };
    return h(
      'div',
      { class: 'data-links' },
      h(
        'button',
        {
          class: 'link-btn',
          type: 'button',
          onclick: async () =>
            this.toast((await copyText(json())) ? 'Replay data copied' : 'Could not copy'),
        },
        'Copy data',
      ),
      h('span', { 'aria-hidden': 'true' }, '·'),
      h(
        'button',
        { class: 'link-btn', type: 'button', onclick: () => downloadText(name(), json()) },
        'Download',
      ),
    );
  }

  /** Opens a shared run if the page address carries one. */
  private async openSharedFromUrl(): Promise<void> {
    const code = shareCodeFromUrl(location.hash);
    if (code === null) return;
    // Take the code out of the address so a reload goes to the title.
    history.replaceState(null, '', location.pathname + location.search);
    try {
      this.showShared(await decodeShareCode(code));
    } catch (e) {
      this.showSharedError(e instanceof ShareLinkError ? e.message : 'link could not be read');
    }
  }

  private showShared(run: SharedRun): void {
    window.clearTimeout(this.countdownTimer);
    if (this.session.state.status === 'playing') this.session.pause();
    this.setScreen('shared');
    this.el.overlay.replaceChildren();
    const { replay } = run;
    const c = replay.config;
    const playable = isPlayable(replay);
    const result =
      replay.status === 'won'
        ? 'Cleared the board'
        : replay.status === 'dead'
          ? 'Crashed'
          : 'Stopped';
    const back = () => this.showShared(run);
    this.menu(
      h('h2', {}, 'SHARED RUN'),
      h('p', { class: 'shared-title' }, this.runTitle(run).replace(/^Snacks /, '')),
      h('p', { class: 'big-score' }, String(replay.score)),
      h(
        'p',
        { class: 'stat-line dim' },
        `${result} after ${replay.ticks} moves · ${c.width}x${c.height}`,
      ),
      playable
        ? null
        : h(
            'p',
            { class: 'notice' },
            "This run was made with a different version of Snacks, so it can't be replayed here.",
          ),
      h(
        'div',
        { class: 'menu-buttons' },
        playable
          ? h(
              'button',
              {
                class: 'btn',
                type: 'button',
                onclick: () =>
                  this.watch(
                    replay,
                    run.mode.kind === 'ai'
                      ? {
                          exit: back,
                          label: this.agentLabel(run.mode.agentId).toUpperCase(),
                          ai: run,
                        }
                      : { exit: back },
                  ),
              },
              'Watch',
            )
          : null,
        h(
          'button',
          {
            class: playable ? 'btn secondary' : 'btn',
            type: 'button',
            onclick: () =>
              this.startRun(
                c.mods
                  ? { kind: 'arcade', preset: c.preset, mods: c.mods, seed: c.seed }
                  : { kind: 'classic', preset: c.preset, seed: c.seed },
              ),
          },
          'Play this seed',
        ),
        h(
          'button',
          { class: 'btn secondary', type: 'button', onclick: () => this.showTitle() },
          'Menu',
        ),
      ),
      this.dataLinks(run),
    );
  }

  private showSharedError(reason: string): void {
    window.clearTimeout(this.countdownTimer);
    if (this.session.state.status === 'playing') this.session.pause();
    this.setScreen('shared');
    this.menu(
      h('h2', {}, 'SHARED RUN'),
      h('p', { class: 'notice' }, `This link can't be opened: ${reason}.`),
      h('button', { class: 'btn', type: 'button', onclick: () => this.showTitle() }, 'Menu'),
    );
  }
}

function setting<T extends string>(
  label: string,
  options: readonly [T, string][],
  value: T,
  onChange: (v: T) => void,
): HTMLElement {
  const group = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label });
  for (const [v, text] of options) {
    const b = h(
      'button',
      {
        type: 'button',
        role: 'radio',
        'aria-checked': String(v === value),
        class: v === value ? 'on' : '',
      },
      text,
    );
    b.addEventListener('click', () => {
      group.querySelectorAll('button').forEach((x) => {
        x.classList.remove('on');
        x.setAttribute('aria-checked', 'false');
      });
      b.classList.add('on');
      b.setAttribute('aria-checked', 'true');
      onChange(v);
    });
    group.appendChild(b);
  }
  return h('div', { class: 'setting' }, h('span', { class: 'setting-label' }, label), group);
}

function tries(n: number): string {
  return `${n} ${n === 1 ? 'try' : 'tries'}`;
}

function bump(el: HTMLElement): void {
  el.classList.remove('bump');
  void el.offsetWidth;
  el.classList.add('bump');
}

function speedPips(id: PresetId): string {
  const n = id === 'chill' ? 1 : id === 'normal' ? 2 : 3;
  return '■'.repeat(n) + '□'.repeat(3 - n);
}
