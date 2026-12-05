import type { Tank } from './tank';
import type { GameWorld } from './world';
import type { BallisticsSystem } from './ballistics';
import type { GameSettings } from './settings';
import type { audio as AudioSys } from './audio';
import { canRunConsoleCommand, setSvCheats, type CheatRuntimeState } from './cheats';

export interface ConsoleGameAPI {
  tank: Tank;
  bots: Array<{ tank: Tank }>;
  world: GameWorld;
  ballistics: BallisticsSystem;
  flags: { ai: boolean; timeScale: number; fps: boolean; svCheats: boolean; enemyHighlight: boolean };
  audio: typeof AudioSys;
  settings: GameSettings;
  allTanks: () => Tank[];
  spawnBot: (team: 'A' | 'B') => void;
  removeBots: (team: 'A' | 'B' | null) => number;
  hitTank: (t: Tank, type: string) => void;
  newBattle: () => void;
  consoleKey: () => string;
  set: (k: keyof GameSettings, v: unknown) => void;
  showFps: (on: boolean) => void;
  onConsole: (open: boolean) => void;
  canOpen: () => boolean;
  allowCheats: () => boolean;
  enforceCheatsOff: () => void;
  syncMarkers?: () => void;
}

export class GameConsole {
  root: HTMLElement;
  game: ConsoleGameAPI;
  open = false;
  log: HTMLElement;
  input: HTMLInputElement;
  hist: string[] = [];
  hi = 0;

