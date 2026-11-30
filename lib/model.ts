// Token Radar, model "radar-2": a comps-calibrated valuation for pre-token protocols.
//
// The house starter model priced every protocol at one flat multiple of TVL. This model instead
// learns what a dollar of TVL is worth from the snapshot itself: the protocols that already have a
// token are the comparable set ("comps"), and each category's TVL -> market-cap multiple is the
// median mcap/TVL of its own comps, shrunk toward its family median and then the global median when
// the comp count is thin (an empirical-Bayes shrinkage: a category with 3 comps is believed less
// than one with 15). A pre-token protocol's implied value is then
//
//   implied = tvl_usd x category_multiple x momentum_factor x age_factor
//
//   momentum_factor = 1 + 0.30 x clamp(change_7d, -60, +150) / 100
//     A week of TVL growth is the only demand signal the snapshot carries. It is clamped hard: the
//     raw file holds a +4,448% print that no one should price, and the weight is kept at 0.30 so a
//     single hot week can move a valuation by at most +45% / -18%.
//   age_factor = 1 + 0.30 x min(age_days, 1460) / 1460
//     Age is days from listed_at to the snapshot's as_of: how long the protocol has run, in public,
//     with no token. A four-year track record earns a +30% premium over a launch-week protocol: it
//     has survived cycles a younger protocol has not. An unknown listing date is scored at the
//     median age of the ranked set, computed from the snapshot at run time, never a constant.
//
// The multiples are calibrated at run time from whatever snapshot is mounted: no protocol name,
// category figure or ranking is written into this file. The same function scores every row, and the
// dashboard re-derives every row from the calibration table data.js carries, so page and board
// cannot drift apart.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's fixed knobs. The multiples are NOT here: they are calibrated per snapshot. */
export interface ModelConstants {
  /** Comp ratios are winsorized into this band before any median is taken. */
  ratio_floor: number;
  ratio_cap: number;
  /** Shrinkage strengths: pseudo-counts pulling a median toward its parent median. */
  shrink_family: number;
  shrink_category: number;
  /** The calibrated multiple is clamped into this band before it prices anything. */
  multiple_floor: number;
  multiple_cap: number;
  /** Momentum: change_7d is clamped to [floor, cap] per cent, then weighted. */
  momentum_floor_pct: number;
  momentum_cap_pct: number;
  momentum_weight: number;
  /** Age: premium is earned linearly up to age_cap_days, then flat. */
  age_cap_days: number;
  age_premium: number;
}

export const MODEL: ModelConstants = {
  ratio_floor: 0.01,
  ratio_cap: 10,
  shrink_family: 6,
  shrink_category: 4,
  multiple_floor: 0.02,
  multiple_cap: 4,
  momentum_floor_pct: -60,
  momentum_cap_pct: 150,
  momentum_weight: 0.3,
  age_cap_days: 1460,
  age_premium: 0.3,
};

/** The model's version label: the dashboard names it and the board carries it. */
export const MODEL_VERSION = 'radar-2';

/** How many live-token protocols the dashboard's calibration view carries, by market cap. */
export const LIVE_ROWS = 32;

/** One category's calibrated multiple and where its weight came from. */
export interface CategoryMultiple {
  category: string;
  multiple: number;
  comps: number;
  family: string;
  family_comps: number;
  source: 'category' | 'family' | 'global';
}

/** The whole calibration: the global median and every category's multiple. */
export interface Calibration {
  global_multiple: number;
  global_comps: number;
  categories: Map<string, CategoryMultiple>;
  fallback: CategoryMultiple;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  model: {
    multiple: number;
    multiple_source: 'category' | 'family' | 'global';
    comps: number;
    momentum_factor: number;
    age_factor: number;
  };
  farm_steps: string[];
}

/** The dashboard's view of one ranked row: the board row, farm plan included. */
export interface RadarRow extends BoardRow {}

/** A live-token protocol: one of the comps, shown with the market's own figures. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  ratio: number | null;
}

/** Everything the dashboard needs: the board, the calibration table, and the live comps. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  constants: ModelConstants;
  global_multiple: number;
  global_comps: number;
  unknown_age_days: number;
  multiples: CategoryMultiple[];
  watchlist_size: number;
  board_size: number;
  excluded_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The median of a non-empty list. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A whole day count from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/**
 * Categories whose no-token entries in this dataset are not protocols awaiting a launch but another
 * asset in transit: wrapped, staked and bridged products and the chains' own canonical bridges.
 * WBTC is Bitcoin on Ethereum and Binance staked ETH is ETH in an exchange's staking product;
 * neither will ever "launch" a token of its own, so pricing them as pre-token protocols would put
 * wrapped assets at the top of the board and bury the actual radar targets. This is the snapshot
 * README's own reasoning, applied to the whole board rather than only to the watchlist.
 */
