export interface UpgradeView {
  id: 'tap' | 'energy' | 'regen' | 'passive';
  name: string;
  blurb: string;
  detail: string;
  level: number;
  maxLevel: number;
  price: number;
  maxed: boolean;
  current: string;
  next: string | null;
}

export interface LevelView {
  name: string;
  index: number;
  min: number;
  next: number | null;
  progress: number;
}

export interface UserView {
  id: number;
  name: string;
  username: string | null;
  coins: number;
  totalEarned: number;
  energy: number;
  energyExact: number;
  maxEnergy: number;
  regenPerSec: number;
  tapPower: number;
  passivePerHour: number;
  tapTokens: number;
  level: LevelView;
  streak: number;
  claimedToday: boolean;
  upcomingStreak: number;
  nextDailyReward: number;
  dailyRewards: number[];
  boostUntilMs: number;
  boostActive: boolean;
  adsToday: number;
  adsCap: number;
  adBonusCoins: number;
  referral: { count: number; earned: number; bonus: number; link: string | null; code: string };
  upgrades: UpgradeView[];
  wallet: string | null;
}

export interface AppConfig {
  disclaimer: string;
  devMode: boolean;
  tapPerSec: number;
  tapBucket: number;
  ads: {
    enabled: boolean;
    blockId: string | null;
    interstitialBlockId: string | null;
    interstitialMinutes: number;
    clientFallback: boolean;
    dailyCap: number;
  };
}

export interface SyncResponse {
  user: UserView;
  passiveGained: number;
  offlineMs: number;
  acceptedTaps: number;
  serverTime: number;
  config: AppConfig;
  upgrade?: { ok: boolean; reason?: string; price?: number };
  daily?: { ok: boolean; reason?: string; reward?: number; streak?: number };
}

export interface BoardResponse {
  top: {
    rank: number;
    id: number;
    name: string;
    username: string | null;
    totalEarned: number;
    level: string;
    levelIndex: number;
  }[];
  me: { rank: number | null; id: number; name: string; totalEarned: number; level: string } | null;
}

export type Session =
  | { kind: 'tma'; initData: string }
  | { kind: 'dev'; id: number; name: string };

export type ScreenId = 'tap' | 'shop' | 'earn' | 'friends' | 'ranks';
export type RewardType = 'energy' | 'boost' | 'coins';
