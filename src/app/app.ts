import type { Dir, GameConfig, GameEvent, GameState } from '../engine';
import { bindDpad } from './controls';
import { bindKeyboard } from '../input/keyboard';
import { bindSwipe } from '../input/swipe';
import { BoardRenderer } from '../render/renderer';
import type { Replay } from '../replay';
import { getTheme, DEFAULT_THEME_ID } from '../themes';
import { h } from '../ui/dom';
import { GameSession } from './session';

type View = 'start' | 'playing' | 'paused' | 'over';

/** A fresh random seed for a classic run. */
export function randomSeed(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] as number;
}

/**
 * The app shell: layout, HUD, overlays and input wiring around one
 * GameSession at a time.
 */
export class App {
  private readonly renderer: BoardRenderer;
  private session!: GameSession;
  private view: View = 'start';
  private readonly el: {
    root: HTMLElement;
    stage: HTMLElement;
    canvas: HTMLCanvasElement;
    overlay: HTMLElement;
    score: HTMLElement;
    pause: HTMLButtonElement;
    controls: HTMLElement;
  };
  private lastFrame = 0;

  constructor(mount: HTMLElement) {
    const canvas = h('canvas', { class: 'board', 'aria-label': 'Game board', role: 'img' });
    const overlay = h('div', { class: 'overlay', 'aria-live': 'polite' });
    const score = h('span', { class: 'hud-value' }, '0');
    const pause = h(
      'button',
      {
        class: 'icon-btn',
        type: 'button',
        'aria-label': 'Pause',
        onclick: () => this.togglePause(),
      },
      h('span', { class: 'icon-pause', 'aria-hidden': 'true' }),
    );
    const hud = h(
      'header',
      { class: 'hud' },
      h('div', { class: 'hud-item' }, h('span', { class: 'hud-label' }, 'SCORE'), score),
      h('div', { class: 'hud-title' }, 'SNACKS'),
      pause,
    );
    const stage = h('main', { class: 'stage' }, h('div', { class: 'board-wrap' }, canvas, overlay));
    const controls = h('div', { class: 'controls' });
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    // Swipe is the default on touch screens; the D-pad shows on request (settings).
    const root = h(
      'div',
      { class: 'app', 'data-controls': coarse ? 'swipe' : 'swipe' },
      hud,
      stage,
      controls,
    );
    mount.replaceChildren(root);
    this.el = { root, stage, canvas, overlay, score, pause, controls };

    this.renderer = new BoardRenderer(canvas);
    this.renderer.setTheme(getTheme(DEFAULT_THEME_ID));
    this.renderer.setBoard(20, 20);

    controls.appendChild(bindDpad((d) => this.onDir(d)));

    bindKeyboard(window, {
      onDir: (d) => this.onDir(d),
      onPause: () => this.togglePause(),
      onRestart: () => {
        if (this.view === 'over') this.newRun();
      },
    });
    bindSwipe(root, {
      enabled: () => this.view === 'start' || this.view === 'playing',
      onDir: (d) => this.onDir(d),
    });

    new ResizeObserver(() => this.layout()).observe(stage);
    window.addEventListener('resize', () => this.layout());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.autoPause();
    });
    window.addEventListener('blur', () => this.autoPause());
    window.addEventListener('pagehide', () => this.autoPause());

    this.newRun();
    const frame = (t: number) => {
      const dt = this.lastFrame === 0 ? 16 : Math.min(100, t - this.lastFrame);
      this.lastFrame = t;
      this.session.frame(t, dt);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  private layout(): void {
    const s = this.el.stage;
    this.renderer.resize(s.clientWidth, s.clientHeight, window.devicePixelRatio || 1);
  }

  private newRun(): void {
    const config: GameConfig = { width: 20, height: 20, preset: 'normal', seed: randomSeed() };
    this.renderer.effects.clear();
    this.session = new GameSession(config, this.renderer, {
      onEvents: (events, state) => this.onEvents(events, state),
      onOver: (state, replay) => this.onOver(state, replay),
    });
    this.el.score.textContent = '0';
    this.layout();
    this.show('start');
  }

  private onDir(dir: Dir): void {
    if (this.view === 'start' || this.view === 'playing') {
      this.session.input(dir);
      if (this.view === 'start' && this.session.state.status === 'playing') this.show('playing');
    }
  }

  private onEvents(events: readonly GameEvent[], state: GameState): void {
    for (const e of events) {
      if (e.type === 'ate') {
        this.el.score.textContent = String(state.score);
        this.el.score.classList.remove('bump');
        void this.el.score.offsetWidth;
        this.el.score.classList.add('bump');
      }
    }
  }

  private onOver(state: GameState, _replay: Replay): void {
    this.show('over', state);
  }

  private togglePause(): void {
    if (this.view === 'playing') {
      this.session.pause();
      this.show('paused');
    } else if (this.view === 'paused') {
      this.resume();
    }
  }

  private autoPause(): void {
    if (this.view === 'playing' && this.session.isRunning) {
      this.session.pause();
      this.show('paused');
    }
  }

  private resume(): void {
    this.show('playing');
    this.session.resume();
  }

  private show(view: View, state?: GameState): void {
    this.view = view;
    this.el.root.dataset.view = view;
    const o = this.el.overlay;
    o.replaceChildren();
    if (view === 'start') {
      o.append(
        h(
          'div',
          { class: 'hint' },
          h('div', { class: 'hint-keys', 'aria-hidden': 'true' }, '◀ ▲ ▶'),
          h('p', {}, 'Swipe or press an arrow to start'),
        ),
      );
    } else if (view === 'paused') {
      o.append(
        h(
          'div',
          { class: 'panel' },
          h('h2', {}, 'PAUSED'),
          h('button', { class: 'btn', type: 'button', onclick: () => this.resume() }, 'Resume'),
        ),
      );
    } else if (view === 'over' && state) {
      const won = state.status === 'won';
      o.append(
        h(
          'div',
          { class: 'panel pop' },
          h('h2', { class: won ? 'win' : '' }, won ? 'YOU WIN!' : 'GAME OVER'),
          h('p', { class: 'big-score' }, String(state.score)),
          h('button', { class: 'btn', type: 'button', onclick: () => this.newRun() }, 'Retry'),
        ),
      );
      (o.querySelector('button') as HTMLButtonElement | null)?.focus({ preventScroll: true });
    }
    this.el.pause.disabled = view !== 'playing' && view !== 'paused';
  }
}