const PRODUCT_CATEGORIES = new Set(['CEX', 'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);

/**
 * Whether a protocol is one the board may rank: pre-token, not an exchange or wrapped/staked/bridged
 * product, and not a versioned pool of another protocol. Everything else pre-token is ranked.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !PRODUCT_CATEGORIES.has(p.category ?? '') && !VERSIONED.test(p.name);
}

/**
 * Category families: categories whose tokens the market prices alike. A category not named here is
 * its own family of one; a missing category belongs to no family and falls back to the global median.
 */
const FAMILIES: Record<string, string> = {
  'Liquid Staking': 'staking',
  'Liquid Restaking': 'staking',
  Restaking: 'staking',
  'Staking Pool': 'staking',
  'Restaked BTC': 'staking',
  'Anchor BTC': 'staking',
  'Decentralized BTC': 'staking',
  Bridge: 'bridge',
  'Canonical Bridge': 'bridge',
  'Cross Chain Bridge': 'bridge',
  Lending: 'credit',
  CDP: 'credit',
  'CDP Manager': 'credit',
  'Uncollateralized Lending': 'credit',
  'Collateral Markets': 'credit',
  Yield: 'yield',
  'Yield Aggregator': 'yield',
  Farm: 'yield',
  'Leveraged Farming': 'yield',
  'Liquidity Manager': 'yield',
  Derivatives: 'derivatives',
  'Interest Rate Derivatives': 'derivatives',
  'Risk Curators': 'allocator',
  'Onchain Capital Allocator': 'allocator',
  'Dual-Token Stablecoin': 'stablecoin',
  'Stablecoin Wrapper': 'stablecoin',
  Dexs: 'dex',
  RWA: 'rwa',
  'Basis Trading': 'basis',
};

export function familyOf(category: string | null): string {
  if (category === null) return 'global';
  return FAMILIES[category] ?? category;
}

/**
 * Calibrate the multiples from the snapshot's tokenized protocols. Three medians per category: its
 * own comps', its family's, and the global one; each level is shrunk toward the level above by a
 * pseudo-count, so thin evidence moves the price less. Ratios are winsorized first: one 69x print
 * in a category of four should not price anyone.
 */
export function calibrate(snapshot: Snapshot, model: ModelConstants = MODEL): Calibration {
  const ratiosByCategory = new Map<string, number[]>();
  const ratiosByFamily = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (isPreToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = clamp(p.mcap_usd / p.tvl_usd, model.ratio_floor, model.ratio_cap);
    all.push(ratio);
    if (p.category !== null) {
      const byCat = ratiosByCategory.get(p.category) ?? [];
      byCat.push(ratio);
      ratiosByCategory.set(p.category, byCat);
      const fam = familyOf(p.category);
      const byFam = ratiosByFamily.get(fam) ?? [];
      byFam.push(ratio);
      ratiosByFamily.set(fam, byFam);
    }
  }
  const globalMultiple = all.length > 0 ? median(all) : 0.2;
  const familyMultiple = (fam: string): { multiple: number; comps: number } => {
    const rs = ratiosByFamily.get(fam) ?? [];
    if (rs.length === 0) return { multiple: globalMultiple, comps: 0 };
    const shrunk = (rs.length * median(rs) + model.shrink_family * globalMultiple) / (rs.length + model.shrink_family);
    return { multiple: shrunk, comps: rs.length };
  };
  const categories = new Map<string, CategoryMultiple>();
  const names = new Set<string>();
  for (const p of snapshot.protocols) if (p.category !== null) names.add(p.category);
  for (const category of names) {
    const fam = familyOf(category);
    const famInfo = familyMultiple(fam);
    const rs = ratiosByCategory.get(category) ?? [];
    let multiple: number;
    let source: 'category' | 'family' | 'global';
    if (rs.length > 0) {
      multiple = (rs.length * median(rs) + model.shrink_category * famInfo.multiple) / (rs.length + model.shrink_category);
      source = rs.length >= 5 ? 'category' : 'family';
    } else {
      multiple = famInfo.multiple;
      source = famInfo.comps > 0 ? 'family' : 'global';
    }
    categories.set(category, {
      category,
      multiple: round4(clamp(multiple, model.multiple_floor, model.multiple_cap)),
      comps: rs.length,
      family: fam,
      family_comps: famInfo.comps,
      source,
    });
  }
  const fallback: CategoryMultiple = {
    category: '(none recorded)',
    multiple: round4(clamp(globalMultiple, model.multiple_floor, model.multiple_cap)),
    comps: 0,
    family: 'global',
    family_comps: all.length,
    source: 'global',
  };
  return { global_multiple: round4(globalMultiple), global_comps: all.length, categories, fallback };
}

/** The multiple one protocol is priced at, and the evidence behind it. */
export function multipleFor(cal: Calibration, category: string | null): CategoryMultiple {
  if (category === null) return cal.fallback;
  return cal.categories.get(category) ?? cal.fallback;
}

/** The momentum factor: one week of TVL change, clamped and weighted. */
export function momentumFactor(change7d: number | null, model: ModelConstants = MODEL): number {
  const g = clamp(finite(change7d ?? 0, 0), model.momentum_floor_pct, model.momentum_cap_pct);
  return 1 + model.momentum_weight * (g / 100);
}

/** The age factor: a survival premium earned linearly up to the cap. */
export function ageFactor(age: number | null, unknownAgeDays: number, model: ModelConstants = MODEL): number {
  const days = age ?? unknownAgeDays;
  return 1 + model.age_premium * (Math.min(Math.max(days, 0), model.age_cap_days) / model.age_cap_days);
}

/** One protocol's implied value and the factors that produced it. */
export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  cal: Calibration,
  unknownAgeDays: number,
  model: ModelConstants = MODEL,
): { implied: number; mult: CategoryMultiple; momentum: number; ageF: number; age: number | null } {
  const mult = multipleFor(cal, p.category);
  const momentum = momentumFactor(p.change_7d, model);
  const age = ageDays(asOf, p.listed_at);
  const ageF = ageFactor(age, unknownAgeDays, model);
  const implied = Math.round(clamp(p.tvl_usd * mult.multiple * momentum * ageF, 1, 100_000_000_000_000));
  return { implied, mult, momentum, ageF, age };
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** How much capital one farm position needs, from the protocol's own TVL: bigger protocols, bigger ticket. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 500;
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 100_000_000) return 150;
  if (p.tvl_usd >= 25_000_000) return 100;
  return 60;
}

