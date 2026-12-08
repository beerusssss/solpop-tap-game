import './styles.css';
import { createApi, ApiError, type Api } from './api';
import { showAd } from './ads';
import { createFx } from './fx';
import { bootTelegram, hapticImpact, hapticNote, telegramInitData } from './telegram';
import type { AppConfig, BoardResponse, RewardType, ScreenId, Session, SyncResponse, UserView } from './types';

const fmt = new Intl.NumberFormat('en-US');
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const splash = $('splash');
const app = $('app');
const balanceEl = $('balance');
const compactEl = $('compact-coins');
const energyLabel = $('energy-label');
const energyFill = $('energy-fill');
const stage = $('stage');
const coin = $('coin');
const comboEl = $('combo');
const tapHint = $('tap-hint');
const floats = $('floats');
const toasts = $('toasts');
const modalRoot = $('modal-root');
const fx = createFx($('fx'));

let api: Api;
let state: UserView;
let config: AppConfig;
let queue = 0;
let inflight = false;
let shownCoins = 0;
let targetCoins = 0;
let energyExact = 0;
let tokens = 60;
let tokenAt = performance.now();
let lastFrame = performance.now();
let lastEnergyShown = -1;
let combo = 0;
let comboAt = 0;
let toastAt = 0;
let watched = false;
let adBusy = false;
let welcomed = false;
const pointers = new Set<number>();

function money(n: number): string {
  return fmt.format(Math.max(0, Math.round(n)));
}
function esc(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}
function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function hue(id: number): string {
  return `linear-gradient(160deg, hsl(${(id * 47) % 360} 80% 72%), hsl(${(id * 47 + 40) % 360} 70% 48%))`;
}
function letter(name: string): string {
  const char = name.trim().charAt(0);
  return char ? char.toUpperCase() : '?';
}
function compactReward(n: number): string {
  if (n >= 1000) {
    const value = n / 1000;
    const text = Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1).replace(/\.0$/, '');
    return `${text}K`;
  }
  return String(n);
}

