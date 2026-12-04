const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { buildTrial, createServer } = require('./server.cjs');

const script = buildTrial().match(/<script>([\s\S]*?)<\/script>/)[1];
const legacyScript = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8')
  .match(/<script>([\s\S]*?)<\/script>/)[1];
const legacyKey = 'dungeon_appraiser_v06f_item_pool_v1';
const trialKey = 'dungeon_appraiser_trial_v2_wide_1';

function boot(storage = new Map(), id = 3, legacy = false) {
  function element() {
    return {
      value: '', textContent: '', children: [],
      classList: { add() {}, remove() {}, toggle() {} },
      focus() {},
      setAttribute(name, value) { this[name] = value; },
      replaceChildren(...children) { this.children = children; },
      append(...children) { this.children.push(...children); }
    };
  }
  const elements = new Map();
  const getElementById = name => {
    if (!elements.has(name)) elements.set(name, element());
    return elements.get(name);
  };
  const browser = vm.createContext({
    document: { createElement: element, getElementById },
    navigator: {},
    confirm: () => true,
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key)
    }
  });
  const hook = "$('offerBtn').onclick=offer";
  vm.runInContext((legacy ? legacyScript : script).replace(hook, () => `
    selectCases = () => [${id}, ...CASES.filter(item => item.id !== ${id}).slice(0, 9).map(item => item.id)];
    ${hook}
  `), browser);
  const get = name => getElementById(name);
  return {
    get,
    state: () => JSON.parse(storage.get(legacy ? legacyKey : trialKey)),
    offer(amount, enter = false) {
      get('offer').value = String(amount);
      if (enter) get('offer').onkeydown({ key: 'Enter' });
      else get('offerBtn').onclick();
    },
    inspect(index) { get('tools').children[index].children[0].onclick(); },
    click(name) { get(name).onclick(); }
  };
}

test('1G leaves price unchanged, spends patience, and ends in a walkout', () => {
  const game = boot(new Map(), 7);
  for (let remaining = 2; remaining >= 0; remaining--) {
    game.offer(1);
    const state = game.state();
    assert.equal(state.price, 1070);
    assert.equal(state.pat, remaining);
    assert.equal(state.negotiationCuts, 0);
    const lastOffer = state.events.findLast(event => event.kind === 'offer').detail;
    assert.equal(lastOffer.reaction, remaining ? 'reject' : 'leave');
    assert.equal(Object.hasOwn(lastOffer, 'counter'), false);
  }
  assert.equal(game.state().history.at(-1).outcome, '이탈');
  assert.equal(game.get('buyBtn').disabled, true);
});

test('counter, invalid upward bid, reload, acceptance, and purchase', () => {
  const storage = new Map();
  let game = boot(storage);
  game.offer(1001, true);
  assert.equal(game.state().price, 1030);
  assert.equal(game.state().events.at(-1).detail.counter, 1030);
  game.offer(1031);
  assert.equal(game.state().events.at(-1).kind, 'invalid_offer');
  assert.equal(game.state().pat, 3);
  assert.equal(game.state().price, 1030);
  game = boot(storage);
  assert.equal(game.state().negotiationCuts, 1);
  assert.equal(game.get('offer').max, '1030');
  game.offer(1012);
  assert.equal(game.state().accepted, true);
  assert.equal(game.get('offerBtn').disabled, true);
  game = boot(storage);
  const before = game.state();
  assert.equal(game.get('offer').disabled, true);
  game.offer(1, true);
  game.offer(1);
  assert.deepEqual(game.state(), before);
  game.click('buyBtn');
  assert.equal(game.state().history.at(-1).outcome, '구매');
  assert.equal(game.state().history.at(-1).price, 1012);
  assert.equal(game.state().history.at(-1).net, 148);
  game.click('nextBtn');
  assert.equal(game.state().negotiationCuts, 0);
  assert.equal(game.state().accepted, false);
  assert.equal(game.get('offer').value, '');
});

test('last patience accepts and buys, while rejected counter never becomes available', () => {
  const accepted = boot(new Map(), 7);
  accepted.inspect(0);
  accepted.inspect(1);
  accepted.offer(970);
  assert.equal(accepted.state().pat, 0);
  assert.equal(accepted.get('buyBtn').disabled, false);
  accepted.click('buyBtn');
  assert.equal(accepted.state().history.at(-1).net, -30);

  const rejected = boot(new Map(), 7);
  rejected.inspect(0);
  rejected.inspect(1);
  rejected.offer(900);
  assert.equal(rejected.state().price, 1070);
  assert.equal(rejected.state().history.at(-1).outcome, '이탈');
  assert.equal(rejected.state().history.at(-1).net, -80);
});

test('same proposed discount can produce acceptance, counter, or rejection by seller', () => {
  for (const [id, bid, reaction] of [[17, 825, 'accept'], [7, 910, 'counter'], [11, 1148, 'reject']]) {
    const game = boot(new Map(), id);
    game.offer(bid);
    assert.equal(game.state().events.at(-1).detail.reaction, reaction);
  }
});

test('legacy storage stays byte-identical during trial play and trial reset', () => {
  const storage = new Map();
  const legacyGame = boot(storage, 3, true);
  legacyGame.offer(1);
  const legacy = storage.get(legacyKey);
  let game = boot(storage);
  assert.equal(game.state().gold, 5000);
  game.offer(1020);
  game.click('rejectBtn');
  assert.equal(game.state().history.at(-1).outcome, '거절');
  game = boot(storage);
  assert.equal(game.state().history.at(-1).outcome, '거절');
  game.click('resetBtn');
  assert.equal(game.state().history.length, 0);
  assert.equal(storage.get(legacyKey), legacy);
  assert.equal(boot(storage, 3, true).state().price, 820);
});

