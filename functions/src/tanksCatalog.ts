export const SERVER_TANK_PRICES: Record<string, number> = {
  t55: 0,
  m60a3: 1500,
  t62m: 2300,
  t72b3: 4500,
  pt_sau: 6500,
  leopard2a4: 11500,
  ztz96a: 12300,
  m1a1: 12500,
  t90m: 16800,
  challenger2: 19000,
  t14armata: 27000,
  merkava4: 65600,
  leclerc: 69300,
  leopard2a7v: 76200,
  k2: 105900,
  m1a2sep: 120000,
  m1a2sepv3: 390000,
};

export interface ServerModeRewardCap {
  silverRewards: boolean;
  victoryReward: number;
  maxKillsPerMatch: number;
}

export const SERVER_MODE_REWARDS: Record<string, ServerModeRewardCap> = {
  tdm100: { silverRewards: true, victoryReward: 500, maxKillsPerMatch: 100 },
  rounds5v5: { silverRewards: true, victoryReward: 500, maxKillsPerMatch: 60 },
  juggernaut: { silverRewards: true, victoryReward: 1500, maxKillsPerMatch: 10 },
  dead: { silverRewards: true, victoryReward: 1500, maxKillsPerMatch: 120 },
  bombardment: { silverRewards: true, victoryReward: 1000, maxKillsPerMatch: 0 },
  training: { silverRewards: false, victoryReward: 0, maxKillsPerMatch: 200 },
};