/** A chain's gas tier: what one transaction roughly costs there, which prices every weekly action. */
function gasTier(chain: string): { label: string; tx: string; weekly: string } {
  if (chain === 'Ethereum') return { label: 'Ethereum mainnet', tx: '$8-20 of gas', weekly: 'about $10 of gas a week' };
  if (['Solana', 'Base', 'Arbitrum', 'Optimism', 'Polygon', 'BSC', 'Avalanche', 'zkSync Era', 'Linea', 'Scroll', 'Mantle', 'Sui', 'Aptos', 'Tron', 'Near', 'Fantom', 'Gnosis', 'Celo'].includes(chain)) {
    return { label: chain, tx: 'under $1 of gas', weekly: 'under $1 of gas a week' };
  }
  return { label: chain, tx: 'about $2 of gas', weekly: 'about $2 of gas a week' };
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  if (age < 730) return 35;
  return 30;
}

/** The category's two working actions: the position to open, and the second leg that makes it count. */
function actionsFor(p: SnapshotProtocol, capital: number, chain: string): { first: string; second: string } {
  const c = p.category ?? '';
  const name = p.name;
  switch (c) {
    case 'Dexs':
      return {
        first: `Swap $${Math.round(capital / 2)} of USDC for ETH on ${name}, then add $${capital} of paired liquidity to its busiest pool on ${chain}.`,
        second: `Stake the LP position in ${name}'s farm or gauge for a full week so the liquidity is counted as held, not flashed in and out.`,
      };
    case 'Lending':
      return {
        first: `Supply $${capital} of USDC to ${name} on ${chain} in its main market and leave the supply unborrowed for the first week.`,
        second: `Borrow no more than $${Math.round(capital * 0.4)} of USDC against the supply and re-supply it once, a single conservative loop, then repay it before the hold ends.`,
      };
    case 'CDP':
    case 'CDP Manager':
      return {
        first: `Deposit $${capital} of ETH as collateral in ${name} on ${chain} and mint its stablecoin at under half the maximum the vault allows.`,
        second: `Supply the minted stablecoin to ${name}'s stability pool or savings rate and keep both legs open for the whole hold.`,
      };
    case 'Bridge':
    case 'Canonical Bridge':
    case 'Cross Chain Bridge':
      return {
        first: `Bridge $${capital} of USDC from Ethereum to ${chain} through ${name} and use the bridged funds in one app on the far side the same day.`,
        second: `Bridge $${Math.round(capital / 2)} back across ${name} on a different day, so the wallet shows round trips in both directions, not one deposit.`,
      };
    case 'Derivatives':
    case 'Interest Rate Derivatives':
      return {
        first: `Deposit $${capital} of USDC as margin on ${name} and open a small long and a small short of equal size, a hedged pair that carries no directional bet.`,
        second: `Trade the hedged pair up to about $1,000 of total weekly volume on ${name}, rolling it once a week rather than churning it daily.`,
      };
    case 'Liquid Staking':
    case 'Liquid Restaking':
    case 'Restaking':
    case 'Staking Pool':
    case 'Restaked BTC':
    case 'Anchor BTC':
    case 'Decentralized BTC':
      return {
        first: `Stake $${capital} of the chain's native asset through ${name} on ${chain} and keep the liquid receipt token in the same wallet.`,
        second: `Use the receipt token once, as collateral or in a pool ${name} links to, so the wallet shows the receipt working, not just sitting.`,
      };
    case 'Yield':
    case 'Yield Aggregator':
    case 'Farm':
    case 'Leveraged Farming':
    case 'Liquidity Manager':
      return {
        first: `Deposit $${capital} of USDC into ${name}'s flagship vault on ${chain} and keep the vault shares untouched for two weeks.`,
        second: `Move a quarter of the position into a second ${name} vault after the first two weeks, so the wallet holds two vaults, not one.`,
      };
    case 'RWA':
      return {
        first: `Subscribe $${capital} to ${name}'s yield asset on ${chain}; if it asks for identity checks, complete them, they are part of qualifying.`,
        second: `Hold the asset through one full distribution or interest period and claim the payout from ${name}'s own page when it lands.`,
      };
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return {
        first: `Deposit $${capital} of USDC into one curated vault on ${name} on ${chain}, picking the vault with the longest track record, not the highest rate.`,
        second: `Split a further $${Math.round(capital / 2)} across a second curator's vault on ${name} after two weeks, so two curators see the wallet.`,
      };
    case 'Basis Trading':
      return {
        first: `Deposit $${capital} of USDC into ${name}'s basis vault on ${chain} and leave it through a full funding cycle.`,
        second: `Add $${Math.round(capital / 2)} more after the first cycle settles, rather than entering the whole amount on one day.`,
      };
    case 'Prediction Market':
      return {
        first: `Fund $${capital} on ${name} and take small positions in two or three markets you can actually follow to settlement.`,
        second: `Settle or close every position before it expires and place fresh ones weekly, so the record shows finished markets, not abandoned ones.`,
      };
    case 'Insurance':
      return {
        first: `Deposit $${capital} of USDC into ${name}'s underwriting pool on ${chain}, or buy $${Math.round(capital / 2)} of cover if it sells cover instead.`,
        second: `Keep the underwriting position through one full cover period before withdrawing anything.`,
      };
    case 'Chain':
      return {
        first: `Bridge $${capital} of USDC onto ${name} and keep a small balance of its gas token in the wallet at all times.`,
        second: `Use two native apps on ${name} each week, a swap and a lend, so the wallet reads as a resident of the chain, not a passer-by.`,
      };
    default:
      return {
        first: `Deposit $${capital} of USDC into ${name}'s main product on ${chain} and keep the position open and untouched.`,
        second: `Make one further deposit of $${Math.round(capital / 2)} after two weeks, so the record shows a returning user, not a single visit.`,
      };
  }
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. Every figure comes
 * from the protocol's own record: the category picks the actions, the first chain prices the gas,
 * the TVL sizes the capital, and the age sets the hold. No name is special-cased.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const gas = gasTier(chain);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const { first, second } = actionsFor(p, capital, chain);
  return [
    {
      text: `Set up a fresh wallet for ${p.name} alone, fund it from your main wallet, and keep its seed phrase written down offline.`,
      cost: gas.tx,
      time: '10 minutes',
    },
    { text: first, cost: `$${capital} of capital plus ${gas.tx}`, time: '20 minutes to set up' },
    { text: second, cost: `$${Math.round(capital / 2)} of capital at most plus ${gas.tx}`, time: '15 minutes' },
    {
      text: `Repeat one qualifying action on ${p.name} every week, a deposit, a swap, a vote or a claim, on roughly the same day.`,
      cost: gas.weekly,
      time: '10 minutes a week',
    },
    {
      text: `Hold every position for at least ${hold} days, so the activity spans more than one of the protocol's own snapshots.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Check ${p.name}'s own points or rewards page before withdrawing, and claim only through the link that page itself publishes.`,
      cost: 'no fee to check, and never pay anyone to claim',
      time: '10 minutes',
    },
    {
      text: `Log the wallet, the dates and every transaction hash in a farm log, and unwind only after the second snapshot has passed.`,
      cost: 'nothing but the log',
      time: '10 minutes a week',
    },
  ];
}