function toast(text: string) {
  const now = Date.now();
  if (text.startsWith('Sync') && now - toastAt < 8000) return;
  toastAt = now;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  toasts.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function showModal(kicker: string, amount: string, body: string, button: string) {
  modalRoot.hidden = false;
  modalRoot.innerHTML = `
    <div class="modal-card card" role="dialog" aria-modal="true">
      <div class="kicker">${esc(kicker)}</div>
      <div class="modal-amount">${esc(amount)}</div>
      <p>${esc(body)}</p>
      <button class="buy wide" type="button" id="modal-ok">${esc(button)}</button>
    </div>`;
  $('modal-ok').onclick = () => {
    modalRoot.hidden = true;
    modalRoot.innerHTML = '';
  };
}

function showFatal(message: string) {
  const inner = document.querySelector('.splash-inner');
  if (!inner) return;
  inner.innerHTML = `
    <div class="fatal card">
      <h2>Can't open SolPop</h2>
      <p>${esc(message)}</p>
      <button class="buy wide" type="button" id="retry">Try again</button>
    </div>`;
  $('retry').onclick = () => location.reload();
}

function session(): Session {
  const initData = telegramInitData();
  if (initData) return { kind: 'tma', initData };
  const stored = Number(localStorage.getItem('solpop-dev-id') || '10001');
  const id = Number.isSafeInteger(stored) && stored > 0 ? stored : 10001;
  const name = localStorage.getItem('solpop-dev-name') || 'Alex';
  return { kind: 'dev', id, name };
}

function paintHud() {
  $('player-name').textContent = state.name;
  $('avatar').textContent = letter(state.name);
  const pill = $('lvl-pill');
  pill.textContent = state.level.name;
  pill.dataset.tier = String(state.level.index);
  pill.style.setProperty('--tier', tierColor(state.level.index));
  $('lvl-fill').style.width = `${Math.round(state.level.progress * 100)}%`;
  $('lvl-next').textContent = state.level.next
    ? `${money(state.totalEarned)} / ${money(state.level.next)}`
    : `${state.level.name} — top of the arcade`;
  $('disclaimer').textContent = config.disclaimer;
  $('chip-tap').textContent = String(state.tapPower);
  $('chip-regen').textContent = state.regenPerSec.toFixed(1);
  $('chip-passive-val').textContent = money(state.passivePerHour);
  const passive = $('chip-passive');
  const boosted = state.boostUntilMs > Date.now();
  passive.classList.toggle('hot', boosted);
  $('chip-passive-label').textContent = boosted ? 'per hour · x2' : 'per hour';
  $('dev-chip').hidden = session().kind !== 'dev';
  stage.classList.toggle('drained', energyExact < 1);
  tapHint.textContent = energyExact < 1 ? 'Recharging…' : 'Tap the coin';
}

function tierColor(index: number): string {
  return ['#e7b089', '#d9dced', '#ffe08a', '#d7fff4', '#9aecff', '#e0b3ff', '#ff9ad2', '#fff1b8'][index] || '#e7b089';
}

function paintNumbers(dt: number) {
  const diff = targetCoins - shownCoins;
  if (Math.abs(diff) < 0.6) shownCoins = targetCoins;
  else shownCoins += diff * (1 - Math.pow(0.0015, dt));
  const text = money(shownCoins);
  if (balanceEl.textContent !== text) balanceEl.textContent = text;
  if (compactEl.textContent !== text) compactEl.textContent = text;

  const max = Math.max(1, state.maxEnergy);
  if (energyExact < max) energyExact = Math.min(max, energyExact + state.regenPerSec * dt);
  energyFill.style.transform = `scaleX(${Math.max(0, Math.min(1, energyExact / max))})`;
  const shown = Math.floor(energyExact);
  if (shown !== lastEnergyShown) {
    lastEnergyShown = shown;
    energyLabel.textContent = `${money(shown)} / ${money(state.maxEnergy)}`;
    const drained = energyExact < 1;
    stage.classList.toggle('drained', drained);
    tapHint.textContent = drained ? 'Recharging…' : combo >= 3 ? 'Keep tapping' : 'Tap the coin';
  }
  if (combo && performance.now() - comboAt > 700) {
    combo = 0;
    comboEl.hidden = true;
  }
}

function applyPayload(data: SyncResponse) {
  config = data.config;
  const pending = queue;
  state = data.user;
  targetCoins = data.user.coins + pending * data.user.tapPower;
  energyExact = Math.max(0, data.user.energyExact - pending);
  const now = performance.now();
  tokens = Math.max(0, data.user.tapTokens - pending);
  tokenAt = now;
  lastEnergyShown = -1;
  paintHud();
  const screen = document.body.dataset.screen;
  if (screen === 'shop') renderShop();
  if (screen === 'earn') renderEarn();
  if (screen === 'friends') renderFriends();
  if (!welcomed && data.passiveGained >= 1 && data.offlineMs >= 60_000) {
    welcomed = true;
    showModal(
      'Welcome back',
      `+${money(data.passiveGained)}`,
      'Your auto miner kept working while you were away. Offline earnings cap at 3 hours.',
      'Nice',
    );
  }
}

function allowTap(): boolean {
  const now = performance.now();
  const perSec = config?.tapPerSec || 20;
  const bucket = config?.tapBucket || 60;
  tokens = Math.min(bucket, tokens + ((now - tokenAt) / 1000) * perSec);
  tokenAt = now;
  if (tokens < 1 || energyExact < 1) return false;
  tokens -= 1;
  return true;
}

function spawnFloat(x: number, y: number, text: string) {
  const el = document.createElement('div');
  el.className = 'floater';
  el.textContent = text;
  el.style.left = `${x + (Math.random() - 0.5) * 24}px`;
  el.style.top = `${y}px`;
  floats.appendChild(el);
  while (floats.childElementCount > 24) floats.firstElementChild?.remove();
  el.addEventListener('animationend', () => el.remove());
  const ring = document.createElement('div');
  ring.className = 'pulse-ring';
  ring.style.left = `${x}px`;
  ring.style.top = `${y}px`;
  document.body.appendChild(ring);
  ring.addEventListener('animationend', () => ring.remove());
}

function attemptTap(x: number, y: number) {
  if (!state || !allowTap()) {
    hapticNote('error');
    stage.classList.add('shake');
    window.setTimeout(() => stage.classList.remove('shake'), 320);
    return;
  }
  energyExact = Math.max(0, energyExact - 1);
  targetCoins += state.tapPower;
  queue += 1;
  const now = performance.now();
  combo = now - comboAt < 450 ? combo + 1 : 1;
  comboAt = now;
  if (combo >= 3) {
    comboEl.hidden = false;
    comboEl.textContent = `x${combo}`;
  }
  spawnFloat(x, y, `+${state.tapPower}`);
  fx.burst(x, y);
  hapticImpact('light');
  lastEnergyShown = -1;
}

async function flush() {
  if (inflight || !api) return;
  const taps = queue;
  if (taps === 0 && document.visibilityState === 'hidden') return;
  queue = 0;
  inflight = true;
  try {
    const data = await api.sync(taps);
    applyPayload(data);
  } catch (error) {
    queue += taps;
    toast(error instanceof ApiError && error.status === 401 ? 'Sign-in failed. Reopen the app.' : 'Sync failed. Retrying…');
  } finally {
    inflight = false;
    if (queue > 0) void flush();
  }
}

function show(screen: ScreenId) {
  document.body.dataset.screen = screen;
  for (const el of document.querySelectorAll<HTMLElement>('.screen')) {
    el.hidden = el.dataset.screen !== screen;
  }
  for (const tab of document.querySelectorAll<HTMLButtonElement>('.tab')) {
    const on = tab.dataset.tab === screen;
    tab.classList.toggle('active', on);
    if (on) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  if (screen === 'shop') renderShop();
  if (screen === 'earn') renderEarn();
  if (screen === 'friends') renderFriends();
  if (screen === 'ranks') void loadRanks();
  hapticImpact('light');
}

function renderShop() {
  const root = $('screen-shop');
  const icons: Record<string, string> = {
    tap: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8"><path d="M13 2 4 14h7l-1 8 10-14h-7z"/></svg>',
    energy: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8"><rect x="3" y="7" width="16" height="10" rx="2"/><path d="M19 10h2v4h-2"/></svg>',
    regen: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8"><path d="M20 12a8 8 0 1 1-2.2-5.5"/><path d="M20 4v5h-5"/></svg>',
    passive: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>',
  };
  root.innerHTML = `
    <h2 class="screen-title">Boosts</h2>
    <p class="lede">Spend points to tap harder. Prices climb every level.</p>
    <div class="stack" id="shop-list">
      ${state.upgrades
        .map((item) => {
          const poor = !item.maxed && state.coins < item.price;
          const label = item.maxed ? 'Max' : money(item.price);
          return `<article class="card upgrade">
            <div class="u-icon" data-id="${item.id}">${icons[item.id]}</div>
            <div class="u-copy">
              <div class="u-title"><h3>${esc(item.name)}</h3><span class="lv">Lv ${item.level}</span></div>
              <p>${esc(item.blurb)}</p>
            </div>
            <button class="buy${poor || item.maxed ? ' poor' : ''}" type="button" data-buy="${item.id}" ${item.maxed ? 'disabled' : ''}>
              ${item.maxed ? '' : '<i class="pip"></i>'} ${label}
            </button>
            <p class="u-next">Now ${esc(item.current)}${item.next ? ` · next ${esc(item.next)}` : ''}</p>
            <div class="mini-meter"><span style="width:${Math.round((item.level / item.maxLevel) * 100)}%"></span></div>
          </article>`;
        })
        .join('')}
    </div>
    <p class="fine center">${esc(config.disclaimer)}</p>`;
}

async function buy(id: string) {
  const item = state.upgrades.find((entry) => entry.id === id);
  if (!item || item.maxed) return;
  if (state.coins < item.price) {
    toast('Not enough points');
    hapticNote('error');
    return;
  }
  try {
    await flush();
    const data = await api.upgrade(id);
    applyPayload(data);
    if (!data.upgrade?.ok) {
      toast(data.upgrade?.reason === 'maxed' ? 'Already maxed' : 'Not enough points');
      hapticNote('error');
      return;
    }
    toast(`${item.name} upgraded`);
    hapticNote('success');
    renderShop();
  } catch {
    toast('Upgrade failed');
    hapticNote('error');
  }
}

function renderEarn() {
  const root = $('screen-earn');
  const days = state.dailyRewards
    .map((reward, index) => {
      const day = index + 1;
      const done = day <= (state.claimedToday ? state.streak : state.streak);
      const next = !state.claimedToday && day === state.upcomingStreak;
      const cls = done ? 'on' : next ? 'next' : '';
      return `<div class="day ${cls}"><b>${day}</b><span>${compactReward(reward)}</span></div>`;
    })
    .join('');
  const claim = state.claimedToday
    ? '<button class="buy wide poor" type="button" disabled>Come back tomorrow</button>'
    : `<button class="buy wide" type="button" id="claim-daily">Claim ${money(state.nextDailyReward)}</button>`;
  const ads = config.ads.enabled
    ? `<div class="section-label">Watch ads · ${state.adsToday}/${state.adsCap} today</div>
      <div class="stack">
        ${adCard('energy', 'Full tank', 'Refill energy instantly')}
        ${adCard('boost', 'Double miner', 'x2 offline points for 1 hour')}
        ${adCard('coins', 'Point drop', `+${money(state.adBonusCoins)} bonus points`)}
      </div>
      <p class="fine">Watch an ad to the end. Rewards are granted by the server.</p>`
    : `<div class="card" style="margin-top:12px">
        <div class="kicker">Keep earning</div>
        <h2>Two more ways</h2>
        <p class="lede" style="margin-top:8px">Upgrade Auto Miner for offline points, or invite a friend. You both get a bonus.</p>
      </div>`;
  root.innerHTML = `
    <h2 class="screen-title">Earn</h2>
    <p class="lede">Daily streak, optional ads, and your airdrop wallet.</p>
    <section class="card">
      <div class="card-head">
        <div>
          <div class="kicker">Daily reward</div>
          <h2>${state.streak} day streak</h2>
        </div>
        <div class="flame" aria-hidden="true">${state.streak}</div>
      </div>
      <div class="days">${days}</div>
      ${claim}
    </section>
    ${walletCard()}
    ${ads}
    <p class="fine center">${esc(config.disclaimer)}</p>`;
  bindWallet();
  $('claim-daily')?.addEventListener('click', () => void claimDaily());
  root.querySelectorAll<HTMLButtonElement>('[data-ad]').forEach((button) => {
    button.addEventListener('click', () => void watch(button.dataset.ad as RewardType));
  });
}

const SOLANA_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
let walletBusy = false;
let walletEditing = false;

function shortAddress(a: string): string {
  return a.length > 12 ? `${a.slice(0, 5)}…${a.slice(-5)}` : a;
}

function walletCard(): string {
  const linked = state.wallet;
  if (linked && !walletEditing) {
    return `<section class="card wallet-card linked" style="margin-top:12px">
      <div class="card-head">
        <div>
          <div class="kicker">Airdrop wallet</div>
          <h2>Wallet linked</h2>
        </div>
        <div class="sol-badge" aria-hidden="true">◎</div>
      </div>
      <div class="linkbox wallet-box"><span class="dot-ok" aria-hidden="true"></span><code title="${esc(linked)}">${esc(shortAddress(linked))}</code>
        <button class="buy ghost" type="button" id="wallet-change">Change</button></div>
      <p class="fine" style="margin-top:10px">Keep tapping by hand. Points may be considered for a possible future community airdrop. No guarantee, no fixed value.</p>
    </section>`;
  }
  return `<section class="card wallet-card" style="margin-top:12px">
    <div class="card-head">
      <div>
        <div class="kicker">Airdrop wallet</div>
        <h2>Link your Solana wallet</h2>
      </div>
      <div class="sol-badge" aria-hidden="true">◎</div>
    </div>
    <p class="lede" style="margin-top:8px">Paste your Solana address (Phantom, Solflare, Backpack…). Only your public address, never a seed phrase.</p>
    <div class="wallet-form">
      <input id="wallet-input" class="wallet-input" type="text" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false"
        placeholder="e.g. 7xKX…AsU" value="${esc(linked && walletEditing ? linked : '')}" maxlength="44" aria-label="Solana wallet address" />
      <button class="buy wide" type="button" id="wallet-save" ${walletBusy ? 'disabled' : ''}>${walletBusy ? 'Linking…' : 'Link wallet'}</button>
    </div>
    <p class="fine" id="wallet-hint">One wallet per player. The same wallet on several accounts is not eligible.</p>
  </section>`;
}

function bindWallet() {
  $('wallet-change')?.addEventListener('click', () => {
    walletEditing = true;
    renderEarn();
  });
  const input = document.getElementById('wallet-input') as HTMLInputElement | null;
  const hint = document.getElementById('wallet-hint');
  input?.addEventListener('input', () => {
    const v = input.value.trim();
    input.classList.toggle('bad', v.length > 0 && !SOLANA_RE.test(v));
    input.classList.toggle('good', SOLANA_RE.test(v));
  });
  $('wallet-save')?.addEventListener('click', async () => {
    const v = input?.value.trim() || '';
    if (!SOLANA_RE.test(v)) {
      if (hint) hint.textContent = 'That does not look like a Solana address.';
      input?.classList.add('bad');
      hapticNote('error');
      return;
    }
    walletBusy = true;
    renderEarn();
    try {
      const data = await api.linkWallet(v);
      walletEditing = false;
      applyPayload(data);
      toast('Wallet linked');
      hapticNote('success');
    } catch {
      toast('Invalid Solana address');
      hapticNote('error');
    } finally {
      walletBusy = false;
      renderEarn();
    }
  });
}

function adCard(type: RewardType, title: string, detail: string): string {
  const capped = state.adsToday >= state.adsCap;
  return `<article class="card ad-card">
    <div class="copy"><h3>${title}</h3><p>${esc(detail)}</p></div>
    <button class="buy${capped ? ' poor' : ''}" type="button" data-ad="${type}" ${capped || adBusy ? 'disabled' : ''}>${capped ? 'Daily limit' : 'Watch ad'}</button>
  </article>`;
}

async function claimDaily() {
  try {
    const data = await api.daily();
    applyPayload(data);
    if (!data.daily?.ok) {
      toast('Already claimed today');
      return;
    }
    hapticNote('success');
    showModal('Streak secured', `+${money(data.daily.reward || 0)}`, 'Come back tomorrow to keep it going.', 'Collect');
    renderEarn();
  } catch {
    toast('Could not claim');
    hapticNote('error');
  }
}

async function watch(type: RewardType) {
  if (adBusy || !config.ads.blockId) return;
  if (state.adsToday >= state.adsCap) {
    toast('Daily ad limit reached');
    return;
  }
  adBusy = true;
  renderEarn();
  const before = state.adsToday;
  try {
    const started = await api.adStart(type);
    await showAd(config.ads.blockId);
    if (config.ads.clientFallback) {
      const data = await api.adClient(started.claimId);
      applyPayload(data);
    } else {
      let granted = false;
      for (let i = 0; i < 8; i++) {
        await sleep(700);
        await flush();
        if (state.adsToday > before) {
          granted = true;
          break;
        }
      }
      if (!granted) {
        toast('Reward lands when Adsgram confirms the view.');
        return;
      }
    }
    const labels = { energy: 'Energy refilled', boost: 'Auto miner doubled for 1 hour', coins: 'Bonus points added' };
    toast(labels[type]);
    hapticNote('success');
  } catch {
    toast('Ad closed before the reward.');
    hapticNote('error');
  } finally {
    adBusy = false;
    renderEarn();
  }
}

function renderFriends() {
  const root = $('screen-friends');
  const link = state.referral.link;
  root.innerHTML = `
    <h2 class="screen-title">Friends</h2>
    <p class="lede">Invite someone new. You both get ${money(state.referral.bonus)} points.</p>
    <section class="card">
      <div class="kicker">Invite link</div>
      <h2>Both of you get the bonus</h2>
      <p class="lede" style="margin-top:8px">The link opens SolPop with your code. The bonus is paid once, when they join.</p>
      ${
        link
          ? `<div class="linkbox"><code>${esc(link)}</code><button class="buy" type="button" id="copy-link">Copy</button></div>`
          : `<p class="fine">Set BOT_USERNAME (or a bot token) on the server to build t.me links. Your code is <b>${esc(state.referral.code)}</b>.</p>`
      }
      <div class="stat-grid">
        <div><b>${money(state.referral.count)}</b><span>invited</span></div>
        <div><b>${money(state.referral.earned)}</b><span>points earned</span></div>
      </div>
    </section>
    <section class="card" style="margin-top:12px">
      <div class="kicker">How it works</div>
      <ol class="steps">
        <li><b>1</b><span>Copy your link and send it to a friend.</span></li>
        <li><b>2</b><span>They open SolPop from Telegram for the first time.</span></li>
        <li><b>3</b><span>You both get ${money(state.referral.bonus)} points, once per friend.</span></li>
      </ol>
    </section>
    <p class="fine center">${esc(config.disclaimer)}</p>`;
  $('copy-link')?.addEventListener('click', () => void copyLink(link || state.referral.code));
}

async function copyLink(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast('Invite link copied');
    hapticNote('success');
  } catch {
    toast(value);
  }
}

async function loadRanks() {
  const root = $('screen-ranks');
  root.innerHTML = `
    <h2 class="screen-title">Leaderboard</h2>
    <p class="lede">Top 50 by lifetime points.</p>
    <div class="stack">${'<div class="skeleton"></div>'.repeat(5)}</div>`;
  try {
    const board = await api.leaderboard();
    renderRanks(board);
  } catch {
    root.innerHTML = `
      <h2 class="screen-title">Leaderboard</h2>
      <div class="card error-card">
        <h2>Couldn't load ranks</h2>
        <p class="lede">The board didn't respond.</p>
        <button class="buy wide" type="button" id="ranks-retry">Try again</button>
      </div>`;
    $('ranks-retry').onclick = () => void loadRanks();
  }
}

function renderRanks(board: BoardResponse) {
  const root = $('screen-ranks');
  if (board.top.length === 0) {
    root.innerHTML = `
      <h2 class="screen-title">Leaderboard</h2>
      <div class="card empty">
        <h2>No miners yet</h2>
        <p class="lede">Tap the coin and take first place.</p>
      </div>`;
    return;
  }
  const slots = [
    board.top[1] ? { row: board.top[1], place: '2' } : null,
    board.top[0] ? { row: board.top[0], place: '1' } : null,
    board.top[2] ? { row: board.top[2], place: '3' } : null,
  ].filter((slot): slot is { row: BoardResponse['top'][number]; place: string } => Boolean(slot));
  const podium = `<div class="podium">${slots
    .map(({ row, place }) => {
      return `<div class="pod ${place === '1' ? 'first' : ''}">
        <div class="place">#${place}</div>
        <div class="av" style="background:${hue(row.id)}">${esc(letter(row.name))}</div>
        <div class="nm">${esc(row.name)}</div>
        <div class="sub">${esc(row.level)}</div>
        <div class="sc">${money(row.totalEarned)}</div>
      </div>`;
    })
    .join('')}</div>`;
  const rows = board.top
    .map(
      (row) => `<div class="rank-row${row.id === state.id ? ' me' : ''}">
        <div class="pos">${row.rank}</div>
        <div class="av" style="background:${hue(row.id)}">${esc(letter(row.name))}</div>
        <div><div class="nm">${esc(row.name)}</div><div class="sub">${esc(row.level)}</div></div>
        <div class="sc">${money(row.totalEarned)}</div>
      </div>`,
    )
    .join('');
  const me = board.me
    ? `<div class="me-bar"><span>You · ${esc(board.me.level)}</span><b>#${board.me.rank ?? '—'}</b><span>${money(board.me.totalEarned)}</span></div>`
    : '';
  root.innerHTML = `
    <h2 class="screen-title">Leaderboard</h2>
    <p class="lede">Top 50 by lifetime points. Spending on boosts does not lower your rank.</p>
    ${board.top.length >= 1 ? podium : ''}
    <div class="rank-list">${rows}</div>
    ${me}`;
}

function armInterstitial() {
  const minutes = config.ads.interstitialMinutes;
  const block = config.ads.interstitialBlockId;
  if (!minutes || !block || watched) return;
  watched = true;
  const tick = async () => {
    if (!adBusy && document.visibilityState === 'visible') {
      adBusy = true;
      try {
        await showAd(block);
      } catch {
        /* closed or unavailable */
      }
      adBusy = false;
    }
    window.setTimeout(() => void tick(), minutes * 60 * 1000);
  };
  window.setTimeout(() => void tick(), minutes * 60 * 1000);
}

function loop(now: number) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  if (state) paintNumbers(dt);
  fx.tick(dt);
  requestAnimationFrame(loop);
}

