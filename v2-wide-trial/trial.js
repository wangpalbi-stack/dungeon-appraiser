// This script is injected into the isolated trial page before the original bootstrap.
const trialCatalog = catalog('v2-wide');
for (const item of CASES) Object.assign(item, trialCatalog.get(item.id));

const originalStartCase = startCase;
startCase = function () {
  state.negotiationCuts = 0;
  $('offer').value = '';
  originalStartCase();
};

const originalRender = render;
render = function () {
  originalRender();
  $('seller').textContent = `[${current().trait}] ${$('seller').textContent}`;
  $('offer').max = String(state.price);
  $('offer').step = '1';
  $('offer').disabled = state.finished || state.pat === 0 || state.accepted;
  $('offerBtn').disabled = $('offer').disabled;
  if (state.accepted && !state.finished) {
    $('priceNote').textContent = `판매자가 ${fmt(state.price)}을 수락했습니다. 이 가격에 구매하거나 거래를 거절할 수 있습니다.`;
  }
};

offer = function () {
  if (state.finished || state.accepted || state.pat === 0) return;
  const amount = Number($('offer').value);
  const before = state.price;
  const attempt = {
    item: current(), gold: state.gold, price: before, pat: state.pat,
    cuts: state.negotiationCuts, locked: false, outcome: null
  };
  const reaction = negotiate(attempt, amount);
  if (reaction === 'invalid') {
    event('invalid_offer', { amount: $('offer').value, reason: 'invalid amount or insufficient funds' });
    say(`1G 이상, 현재 거래 가격 ${fmt(before)} 이하, 보유 자금 이내의 정수 금액을 입력하세요.`);
    return;
  }
  state.pat = attempt.pat;
  state.price = attempt.price;
  state.negotiationCuts = attempt.cuts;
  state.accepted = attempt.locked;
  state.offers++;
  const messages = {
    accept: `“${fmt(amount)}에 거래하죠.” 제안 수락.`,
    counter: `“${fmt(attempt.price)}에 거래할 수 있습니다.” 역제안.`,
    reject: `“그 가격은 어렵습니다.” 현재 가격 ${fmt(before)} 유지.`,
    leave: '판매자가 제안을 받아들이지 않고 떠났습니다.'
  };
  const detail = {
    amount, reaction, accepted: attempt.locked, price_before: before, price_after: attempt.price
  };
  if (reaction === 'counter') detail.counter = attempt.price;
  state.logs.push(messages[reaction]);
  // Save the offer and resulting walkout together so a reload cannot strand the deal.
  if (reaction === 'leave') {
    const save = persist;
    persist = () => {};
    try {
      event('offer', detail);
      finish('이탈', 0);
    } finally {
      persist = save;
      persist();
    }
    return;
  }
  event('offer', detail);
  render();
};