/** The ranked board: every rankable pre-token protocol, strongest implied value first, ranks 1..n. */
export function buildBoard(snapshot: Snapshot, cal: Calibration, unknownAgeDays: number, model: ModelConstants = MODEL): BoardRow[] {
  const watch = new Set(snapshot.watchlist);
  const scored = snapshot.protocols
    .filter(isRankable)
    .map((p) => ({ p, ...impliedValue(p, snapshot.as_of, cal, unknownAgeDays, model) }));
  scored.sort(
    (a, b) =>
      b.implied - a.implied ||
      b.p.tvl_usd - a.p.tvl_usd ||
      (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.age,
    watchlist: watch.has(s.p.slug),
    implied_value_usd: s.implied,
    model: {
      multiple: s.mult.multiple,
      multiple_source: s.mult.source,
      comps: s.mult.comps,
      momentum_factor: round4(s.momentum),
      age_factor: round4(s.ageF),
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** The live-token protocols, by market cap: the comps the multiples were calibrated from. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** The age an unlisted protocol is scored at: the median known age of the ranked set. */
export function medianKnownAge(snapshot: Snapshot): number {
  const ages = snapshot.protocols
    .filter(isRankable)
    .map((p) => ageDays(snapshot.as_of, p.listed_at))
    .filter((a): a is number => a !== null)
    .sort((a, b) => a - b);
  if (ages.length === 0) return 365;
  return ages[Math.floor(ages.length / 2)]!;
}

/** Everything the dashboard renders, from the snapshot: board, calibration, comps. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const cal = calibrate(snapshot, model);
  const unknownAge = medianKnownAge(snapshot);
  const board = buildBoard(snapshot, cal, unknownAge, model);
  const live = liveRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    constants: model,
    global_multiple: cal.global_multiple,
    global_comps: cal.global_comps,
    unknown_age_days: unknownAge,
    multiples: [...cal.categories.values()].sort((a, b) => b.multiple - a.multiple),
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    excluded_size: snapshot.protocols.filter((p) => isPreToken(p) && !isRankable(p)).length,
    live_size: snapshot.protocols.filter((p) => !isPreToken(p)).length,
    rows: board,
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/**
 * Why a board is not one the gate will take, or null. Mirrors the gate's own rows: coverage of the
 * watchlist, 100..4000 unique rows drawn from the snapshot, ranks exactly 1..n, implied values
 * positive, capped, never rising as rank ascends and not all equal, and 3..12 farm steps of
 * 20..600 trimmed characters on every row.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board has ${board.length} rows, outside 100..4000`;
  const inSnapshot = new Set(snapshot.protocols.map((p) => p.slug));
  const slugs = new Set<string>();
  for (const r of board) {
    if (slugs.has(r.slug)) return `slug ${r.slug} appears twice`;
    slugs.add(r.slug);
    if (!inSnapshot.has(r.slug)) return `slug ${r.slug} is not in the snapshot`;
    if (r.name.trim().length === 0) return `${r.slug} has an empty name`;
  }
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) if (board[i]!.rank !== i + 1) return `row ${i + 1} carries rank ${board[i]!.rank}`;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  }
  if (board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'every row shares one implied value: a board that ranks nothing by value is not a ranking';
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} trimmed characters`;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