function bind() {
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((tab) => {
    tab.addEventListener('click', () => show(tab.dataset.tab as ScreenId));
  });
  $('screen-shop').addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-buy]');
    if (button?.dataset.buy) void buy(button.dataset.buy);
  });
  coin.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    pointers.add(event.pointerId);
    stage.classList.add('is-down');
    attemptTap(event.clientX, event.clientY);
  });
  const release = (event: PointerEvent) => {
    pointers.delete(event.pointerId);
    if (pointers.size === 0) stage.classList.remove('is-down');
  };
  coin.addEventListener('pointerup', release);
  coin.addEventListener('pointercancel', release);
  coin.addEventListener('contextmenu', (event) => event.preventDefault());
  coin.addEventListener('keydown', (event) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    const rect = coin.getBoundingClientRect();
    attemptTap(rect.left + rect.width / 2, rect.top + rect.height / 2);
  });
}

async function boot() {
  const started = performance.now();
  bootTelegram();
  bind();
  const who = session();
  api = createApi(who);
  try {
    const data = await api.me();
    const wait = Math.max(0, 700 - (performance.now() - started));
    if (wait) await sleep(wait);
    shownCoins = 0;
    applyPayload(data);
    targetCoins = data.user.coins;
    app.hidden = false;
    show('tap');
    splash.classList.add('leave');
    window.setTimeout(() => splash.remove(), 420);
    armInterstitial();
    requestAnimationFrame(loop);
    window.setInterval(() => void flush(), 2000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void flush();
    });
  } catch (error) {
    const denied = error instanceof ApiError && error.status === 401;
    showFatal(
      denied
        ? 'Open SolPop from Telegram, or run the server with DEV_MODE=true for a browser preview.'
        : "Couldn't reach SolPop. Check your connection and try again.",
    );
  }
}

void boot();