test('journal records inspections, proposals and purchase in order with actual costs', () => {
  const storage = new Map();
  let game = boot(storage);
  assert.equal(game.get('trialJournalEmpty').hidden, false);
  assert.equal(game.get('trialJournalList').children.length, 0);
  game.inspect(0);
  game.inspect(4);
  game.offer(1001);
  game.offer(1012);
  game.click('buyBtn');
  const [trade] = game.state().tradeJournal;
  assert.deepEqual([trade.number, trade.artifactId, trade.artifactName, trade.seller, trade.trait, trade.askingPrice],
    [1, 3, '바다 사원의 단검', '사정을 숨기는 상인', '신중', 1220]);
  assert.deepEqual(trade.actions.map(action => [action.kind, action.patienceBefore, action.patienceAfter,
    action.priceBefore, action.priceAfter]), [
    ['inspect', 4, 3, 1220, 1220], ['inspect', 3, 2, 1220, 1220],
    ['offer', 2, 1, 1220, 1030], ['offer', 1, 0, 1030, 1012]
  ]);
  assert.deepEqual(trade.actions.slice(0, 2).map(action => [action.tool, action.fee, action.clue]),
    game.state().events.filter(event => event.kind === 'inspect').map(event =>
      [event.detail.tool, event.detail.fee, event.detail.clue]));
  assert.deepEqual(trade.actions[2], {
    sequence: 4, kind: 'offer', amount: 1001, reaction: 'counter', counter: 1030,
    priceBefore: 1220, priceAfter: 1030, patienceBefore: 2, patienceAfter: 1
  });
  assert.deepEqual(trade.result, {
    sequence: 6, outcome: '구매', purchasePrice: 1012, actualValue: 1160, inspectionTotal: 130, net: 18
  });
  assert.deepEqual(game.get('result').children.map(node => node.textContent),
    ['1. 바다 사원의 단검', '구매', '순손익 +18G', '요약 닫기']);
  game.get('result').children[3].onclick();
  game.click('buyBtn');
  game.click('rejectBtn');
  assert.deepEqual(game.state().tradeJournal, [trade]);
  game = boot(storage);
  assert.deepEqual(game.state().tradeJournal, [trade]);
  game.get('trialJournalList').children[0].onclick();
  const detail = game.get('trialJournalDetail');
  assert.equal(detail.hidden, false);
  assert.match(detail.children[2].children[0].textContent, /검사비 30G/);
  assert.match(detail.children.at(-1).textContent, /총 검사비 130G · 순손익 \+18G/);
});

test('journal distinguishes pass and walkout and keeps the trade list in order', () => {
  const game = boot(new Map(), 7);
  game.inspect(0);
  game.click('rejectBtn');
  game.click('nextBtn');
  game.click('nextBtn');
  for (let i = 0; i < 4; i++) game.offer(1);
  const [passed, walked] = game.state().tradeJournal;
  assert.deepEqual([passed.number, passed.result.outcome, passed.result.purchasePrice, passed.result.net],
    [1, '거절', null, -30]);
  assert.deepEqual([walked.number, walked.result.outcome, walked.result.purchasePrice, walked.result.net],
    [2, '이탈', null, 0]);
  assert.deepEqual(walked.actions.map(action => action.reaction), ['reject', 'reject', 'reject', 'leave']);
  assert(walked.actions.every(action => !Object.hasOwn(action, 'counter')));
  assert(passed.result.sequence < walked.actions[0].sequence);
  assert.match(game.get('trialJournalList').children[0].textContent, /^1\..*자발적 포기$/);
  assert.match(game.get('trialJournalList').children[1].textContent, /^2\..*판매자 이탈$/);
});

test('old trial save resumes without backfilling any historical trades or actions', () => {
  const storage = new Map();
  let game = boot(storage);
  game.click('buyBtn');
  game.click('nextBtn');
  game.inspect(0);
  const old = game.state();
  delete old.tradeJournal;
  storage.set(trialKey, JSON.stringify(old));
  game = boot(storage);
  assert.equal(game.state().history.length, 1);
  assert.equal(game.get('trialJournalEmpty').hidden, false);
  game.inspect(1);
  game.click('rejectBtn');
  const [trade] = game.state().tradeJournal;
  assert.equal(game.state().tradeJournal.length, 1);
  assert.equal(trade.number, 2);
  assert.equal(trade.partial, true);
  assert.deepEqual(trade.actions.map(action => action.tool), ['B']);
  assert.deepEqual([trade.result.inspectionTotal, trade.result.net], [80, -80]);
  game.click('resetBtn');
  assert.equal(game.get('trialJournalEmpty').hidden, false);
  assert.equal(game.get('trialJournalList').children.length, 0);
});

test('loopback serves the playable trial HTML', async () => {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    const html = await response.text();
    assert.match(html, /V2-WIDE 시험판/);
    assert.match(html, /감정사의 거래 일지/);
    assert.match(html, /dungeon_appraiser_trial_v2_wide_1/);
    assert.doesNotMatch(html, /dungeon_appraiser_v06f_item_pool_v1/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
