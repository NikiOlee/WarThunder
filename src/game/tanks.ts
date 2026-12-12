import type { MachineGunSpec } from './machineGun';
import type { TrophyApsConfig } from './aps';
import type { TankAbilitySpec } from './abilities';

const DEG = Math.PI / 180;
const TANK_STORAGE_KEY = 'ironsky.selectedTank.v1';

export interface TankArmorSpec {
  hullFront: number;
  hullSide: number;
  hullRear: number;
  deck: number;
  turretFront: number;
  turretSide: number;
  turretRear: number;
  turretTop: number;
}

export type VehicleCategory = 'tank' | 'artillery';

export interface TankSpec {
  id: string;
  name: string;
  role: string;
  country: string;
  gunName: string;
  description: string;
  category?: VehicleCategory;
  turretless?: boolean;
  casemateTraverseRad?: number;
  sideRearDamageMult?: number;
  camoNetting?: boolean;
  priceSilver: number;
  maxSpeedKmh: number;
  maxSpeed: number; // m/s
  maxReverse: number; // m/s
  traverseRate: number; // rad/s
  elevRate: number; // rad/s
  elevMin: number; // rad
  elevMax: number; // rad
  reload: number; // seconds
  muzzleVelocity: number; // m/s
  maxRange: number; // meters
  caliber: number; // meters
  penetrationMm: number;
  maxHp: number;
  /** Базовая сила выстрела основного орудия («Урон»). */
  gunDamage: number;
  /** Снижение входящего урона лобовой бронёй при пробитии. */
  frontDamageReduction: number;
  /**
   * Необязательный точный диапазон входящего урона в лоб [мин, макс].
   * Если задан, заменяет расчёт через frontDamageReduction для этой машины.
   */
  frontDamageRange?: [number, number];
  /** Множитель урона по боссу в режиме «Джагернаут» (база 50 ХП за выстрел). */
  bossDamageCoef: number;
  armor: TankArmorSpec;
  damage: {
    front: number;
    sideRear: number;
    fuel: number;
  };
  mg: MachineGunSpec;
  aps?: TrophyApsConfig;
  ability?: TankAbilitySpec;
  secondaryAbility?: TankAbilitySpec;
  accelBoost?: number;
  pivotBoost?: number;
  stabilized?: boolean;
  engineAudio?: 'diesel' | 'turbine';
  adaptiveSuspension?: boolean;
  /** Если true, стоимость в серебре фиксирована и не пересчитывается кривой баланса. */
  fixedPrice?: boolean;
  /** Множитель входящего урона по необитаемой башне (например 0.65 = -35% урона). */
  turretDamageMult?: number;
  /** Заменяет ли прицел на Shift/ПКМ стратегическим видом сверху для навесной стрельбы. */
  artillerySight?: boolean;
  /** Диапазон высоты камеры [мин, макс] в артиллерийском прицеле (метры). */
  artilleryHeightRange?: [number, number];
  /** Базовый радиус разброса снаряда (метры) на 500м в артиллерийском прицеле. */
  artillerySpread?: number;
  /** Осколочно-фугасный сплеш-урон основного снаряда. */
  splashDamage?: number;
  /** Радиус осколочно-фугасного сплеш-урона (метры). */
  splashRadius?: number;
  /** Множитель урона от фугасов/сплэша по открытой сверху рубке (Marder II). */
  openTopHeMult?: number;
  /** Множитель дальности обзора и обнаружения врагов (например 1.25 = +25%). */
  visionRangeMult?: number;
  /** Машина скрыта на вражеской миникарте и дальних маркерах до выстрела вблизи. */
  ambushStealth?: boolean;
  /** Пассивное ускорение после выстрела («Выстрелил и уехал»). */
  shootAndScoot?: {
    duration: number;
    speedMult: number;
    turnMult: number;
  };
  /** Колёсная формула 6×6 без гусениц (САУ Archer, ЗИС-6 Катюша). */
  wheeled6x6?: boolean;
  /** Машина не оснащена пулемётом и не может вести огонь из пулемёта. */
  noMg?: boolean;
  /** Параметры реактивного залпа (БМ-13 «Катюша»). */
  salvoCount?: number;
  salvoInterval?: number;
  salvoFlightTime?: number;
  /** Минимальная дистанция безопасной стрельбы (м); ближе огонь блокируется. */
  minFireRange?: number;
  /** Набор окраски и опознавательного знака по эпохе и стране. */
  paintScheme?: 'ussr_4bo' | 'germany_grey' | 'france_nato' | 'russia_modern' | 'sweden_m90' | 'usa_carc_tan';
}

export const DEFAULT_TANK_ID = 't55';

