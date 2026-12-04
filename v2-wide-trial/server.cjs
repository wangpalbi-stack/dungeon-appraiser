const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function section(source, start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first + start.length);
  if (first < 0 || last < 0) throw new Error(`Trial source section missing: ${start}`);
  return source.slice(first, last);
}

function replaceRequired(source, text, replacement) {
  if (!source.includes(text)) throw new Error(`Trial integration point missing: ${text}`);
  return source.replace(text, replacement);
}

function buildTrial() {
  const original = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const simulator = fs.readFileSync(path.join(root, 'balance-simulator.cjs'), 'utf8');
  const browserScript = fs.readFileSync(path.join(__dirname, 'trial.js'), 'utf8');
  const journal = fs.readFileSync(path.join(__dirname, 'journal.js'), 'utf8');
  // Reuse the simulated catalog and negotiation transition verbatim.
  const catalog = section(simulator, '  const profiles = {', '  function open(item, gold)');
  const negotiate = section(simulator, '  function negotiate(state, bid)', '  function inspectV2');
  const trial = `{
    const game = { cases: CASES };
    ${catalog}
    ${negotiate}
    ${browserScript}
    ${journal}
  }
  `;
  const boot = "$('offerBtn').onclick=offer";
  section(original, boot, '</script>');
  let page = replaceRequired(original, "const SAVE_KEY='dungeon_appraiser_v06f_item_pool_v1';",
    "const SAVE_KEY='dungeon_appraiser_trial_v2_wide_1';");
  page = replaceRequired(page, "const SESSION_VERSION='0.6f-variety1';",
    "const SESSION_VERSION='trial-v2-wide-1';");
  page = replaceRequired(page, '</style>', `
    .trial-journal { margin-top: 18px; }
    .trial-journal summary { cursor: pointer; }
    .trial-journal-list { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0; }
    .trial-journal-list button[aria-pressed="true"] { outline: 2px solid #cbb57c; }
    .trial-journal-steps { padding-inline-start: 1.4em; }
    .trial-journal-steps li + li { margin-top: 8px; }
  </style>`);
  page = replaceRequired(page, '<footer>', `
    <details id="trialJournal" class="panel trial-journal">
      <summary>감정사의 거래 일지</summary>
      <p id="trialJournalEmpty" class="hint">아직 기록된 거래가 없습니다.</p>
      <div id="trialJournalList" class="trial-journal-list" role="group" aria-label="기록된 거래"></div>
      <section id="trialJournalDetail" aria-label="선택한 거래 기록" hidden></section>
    </details>
    <footer>`);
  return page
    .replace('<title>Dungeon Appraiser', '<title>V2-wide Trial · Dungeon Appraiser')
    .replace('DUNGEON APPRAISER · v0.6-F 30종 유물', 'DUNGEON APPRAISER · V2-WIDE 시험판')
    .replace(boot, () => trial + boot);
}

function createServer() {
  const html = buildTrial();
  return http.createServer((request, response) => {
    if (request.url !== '/' || !['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store'
    }).end(request.method === 'HEAD' ? undefined : html);
  });
}

if (require.main === module) {
  const port = Number(process.argv[2] ?? 8765);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port');
  createServer().listen(port, '127.0.0.1', () => {
    console.log(`Dungeon Appraiser v2-wide trial: http://127.0.0.1:${port}/`);
  });
}

module.exports = { buildTrial, createServer };
