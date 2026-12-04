// The journal captures trial events as they happen, before the normal save write.
const recordGameEvent = event;
event = function (kind, detail) {
  if (['start', 'inspect', 'offer', 'finish'].includes(kind)) {
    const number = state.index + 1;
    const records = (state.tradeJournal ??= []);
    let trade = records.find(entry => entry.number === number);
    if (!trade) {
      const item = current();
      trade = {
        number, artifactId: item.id, artifactName: item.name,
        seller: item.seller, trait: item.trait, askingPrice: item.ask,
        partial: kind !== 'start', actions: [], result: null
      };
      records.push(trade);
    }
    const sequence = state.events.length + 1;
    if (kind === 'inspect' || kind === 'offer') {
      const inspection = kind === 'inspect';
      trade.actions.push({
        sequence, kind,
        ...(inspection ? { tool: detail.tool, fee: detail.fee, clue: detail.clue } : {
          amount: detail.amount, reaction: detail.reaction,
          ...(detail.reaction === 'counter' ? { counter: detail.counter } : {})
        }),
        priceBefore: inspection ? state.price : detail.price_before, priceAfter: state.price,
        patienceBefore: state.pat + 1, patienceAfter: state.pat
      });
    } else if (kind === 'finish' && !trade.result) {
      trade.result = {
        sequence, outcome: detail.outcome, purchasePrice: detail.outcome === '구매' ? detail.price : null,
        actualValue: current().value, inspectionTotal: detail.inspection_cost, net: detail.net
      };
    }
  }
  recordGameEvent(kind, detail);
};

const outcomes = { 구매: '구매', 거절: '자발적 포기', 이탈: '판매자 이탈' };
const reactions = { accept: '수락', counter: '역제안', reject: '거절', leave: '거절 후 이탈' };
let selectedTrade;
let dismissedSummary;

function journalElement(tag, content, className) {
  const element = document.createElement(tag);
  element.textContent = content;
  if (className) element.className = className;
  return element;
}

function signedGold(value) {
  return (value > 0 ? '+' : '') + fmt(value);
}

function renderJournal() {
  const records = (state.tradeJournal ?? []).filter(trade => trade.result || trade.actions.length);
  const trade = records.find(record => record.number === selectedTrade);
  const list = $('trialJournalList');
  const detail = $('trialJournalDetail');
  $('trialJournalEmpty').hidden = records.length > 0;
  list.replaceChildren(...records.map(record => {
    const outcome = record.result ? outcomes[record.result.outcome] : '진행 중';
    const button = journalElement('button', `${record.number}. ${record.artifactName} · ${outcome}`);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(record === trade));
    button.onclick = () => {
      selectedTrade = record.number;
      renderJournal();
      list.children[records.indexOf(record)].focus();
    };
    return button;
  }));
  detail.hidden = !trade;
  detail.replaceChildren();
  if (!trade) return;
  detail.append(
    journalElement('h3', `${trade.number}. ${trade.artifactName}`),
    journalElement('p', `유물 ID ${trade.artifactId} · 판매자 ${trade.seller} (${trade.trait}) · 최초 희망가 ${fmt(trade.askingPrice)}`)
  );
  if (trade.partial) detail.append(journalElement('p', '이 거래는 일지 추가 이후 발생한 행동부터 표시합니다.', 'hint'));
  const steps = journalElement('ol', '', 'trial-journal-steps');
  for (const action of trade.actions) {
    const description = action.kind === 'inspect'
      ? `${action.tool} ${LABEL[action.tool]} · 검사비 ${fmt(action.fee)} · ${action.clue}`
      : `제안 ${fmt(action.amount)} · ${reactions[action.reaction]}`
        + (action.reaction === 'counter' ? ` ${fmt(action.counter)}` : '');
    steps.append(journalElement('li', `${description} · 가격 ${fmt(action.priceBefore)} → ${fmt(action.priceAfter)} · 인내심 ${action.patienceBefore} → ${action.patienceAfter}`));
  }
  detail.append(steps);
  if (trade.result) {
    const { outcome, purchasePrice, actualValue, inspectionTotal, net } = trade.result;
    const purchase = purchasePrice === null ? '미구매' : `구매가 ${fmt(purchasePrice)}`;
    detail.append(journalElement('p', `${outcomes[outcome]} · ${purchase} · 실제 가치 ${fmt(actualValue)} · 총 검사비 ${fmt(inspectionTotal)} · 순손익 ${signedGold(net)}`));
  }
}

const renderTrade = render;
render = function () {
  renderTrade();
  renderJournal();
  if (!state.finished) return;
  const summary = $('result');
  summary.replaceChildren();
  const record = state.history.at(-1);
  const key = `${state.sessionId}:${record.case}`;
  if (dismissedSummary === key) {
    summary.classList.add('hidden');
    return;
  }
  const close = journalElement('button', '요약 닫기');
  close.type = 'button';
  close.onclick = () => {
    dismissedSummary = key;
    summary.classList.add('hidden');
    $('nextBtn').focus();
  };
  summary.append(
    journalElement('h3', `${record.case}. ${record.item}`),
    journalElement('p', outcomes[record.outcome]),
    journalElement('p', `순손익 ${signedGold(record.net)}`),
    close
  );
};

const resetTrial = reset;
reset = function () {
  selectedTrade = undefined;
  dismissedSummary = undefined;
  resetTrial();
};