export const TANK_CATALOG: Record<string, TankSpec> = {
  t55: {
    id: 't55',
    name: 'Т-55',
    role: 'Средний танк',
    country: 'СССР',
    gunName: '100-мм пушка Д-10Т2С',
    description:
      'Базовый средний танк, выдаваемый всем бойцам по умолчанию. Оснащён 200-мм наклонной лобовой бронёй, 100-мм нарезным орудием и внешними кормовыми топливными баками.',
    priceSilver: 0,
    maxSpeedKmh: 50,
    maxSpeed: 50 / 3.6, // ~13.89 m/s -> 50 km/h in game speed scale
    maxReverse: 6.0,
    traverseRate: 26 * DEG,
    elevRate: 15 * DEG,
    elevMin: -5 * DEG,
    elevMax: 18 * DEG,
    reload: 4.0,
    muzzleVelocity: 500,
    maxRange: 400,
    caliber: 0.1,
    penetrationMm: 240,
    maxHp: 120,
    gunDamage: 60,
    frontDamageReduction: 10,
    bossDamageCoef: 1.0,
    armor: {
      hullFront: 200,
      hullSide: 80,
      hullRear: 45,
      deck: 25,
      turretFront: 200,
      turretSide: 120,
      turretRear: 65,
      turretTop: 25,
    },
    damage: {
      front: 50,
      sideRear: 60,
      fuel: 999,
    },
    mg: {
      name: '7.62-мм пулемёт ПКТ',
      damage: 0.35,
      fireRate: 10,
      magSize: 100,
      totalAmmo: 400,
      reloadTime: 3.2,
      muzzleVelocity: 820,
      maxRange: 360,
      spread: 0.0085,
    },
  },
  m60a3: {
    id: 'm60a3',
    name: 'M60A3 Patton',
    role: 'Основной боевой танк',
    country: 'США',
    gunName: '105-мм пушка M68',
    description:
      'Тяжёлый американский основной боевой танк с массивным корпусом, усиленной маской орудия и дальнобойным 105-мм нарезным орудием. Уступает Т-55 в максимальной скорости, но превосходит по скорострельности, дальности боя и лобовой защите.',
    priceSilver: 1500,
    maxSpeedKmh: 48,
    maxSpeed: 48 / 3.6, // ~13.33 m/s -> 48 km/h
    maxReverse: 6.5,
    traverseRate: 28 * DEG,
    elevRate: 16 * DEG,
    elevMin: -8 * DEG,
    elevMax: 19 * DEG,
    reload: 3.5,
    muzzleVelocity: 540,
    maxRange: 500,
    caliber: 0.105,
    penetrationMm: 260,
    maxHp: 120,
    gunDamage: 55,
    frontDamageReduction: 20,
    bossDamageCoef: 1.2,
    armor: {
      hullFront: 215,
      hullSide: 75,
      hullRear: 45,
      deck: 25,
      turretFront: 225,
      turretSide: 110,
      turretRear: 60,
      turretTop: 25,
    },
    damage: {
      front: 40,
      sideRear: 55,
      fuel: 999,
    },
    mg: {
      name: '12.7-мм пулемёт M85',
      damage: 0.65,
      fireRate: 11,
      magSize: 120,
      totalAmmo: 480,
      reloadTime: 3.0,
      muzzleVelocity: 860,
      maxRange: 420,
      spread: 0.007,
    },
  },
  t62m: {
    id: 't62m',
    name: 'Т-62М',
    role: 'Основной боевой танк',
    country: 'СССР',
    gunName: '115-мм гладкоствольная У-5ТС',
    description:
      'Модернизированная советская классика с удлинённым корпусом, бортовыми экранами, характерными накладками брони («бровями») на башне и дальнобойной 115-мм гладкоствольной пушкой.',
    priceSilver: 2500,
    maxSpeedKmh: 50,
    maxSpeed: 50 / 3.6,
    maxReverse: 6.5,
    traverseRate: 28 * DEG,
    elevRate: 16 * DEG,
    elevMin: -6 * DEG,
    elevMax: 18 * DEG,
    reload: 3.5,
    muzzleVelocity: 580,
    maxRange: 550,
    caliber: 0.115,
    penetrationMm: 285,
    maxHp: 120,
    gunDamage: 60,
    frontDamageReduction: 20,
    bossDamageCoef: 1.4,
    armor: {
      hullFront: 210,
      hullSide: 80,
      hullRear: 45,
      deck: 25,
      turretFront: 230,
      turretSide: 125,
      turretRear: 65,
      turretTop: 25,
    },
    damage: {
      front: 40,
      sideRear: 60,
      fuel: 999,
    },
    mg: {
      name: '12.7-мм пулемёт ДШКМ',
      damage: 0.85,
      fireRate: 12,
      magSize: 140,
      totalAmmo: 560,
      reloadTime: 2.9,
      muzzleVelocity: 880,
      maxRange: 460,
      spread: 0.0065,
    },
  },
  t72b3: {
    id: 't72b3',
    name: 'Т-72Б3',
    role: 'Современный ОБТ',
    country: 'Россия',
    gunName: '125-мм гладкоствольная 2А46М-5',
    description:
      'Современный российский основной боевой танк с комплектом динамической защиты «Реликт» на корпусе и башне, тепловизионным прицелом и 125-мм пушкой с теплозащитным кожухом.',
    priceSilver: 4000,
    maxSpeedKmh: 60,
    maxSpeed: 60 / 3.6,
    maxReverse: 7.0,
    traverseRate: 30 * DEG,
    elevRate: 18 * DEG,
    elevMin: -6 * DEG,
    elevMax: 18 * DEG,
    reload: 3.6,
    muzzleVelocity: 620,
    maxRange: 600,
    caliber: 0.125,
    penetrationMm: 300,
    maxHp: 120,
    gunDamage: 65,
    frontDamageReduction: 25,
    bossDamageCoef: 1.5,
    armor: {
      hullFront: 215,
      hullSide: 85,
      hullRear: 45,
      deck: 25,
      turretFront: 232,
      turretSide: 135,
      turretRear: 70,
      turretTop: 25,
    },
    damage: {
      front: 35,
      sideRear: 65,
      fuel: 999,
    },
    mg: {
      name: '7.62-мм пулемёт ПКТМ',
      damage: 0.95,
      fireRate: 12,
      magSize: 150,
      totalAmmo: 600,
      reloadTime: 2.8,
      muzzleVelocity: 900,
      maxRange: 480,
      spread: 0.006,
    },
  },
  leopard2a4: {
    id: 'leopard2a4',
    name: 'Leopard 2A4',
    role: 'Основной боевой танк',
    country: 'Германия',
    gunName: '120-мм гладкоствольная Rh-120 L/44',
    description:
      'Немецкий основной боевой танк с характерной угловатой башней с вертикальной многослойной лобовой бронёй, длинным корпусом, высокой скоростью 65 км/ч и скорострельной 120-мм пушкой.',
    priceSilver: 5500,
    maxSpeedKmh: 65,
    maxSpeed: 65 / 3.6,
    maxReverse: 8.0,
    traverseRate: 34 * DEG,
    elevRate: 20 * DEG,
    elevMin: -9 * DEG,
    elevMax: 20 * DEG,
    reload: 3.0,
    muzzleVelocity: 650,
    maxRange: 650,
    caliber: 0.12,
    penetrationMm: 320,
    maxHp: 120,
    gunDamage: 70,
    frontDamageReduction: 35,
    bossDamageCoef: 1.6,
    armor: {
      hullFront: 215,
      hullSide: 75,
      hullRear: 45,
      deck: 25,
      turretFront: 235,
      turretSide: 120,
      turretRear: 65,
      turretTop: 25,
    },
    damage: {
      front: 32,
      sideRear: 70,
      fuel: 999,
    },
    mg: {
      name: '7.62-мм пулемёт MG3',
      damage: 0.98,
      fireRate: 14,
      magSize: 175,
      totalAmmo: 700,
      reloadTime: 2.7,
      muzzleVelocity: 920,
      maxRange: 500,
      spread: 0.0055,
    },
  },
  m1a1: {
    id: 'm1a1',
    name: 'M1A1 Abrams',
    role: 'Основной боевой танк',
    country: 'США',
    gunName: '120-мм гладкоствольная M256',
    description:
      'Американский основной боевой танк с широким приземистым корпусом, массивной угловатой башней со скошенными «скулами» и длинной 120-мм гладкоствольной пушкой. Мощная композитная броня с урановыми вставками отлично держит удары в лоб, а высокая скорость и быстрая перезарядка делают его опасным на любых дистанциях.',
    priceSilver: 6800,
    maxSpeedKmh: 70,
    maxSpeed: 70 / 3.6,
    maxReverse: 9.5,
    traverseRate: 34 * DEG,
    elevRate: 20 * DEG,
    elevMin: -10 * DEG,
    elevMax: 20 * DEG,
    reload: 2.9,
    muzzleVelocity: 680,
    maxRange: 680,
    caliber: 0.12,
    penetrationMm: 330,
    maxHp: 120,
    gunDamage: 70,
    frontDamageReduction: 35,
    frontDamageRange: [25, 35],
    bossDamageCoef: 1.7,
    armor: {
      hullFront: 245,
      hullSide: 80,
      hullRear: 45,
      deck: 25,
      turretFront: 265,
      turretSide: 135,
      turretRear: 70,
      turretTop: 25,
    },
    damage: {
      front: 25,
      sideRear: 70,
      fuel: 999,
    },
    mg: {
      name: '12.7-мм пулемёт M2HB',
      damage: 0.985,
      fireRate: 13,
      magSize: 180,
      totalAmmo: 720,
      reloadTime: 2.7,
      muzzleVelocity: 930,
      maxRange: 520,
      spread: 0.0055,
    },
  },
  ztz96a: {
    id: 'ztz96a',
    name: 'ZTZ-96A',
    role: 'Основной боевой танк',
    country: 'Китай',
    gunName: '125-мм гладкоствольная ZPT-98',
    description:
      'Китайский основной боевой танк с приземистым корпусом, клиновидной башней, плотно обвешанной блоками встроенной динамической защиты, и длинной 125-мм гладкоствольной пушкой с автоматом заряжания. Клиновидная композитная броня уверенно гасит удары спереди, а стабильное орудие награждает точную стрельбу.',
    priceSilver: 8500,
    maxSpeedKmh: 65,
    maxSpeed: 65 / 3.6,
    maxReverse: 8.0,
    traverseRate: 32 * DEG,
    elevRate: 19 * DEG,
    elevMin: -6 * DEG,
    elevMax: 19 * DEG,
    reload: 3.5,
    muzzleVelocity: 700,
    maxRange: 700,
    caliber: 0.125,
    penetrationMm: 335,
    maxHp: 120,
    gunDamage: 80,
    frontDamageReduction: 33,
    frontDamageRange: [25, 30],
    bossDamageCoef: 1.8,
    armor: {
      hullFront: 235,
      hullSide: 80,
      hullRear: 45,
      deck: 25,
      turretFront: 255,
      turretSide: 130,
      turretRear: 65,
      turretTop: 25,
    },
    damage: {
      front: 25,
      sideRear: 80,
      fuel: 999,
    },
    mg: {
      name: '12.7-мм пулемёт QJC-88',
      damage: 0.99,
      fireRate: 12,
      magSize: 160,
      totalAmmo: 640,
      reloadTime: 2.8,
      muzzleVelocity: 900,
      maxRange: 500,
      spread: 0.006,
    },
  },
  t90m: {
    id: 't90m',
    name: 'Т-90М',
    role: 'Современный ОБТ',
    country: 'Россия',
    gunName: '125-мм гладкоствольная 2А46М-5',
    description:
      'Современный российский основной боевой танк с новой сварной башней, характерным забашенным ящиком, плотной обшивкой динамической защиты «Реликт» по корпусу и башне, а также длинной 125-мм пушкой с теплозащитным кожухом. Мощнейшая лобовая защита и отличная динамика.',
    priceSilver: 10500,
    maxSpeedKmh: 70,
    maxSpeed: 70 / 3.6,
    maxReverse: 9.0,
    traverseRate: 34 * DEG,
    elevRate: 20 * DEG,
    elevMin: -7 * DEG,
    elevMax: 20 * DEG,
    reload: 3.0,
    muzzleVelocity: 730,
    maxRange: 730,
    caliber: 0.125,
    penetrationMm: 340,
    maxHp: 120,
    gunDamage: 75,
    frontDamageReduction: 38,
    frontDamageRange: [20, 28],
    bossDamageCoef: 1.9,
    armor: {
      hullFront: 250,
      hullSide: 85,
      hullRear: 45,
      deck: 25,
      turretFront: 270,
      turretSide: 140,
      turretRear: 75,
      turretTop: 25,
    },
    damage: {
      front: 20,
      sideRear: 75,
      fuel: 999,
    },
    mg: {
      name: '12.7-мм пулемёт Корд',
      damage: 0.995,
      fireRate: 14,
      magSize: 200,
      totalAmmo: 800,
      reloadTime: 2.6,
      muzzleVelocity: 940,
      maxRange: 540,
      spread: 0.005,
    },
  },
  merkava4: {
    id: 'merkava4',
    name: 'Merkava Mk.4',
    role: 'Современный ОБТ',
    country: 'Израиль',
    gunName: '120-мм гладкоствольная MG253',
    description:
      'Современный израильский основной боевой танк с передним расположением двигателя, массивным скошенным носом, сильно сдвинутой назад клиновидной башней «летающая тарелка» с цепями-экранами сзади, стабилизированной 120-мм пушкой и комплексом активной защиты «Trophy» (Ветровка), перехватывающим вражеский снаряд каждые 15–20 секунд.',
    priceSilver: 12000,
    maxSpeedKmh: 85,
    maxSpeed: 85 / 3.6,
    maxReverse: 10.5,
    traverseRate: 38 * DEG,
    elevRate: 22 * DEG,
    elevMin: -8 * DEG,
    elevMax: 20 * DEG,
    reload: 2.5,
    muzzleVelocity: 760,
    maxRange: 750,
    caliber: 0.12,
    penetrationMm: 350,
    maxHp: 155,
    gunDamage: 82,
    frontDamageReduction: 42,
    frontDamageRange: [16, 24],
    bossDamageCoef: 2.0,
    accelBoost: 1.35,
    pivotBoost: 1.55,
    stabilized: true,
    aps: {
      cooldownMin: 15,
      cooldownMax: 20,
      interceptRadius: 6.5,
    },
    armor: {
      hullFront: 260,
      hullSide: 90,
      hullRear: 45,
      deck: 28,
      turretFront: 275,
      turretSide: 145,
      turretRear: 70,
      turretTop: 28,
    },
    damage: {
      front: 18,
      sideRear: 82,
      fuel: 999,
    },
    mg: {
      name: '7.62-мм пулемёт MAG',
      damage: 0.995,
      fireRate: 15,
      magSize: 220,
      totalAmmo: 880,
      reloadTime: 2.5,
      muzzleVelocity: 940,
      maxRange: 550,
      spread: 0.0042,
    },
  },
  challenger2: {
    id: 'challenger2',
    name: 'Challenger 2',
    role: 'Основной боевой танк',
    country: 'Великобритания',
    gunName: '120-мм нарезная L30A1',
    description:
      'Британский основной боевой танк с массивным длинным корпусом, крупной угловатой башней со скосами композитной брони «Чобхэм» и мощнейшей 120-мм нарезной пушкой L30A1, наносящей 90 единиц урона.',
    priceSilver: 13000,
    maxSpeedKmh: 55,
    maxSpeed: 55 / 3.6,
    maxReverse: 7.5,
    traverseRate: 30 * DEG,
    elevRate: 19 * DEG,
    elevMin: -10 * DEG,
    elevMax: 20 * DEG,
    reload: 4.0,
    muzzleVelocity: 780,
    maxRange: 750,
    caliber: 0.12,
    penetrationMm: 365,
    maxHp: 135,
    gunDamage: 90,
    frontDamageReduction: 40,
    frontDamageRange: [18, 25],
    bossDamageCoef: 2.15,
    armor: {
      hullFront: 265,
      hullSide: 95,
      hullRear: 48,
      deck: 28,
      turretFront: 285,
      turretSide: 150,
      turretRear: 75,
      turretTop: 30,
    },
    damage: {
      front: 20,
      sideRear: 90,
      fuel: 999,
    },
    mg: {
      name: '7.62-мм пулемёт L94A1',
      damage: 0.995,
      fireRate: 13,
      magSize: 200,
      totalAmmo: 800,
      reloadTime: 2.6,
      muzzleVelocity: 930,
      maxRange: 540,
      spread: 0.005,
    },
  },
  leclerc: {
    id: 'leclerc',
    name: 'AMX-56 Leclerc',
    role: 'Современный ОБТ',
    country: 'Франция',
    gunName: '120-мм гладкоствольная F1 (CN120-26)',
    description:
      'Французский основной боевой танк с компактным низким корпусом, классически центрированной плоской башней с кормовым автоматом заряжания (2.5 с), лазерной стабилизацией без разброса на ходу (100 км/ч) и способностью [E] «Форсаж + Дым GALIX» (рывок и густая дымовая завеса раз в 15 с).',
    priceSilver: 58000,
    maxSpeedKmh: 100,
    maxSpeed: 100 / 3.6,
    maxReverse: 13.0,
    traverseRate: 46 * DEG,
    elevRate: 24 * DEG,
    elevMin: -8 * DEG,
    elevMax: 20 * DEG,
    reload: 2.5,
    muzzleVelocity: 840,
    maxRange: 780,
    caliber: 0.12,
    penetrationMm: 380,
    maxHp: 140,
    gunDamage: 85,
    frontDamageReduction: 35,
    frontDamageRange: [26, 36],
    bossDamageCoef: 2.25,
    accelBoost: 1.55,
    pivotBoost: 1.65,
    stabilized: true,
    ability: {
      type: 'galix_overdrive',
      cooldown: 15,
      duration: 3.5,
      speedMult: 1.28,
      accelMult: 1.45,
      smokeDuration: 8.5,
      smokeRadius: 9.5,
    },
    armor: {
      hullFront: 245,
      hullSide: 82,
      hullRear: 45,
      deck: 25,
      turretFront: 265,
      turretSide: 130,
      turretRear: 65,
      turretTop: 25,
    },
    damage: {
      front: 28,
      sideRear: 85,
      fuel: 999,
    },
    mg: {
      name: '12.7-мм пулемёт M2HB (F1)',
      damage: 0.995,
      fireRate: 15,
      magSize: 220,
      totalAmmo: 880,
      reloadTime: 2.4,
      muzzleVelocity: 950,
      maxRange: 560,
      spread: 0.0038,
    },
  },
  leopard2a7v: {
    id: 'leopard2a7v',
    name: 'Leopard 2A7V',
    role: 'Тяжёлый современный ОБТ',
    country: 'Германия',
    gunName: '120-мм гладкоствольная Rheinmetall L/55A1',
    description:
      'Тяжёлый немецкий основной боевой танк со стреловидной композитной бронёй башни, усиленным носовым модулем корпуса и сверхдлинной 120-мм пушкой L/55A1. Уверенный лобовой танкинг, 95 ед. урона, высокая скорость полёта снаряда и способность [E] «Выстрел DM63/DM73» (500–550 урона, игнор брони и КАЗ раз в 15 с).',
    priceSilver: 75000,
    maxSpeedKmh: 85,
    maxSpeed: 85 / 3.6,
    maxReverse: 10.5,
    traverseRate: 38 * DEG,
    elevRate: 22 * DEG,
    elevMin: -9 * DEG,
    elevMax: 20 * DEG,
    reload: 3.2,
    muzzleVelocity: 930,
    maxRange: 820,
    caliber: 0.12,
    penetrationMm: 420,
    maxHp: 150,
    gunDamage: 95,
    frontDamageReduction: 44,
    frontDamageRange: [18, 25],
    bossDamageCoef: 2.4,
    accelBoost: 1.3,
    pivotBoost: 1.15,
    stabilized: true,
    ability: {
      type: 'dm63_apfsds',
      cooldown: 15,
      damageMin: 500,
      damageMax: 550,
      velocityBoost: 1180,
    },
    armor: {
      hullFront: 280,
      hullSide: 95,
      hullRear: 48,
      deck: 30,
      turretFront: 305,
      turretSide: 155,
      turretRear: 75,
      turretTop: 30,
    },
    damage: {
      front: 18,
      sideRear: 95,
      fuel: 999,
    },
    mg: {
      name: '7.62-мм пулемёт MG3A1',
      damage: 0.995,
      fireRate: 16,
      magSize: 240,
      totalAmmo: 960,
      reloadTime: 2.4,
      muzzleVelocity: 960,
      maxRange: 580,
      spread: 0.004,
    },
  },
  k2: {
    id: 'k2',
    name: 'K2 Black Panther',
    role: 'Современный ОБТ',
    country: 'Южная Корея',
    gunName: '120-мм гладкоствольная CN08 L/55',
    description:
      'Южнокорейский основной боевой танк с угловатым низкопрофильным корпусом, конвейерным автоматом заряжания (2.5 с, 110 ед. урона), активной гидропневматической подвеской ISU (без потери скорости на подъёмах и УВН -13°..+24°) и управляемым снарядом [E]+[ПКМ] «KSTAM» (наведение 1.5 с, атака в крышу на 500 ед. урона и сплэш 10 м только по врагам).',
    priceSilver: 10000,
    maxSpeedKmh: 85,
    maxSpeed: 85 / 3.6,
    maxReverse: 11.0,
    traverseRate: 42 * DEG,
    elevRate: 24 * DEG,
    elevMin: -13 * DEG,
    elevMax: 24 * DEG,
    reload: 2.5,
    muzzleVelocity: 940,
    maxRange: 850,
    caliber: 0.12,
    penetrationMm: 415,
    maxHp: 140,
    gunDamage: 110,
    frontDamageReduction: 41,
    frontDamageRange: [17, 25],
    bossDamageCoef: 2.35,
    accelBoost: 1.42,
    pivotBoost: 1.5,
    stabilized: true,
    adaptiveSuspension: true,
    ability: {
      type: 'kstam_missile',
      cooldown: 18,
      lockDuration: 1.5,
      splashRadius: 10,
      damage: 500,
    },
    armor: {
      hullFront: 270,
      hullSide: 88,
      hullRear: 42,
      deck: 25,
      turretFront: 295,
      turretSide: 145,
      turretRear: 68,
      turretTop: 26,
    },
    damage: {
      front: 21,
      sideRear: 110,
      fuel: 999,
    },
    mg: {
      name: '12.7-мм пулемёт K6 + 7.62-мм',
      damage: 0.995,
      fireRate: 15,
      magSize: 220,
      totalAmmo: 880,
      reloadTime: 2.4,
      muzzleVelocity: 950,
      maxRange: 570,
      spread: 0.004,
    },
  },
  m1a2sep: {
    id: 'm1a2sep',
    name: 'M1A2 SEP (Abrams)',
    role: 'Современный ОБТ',
    country: 'США',
    gunName: '120-мм гладкоствольная M256',
    description:
      'Американский основной боевой танк с приземистым корпусом, «рубленой» башней со сверхпрочной урановой бронёй лба (180 HP, 100 ед. урона на 1500 м, перезарядка 2.7 с), газотурбинным двигателем, тепловизором Gen-2 [E] (подсветка врагов, красных топливных баков и уязвимых зон на 15 с) и способностью [G] «Бронебойный шквал» (+35% скорострельности и +50% пробития на 6 с).',
    priceSilver: 13060,
    maxSpeedKmh: 95,
    maxSpeed: 95 / 3.6,
    maxReverse: 11.5,
    traverseRate: 44 * DEG,
    elevRate: 24 * DEG,
    elevMin: -10 * DEG,
    elevMax: 20 * DEG,
    reload: 2.7,
    muzzleVelocity: 900,
    maxRange: 1500,
    caliber: 0.12,
    penetrationMm: 410,
    maxHp: 180,
    gunDamage: 100,
    frontDamageReduction: 46,
    frontDamageRange: [14, 22],
    bossDamageCoef: 2.35,
    accelBoost: 1.48,
    pivotBoost: 1.4,
    stabilized: true,
    engineAudio: 'turbine',
    ability: {
      type: 'thermal_sight',
      cooldown: 30,
      duration: 15,
    },
    secondaryAbility: {
      type: 'ap_barrage',
      cooldown: 18,
      duration: 6,
      reloadMult: 0.65,
      penMult: 1.5,
    },
    armor: {
      hullFront: 270,
      hullSide: 90,
      hullRear: 38,
      deck: 20,
      turretFront: 340,
      turretSide: 145,
      turretRear: 60,
      turretTop: 22,
    },
    damage: {
      front: 18,
      sideRear: 100,
      fuel: 999,
    },
    mg: {
      name: '12.7-мм M2HB + 7.62-мм M240',
      damage: 0.995,
      fireRate: 15,
      magSize: 220,
      totalAmmo: 880,
      reloadTime: 2.5,
      muzzleVelocity: 950,
      maxRange: 580,
      spread: 0.004,
    },
  },
  t14armata: {
    id: 't14armata',
    name: 'Т-14 «Армата»',
    role: 'Перспективный ОБТ',
    country: 'Россия',
    gunName: '125-мм гладкоствольная 2А82-1М',
    description:
      'Длинный 7-катковый корпус с ДЗ «Малахит», кормовыми решётками и низкой необитаемой башней (-35% урона при попадании в башню). Мощная 125-мм пушка наносит 125 ед. урона с перезарядкой 1.9 с, скорость 110 км/ч и активный щит [E] «КАЗ Афганит» на 3 с.',
    priceSilver: 27000,
    fixedPrice: true,
    maxSpeedKmh: 110,
    maxSpeed: 110 / 3.6,
    maxReverse: 13.5,
    traverseRate: 36 * DEG,
    elevRate: 24 * DEG,
    elevMin: -8 * DEG,
    elevMax: 18 * DEG,
    reload: 1.9,
    muzzleVelocity: 980,
    maxRange: 950,
    caliber: 0.125,
    penetrationMm: 440,
    maxHp: 170,
    gunDamage: 125,
    frontDamageReduction: 44,
    frontDamageRange: [20, 28],
    bossDamageCoef: 2.5,
    accelBoost: 1.45,
    pivotBoost: 0.92,
    stabilized: true,
    turretDamageMult: 0.65,
    ability: {
      type: 'afghanit_shield',
      cooldown: 16,
      duration: 3,
    },
    armor: {
      hullFront: 295,
      hullSide: 105,
      hullRear: 48,
      deck: 28,
      turretFront: 280,
      turretSide: 130,
      turretRear: 60,
      turretTop: 28,
    },
    damage: {
      front: 22,
      sideRear: 125,
      fuel: 999,
    },
    mg: {
      name: '12.7-мм Корд + 7.62-мм ПКТМ',
      damage: 0.995,
      fireRate: 15,
      magSize: 220,
      totalAmmo: 880,
      reloadTime: 2.4,
      muzzleVelocity: 950,
      maxRange: 580,
      spread: 0.004,
    },
  },
  m1a2sepv3: {
    id: 'm1a2sepv3',
    name: 'M1A2 SEPv3 Abrams',
    role: 'Топовый тяжёлый ОБТ',
    country: 'США',
    gunName: '120-мм гладкоствольная M256 (M829A4)',
    description:
      'Топовая тяжёлая модификация «Абрамса» с усиленными скулами башни NGAP, бортовыми блоками ДЗ ARAT, пушкой M256 на 150 ед. урона (перезарядка 2.5 с, 200 HP), отражающим щитом [E] «КАЗ Trophy» (10 с) и самонаводящимся фугасом [G] AMP (150 ур. + 40 сплэш 5 м).',
    priceSilver: 390000,
    fixedPrice: true,
    maxSpeedKmh: 91,
    maxSpeed: 91 / 3.6,
    maxReverse: 11.5,
    traverseRate: 44 * DEG,
    elevRate: 24 * DEG,
    elevMin: -10 * DEG,
    elevMax: 20 * DEG,
    reload: 2.5,
    muzzleVelocity: 940,
    maxRange: 1500,
    caliber: 0.12,
    penetrationMm: 455,
    maxHp: 200,
    gunDamage: 150,
    frontDamageReduction: 50,
    frontDamageRange: [12, 19],
    bossDamageCoef: 2.65,
    accelBoost: 1.72,
    pivotBoost: 1.45,
    stabilized: true,
    engineAudio: 'turbine',
    ability: {
      type: 'trophy_reflect',
      cooldown: 25,
      duration: 10,
    },
    secondaryAbility: {
      type: 'amp_homing',
      cooldown: 15,
      damage: 150,
      splashDamage: 40,
      splashRadius: 5,
    },
    armor: {
      hullFront: 310,
      hullSide: 115,
      hullRear: 42,
      deck: 24,
      turretFront: 390,
      turretSide: 165,
      turretRear: 65,
      turretTop: 26,
    },
    damage: {
      front: 15,
      sideRear: 150,
      fuel: 999,
    },
    mg: {
      name: '12.7-мм CROWS M2HB + 7.62-мм M240',
      damage: 0.995,
      fireRate: 16,
      magSize: 240,
      totalAmmo: 960,
      reloadTime: 2.3,
      muzzleVelocity: 960,
      maxRange: 600,
      spread: 0.0038,
    },
  },
  pt_sau: {
    id: 'pt_sau',
    name: 'Противотанковая САУ',
    role: 'Противотанковая САУ',
    country: 'СССР / РФ',
    gunName: '130-мм противотанковая пушка М-68М',
    description:
      'Безбашенный истребитель танков с приземистым корпусом, массивной наклонной рубкой, длинным 130-мм орудием под маскировочной сеткой и быстрым разворотом корпуса на месте. Мощный урон (70 ед.), крепкий лоб рубки, но медленная перезарядка (7 с), ограниченный угол наводки (±12°) и уязвимые борта с кормой.',
    category: 'artillery',
    turretless: true,
    casemateTraverseRad: 12 * DEG,
    sideRearDamageMult: 1.35,
    camoNetting: true,
    priceSilver: 6500,
    fixedPrice: true,
    maxSpeedKmh: 62,
    maxSpeed: 62 / 3.6,
    maxReverse: 8.5,
    traverseRate: 30 * DEG,
    elevRate: 18 * DEG,
    elevMin: -6 * DEG,
    elevMax: 16 * DEG,
    reload: 7.0,
    muzzleVelocity: 820,
    maxRange: 850,
    caliber: 0.13,
    penetrationMm: 335,
    maxHp: 90,
    gunDamage: 70,
    frontDamageReduction: 35,
    frontDamageRange: [15, 22],
    bossDamageCoef: 1.8,
    accelBoost: 1.35,
    pivotBoost: 2.1,
    ability: {
      type: 'ambush_ap',
      cooldown: 16,
      damage: 130,
      velocityBoost: 1120,
      penMult: 1.55,
    },
    armor: {
      hullFront: 265,
      hullSide: 28,
      hullRear: 18,
      deck: 16,
      turretFront: 265,
      turretSide: 30,
      turretRear: 18,
      turretTop: 16,
    },
    damage: {
      front: 18,
      sideRear: 70,
      fuel: 999,
    },
    mg: {
      name: '12.7-мм пулемёт НСВТ',
      damage: 0.96,
      fireRate: 11,
      magSize: 150,
      totalAmmo: 600,
      reloadTime: 2.8,
      muzzleVelocity: 890,
      maxRange: 480,
      spread: 0.0055,
    },
  },
  marder_ii: {
    id: 'marder_ii',
    name: 'САУ «Мардер» II',
    role: 'Лёгкая ПТ-САУ (засадная)',
    country: 'Германия (ВМВ)',
    gunName: '75-мм противотанковая пушка PaK 40/2',
    description:
      'Компактный и подвижный истребитель танков ВМВ на базе Pz.Kpfw. II с открытой сверху и сзади высокой рубкой, длинной 75-мм пушкой PaK 40/2 в тёмно-серой окраске Dunkelgrau. Обладает высоким обзором (+25%) и скрытностью до выстрела, быстрой перезарядкой (3.4 с), но уязвима к фугасам (80 ХП).',
    category: 'artillery',
    turretless: true,
    casemateTraverseRad: 14 * DEG,
    sideRearDamageMult: 1.25,
    openTopHeMult: 1.45,
    visionRangeMult: 1.25,
    ambushStealth: true,
    paintScheme: 'germany_grey',
    priceSilver: 55000,
    fixedPrice: true,
    maxSpeedKmh: 58,
    maxSpeed: 58 / 3.6,
    maxReverse: 8.5,
    traverseRate: 28 * DEG,
    elevRate: 20 * DEG,
    elevMin: -8 * DEG,
    elevMax: 22 * DEG,
    reload: 3.4,
    muzzleVelocity: 780,
    maxRange: 750,
    caliber: 0.075,
    penetrationMm: 270,
    maxHp: 80,
    gunDamage: 60,
    frontDamageReduction: 0,
    bossDamageCoef: 1.45,
    accelBoost: 1.45,
    pivotBoost: 1.65,
    armor: {
      hullFront: 35,
      hullSide: 18,
      hullRear: 15,
      deck: 8,
      turretFront: 20,
      turretSide: 14,
      turretRear: 8,
      turretTop: 6,
    },
    damage: {
      front: 60,
      sideRear: 60,
      fuel: 999,
    },
    mg: {
      name: '7.92-мм пулемёт MG 34',
      damage: 0.45,
      fireRate: 14,
      magSize: 150,
      totalAmmo: 600,
      reloadTime: 2.8,
      muzzleVelocity: 840,
      maxRange: 400,
      spread: 0.0068,
    },
  },
  su14_2: {
    id: 'su14_2',
    name: 'СУ-14-2',
    role: 'Тяжёлая штурмовая САУ',
    country: 'СССР (ВМВ)',
    gunName: '152-мм/203-мм гаубица Бр-2 / Б-4',
    description:
      'Гигантский «бронесарай» на удлинённом шасси тяжёлого танка Т-35 в советской окраске 4БО с красной звездой. Обладает чудовищным фугасным уроном (85 ХП прямым + 45 ХП сплэш в радиусе 8 м), но очень долгой перезарядкой (12 с), слабой бронёй и низкой подвижностью.',
    category: 'artillery',
    turretless: true,
    casemateTraverseRad: 10 * DEG,
    artillerySight: true,
    artilleryHeightRange: [34, 145],
    artillerySpread: 11,
    splashDamage: 45,
    splashRadius: 8,
    paintScheme: 'ussr_4bo',
    priceSilver: 95000,
    fixedPrice: true,
    maxSpeedKmh: 28,
    maxSpeed: 28 / 3.6,
    maxReverse: 4.0,
    traverseRate: 14 * DEG,
    elevRate: 18 * DEG,
    elevMin: -2 * DEG,
    elevMax: 65 * DEG,
    reload: 12.0,
    muzzleVelocity: 360,
    maxRange: 1450,
    caliber: 0.152,
    penetrationMm: 165,
    maxHp: 90,
    gunDamage: 85,
    frontDamageReduction: 0,
    bossDamageCoef: 2.25,
    accelBoost: 0.85,
    pivotBoost: 0.78,
    armor: {
      hullFront: 55,
      hullSide: 35,
      hullRear: 25,
      deck: 16,
      turretFront: 55,
      turretSide: 35,
      turretRear: 25,
      turretTop: 16,
    },
    damage: {
      front: 85,
      sideRear: 85,
      fuel: 999,
    },
    mg: {
      name: '7.62-мм курсовой пулемёт ДТ',
      damage: 0.42,
      fireRate: 10,
      magSize: 120,
      totalAmmo: 480,
      reloadTime: 3.1,
      muzzleVelocity: 820,
      maxRange: 380,
      spread: 0.0078,
    },
  },
  m109a6_paladin: {
    id: 'm109a6_paladin',
    name: 'M109A6 «Paladin»',
    role: 'Мобильная гаубичная САУ',
    country: 'США',
    gunName: '155-мм гаубица M284',
    description:
      'Классическая американская САУ с алюминиевым корпусом, башней 360° в пустынной окраске CARC Tan и белой звездой. Пассивно ускоряется на 3 с после каждого выстрела («Выстрелил и уехал»), а по [E] выпускает высокоточный GPS-снаряд Excalibur на 135 ХП.',
    category: 'artillery',
    artillerySight: true,
    artilleryHeightRange: [34, 145],
    artillerySpread: 8.5,
    splashDamage: 35,
    splashRadius: 5,
    shootAndScoot: {
      duration: 3.0,
      speedMult: 1.2,
      turnMult: 1.2,
    },
    paintScheme: 'usa_carc_tan',
    priceSilver: 145000,
    fixedPrice: true,
    maxSpeedKmh: 56,
    maxSpeed: 56 / 3.6,
    maxReverse: 7.5,
    traverseRate: 26 * DEG,
    elevRate: 22 * DEG,
    elevMin: -3 * DEG,
    elevMax: 72 * DEG,
    reload: 5.5,
    muzzleVelocity: 430,
    maxRange: 1500,
    caliber: 0.155,
    penetrationMm: 195,
    maxHp: 115,
    gunDamage: 75,
    frontDamageReduction: 0,
    bossDamageCoef: 2.0,
    accelBoost: 1.2,
    pivotBoost: 1.12,
    ability: {
      type: 'paladin_excalibur',
      cooldown: 20,
      damage: 135,
      splashDamage: 50,
      splashRadius: 5,
      pinpoint: true,
    },
    armor: {
      hullFront: 45,
      hullSide: 32,
      hullRear: 25,
      deck: 16,
      turretFront: 50,
      turretSide: 34,
      turretRear: 26,
      turretTop: 16,
    },
    damage: {
      front: 75,
      sideRear: 75,
      fuel: 999,
    },
    mg: {
      name: '12.7-мм пулемёт Browning M2HB',
      damage: 0.85,
      fireRate: 11,
      magSize: 150,
      totalAmmo: 600,
      reloadTime: 2.8,
      muzzleVelocity: 890,
      maxRange: 480,
      spread: 0.0055,
    },
  },
  gct_auf1: {
    id: 'gct_auf1',
    name: 'GCT AUF1 (AMX-30 AuF1)',
    role: 'Скорострельная гаубичная САУ',
    country: 'Франция (НАТО)',
    gunName: '155-мм гаубица CN 155 F1',
    description:
      'Французская самоходная гаубица на шасси AMX-30 с огромной вращающейся на 360° башней-автоматом заряжания в 3-цветном камуфляже НАТО. Высокий темп навесного огня (5.7 с) и 85 ХП + 35 сплэша без сложных спецспособностей.',
    category: 'artillery',
    artillerySight: true,
    artilleryHeightRange: [34, 145],
    artillerySpread: 8.2,
    splashDamage: 35,
    splashRadius: 5,
    paintScheme: 'france_nato',
    priceSilver: 195000,
    fixedPrice: true,
    maxSpeedKmh: 58,
    maxSpeed: 58 / 3.6,
    maxReverse: 8.0,
    traverseRate: 28 * DEG,
    elevRate: 22 * DEG,
    elevMin: -4 * DEG,
    elevMax: 66 * DEG,
    reload: 5.7,
    muzzleVelocity: 450,
    maxRange: 1500,
    caliber: 0.155,
    penetrationMm: 205,
    maxHp: 130,
    gunDamage: 85,
    frontDamageReduction: 0,
    bossDamageCoef: 2.15,
    accelBoost: 1.22,
    pivotBoost: 1.15,
    armor: {
      hullFront: 75,
      hullSide: 40,
      hullRear: 30,
      deck: 18,
      turretFront: 65,
      turretSide: 38,
      turretRear: 28,
      turretTop: 18,
    },
    damage: {
      front: 85,
      sideRear: 85,
      fuel: 999,
    },
    mg: {
      name: '12.7-мм зенитный пулемёт M2HB',
      damage: 0.88,
      fireRate: 11,
      magSize: 160,
      totalAmmo: 640,
      reloadTime: 2.7,
      muzzleVelocity: 900,
      maxRange: 500,
      spread: 0.0052,
    },
  },
  koalitsiya_sv: {
    id: 'koalitsiya_sv',
    name: '2С35 «Коалиция-СВ»',
    role: 'Новейшая автоматизированная САУ',
    country: 'Россия',
    gunName: '152-мм пушка-гаубица 2А88',
    description:
      'Современная российская САУ в тёмно-зелёном камуфляже на базе Т-90 с необитаемой башней (-20% урона в башню), ДЗ и сверхдлинной 152-мм 2А88. По [E] даёт режим «Шквал огня» — 3 выстрела с интервалом 0.8 с в одну зону.',
    category: 'artillery',
    artillerySight: true,
    artilleryHeightRange: [34, 150],
    artillerySpread: 7.8,
    splashDamage: 40,
    splashRadius: 5.5,
    turretDamageMult: 0.8,
    paintScheme: 'russia_modern',
    priceSilver: 265000,
    fixedPrice: true,
    maxSpeedKmh: 62,
    maxSpeed: 62 / 3.6,
    maxReverse: 8.5,
    traverseRate: 30 * DEG,
    elevRate: 24 * DEG,
    elevMin: -3 * DEG,
    elevMax: 70 * DEG,
    reload: 4.8,
    muzzleVelocity: 480,
    maxRange: 1600,
    caliber: 0.152,
    penetrationMm: 225,
    maxHp: 145,
    gunDamage: 90,
    frontDamageReduction: 5,
    bossDamageCoef: 2.3,
    accelBoost: 1.25,
    pivotBoost: 1.18,
    ability: {
      type: 'coalition_barrage',
      cooldown: 20,
      burstCount: 3,
      burstInterval: 0.8,
      damage: 50,
      splashDamage: 30,
      splashRadius: 5,
    },
    armor: {
      hullFront: 110,
      hullSide: 55,
      hullRear: 32,
      deck: 20,
      turretFront: 80,
      turretSide: 42,
      turretRear: 30,
      turretTop: 20,
    },
    damage: {
      front: 85,
      sideRear: 90,
      fuel: 999,
    },
    mg: {
      name: '12.7-мм дистанционный модуль «Корд»',
      damage: 0.92,
      fireRate: 13,
      magSize: 180,
      totalAmmo: 720,
      reloadTime: 2.5,
      muzzleVelocity: 920,
      maxRange: 540,
      spread: 0.0046,
    },
  },
  archer: {
    id: 'archer',
    name: 'САУ «Archer» FH77BW L52',
    role: 'Сверхмобильная колёсная САУ 6×6',
    country: 'Швеция',
    gunName: '155-мм гаубица L52',
    description:
      'Скоростная шведская колёсная САУ 6×6 в осколочном камуфляже M90 с бронированной кабиной и задним необитаемым орудийным модулем (-10% урона по модулю). По [E] выполняет залп MRSI: 4 снаряда с разной дугой ложатся в цель почти одновременно.',
    category: 'artillery',
    wheeled6x6: true,
    artillerySight: true,
    artilleryHeightRange: [34, 155],
    artillerySpread: 7.4,
    splashDamage: 50,
    splashRadius: 5,
    turretDamageMult: 0.9,
    paintScheme: 'sweden_m90',
    priceSilver: 320000,
    fixedPrice: true,
    maxSpeedKmh: 76,
    maxSpeed: 76 / 3.6,
    maxReverse: 10.5,
    traverseRate: 34 * DEG,
    elevRate: 25 * DEG,
    elevMin: 0 * DEG,
    elevMax: 70 * DEG,
    reload: 5.9,
    muzzleVelocity: 500,
    maxRange: 1650,
    caliber: 0.155,
    penetrationMm: 235,
    maxHp: 125,
    gunDamage: 100,
    frontDamageReduction: 0,
    bossDamageCoef: 2.45,
    accelBoost: 1.45,
    pivotBoost: 1.28,
    ability: {
      type: 'archer_mrsi',
      cooldown: 22,
      burstCount: 4,
      burstInterval: 0.5,
      damage: 80,
      splashDamage: 40,
      splashRadius: 10,
    },
    armor: {
      hullFront: 48,
      hullSide: 30,
      hullRear: 22,
      deck: 16,
      turretFront: 52,
      turretSide: 32,
      turretRear: 24,
      turretTop: 16,
    },
    damage: {
      front: 100,
      sideRear: 100,
      fuel: 999,
    },
    mg: {
      name: '12.7-мм дистанционный модуль Protector',
      damage: 0.95,
      fireRate: 13,
      magSize: 200,
      totalAmmo: 800,
      reloadTime: 2.4,
      muzzleVelocity: 930,
      maxRange: 550,
      spread: 0.0044,
    },
  },
  katyusha: {
    id: 'katyusha',
    name: 'БМ-13 «Катюша»',
    role: 'Реактивная система залпового огня',
    country: 'СССР',
    gunName: '10×132-мм реактивные снаряды М-13',
    description:
      'Легендарная советская РСЗО на трёхосном шасси ЗИС-6 (4БО). 75 HP, 65 км/ч, без пулемёта. Залп из 10 ракет М-13 (перелёт 2.5 с, перезарядка 25 с): до 30 м — ваншот, 30–40 м — -50 HP, 40–50 м — -35 HP. Запрет стрельбы в упор. [E] — форсаж (+20% на 5 с, КД 18 с), [F] — разведка 60–10000 м и автонаведение (1–2 с, КД 25 с).',
    category: 'artillery',
    wheeled6x6: true,
    noMg: true,
    artillerySight: true,
    artilleryHeightRange: [34, 155],
    artillerySpread: 8.5,
    splashDamage: 50,
    splashRadius: 50,
    salvoCount: 10,
    salvoInterval: 0.11,
    salvoFlightTime: 2.5,
    minFireRange: 60,
    paintScheme: 'ussr_4bo',
    priceSilver: 215000,
    fixedPrice: true,
    maxSpeedKmh: 65,
    maxSpeed: 65 / 3.6,
    maxReverse: 8.5,
    traverseRate: 32 * DEG,
    elevRate: 24 * DEG,
    elevMin: 0 * DEG,
    elevMax: 65 * DEG,
    reload: 25,
    muzzleVelocity: 420,
    maxRange: 1850,
    caliber: 0.132,
    penetrationMm: 180,
    maxHp: 75,
    gunDamage: 120,
    frontDamageReduction: 0,
    bossDamageCoef: 2.5,
    accelBoost: 1.35,
    pivotBoost: 1.15,
    ability: {
      type: 'katyusha_overdrive',
      key: 'E',
      cooldown: 18,
      duration: 5,
      speedMult: 1.2,
      accelMult: 1.35,
    },
    secondaryAbility: {
      type: 'katyusha_recon',
      key: 'F',
      cooldown: 25,
      duration: 8,
      reconMinRange: 60,
      reconMaxRange: 10000,
    },
    armor: {
      hullFront: 14,
      hullSide: 10,
      hullRear: 8,
      deck: 8,
      turretFront: 12,
      turretSide: 10,
      turretRear: 10,
      turretTop: 8,
    },
    damage: {
      front: 75,
      sideRear: 75,
      fuel: 999,
    },
    mg: {
      name: 'Отсутствует',
      damage: 0,
      fireRate: 1,
      magSize: 0,
      totalAmmo: 0,
      reloadTime: 1,
      muzzleVelocity: 0,
      maxRange: 0,
      spread: 0,
    },
  },
};

