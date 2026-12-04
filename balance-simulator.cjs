// node balance-simulator.cjs [--v2] [sessions] [seed]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const [modeOrSessions, ...args] = process.argv.slice(2);
const experiment = modeOrSessions === '--v2';
const [sessionArg, seedArg] = experiment ? args : [modeOrSessions, ...args];
const sessions = Number(sessionArg ?? 10000);
const seed = Number(seedArg ?? 20261204);
assert(Number.isSafeInteger(sessions) && sessions > 0, 'sessions must be a positive integer');
assert(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff, 'seed must be a uint32');

let randomState = seed;
const math = Object.create(Math);
math.random = () => {
  randomState = (Math.imul(1664525, randomState) + 1013904223) >>> 0;
  return randomState / 0x100000000;
};

// Run the trusted local source without its browser startup and storage hooks.
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
const startup = script?.indexOf("$('offerBtn').onclick=offer");
assert(startup > 0, 'Could not locate the browser startup boundary');
const input = { value: '' };
const game = vm.runInNewContext(script.slice(0, startup) + `
  persist = () => {};
  render = () => {};
  addRumor = () => {};
  ({
    cases: CASES, costs: COST, selectCases, offer, buy, inspect, getState: () => state,
    enter(ids, index, gold) {
      state = { caseIds: ids, index, gold, history: [], events: [],
        startedAt: new Date().toISOString(), discountCharges: 0, rumors: [] };
      startCase();
    },
    reject: () => finish('거절', 0)
  });
`, { Math: math, document: { getElementById: () => input } });

function offer(amount) {
  input.value = String(amount);
  game.offer();
}

function offerTrace() {
  offer(1);
  const state = game.getState();
  return [state.price, state.pat, state.accepted, state.finished, ...state.logs.slice(-1)];
}

assert.equal(game.cases.length, 30);
const comparisons = game.cases.map(item => {
  game.enter([item.id], 0, 5000);
  const trace = offerTrace();
  assert.equal(trace[0], item.min, item.name);
  assert.equal(trace[1], item.pat - 1);
  assert.equal(trace[2], false);
  assert.equal(trace[3], false);
  const seller = item.seller;
  try {
    item.seller = '테스트용 판매자';
    game.enter([item.id], 0, 5000);
    assert.deepEqual(offerTrace(), trace);
  } finally {
    item.seller = seller;
  }
  game.buy();
  const record = game.getState().history[0];
  assert.equal(record.outcome, '구매');
  assert.equal(record.price, item.min);
  assert.equal(record.net, item.value - item.min);
  return { id: item.id, name: item.name, value: item.value, min: item.min, ask: item.ask,
    patience: item.pat, seller: seller, counter: trace[0],
    askNet: item.value - item.ask, minNet: record.net };
});

const example = game.cases.find(item => item.pat === 3);
game.enter([example.id], 0, 5000);
game.inspect('A');
game.inspect('B');
offer(1);
assert.equal(game.getState().history[0].outcome, '이탈');
assert.equal(game.getState().history[0].net, -game.costs.A - game.costs.B);
game.enter([example.id], 0, 5000);
game.inspect('A');
game.inspect('B');
offer(example.min);
assert.equal(game.getState().pat, 0);
assert.equal(game.getState().finished, false);
game.buy();
assert.equal(game.getState().history[0].outcome, '구매');

// An illustrative reader rejects E clues containing these low-value cues.
// Conditional clues can be misread. This policy never accesses the resale value.
const lowDemand = /훨씬 낮은 가격|가격 차이가 크다|수요가 훨씬 적다|거래가 매우 드물다|가격이 낮다|장식품 가격만|파편 가치만|평범한 악기 가격|장식품 취급|공연 소품으로만|유물 값은 어렵다|장식품 가격이다/;
function readsLowDemand() {
  const inspection = game.getState().events.find(entry => entry.detail?.tool === 'E');
  return inspection && lowDemand.test(inspection.detail.clue);
}