  constructor(root: HTMLElement, game: ConsoleGameAPI) {
    this.root = root;
    this.game = game;
    this.log = root.querySelector('#conLog')!;
    this.input = root.querySelector('#conIn')!;
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const v = this.input.value.trim();
        this.input.value = '';
        if (v) {
          this.hist.push(v);
          this.hi = this.hist.length;
          this.exec(v);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (this.hi > 0) this.input.value = this.hist[--this.hi];
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.hi = Math.min(this.hist.length, this.hi + 1);
        this.input.value = this.hist[this.hi] || '';
      } else if (e.key === 'Escape' || e.code === this.game.consoleKey()) {
        e.preventDefault();
        this.close();
      }
    });
    this.input.addEventListener('keyup', (e) => e.stopPropagation());
    this.print('Консоль Iron & Sky. Введите help для списка команд.', '#9fd0ff');
  }

  toggle(): void {
    if (this.open) this.close();
    else this.openIt();
  }
  openIt(): void {
    if (!this.game.canOpen()) return;
    this.open = true;
    this.root.style.display = 'flex';
    this.input.value = '';
    setTimeout(() => this.input.focus(), 0);
    this.game.onConsole(true);
  }
  close(): void {
    this.open = false;
    this.root.style.display = 'none';
    this.input.blur();
    this.game.onConsole(false);
  }

  print(text: string, color?: string): void {
    const d = document.createElement('div');
    d.textContent = text;
    if (color) d.style.color = color;
    this.log.appendChild(d);
    while (this.log.children.length > 80) this.log.firstChild?.remove();
    this.log.scrollTop = this.log.scrollHeight;
  }
  err(t: string): void {
    this.print(t, '#ff8a7a');
  }
  ok(t: string): void {
    this.print(t, '#9fe39a');
  }

  exec(line: string): void {
    this.print('> ' + line, '#ffffff');
    const [cmd, ...a] = line.split(/\s+/);
    const key = cmd.toLowerCase();
    const fn = this.commands[key];
    if (!fn) {
      this.err(`Неизвестная команда: ${cmd}. Введите help.`);
      return;
    }
    const allowCheats = this.game.allowCheats();
    if (!allowCheats) {
      this.game.enforceCheatsOff();
    }
    const access = canRunConsoleCommand(key, this.game.flags.svCheats, allowCheats);
    if (!access.allowed) {
      this.game.enforceCheatsOff();
      if (access.reason === 'mode_locked') {
        this.err(`Команда "${cmd}" отключена: читы запрещены в этом режиме (sv_cheats = off).`);
      } else {
        this.err(`Команда "${cmd}" заблокирована (sv_cheats = off). Введите: sv_cheats on`);
      }
      return;
    }
    try {
      fn.call(this, a);
    } catch (e) {
      this.err('Ошибка: ' + (e as Error).message);
    }
  }

  get commands(): Record<string, (this: GameConsole, a: string[]) => void> {
    const g = this.game;
    const num = (v: string | undefined, d: number) => {
      const n = parseFloat(v ?? '');
      return Number.isFinite(n) ? n : d;
    };
    const onoff = (v: string | undefined, cur: boolean) =>
      v === undefined ? !cur : ['on', '1', 'true', 'вкл'].includes(String(v).toLowerCase());
    const teamOf = (w: string | undefined): 'A' | 'B' | undefined =>
      ({ enemy: 'B', enemies: 'B', ally: 'A', allies: 'A', e: 'B', a: 'A' } as const)[String(w || '').toLowerCase()];

    return {
      help() {
        [
          '=== Настройки и интерфейс ===',
          'help — список команд          clear — очистить консоль',
          'fov <40-100>   sens <0.1-4>   invert <on|off>',
          'vol <master|music|sfx|engine> <0-1>   music <menu|battle|off>',
          'shadows <off|medium|high>   grass <0-1>   post <on|off>',
          'drawdist <low|medium|high>   hints <on|off>   hitcam <on|off>',
          'fps — счётчик FPS   bots — статус ботов   newbattle — новая битва',
          '=== Читы (только в «Тренировка» после sv_cheats on) ===',
          'sv_cheats <on|off> — включить/выключить читы (при off все читы сбрасываются)',
          'god [on|off]   heal   kill <me|enemies|allies|all>   reload',
          'spawn <enemy|ally> [n]   removebots <enemy|ally|all>   tp <x> <z>',
          'hit <tracks|gun|fuel|crit> [me|enemies|allies]   ai <on|off>   timescale <0.1-3>',
          'highlight [on|off]   (enemymarkers / markers / esp) — подсветка и метки врагов',
        ].forEach((l) => this.print(l, '#d6d3bd'));
      },
      sv_cheats(a) {
        const runtime: CheatRuntimeState = {
          svCheats: g.flags.svCheats,
          god: g.tank.god,
          ai: g.flags.ai,
          timeScale: g.flags.timeScale,
          enemyHighlight: g.flags.enemyHighlight,
        };
        const res = setSvCheats(runtime, a[0], g.allowCheats());
        g.flags.svCheats = runtime.svCheats;
        g.tank.god = runtime.god;
        g.flags.ai = runtime.ai;
        g.flags.timeScale = runtime.timeScale;
        g.flags.enemyHighlight = runtime.enemyHighlight;
        if (!runtime.svCheats) g.enforceCheatsOff();
        g.syncMarkers?.();
        if (res.ok) this.ok(res.message);
        else this.err(res.message);
      },
      clear() {
        this.log.innerHTML = '';
      },
      god(a) {
        g.tank.god = onoff(a[0], g.tank.god);
        this.ok('Бессмертие: ' + (g.tank.god ? 'ВКЛ' : 'ВЫКЛ'));
      },
      heal() {
        g.tank.hp = g.tank.maxHp;
        g.tank.immobT = 0;
        g.tank.gunDownT = 0;
        g.tank.reloadTimer = 0;
        this.ok('Танк восстановлен.');
      },
      kill(a) {
        const w = (a[0] || '').toLowerCase();
        let n = 0;
        if (w === 'me') {
          g.tank.destroy(true);
          n = 1;
        } else {
          for (const t of g.allTanks()) {
            if (!t.alive || t === g.tank) continue;
            if (w === 'all' || (w === 'enemies' && t.team === 'B') || (w === 'allies' && t.team === 'A')) {
              t.destroy(true);
              n++;
            }
          }
        }
        if (!w) {
          this.err('kill <me|enemies|allies|all>');
          return;
        }
        this.ok(`Уничтожено: ${n}`);
      },
      spawn(a) {
        const team = teamOf(a[0]);
        if (!team) {
          this.err('spawn <enemy|ally> [n]');
          return;
        }
        const n = Math.min(10, Math.max(1, Math.round(num(a[1], 1))));
        for (let i = 0; i < n; i++) g.spawnBot(team);
        this.ok(`Создано ботов: ${n}`);
      },
      removebots(a) {
        const w = (a[0] || 'all').toLowerCase();
        const team = w === 'all' ? null : teamOf(w) ?? null;
        this.ok(`Удалено: ${g.removeBots(team)}`);
      },
      hit(a) {
        const type = (a[0] || '').toLowerCase();
        const w = (a[1] || 'me').toLowerCase();
        if (!['tracks', 'gun', 'fuel', 'crit'].includes(type)) {
          this.err('hit <tracks|gun|fuel|crit> [me|enemies|allies]');
          return;
        }
        const targets =
          w === 'me'
            ? [g.tank]
            : g
                .allTanks()
                .filter(
                  (t) =>
                    t !== g.tank && t.alive && (w === 'all' || (w === 'enemies' && t.team === 'B') || (w === 'allies' && t.team === 'A')),
                );
        for (const t of targets) g.hitTank(t, type);
        this.ok(`Применено к целям: ${targets.length}`);
      },
      tp(a) {
        const x = num(a[0], NaN);
        const z = num(a[1], NaN);
        if (isNaN(x) || isNaN(z)) {
          this.err('tp <x> <z>');
          return;
        }
        g.tank.root.position.set(x, 0, z);
        g.tank.speed = 0;
        this.ok(`Телепорт: ${x}, ${z}`);
      },
      reload() {
        g.tank.reloadTimer = 0;
        g.tank.gunDownT = 0;
        this.ok('Орудие заряжено.');
      },
      ai(a) {
        g.flags.ai = onoff(a[0], g.flags.ai);
        this.ok('ИИ ботов: ' + (g.flags.ai ? 'ВКЛ' : 'ВЫКЛ'));
      },
      timescale(a) {
        g.flags.timeScale = Math.min(3, Math.max(0.1, num(a[0], 1)));
        this.ok('Скорость игры: x' + g.flags.timeScale);
      },
      highlight(a) {
        g.flags.enemyHighlight = onoff(a[0], g.flags.enemyHighlight);
        g.syncMarkers?.();
        this.ok('Подсветка и метки врагов: ' + (g.flags.enemyHighlight ? 'ВКЛ' : 'ВЫКЛ'));
      },
      enemymarkers(a) {
        this.commands.highlight.call(this, a);
      },
      markers(a) {
        this.commands.highlight.call(this, a);
      },
      esp(a) {
        this.commands.highlight.call(this, a);
      },
      fps() {
        g.flags.fps = !g.flags.fps;
        g.showFps(g.flags.fps);
      },
      fov(a) {
        g.set('fov', Math.min(100, Math.max(40, num(a[0], 60))));
        this.ok('FOV: ' + g.settings.fov);
      },
      sens(a) {
        g.set('sens', Math.min(4, Math.max(0.1, num(a[0], 1))));
        this.ok('Чувствительность: ' + g.settings.sens);
      },
      vol(a) {
        const k = (a[0] || '').toLowerCase();
        if (!['master', 'music', 'sfx', 'engine'].includes(k)) {
          this.err('vol <master|music|sfx|engine> <0-1>');
          return;
        }
        g.set(k as keyof GameSettings, Math.min(1, Math.max(0, num(a[1], 0.5))));
        this.ok(`${k}: ${g.settings[k as keyof GameSettings]}`);
      },
      music(a) {
        const m = (a[0] || '').toLowerCase() as 'menu' | 'battle' | 'off';
        if (!['menu', 'battle', 'off'].includes(m)) {
          this.err('music <menu|battle|off>');
          return;
        }
        g.audio.music(m);
        this.ok('Музыка: ' + m);
      },
      shadows(a) {
        const m = (a[0] || '').toLowerCase();
        if (!['off', 'medium', 'high'].includes(m)) {
          this.err('shadows <off|medium|high>');
          return;
        }
        g.set('shadows', m);
        this.ok('Тени: ' + m);
      },
      grass(a) {
        g.set('grass', Math.min(1, Math.max(0, num(a[0], 1))));
        this.ok('Трава: ' + g.settings.grass);
      },
      post(a) {
        g.set('post', onoff(a[0], g.settings.post));
        this.ok('Пост-обработка: ' + (g.settings.post ? 'ВКЛ' : 'ВЫКЛ'));
      },
      hints(a) {
        g.set('hints', onoff(a[0], g.settings.hints));
        this.ok('Подсказки: ' + (g.settings.hints ? 'ВКЛ' : 'ВЫКЛ'));
      },
      hitcam(a) {
        g.set('hitcam', onoff(a[0], g.settings.hitcam));
        this.ok('Камера попадания: ' + (g.settings.hitcam ? 'ВКЛ' : 'ВЫКЛ'));
      },
      invert(a) {
        g.set('invertY', onoff(a[0], g.settings.invertY));
        this.ok('Инверсия мыши Y: ' + (g.settings.invertY ? 'ВКЛ' : 'ВЫКЛ'));
      },
      drawdist(a) {
        const d = (a[0] || '').toLowerCase();
        if (!['low', 'medium', 'high'].includes(d)) {
          this.err('drawdist <low|medium|high>');
          return;
        }
        g.set('drawDist', d);
        this.ok('Дальность прорисовки: ' + d);
      },
      bots() {
        for (const t of g.allTanks()) {
          if (t !== g.tank) {
            this.print(
              `${t.name}  [${t.team}]  ${t.alive ? 'HP ' + Math.max(0, Math.round(t.hp)) : 'уничтожен'}${t.immobT > 0 ? '  гусеница' : ''}${t.gunDownT > 0 ? '  ствол' : ''}`,
              t.team === 'A' ? '#9fe39a' : '#ffb09a',
            );
          }
        }
      },
      newbattle() {
        g.newBattle();
        this.ok('Новая битва.');
      },
      echo(a) {
        this.print(a.join(' '));
      },
    };
  }
}