export const BOSS_TANK_ID = 'maus';
export const BOSS_BASE_DAMAGE = 50;

/** Босс режима «Джагернаут». Не входит в каталог ангара и не продаётся. */
export const MAUS_SPEC: TankSpec = {
  id: BOSS_TANK_ID,
  name: 'Маус',
  role: 'Сверхтяжёлый танк (босс)',
  country: 'Германия',
  gunName: '128-мм пушка KwK 44 + Огнемёт',
  description: 'ИИ-босс режима «Джагернаут». Сверхтяжёлый танк в тёмно-серой броне Dunkelgrau с 128-мм орудием и огнемётом на 20 м.',
  priceSilver: 0,
  maxSpeedKmh: 20.9,
  maxSpeed: (22 * 0.95) / 3.6,
  maxReverse: 2.5 * 0.95,
  traverseRate: 16 * 0.95 * DEG,
  elevRate: 12 * DEG,
  elevMin: -6 * DEG,
  elevMax: 18 * DEG,
  reload: 8.5,
  muzzleVelocity: 520,
  maxRange: 600,
  caliber: 0.128,
  penetrationMm: 9999,
  maxHp: 4000,
  gunDamage: 999999,
  frontDamageReduction: 0,
  bossDamageCoef: 0,
  armor: {
    hullFront: 350,
    hullSide: 190,
    hullRear: 160,
    deck: 60,
    turretFront: 240,
    turretSide: 200,
    turretRear: 200,
    turretTop: 60,
  },
  damage: { front: 50, sideRear: 50, fuel: 50 },
  mg: {
    name: '7.92-мм спаренный MG 34',
    damage: 0.55,
    fireRate: 10,
    magSize: 150,
    totalAmmo: 600,
    reloadTime: 3.5,
    muzzleVelocity: 820,
    maxRange: 380,
    spread: 0.008,
  },
};