function settle(buy) {
  const state = game.getState();
  if (state.finished) return;
  if (buy && state.gold >= state.price) game.buy();
  else game.reject();
}

const policies = [
  ['희망가 전량 구매', () => settle(true)],
  ['1G 1회 후 전량 구매', () => { offer(1); settle(true); }],
  ['희망가 80% 제안 후 전량 구매', item => { offer(Math.floor(item.ask * 0.8)); settle(true); }],
  ['E 단서 선별 후 희망가 구매', () => { game.inspect('E'); settle(!readsLowDemand()); }],
  ['E 단서 선별 후 1G 제안', () => {
    game.inspect('E');
    if (!readsLowDemand()) offer(1);
    settle(!readsLowDemand());
  }],
  ['B→E 검사 후 E로 선별, 1G 제안', () => {
    game.inspect('B');
    game.inspect('E');
    if (!readsLowDemand()) offer(1);
    settle(!readsLowDemand());
  }],
  ['가치 사전 인지, 희망가 구매 (참조)', item => settle(item.value > item.ask)],
  ['가치 사전 인지, 1G 제안 (참조)', item => {
    if (item.value > item.min) offer(1);
    settle(item.value > game.getState().price);
  }]
];

if (experiment) {
  runExperiment();
} else {
  runBaseline();
}

function runBaseline() {
const totals = policies.map(([strategy]) => ({
  strategy, net: 0, buys: 0, rejects: 0, walkouts: 0, fees: 0, negativeSessions: 0
}));
const byId = new Map(game.cases.map(item => [item.id, item]));
for (let session = 0; session < sessions; session++) {
  const ids = game.selectCases();
  for (const [policyIndex, [, play]] of policies.entries()) {
    const total = totals[policyIndex];
    let gold = 5000;
    for (const [index, id] of ids.entries()) {
      game.enter(ids, index, gold);
      play(byId.get(id));
      const state = game.getState();
      const [record] = state.history;
      assert(record, 'Policy did not complete the trade');
      assert.equal(state.gold, gold + record.net);
      gold = state.gold;
      total.buys += Number(record.outcome === '구매');
      total.rejects += Number(record.outcome === '거절');
      total.walkouts += Number(record.outcome === '이탈');
      total.fees += record.inspection_cost;
    }
    total.net += gold - 5000;
    total.negativeSessions += Number(gold < 5000);
  }
}

console.table(comparisons);
console.log('양의 이익 기준', {
  ask: comparisons.filter(item => item.askNet > 0).length,
  min: comparisons.filter(item => item.minNet > 0).length,
  flips: comparisons.filter(item => item.askNet <= 0 && item.minNet > 0).map(item => item.id)
});
console.log('검증 통과: 30종 1G 역제안·즉시 구매·판매자 문구 교체, 마지막 인내심 거절·수락');
console.log(`전략당 ${sessions}세션, 시드 ${seed}, 세션당 10거래, 초기 5000G. 왕국 사건 및 할인 제외.`);
console.table(totals.map(total => ({
  strategy: total.strategy,
  netG: (total.net / sessions).toFixed(2),
  buys: (total.buys / sessions).toFixed(2),
  rejects: (total.rejects / sessions).toFixed(2),
  walkouts: (total.walkouts / sessions).toFixed(2),
  feesG: (total.fees / sessions).toFixed(2),
  lossPct: (100 * total.negativeSessions / sessions).toFixed(2)
})));
}