export const MIN_PAID_TANK_PRICE = 1500;
export const MAX_TANK_PRICE = 120000;
export const PRICE_CURVE_EXPONENT = 1.6;

export interface TankPowerBreakdown {
  survivability: number;
  firepower: number;
  mobility: number;
  abilities: number;
  total: number;
}

export function getTankPowerBreakdown(spec: TankSpec): TankPowerBreakdown {
  // 1. Survivability: hull HP, frontal damage mitigation, composite armor & Trophy APS
  const avgFrontIn = spec.frontDamageRange
    ? (spec.frontDamageRange[0] + spec.frontDamageRange[1]) * 0.5
    : Math.max(15, 60 - spec.frontDamageReduction);
  const frontMitigationRatio = 65 / Math.max(12, avgFrontIn);
  const armorRaw =
    spec.armor.hullFront * 0.45 +
    spec.armor.turretFront * 0.45 +
    (spec.armor.hullSide + spec.armor.turretSide) * 0.1;
  const apsBonus = spec.aps ? 135 : 0;
  const unmannedTurretBonus = spec.turretDamageMult && spec.turretDamageMult < 1 ? 80 : 0;
  const survivability =
    spec.maxHp * (0.8 + frontMitigationRatio * 0.42) + armorRaw * 0.35 + apsBonus + unmannedTurretBonus;

  // 2. Firepower: main gun DPM, alpha damage, penetration, shell velocity, range & MG DPS
  const dpm = spec.gunDamage / Math.max(0.1, spec.reload);
  const mgDps = spec.mg.damage * spec.mg.fireRate;
  const firepower =
    dpm * 9.5 +
    spec.gunDamage * 1.4 +
    spec.penetrationMm * 0.35 +
    spec.muzzleVelocity * 0.14 +
    Math.min(spec.maxRange, 1500) * 0.08 +
    mgDps * 3.2;

  // 3. Mobility & handling: speed, reverse, traverse, boosts, stabilizer & adaptive suspension
  const mobility =
    spec.maxSpeedKmh * 1.65 +
    spec.maxReverse * 3.5 +
    (spec.traverseRate / DEG) * 1.2 +
    (spec.accelBoost ? (spec.accelBoost - 1) * 85 : 0) +
    (spec.pivotBoost ? (spec.pivotBoost - 1) * 45 : 0) +
    (spec.stabilized ? 55 : 0) +
    (spec.adaptiveSuspension ? 45 : 0);

  // 4. Active special abilities ([E] & [G])
  const abilityContribution = (type?: string): number => {
    switch (type) {
      case 'dm63_apfsds':
        return 210;
      case 'kstam_missile':
        return 205;
      case 'trophy_reflect':
        return 240;
      case 'amp_homing':
        return 215;
      case 'afghanit_shield':
        return 190;
      case 'galix_overdrive':
        return 165;
      case 'katyusha_overdrive':
        return 145;
      case 'katyusha_recon':
        return 205;
      case 'ap_barrage':
        return 135;
      case 'ambush_ap':
        return 120;
      case 'coalition_barrage':
        return 195;
      case 'archer_mrsi':
        return 225;
      case 'paladin_excalibur':
        return 175;
      case 'thermal_sight':
        return 90;
      default:
        return 0;
    }
  };
  const splashBonus = (spec.splashDamage ?? 0) * 1.4 + (spec.splashRadius ?? 0) * 6;
  const abilities =
    abilityContribution(spec.ability?.type) +
    abilityContribution(spec.secondaryAbility?.type) +
    (spec.ambushStealth ? 70 : 0) +
    (spec.shootAndScoot ? 55 : 0) +
    splashBonus;

  const total = Math.round(survivability + firepower + mobility + abilities);
  return {
    survivability: Math.round(survivability),
    firepower: Math.round(firepower),
    mobility: Math.round(mobility),
    abilities: Math.round(abilities),
    total,
  };
}

export function getTankPowerRating(spec: TankSpec): number {
  return getTankPowerBreakdown(spec).total;
}

export function computeBalancedPrice(
  powerRating: number,
  minPaidPower: number,
  maxPaidPower: number,
): number {
  if (powerRating <= minPaidPower) return MIN_PAID_TANK_PRICE;
  if (powerRating >= maxPaidPower) return MAX_TANK_PRICE;
  const span = Math.max(1, maxPaidPower - minPaidPower);
  const norm = Math.max(0, Math.min(1, (powerRating - minPaidPower) / span));
  const raw =
    MIN_PAID_TANK_PRICE +
    (MAX_TANK_PRICE - MIN_PAID_TANK_PRICE) * Math.pow(norm, PRICE_CURVE_EXPONENT);
  return Math.round(raw / 100) * 100;
}

function applyBalancedCatalogPrices(catalog: Record<string, TankSpec>): void {
  const paid = Object.values(catalog)
    .filter((spec) => spec.id !== DEFAULT_TANK_ID && !spec.fixedPrice)
    .sort((a, b) => getTankPowerRating(a) - getTankPowerRating(b));

  if (catalog[DEFAULT_TANK_ID]) {
    catalog[DEFAULT_TANK_ID].priceSilver = 0;
  }
  if (paid.length === 0) return;

  const minPaidPower = getTankPowerRating(paid[0]);
  const maxPaidPower = getTankPowerRating(paid[paid.length - 1]);
  let prevPrice = 0;

  for (let i = 0; i < paid.length; i++) {
    const spec = paid[i];
    let price =
      i === 0
        ? MIN_PAID_TANK_PRICE
        : i === paid.length - 1
          ? MAX_TANK_PRICE
          : computeBalancedPrice(getTankPowerRating(spec), minPaidPower, maxPaidPower);
    if (price <= prevPrice) {
      price = prevPrice + 100;
    }
    spec.priceSilver = price;
    prevPrice = price;
  }
}