function runExperiment() {
  const profiles = {
    급함: { limit: 28, concession: 10, markup: 20, bid: 78 },
    신중: { limit: 18, concession: 8, markup: 40, bid: 86 },
    완고: { limit: 11, concession: 5, markup: 60, bid: 92 }
  };
  const urgent = new Set([1, 5, 9, 13, 17, 27, 28]);
  const stubborn = new Set([2, 6, 10, 11, 15, 16, 19, 23, 24]);
  const originalAnchors = [
    680, 720, 880, 480, 1000, 1080, 600, 1080, 1060, 950,
    740, 900, 830, 620, 1170, 960, 520, 670, 1050, 580,
    910, 820, 730, 1000, 940, 1050, 640, 850, 710, 780
  ];
  // [id, ask, floor, narrow anchor, wider floor, wider anchor]
  const priceRows = [
    [3, 1220, 1000, 1110, 950, 1020],
    [7, 1070, 860, 970, 860, 970],
    [11, 1350, 1120, 1260, 1120, 1260],
    [13, 1490, 1260, 1350, 1230, 1290],
    [17, 970, 750, 830, 730, 790],
    [19, 1740, 1510, 1650, 1500, 1550],
    [20, 1030, 810, 920, 810, 920],
    [22, 1410, 1180, 1300, 1160, 1220],
    [23, 1240, 1020, 1160, 1020, 1160],
    [27, 1130, 910, 990, 910, 990]
  ];
  const changes = new Map(priceRows.map(row => [row[0], row]));
  function catalog(version) {
    return new Map(game.cases.map(item => {
      const trait = urgent.has(item.id) ? '급함' : stubborn.has(item.id) ? '완고' : '신중';
      const [, ask, min, anchor, widerMin, widerAnchor] = changes.get(item.id) ?? [];
      const prices = version === 'v1' || ask === undefined ? { anchor: originalAnchors[item.id - 1] }
        : { ask, min: version === 'v2-narrow' ? min : widerMin,
          anchor: version === 'v2-narrow' ? anchor : widerAnchor };
      return [item.id, { ...item, ...prices, trait }];
    }));
  }

  function open(item, gold) {
    return { item, gold, price: item.ask, pat: item.pat, cuts: 0, locked: false,
      fee: 0, inspected: [], outcome: null };
  }
  function negotiate(state, bid) {
    const { price, item } = state;
    if (state.outcome || state.locked || state.pat === 0) return 'closed';
    if (!Number.isSafeInteger(bid) || bid < 1 || bid > price || bid > state.gold) return 'invalid';
    const profile = profiles[item.trait];
    state.pat--;
    let response = 'reject';
    if ((price - bid) * 100 <= item.ask * profile.limit) {
      const target = Math.min(price, item.anchor - state.cuts * profile.concession);
      if (bid >= target) {
        state.price = bid;
        state.locked = true;
        return 'accept';
      }
      const counter = 10 * Math.ceil((100 * target + profile.markup * (target - bid)) / 1000);
      if (counter < price) {
        state.price = counter;
        state.cuts++;
        response = 'counter';
      }
    }
    if (state.pat === 0) {
      state.price = price;
      if (response === 'counter') state.cuts--;
      state.outcome = '이탈';
      return 'leave';
    }
    return response;
  }

  function inspectV2(state, key) {
    const fee = game.costs[key];
    if (state.outcome || state.pat === 0 || state.inspected.includes(key) || state.gold < fee) return;
    state.inspected.push(key);
    state.gold -= fee;
    state.fee += fee;
    if (--state.pat === 0) state.outcome = '이탈';
  }
  function settleV2(state, buy) {
    if (state.outcome) return;
    state.outcome = buy && state.gold >= state.price ? '구매' : '거절';
  }

  // The best price reachable in one offer, including buying at the counter.
  // At the lowest accepted bid the counter formula cannot produce a lower price.
  function bestBid(item, state) {
    const profile = profiles[item.trait];
    return Math.max(Math.min(state.price, item.anchor - state.cuts * profile.concession),
      state.price - Math.floor(item.ask * profile.limit / 100));
  }

  const versions = ['v1', 'v2-narrow', 'v2-wide'].map(name => ({ name, items: catalog(name) }));
  for (const { items } of versions.slice(1)) {
    for (const item of items.values()) {
      assert(item.anchor <= item.ask && item.anchor - (item.pat - 1) * profiles[item.trait].concession > item.min + 10);
      for (let patience = 1; patience <= item.pat; patience++) {
        const initial = { ...open(item, 5000), pat: patience };
        const alternate = { ...initial, item: { ...item, min: item.min + 10 } };
        for (let bid = 1; bid <= item.ask + 1; bid++) {
          const state = { ...initial };
          const other = { ...alternate };
          const response = negotiate(state, bid);
          assert.equal(negotiate(other, bid), response);
          assert.deepEqual([state.price, state.cuts, state.pat, state.locked, state.outcome],
            [other.price, other.cuts, other.pat, other.locked, other.outcome]);
          assert(state.price <= initial.price && state.price > item.min + 10);
          if (bid === 1) {
            assert.equal(response, patience === 1 ? 'leave' : 'reject');
            assert.equal(state.price, initial.price);
          }
          if (response === 'accept') {
            assert.equal(negotiate(state, 1), 'closed');
            assert.equal(state.pat, patience - 1);
            settleV2(state, true);
            assert.equal(state.outcome, '구매');
          } else if (patience === 1 && response !== 'invalid') {
            assert.equal(response, 'leave');
            assert.equal(state.price, initial.price);
          }
        }
      }
      const repeated = open(item, 5000);
      const repeatedAlternate = open({ ...item, min: item.min + 10 }, 5000);
      while (!repeated.outcome && !repeated.locked) {
        const next = repeated.price - Math.floor(item.ask * profiles[item.trait].limit / 100);
        const prior = repeated.price;
        assert.equal(negotiate(repeated, next), negotiate(repeatedAlternate, next));
        assert.deepEqual([repeated.price, repeated.cuts, repeated.pat, repeated.locked, repeated.outcome],
          [repeatedAlternate.price, repeatedAlternate.cuts, repeatedAlternate.pat,
            repeatedAlternate.locked, repeatedAlternate.outcome]);
        assert(repeated.price <= prior && repeated.price > item.min + 10);
      }
      const lowballs = open(item, 5000);
      for (let i = 0; i < item.pat; i++) negotiate(lowballs, 1);
      assert.deepEqual([lowballs.price, lowballs.cuts, lowballs.outcome], [item.ask, 0, '이탈']);
    }
  }

  const lowAppearance = /작은 기포|공식 초상화와 반대|거의 새것|균일하게 잘려|무대 소품 번호|배우 이름|공장 생산/;
  const ratios = [50, 70, 75, 78, 80, 82, 85, 86, 89, 90, 92, 95, 98];
  const sellerBid = item => Math.ceil(item.ask * profiles[item.trait].bid / 100);
  const sellerStrategy = { name: '성향', bid: sellerBid };
  const appearanceStrategy = { name: 'A + 성향', tools: ['A'], bid: sellerBid };
  const marketStrategy = { name: 'E + 성향', tools: ['E'], bid: sellerBid };
  const combinedStrategy = { name: 'A→E + 성향', tools: ['A', 'E'], bid: sellerBid };
  const strategies = [
    { name: '희망가' },
    { name: '1G', bid: () => 1 },
    ...ratios.map(ratio => ({ name: `고정 ${ratio}%`,
      bid: (item, original) => original ? Math.floor(item.ask * ratio / 100) : Math.ceil(item.ask * ratio / 100) })),
    sellerStrategy, appearanceStrategy, marketStrategy, combinedStrategy,
    { name: '가치 인지 + 협상', oracle: true }
  ];
  // Each version and strategy consumes exactly the same sampled sessions.
  const deals = Array.from({ length: sessions }, () => game.selectCases());

  function playV1(item, ids, index, gold, strategy) {
    game.enter(ids, index, gold);
    for (const key of strategy.tools ?? []) game.inspect(key);
    const state = game.getState();
    const clues = Object.fromEntries(state.inspected.map(key => [key, item.clues[key]]));
    const buy = strategy.oracle ? item.value > item.min : select(clues);
    if (buy && (strategy.bid || strategy.oracle) && state.pat > 1) {
      offer(strategy.oracle ? 1 : strategy.bid(item, true));
    }
    settle(buy);
    const [record] = state.history;
    return { net: record.net, outcome: record.outcome, price: record.price };
  }
  function select(clues) {
    // E takes precedence when available. With only A, use visible workmanship warnings.
    return clues.E ? !lowDemand.test(clues.E) : !lowAppearance.test(clues.A ?? '');
  }
  function playV2(item, gold, strategy) {
    const state = open(item, gold);
    for (const key of strategy.tools ?? []) inspectV2(state, key);
    const clues = Object.fromEntries(state.inspected.map(key => [key, item.clues[key]]));
    const bid = strategy.oracle ? bestBid(item, state) : strategy.bid?.(item);
    const buy = strategy.oracle ? item.value > bid && gold >= bid : select(clues);
    // If one point remains, a non-oracle skips the risk of an unaccepted offer.
    if (buy && bid !== undefined && (state.pat > 1 || strategy.oracle)) negotiate(state, bid);
    settleV2(state, buy);
    const price = state.outcome === '구매' ? state.price : 0;
    return { net: (price ? item.value - price : 0) - state.fee, outcome: state.outcome, price };
  }

  const summary = [];
  for (const { name, items } of versions) {
    for (const strategy of strategies) {
      let net = 0;
      let losses = 0;
      let walkouts = 0;
      for (const ids of deals) {
        let gold = 5000;
        for (const [index, id] of ids.entries()) {
          const item = items.get(id);
          const result = name === 'v1' ? playV1(item, ids, index, gold, strategy) : playV2(item, gold, strategy);
          gold += result.net;
          walkouts += Number(result.outcome === '이탈');
        }
        net += gold - 5000;
        losses += Number(gold < 5000);
      }
      summary.push({ version: name, strategy: strategy.name, net: (net / sessions).toFixed(2),
        lossPct: (100 * losses / sessions).toFixed(2), walkouts: (walkouts / sessions).toFixed(2) });
    }
  }

  console.log(`v2 assertions passed; ${sessions} paired sessions, seed ${seed}; no kingdom events or discounts`);
  console.table(summary);
  for (const { name, items } of versions) {
    const original = name === 'v1';
    const rows = [...items.values()].map(item => {
      const oneOfferPrice = original ? item.min : bestBid(item, open(item, 5000));
      if (!original) {
        const state = open(item, 5000);
        assert.equal(negotiate(state, oneOfferPrice), 'accept');
        assert.equal(state.price, oneOfferPrice);
      }
      const oneOfferNet = item.value - oneOfferPrice;
      const simulate = strategy => original
        ? playV1(item, [item.id], 0, 5000, strategy).net : playV2(item, 5000, strategy).net;
      return { id: item.id, trait: item.trait, value: item.value, ask: item.ask, floor: item.min,
        firstBuy: oneOfferPrice, boundary: item.value <= item.ask && oneOfferNet > 0,
        maxNet: oneOfferNet, maxA: oneOfferNet - game.costs.A, maxE: oneOfferNet - game.costs.E,
        noInspect: simulate(sellerStrategy), A: simulate(appearanceStrategy),
        E: simulate(marketStrategy), AE: simulate(combinedStrategy) };
    });
    const boundary = rows.filter(row => row.boundary);
    console.log(name, { boundaries: boundary.length,
      APositive: boundary.filter(row => row.maxA > 0).map(row => row.id),
      EPositive: boundary.filter(row => row.maxE > 0).map(row => row.id),
      EPolicyPositive: boundary.filter(row => row.E > 0).map(row => row.id) });
    console.table(rows);
    if (original) continue;
    console.table(Object.keys(profiles).map(trait => {
      const cohort = [...items.values()].filter(item => item.trait === trait);
      const scored = Array.from({ length: 100 }, (_, index) => index + 1).map(ratio => ({
        ratio,
        net: cohort.reduce((sum, item) => sum + playV2(item, 5000, {
          bid: current => Math.ceil(current.ask * ratio / 100)
        }).net, 0) / cohort.length
      })).sort((a, b) => b.net - a.net);
      return { trait, items: cohort.length,
        best: scored.filter(result => result.net === scored[0].net).map(result => `${result.ratio}%`).join(', '),
        net: scored[0].net.toFixed(2) };
    }));
  }
}