applyBalancedCatalogPrices(TANK_CATALOG);

export function getVehicleCategory(spec?: TankSpec | null): VehicleCategory {
  return spec?.category === 'artillery' ? 'artillery' : 'tank';
}

export function getAllTanks(): TankSpec[] {
  return Object.values(TANK_CATALOG).sort(
    (a, b) => a.priceSilver - b.priceSilver || getTankPowerRating(a) - getTankPowerRating(b),
  );
}

export function getVehiclesByCategory(category: VehicleCategory): TankSpec[] {
  return getAllTanks().filter((spec) => getVehicleCategory(spec) === category);
}

export function getTankSpec(id?: string | null): TankSpec {
  if (id === BOSS_TANK_ID) return MAUS_SPEC;
  if (id && TANK_CATALOG[id]) return TANK_CATALOG[id];
  return TANK_CATALOG[DEFAULT_TANK_ID];
}

let memorySelectedTankId = DEFAULT_TANK_ID;
let selectedTankPersistenceEnabled = true;

export function setSelectedTankPersistence(enabled: boolean): void {
  selectedTankPersistenceEnabled = enabled;
}

export function getSelectedTankId(): string {
  if (selectedTankPersistenceEnabled) {
    try {
      if (typeof localStorage !== 'undefined') {
        const saved = localStorage.getItem(TANK_STORAGE_KEY);
        if (saved && TANK_CATALOG[saved]) {
          memorySelectedTankId = saved;
          return saved;
        }
      }
    } catch {
      // ignore storage failures
    }
  }
  return memorySelectedTankId;
}

export function setSelectedTankId(id: string): string {
  const validId = TANK_CATALOG[id] ? id : DEFAULT_TANK_ID;
  memorySelectedTankId = validId;
  if (selectedTankPersistenceEnabled) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(TANK_STORAGE_KEY, validId);
      }
    } catch {
      // ignore storage failures
    }
  }
  return validId;
}

export function hydrateSelectedTankFromAccount(id?: string | null): string {
  return setSelectedTankId(id || DEFAULT_TANK_ID);
}

export function clearPrivateSelectedTank(): void {
  memorySelectedTankId = DEFAULT_TANK_ID;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(TANK_STORAGE_KEY);
    }
  } catch {
    // ignore storage failures
  }
}

