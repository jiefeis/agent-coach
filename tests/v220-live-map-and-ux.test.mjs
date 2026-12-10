import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const product = process.env.COACH_PRODUCT || repo;
const checker = path.join(product, '工具/coach-check.mjs');
const renderer = path.join(product, '工具/eli5-report.mjs');
const windows = { skip: process.platform !== 'win32' };
const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coach-v220-')));
after(() => fs.rmSync(temp, { recursive: true, force: true }));

const psEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PSMODULEPATH'));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const put = (dir, rel, val) => {
  const f = path.join(dir, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, val);
};
const fresh = (name) => fs.mkdtempSync(path.join(temp, name + '-'));
const verdict = (text) => text.split(/\r?\n/, 1)[0].split('｜').at(-1);
const receiptTag = '本批核验 ';
const islandRe = /<script type="application\/json" id="coach-live-map-meta">([^\n]+)<\/script>/;
const liveMeta = (dir) => JSON.parse(islandRe.exec(read(dir, 'docs/run-flow.html'))[1]);

function unpack(zip, dest) {
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '$ErrorActionPreference="Stop"; Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($env:V220_ZIP,$env:V220_DEST)'],
    { env: { ...psEnv, V220_ZIP: zip, V220_DEST: dest } });
}

function runTool(cmd, dir, args = [], script = checker) {
  const r = spawnSync(process.execPath, [script, cmd, dir, ...args], { encoding: 'utf8', timeout: 50000 });
  assert.ifError(r.error);
  return r;
}

function execTool(cmd, dir, args = [], expectedVerdict = null, script = checker) {
  const r = runTool(cmd, dir, args, script);
  assert.equal(r.status, 0, `${cmd} failed: ${r.stderr}\n${r.stdout}`);
  const file = path.join(dir, 'docs/check', cmd + '.txt');
  const body = fs.readFileSync(file, 'utf8');
  if (expectedVerdict) assert.equal(verdict(body), expectedVerdict, `${cmd}\n${body}`);
  return { ...r, body };
}

function requirePlaywright(t) {
  const value = process.env.AGENT_COACH_TEST_PLAYWRIGHT;
  if (value) return value;
  assert.ok(!process.env.AGENT_COACH_DIAG_EVIDENCE && !(process.env.AGENT_COACH_TEST_RELEASE || process.env.CI),
    '正式验收必须设置 AGENT_COACH_TEST_PLAYWRIGHT');
  t.skip('未设置 AGENT_COACH_TEST_PLAYWRIGHT');
}

function buildStepsProject(name, stepsRows, { draw = true, param = '', version = 'v2.2.0' } = {}) {
  const dir = fresh(name);
  execTool('init', dir, [], '通过');
  const pattern = param ? '价格-<报告周>.csv；本次 ' + param : '价格.csv';
  const sample = 'inputs\\01-认出输入\\价格' + (param ? '-' + param : '') + '.csv';
  put(dir, 'docs/PROJECT_INDEX.md', `当前站：4 一步一票\n搭建教练版本：${version}\n## 已确认\n`);
  put(dir, 'AGENTS.md', `# ${name}\n## 步骤\n共 ${stepsRows.length} 步。\n`);
  put(dir, 'README.md', `# ${name}\n`);
  put(dir, 'docs/INTAKE.md', '## ⑥ 架构推荐\n信号：固定\n架构：固定流程（Workflow／编排组织类，单 Agent）\n因为：固定\n第一版：按表\n');
  put(dir, 'docs/run-flow.md', [
    '# 运行表：' + name,
    '本轮图：' + (draw ? '出图' : '不画图'),
    '流程就这样：2026-12-09',
    '## 输入清单',
    '| 输入 N | 放哪 | 文件名规则 | 必须有的栏目（含单位；缺栏目怎么办） | 一次几份 | 样例文件 | 反例文件 |',
    '|---|---|---|---|---|---|---|',
    `| 输入 1 | inputs\\01-认出输入\\ | ${pattern} | 价格（元/吨），缺列就停 | 一份 | ${sample} | — |`,
    '## 运行表',
    '| 第几步 | 谁做 | 从哪拿 | 做什么 | 放到哪 | 你要判断什么 |',
    '|---|---|---|---|---|---|',
    ...stepsRows.map((r) => '| ' + r.join(' | ') + ' |'),
    '',
  ].join('\n'));
  put(dir, sample, '价格\n16200\n16800\n17100\n17200\n');
  const matData = '价格\n16200\n16800\n17100\n17200\n';
  put(dir, 'materials\\价格.csv', matData);
  put(dir, 'docs/check/materials-基线.txt', `materials 基线｜2026-12-09｜第 1 站｜文件｜字节｜SHA-256\nmaterials\\价格.csv｜${Buffer.byteLength(matData)}｜${sha(matData)}\n`);
  return { dir, sample, rows: stepsRows, param };
}

function makeTicketDraft(row, {
  from = row[2], to = row[4], what = row[3], how = null,
  listStep = false, leadingZero = false, omitIO = false, omitWhat = false,
  sample = null, val = null, source = '样例清点确认：4 条',
  badSample = null, why = '已拦截：缺价格列', checks = null,
  confirm = null, result = '',
} = {}) {
  const n = row[0].padStart(2, '0');
  const p = listStep ? '- ' : '';
  const stepNo = leadingZero ? n : row[0];
  const badOut = `work\\${n}-坏输入\\结果.txt`;
  const selfChecks = checks ?? [
    val ? `- ${to} 含 ${val}` : `- 有 ${to}`,
    `- ${badOut} 含 ${why}`,
  ];
  return [
    `# 票 ${n}：${row[3].split('：')[0]}`,
    `## 这一步（照运行表第 ${stepNo} 行）`,
    ...(omitIO ? [] : [`${p}从哪拿：${from}`, `${p}放到哪：${to}`]),
    ...(omitWhat ? [] : [`${p}做什么：${what}`]),
    ...(how ? [`${p}怎么做：${how}`] : []),
    '## 验收单（第 1 版）',
    ...(sample ? [`- 用哪份样例：${sample}`] : []),
    ...(val ? [`- 应得结果：${val}`] : []),
    `- 预期值来源：${source}`,
    ...(badSample ? [`- 应判错的例子：${badSample}｜${why}`] : []),
    '### AI 自检',
    ...selfChecks,
    '## 确认记录',
    ...(confirm ? [`- 第 1 次确认（第 1 版）：2026-12-09｜${confirm}`] : ['']),
    '## 结果',
    result,
  ].join('\n');
}

function runAndAcceptStep(proj, row, { param = '', confirm = '就这样跑', listStep = false, leadingZero = false, omitIO = false } = {}) {
  const { dir, sample } = proj;
  const n = row[0].padStart(2, '0');
  const target = row[4];
  const badSample = `work\\${n}-坏输入\\坏样例.csv`;
  const badOut = `work\\${n}-坏输入\\结果.txt`;
  const script = `scripts\\${n}_步骤.js`;
  const val = `实测值${n}：4`;
  const why = `已拦截${n}：缺价格列`;
  put(dir, badSample, '单位\n元\n');
  put(dir, target, (param ? `参数｜报告周：${param}\n` : '') + val + '\n');
  put(dir, badOut, why + '\n');
  put(dir, script, '// step script\n');
  const ticketBody = makeTicketDraft(row, {
    how: `写程序（${script}）`, listStep, leadingZero, omitIO, sample, val,
    source: n === '01' ? '样例清点确认：共 4 条' : '边界小样核定：4 条对得上',
    badSample, why,
  });
  const rel = `docs/tickets/${n}-${row[3].split('：')[0]}.md`;
  put(dir, rel, ticketBody);
  execTool('ticket', dir, [n], '通过');
  const confirmed = ticketBody.replace('## 确认记录\n', `## 确认记录\n- 第 1 次确认（第 1 版）：2026-12-09｜${confirm}\n`)
    + '### 第 1 轮｜按第 1 次确认（第 1 版）\n'
    + '实跑取样 ' + JSON.stringify([sample, target, val, badSample, badOut, why]) + '\n';
  put(dir, rel, confirmed);
  const res = execTool('accept', dir, [n], '通过');
  const receipt = res.body.split(/\r?\n/).find((l) => l.startsWith(receiptTag));
  assert.ok(receipt, `票 ${n} accept 未输出 本批核验 行:\n${res.body}`);
  put(dir, rel, confirmed + res.body.split(/\r?\n/, 1)[0] + '\n' + receipt + '\n');
  return { rel, receipt, target, val };
}

test('V22-01 已过票 1–6 微调运行表「做什么」措辞不亮活地图假红灯、不漏写 VERIFY_ROW、scan 仍出黄灯且图内红灯给提醒', windows, () => {
  const rows = [
    ['1', 'AI照规矩', '输入 1', '认出输入：读取当批报价表。依据：例 1', 'work\\01-认出.txt', '—'],
    ['2', 'AI照规矩', 'work\\01-认出.txt', '清洗数据：剔除空行与小计。依据：例 1', 'work\\02-清洗.txt', '—'],
    ['3', 'AI照规矩', 'work\\02-清洗.txt', '分组归类：按品类归并明细。依据：例 2', 'work\\03-归类.txt', '—'],
    ['4', 'AI照规矩', 'work\\03-归类.txt', '算日均价：求四日价格均值。依据：例 2', 'work\\04-均价.txt', '—'],
    ['5', 'AI照规矩', 'work\\04-均价.txt', '检查异常：核对波动边界值。依据：例 2', 'work\\05-异常.txt', '—'],
    ['6', 'AI照规矩', 'work\\05-异常.txt', '整理输出：生成周报文本稿。依据：例 2', 'output\\06-周报.txt', '—'],
    ['7', '你', 'output\\06-周报.txt', '人工签收：最终核对交付。依据：例 3', '—', '对数字｜账实相符｜不对退回第6步'],
  ];
  const proj = buildStepsProject('六票微调', rows);
  execTool('flow', proj.dir, [], '通过');
  const tickets = [];
  for (let i = 0; i < 6; i++) tickets.push(runAndAcceptStep(proj, rows[i]));
  execTool('flow', proj.dir, ['--refresh'], '通过');
  assert.deepEqual(liveMeta(proj.dir).steps.slice(0, 6).map((s) => s[2]), new Array(6).fill('verified'));

  // 微调运行表第 1-6 步「做什么」措辞，票面留原非空「做什么」
  let flowText = read(proj.dir, 'docs/run-flow.md');
  for (let i = 0; i < 6; i++) {
    flowText = flowText.replace(rows[i][3], rows[i][3] + '（措辞润色）');
  }
  put(proj.dir, 'docs/run-flow.md', flowText);

  // 未重跑 accept 前刷新活地图，绝不报「这张单和运行表对不上」红灯
  execTool('flow', proj.dir, ['--refresh'], '通过');
  assert.ok(liveMeta(proj.dir).steps.slice(0, 6).every((s) => s[2] !== 'blocked'));

  for (let i = 0; i < 6; i++) {
    const n = String(i + 1).padStart(2, '0');
    const acc = execTool('accept', proj.dir, [n], '通过');
    assert.match(acc.body, /^· .*做什么/m, acc.body);
    const receipt = acc.body.split(/\r?\n/).find((l) => l.startsWith(receiptTag));
    assert.ok(receipt, `票 ${n} 修改「做什么」措辞后漏写 VERIFY_ROW:\n${acc.body}`);
    const tRel = tickets[i].rel;
    const oldBody = read(proj.dir, tRel).split(/\r?\n/).filter((l) => !l.includes('｜accept｜票 ') && !l.startsWith(receiptTag)).join('\n');
    put(proj.dir, tRel, oldBody + '\n' + acc.body.split(/\r?\n/, 1)[0] + '\n' + receipt + '\n');
  }
  const refreshed = execTool('flow', proj.dir, ['--refresh'], '通过');
  assert.doesNotMatch(refreshed.body, /图内有红灯卡点/);
  const metaAfter = liveMeta(proj.dir);
  assert.deepEqual(metaAfter.steps.slice(0, 6).map((s) => s[2]), new Array(6).fill('verified'));

  // 守住 审计4：scan 仍对「做什么」差异出黄灯「票面待核」
  const scanOut = fresh('六票微调体检');
  const sc = execTool('scan', scanOut, [proj.dir], '通过');
  assert.match(sc.body, /^· 内容①：票 01"做什么"差异未核/m, sc.body);
  const scanHtml = read(scanOut, 'docs/check/scan-map.html');
  const scanSteps = JSON.parse(/<script type="application\/json" id="scan-data">([^\n]+)<\/script>/.exec(scanHtml)[1]);
  assert.equal(scanSteps[0].state, 'yellow');
  assert.ok(scanSteps[0].facts.some((f) => f.title === '票面待核'));

  // 若图内存在真实 blocked 卡点且字节一致，flow 必须补 note 提醒
  put(proj.dir, 'work\\01-认出.txt', '被改坏且不含实测值\n');
  execTool('flow', proj.dir, ['--refresh'], '通过');
  assert.equal(liveMeta(proj.dir).steps[0][2], 'blocked');
  const sameFlow = execTool('flow', proj.dir, [], '通过');
  assert.match(sameFlow.body, /^· 图内有红灯卡点，请先查明对应步骤$/m, sameFlow.body);
});

test('V22-02 列表字段、前导零步号、compareIO pending 黄灯映射与无读写字段兼容', windows, () => {
  const rows = [
    ['1', 'AI照规矩', '输入 1', '认出输入：读取当批报价表。依据：例 1', 'work\\01-认出.txt', '—'],
    ['2', 'AI照规矩', 'work\\01-认出.txt', '清洗数据：整理表格。依据：例 1', 'work\\02-清洗.txt', '—'],
    ['3', '你', 'work\\02-清洗.txt', '人工签收：查看交付。依据：例 2', '—', '核数字｜一致｜不对退回第2步'],
  ];
  const proj = buildStepsProject('口径统一', rows);
  execTool('flow', proj.dir, [], '通过');

  // 1) 列表行 - 从哪拿： / - 放到哪： + 前导零 第 01 行
  runAndAcceptStep(proj, rows[0], { listStep: true, leadingZero: true });
  execTool('flow', proj.dir, ['--refresh'], '通过');
  assert.equal(liveMeta(proj.dir).steps[0][2], 'verified');

  // 2) compareIO pending 映射为黄灯 pending（读写待核），且 scan 不误升 red
  const pendingTicket = makeTicketDraft(rows[1], {
    from: 'work\\01-认出.txt（或参考样例）', listStep: true, leadingZero: true,
    sample: proj.sample, val: '实测值02：4', source: '边界小样核定：4 条对得上',
    badSample: 'work\\02-坏输入\\坏样例.csv', why: '已拦截02：缺价格列', confirm: '就这样跑',
  });
  put(proj.dir, 'docs/tickets/02-清洗数据.md', pendingTicket);
  execTool('flow', proj.dir, ['--refresh'], '通过');
  const s2 = liveMeta(proj.dir).steps[1];
  assert.equal(s2[2], 'pending', JSON.stringify(s2));
  assert.match(s2[3], /读写待核/);
  const scanDir = fresh('pending体检');
  execTool('scan', scanDir, [proj.dir], '通过');
  const scanSteps = JSON.parse(/<script type="application\/json" id="scan-data">([^\n]+)<\/script>/.exec(read(scanDir, 'docs/check/scan-map.html'))[1]);
  assert.equal(scanSteps[1].state, 'yellow', JSON.stringify(scanSteps[1]));

  // 3) 最小旧票省略 从哪拿 / 放到哪 (value == null) 不判 blocked
  runAndAcceptStep(proj, rows[1], { omitIO: true });
  execTool('flow', proj.dir, ['--refresh'], '通过');
  assert.equal(liveMeta(proj.dir).steps[1][2], 'verified');

  // 4) 快跑档兼容 - 怎么做：写程序（scripts\01_认出输入.js）
  const fastProj = buildStepsProject('快跑列表字段', rows);
  execTool('flow', fastProj.dir, [], '通过');
  put(fastProj.dir, 'docs/PROJECT_INDEX.md', '当前站：4 一步一票\n搭建教练版本：v2.2.0\n## 已确认\n- 快跑批次：2026-12-09｜01@1、02@1｜按快跑档推进\n');
  put(fastProj.dir, 'scripts\\01_认出输入.js', '// step 1 fast\n');
  put(fastProj.dir, 'work\\01-认出.txt', '实测值01：4\n');
  put(fastProj.dir, 'work\\01-坏输入\\坏样例.csv', '单位\n元\n');
  put(fastProj.dir, 'work\\01-坏输入\\结果.txt', '已拦截01：缺价格列\n');
  const fastDraft = makeTicketDraft(rows[0], {
    how: '写程序（scripts\\01_认出输入.js）', listStep: true, sample: fastProj.sample,
    val: '实测值01：4', source: '样例清点确认：共 4 条', badSample: 'work\\01-坏输入\\坏样例.csv',
    why: '已拦截01：缺价格列',
  });
  put(fastProj.dir, 'docs/tickets/01-认出输入.md', fastDraft);
  execTool('ticket', fastProj.dir, ['01'], '通过');
  const fastConfirmed = fastDraft.replace('## 确认记录\n', '## 确认记录\n- 第 1 次确认（第 1 版）：2026-12-09｜按快跑档推进\n')
    + '### 第 1 轮｜按第 1 次确认（第 1 版）\n'
    + '实跑取样 ' + JSON.stringify([fastProj.sample, 'work\\01-认出.txt', '实测值01：4', 'work\\01-坏输入\\坏样例.csv', 'work\\01-坏输入\\结果.txt', '已拦截01：缺价格列']) + '\n';
  put(fastProj.dir, 'docs/tickets/01-认出输入.md', fastConfirmed);
  const fastAcc = execTool('accept', fastProj.dir, ['01'], '通过');
  const fastReceipt = fastAcc.body.split(/\r?\n/).find((l) => l.startsWith(receiptTag));
  assert.ok(fastReceipt, `快跑列表字段 accept 未输出 本批核验 行:\n${fastAcc.body}`);
  put(fastProj.dir, 'docs/tickets/01-认出输入.md', fastConfirmed + fastAcc.body.split(/\r?\n/, 1)[0] + '\n' + fastReceipt + '\n');
  execTool('flow', fastProj.dir, ['--refresh'], '通过');
  assert.equal(liveMeta(fastProj.dir).steps[0][2], 'verified');
});

test('V22-03 二进制主产物安全处理：无参放行、有参明确中文拦截、并列文本摘要核验通过', windows, () => {
  const xlsxBytes = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x00, 0x01]), Buffer.from('binary xlsx')]);
  const pdfBytes = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from([0xff, 0xfe, 0xfd, 0x00]), Buffer.from('binary pdf')]);
  const setupStep1 = (name, out, bytes, { draw = false, param = '', version = 'v2.2.0', val = '共 4 条', source = '样例清点确认：4 条', fileRel = out, sampleOut = null, round = false } = {}) => {
    const rows = [
      ['1', 'AI照规矩', '输入 1', '认出输入：输出周报。依据：例 1', out, '—'],
      ['2', '你', out, '人工签收：核对。依据：例 2', '—', '核对｜对｜不对退回第1步'],
    ];
    const proj = buildStepsProject(name, rows, { draw, param, version });
    if (draw) execTool('flow', proj.dir, [], '通过');
    put(proj.dir, fileRel, bytes);
    put(proj.dir, 'work\\01-坏输入\\坏样例.csv', '单位\n元\n');
    put(proj.dir, 'work\\01-坏输入\\结果.txt', '已拦截：缺价格列\n');
    put(proj.dir, 'scripts\\01_步骤.js', '// step 1\n');
    const draft = makeTicketDraft(rows[0], {
      how: '写程序（scripts\\01_步骤.js）', sample: proj.sample, val, source,
      badSample: 'work\\01-坏输入\\坏样例.csv',
      checks: [`- 有 ${fileRel}`, '- work\\01-坏输入\\结果.txt 含 已拦截：缺价格列'],
    });
    put(proj.dir, 'docs/tickets/01-认出输入.md', draft);
    execTool('ticket', proj.dir, ['01'], '通过');
    const roundLine = round || sampleOut ? '### 第 1 轮｜按第 1 次确认（第 1 版）\n' : '';
    const sampleLine = sampleOut ? '实跑取样 ' + JSON.stringify([proj.sample, sampleOut, val, 'work\\01-坏输入\\坏样例.csv', 'work\\01-坏输入\\结果.txt', '已拦截：缺价格列']) + '\n' : '';
    put(proj.dir, 'docs/tickets/01-认出输入.md', draft.replace('## 确认记录\n', '## 确认记录\n- 第 1 次确认（第 1 版）：2026-12-09｜就这样跑\n') + roundLine + sampleLine);
    return { proj, draft };
  };

  // 1) 无周期批次参数（names.size === 0）：单文件 .xlsx 与 .pdf 均通过
  for (const [ext, bytes] of [['xlsx', xlsxBytes], ['pdf', pdfBytes]]) {
    const { proj } = setupStep1('无参二进制-' + ext, `output\\01-周报.${ext}`, bytes, { val: '已生成', source: '样例清点确认：生成交付文件' });
    execTool('accept', proj.dir, ['01'], '通过');
  }

  // 2) 有周期批次参数（names.size > 0）且纯二进制：拦截并给出明确中文指引
  const outXlsx = 'output\\01-周报.xlsx';
  const { proj: paramProj, draft: paramTicket } = setupStep1('有参二进制', outXlsx, xlsxBytes, { param: 'W45' });
  const blocked = execTool('accept', paramProj.dir, ['01'], '不通过');
  assert.match(blocked.body, /主产物为二进制文件，无法直接核对本批参数（报告周）；请在“放到哪”并列一份文本\/HTML 核对摘要标明本批参数（若“放到哪”是目录，请在“实跑取样”第 2 项指向该摘要文件）/, blocked.body);

  // 3) 并列文本核对摘要 output\01-周报.xlsx、output\01-核对摘要.md：正常核对参数通过，错批仍拦截
  const summaryRel = 'output\\01-核对摘要.md';
  const bothOut = `${outXlsx}、${summaryRel}`;
  put(paramProj.dir, 'docs/run-flow.md', read(paramProj.dir, 'docs/run-flow.md').replaceAll(outXlsx, bothOut));
  const summaryDraft = paramTicket.replace(`放到哪：${outXlsx}`, `放到哪：${bothOut}`).replace(`- 有 ${outXlsx}`, `- 有 ${outXlsx}\n- ${summaryRel} 含 共 4 条`);
  put(paramProj.dir, 'docs/tickets/01-认出输入.md', summaryDraft);
  execTool('ticket', paramProj.dir, ['01'], '通过');
  put(paramProj.dir, 'docs/tickets/01-认出输入.md', summaryDraft.replace('## 确认记录\n', '## 确认记录\n- 第 1 次确认（第 1 版）：2026-12-09｜就这样跑\n'));
  put(paramProj.dir, summaryRel, '参数｜报告周：W45\n共 4 条\n');
  execTool('accept', paramProj.dir, ['01'], '通过');
  put(paramProj.dir, summaryRel, '参数｜报告周：W44\n共 4 条\n');
  const wrongBatch = execTool('accept', paramProj.dir, ['01'], '不通过');
  assert.match(wrongBatch.body, /报告周 应为 W45，实见 W44/, wrongBatch.body);

  // 4) ① 产物为目录且 实跑取样[1] 指向目录下 .xlsx：报目录摘要指引；改指摘要后通过
  const dirOut = 'output\\01-周报\\';
  const dirXlsx = 'output\\01-周报\\结果.xlsx';
  const { proj: dirProj, draft: dirTicket } = setupStep1('目录二进制', dirOut, xlsxBytes, { param: 'W45', fileRel: dirXlsx, sampleOut: dirXlsx });
  const dirBlocked = execTool('accept', dirProj.dir, ['01'], '不通过');
  assert.match(dirBlocked.body, /若“放到哪”是目录，请在“实跑取样”第 2 项指向该摘要文件/, dirBlocked.body);

  const dirSummary = 'output\\01-周报\\核对摘要.md';
  put(dirProj.dir, dirSummary, '参数｜报告周：W45\n共 4 条\n');
  const dirTicketOk = dirTicket.replace(`- 有 ${dirXlsx}`, `- 有 ${dirXlsx}\n- ${dirSummary} 含 共 4 条`);
  put(dirProj.dir, 'docs/tickets/01-认出输入.md', dirTicketOk);
  execTool('ticket', dirProj.dir, ['01'], '通过');
  put(dirProj.dir, 'docs/tickets/01-认出输入.md', dirTicketOk.replace('## 确认记录\n', '## 确认记录\n- 第 1 次确认（第 1 版）：2026-12-09｜就这样跑\n')
    + '### 第 1 轮｜按第 1 次确认（第 1 版）\n'
    + '实跑取样 ' + JSON.stringify([dirProj.sample, dirSummary, '共 4 条', 'work\\01-坏输入\\坏样例.csv', 'work\\01-坏输入\\结果.txt', '已拦截：缺价格列']) + '\n');
  execTool('accept', dirProj.dir, ['01'], '通过');

  // 5) ② OLE 头 (.wps / .xls) 与未知二进制 (.dat) 统一走清晰中文摘要指引，不泄出 encoded data was not valid
  const oleBytes = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0xff, 0xfe]), Buffer.from('binary ole')]);
  const rawBinBytes = Buffer.from([0xff, 0xfe, 0x00, 0x80, 0x90, 0xa0]);
  for (const [ext, bytes] of [['wps', oleBytes], ['xls', oleBytes], ['dat', rawBinBytes]]) {
    const { proj: bProj } = setupStep1('魔数兜底-' + ext, `output\\01-周报.${ext}`, bytes, { param: 'W45' });
    const bBlocked = execTool('accept', bProj.dir, ['01'], '不通过');
    assert.match(bBlocked.body, /主产物为二进制文件，无法直接核对本批参数（报告周）；请在“放到哪”并列一份文本\/HTML 核对摘要标明本批参数/, bBlocked.body);
    assert.doesNotMatch(bBlocked.body, /encoded data was not valid/i, bBlocked.body);
  }

  // 6) ③ 老项目（v2.0.0，allowMissing=true）带批次参数单文件 .xlsx 不报红灯退化，scan 也不误判 red
  const { proj: legacyProj } = setupStep1('老项目二进制', outXlsx, xlsxBytes, { param: 'W45', version: 'v2.0.0', round: true });
  execTool('accept', legacyProj.dir, ['01'], '通过');
  const legacyScan = fresh('老项目二进制体检');
  execTool('scan', legacyScan, [legacyProj.dir], '通过');
  const legacyScanSteps = JSON.parse(/<script type="application\/json" id="scan-data">([^\n]+)<\/script>/.exec(read(legacyScan, 'docs/check/scan-map.html'))[1]);
  assert.notEqual(legacyScanSteps[0].state, 'red', JSON.stringify(legacyScanSteps[0]));

  // 7) ④ 无参单文件 .xlsx 写了 实跑取样 指向 .xlsx 自身：flow --refresh 明确中文摘要提示（非裸 不是 UTF-8）；并列 .md 摘要后全绿 verified
  const { proj: liveBin, draft: liveBinTicket } = setupStep1('无参xlsx实跑取样', outXlsx, xlsxBytes, { draw: true, sampleOut: outXlsx });
  execTool('accept', liveBin.dir, ['01'], '通过');
  execTool('flow', liveBin.dir, ['--refresh'], '通过');
  const binBlockedStep = liveMeta(liveBin.dir).steps[0];
  assert.equal(binBlockedStep[2], 'blocked');
  assert.match(binBlockedStep[3], /主产物 output\\01-周报\.xlsx 为二进制文件，无法直接校验实测摘值；请在「放到哪」并列一份文本\/HTML 核对摘要，并将「实跑取样」第 2 项指向该摘要文件/);
  assert.doesNotMatch(binBlockedStep[3], /不是 UTF-8/);

  put(liveBin.dir, 'docs/run-flow.md', read(liveBin.dir, 'docs/run-flow.md').replaceAll(outXlsx, bothOut));
  put(liveBin.dir, summaryRel, '共 4 条\n');
  const liveSumTicket = liveBinTicket.replace(`放到哪：${outXlsx}`, `放到哪：${bothOut}`).replace(`- 有 ${outXlsx}`, `- 有 ${outXlsx}\n- ${summaryRel} 含 共 4 条`);
  put(liveBin.dir, 'docs/tickets/01-认出输入.md', liveSumTicket);
  execTool('ticket', liveBin.dir, ['01'], '通过');
  const liveSumConfirmed = liveSumTicket.replace('## 确认记录\n', '## 确认记录\n- 第 1 次确认（第 1 版）：2026-12-09｜就这样跑\n')
    + '### 第 1 轮｜按第 1 次确认（第 1 版）\n'
    + '实跑取样 ' + JSON.stringify([liveBin.sample, summaryRel, '共 4 条', 'work\\01-坏输入\\坏样例.csv', 'work\\01-坏输入\\结果.txt', '已拦截：缺价格列']) + '\n';
  put(liveBin.dir, 'docs/tickets/01-认出输入.md', liveSumConfirmed);
  const liveSumAcc = execTool('accept', liveBin.dir, ['01'], '通过');
  const liveSumReceipt = liveSumAcc.body.split(/\r?\n/).find((l) => l.startsWith(receiptTag));
  assert.ok(liveSumReceipt, `并列 .md 摘要 accept 未输出 本批核验 行:\n${liveSumAcc.body}`);
  put(liveBin.dir, 'docs/tickets/01-认出输入.md', liveSumConfirmed + liveSumAcc.body.split(/\r?\n/, 1)[0] + '\n' + liveSumReceipt + '\n');
  execTool('flow', liveBin.dir, ['--refresh'], '通过');
  assert.equal(liveMeta(liveBin.dir).steps[0][2], 'verified');

  // 8) 区分 GBK CSV 与真二进制：有参 GBK CSV 拦截、无参实跑取样指 GBK CSV 明确提示另存 UTF-8、老项目 allowMissing 放行
  const gbkCsvBytes = Buffer.from([0xbc, 0xdb, 0xb8, 0xf1, 0x0a, 0x31, 0x36, 0x32, 0x30, 0x30, 0x0a]);
  const outCsv = 'output\\01-周报.csv';
  const { proj: gbkParamProj } = setupStep1('有参GBK', outCsv, gbkCsvBytes, { param: 'W45' });
  const gbkBlocked = execTool('accept', gbkParamProj.dir, ['01'], '不通过');
  assert.match(gbkBlocked.body, /主产物不是 UTF-8 文本（常见于 Excel 另存的 GBK CSV），无法直接核对本批参数（报告周）/, gbkBlocked.body);
  assert.doesNotMatch(gbkBlocked.body, /主产物为二进制文件/, gbkBlocked.body);

  const { proj: gbkLiveProj } = setupStep1('无参GBK活地图', outCsv, gbkCsvBytes, { draw: true, sampleOut: outCsv });
  execTool('accept', gbkLiveProj.dir, ['01'], '通过');
  execTool('flow', gbkLiveProj.dir, ['--refresh'], '通过');
  const gbkLiveStep = liveMeta(gbkLiveProj.dir).steps[0];
  assert.equal(gbkLiveStep[2], 'blocked');
  assert.match(gbkLiveStep[3], /主产物 output\\01-周报\.csv 不是 UTF-8 文本（常见于 Excel 另存的 GBK CSV），请另存为 UTF-8，或并列一份文本\/HTML 核对摘要并将「实跑取样」第 2 项指向该摘要/);
  assert.doesNotMatch(gbkLiveStep[3], /为二进制文件/);

  const { proj: gbkLegacyProj } = setupStep1('老项目GBK', outCsv, gbkCsvBytes, { param: 'W45', version: 'v2.0.0', round: true });
  execTool('accept', gbkLegacyProj.dir, ['01'], '通过');
});

test('V22-04 RUN 口令放行干净确认/同意，严拦票前缀/反问/否定，括号补充条件给精准提示', windows, () => {
  const rows = [
    ['1', 'AI照规矩', '输入 1', '认出输入：识别。依据：例 1', 'work\\01-认出.txt', '—'],
    ['2', '你', 'work\\01-认出.txt', '人工签收：核对。依据：例 2', '—', '看数字｜对｜不对退回第1步'],
  ];
  const proj = buildStepsProject('口令矩阵', rows, { draw: false });
  put(proj.dir, 'work\\01-认出.txt', '共 4 条\n');
  put(proj.dir, 'work\\01-坏输入\\结果.txt', '已拦截\n');
  const draft = makeTicketDraft(rows[0], {
    source: '样例清点确认：共 4 条',
    checks: ['- work\\01-认出.txt 含 共 4 条', '- work\\01-坏输入\\结果.txt 含 已拦截'],
  });
  put(proj.dir, 'docs/tickets/01-认出输入.md', draft);
  execTool('ticket', proj.dir, ['01'], '通过');

  const checkQuote = (quote, want, pat) => {
    put(proj.dir, 'docs/tickets/01-认出输入.md', draft.replace('## 确认记录\n', `## 确认记录\n- 第 1 次确认（第 1 版）：2026-12-09｜${quote}\n`));
    const res = execTool('accept', proj.dir, ['01'], want);
    if (pat) assert.match(res.body, pat, `${quote}\n${res.body}`);
  };

  for (const good of ['确认', '确认。', '好的，同意', '行，确认跑吧！', 'OK，同意', 'ok，确认', '就这样跑', '票 01，就这样跑', '票 01 验收单确认｜确认跑']) {
    checkQuote(good, '通过');
  }
  for (const bad of ['票 01 验收单确认', '票 01 验收单确认。', '票 01 确认', '票０１，确认', '票 01，同意', '确认一下？', '先确认不跑', '确认，等我改完再跑', '不要同意', '就这样改', '开始吧', '通过', '继续']) {
    checkQuote(bad, '不通过', /未获准运行|运行许可/);
  }
  const parenPrompt = /确认原话带有括号补充条件，请先把新条件写进验收单再重新确认开跑/;
  for (const paren of ['就这样跑（第 3 列先别动）', '确认(跳过异常行)', '同意（仅处理前 10 行）', '票 01 验收单确认｜就这样跑（第 3 列先别动）', '按快跑档推进（第 3 步也连着跑）']) {
    checkQuote(paren, '不通过', parenPrompt);
  }

  // 带括号补充条件不得在活地图上误标 locked 或提供一键开跑按钮
  const liveProj = buildStepsProject('活地图括号条件', rows, { draw: true });
  execTool('flow', liveProj.dir, [], '通过');
  put(liveProj.dir, 'work\\01-认出.txt', '共 4 条\n');
  put(liveProj.dir, 'work\\01-坏输入\\结果.txt', '已拦截\n');
  put(liveProj.dir, 'docs/tickets/01-认出输入.md', draft);
  execTool('ticket', liveProj.dir, ['01'], '通过');
  put(liveProj.dir, 'docs/tickets/01-认出输入.md', draft.replace('## 确认记录\n', '## 确认记录\n- 第 1 次确认（第 1 版）：2026-12-09｜票 01 验收单确认｜就这样跑（第 3 列先别动）\n'));
  execTool('flow', liveProj.dir, ['--refresh'], '通过');
  assert.equal(liveMeta(liveProj.dir).steps[0][2], 'pending');
  assert.doesNotMatch(read(liveProj.dir, 'docs/run-flow.html'), /票 1 就这样跑。/);

  put(liveProj.dir, 'docs/tickets/01-认出输入.md', draft.replace('## 确认记录\n', '## 确认记录\n- 第 1 次确认（第 1 版）：2026-12-09｜票 01 验收单确认\n'));
  execTool('flow', liveProj.dir, ['--refresh'], '通过');
  assert.equal(liveMeta(liveProj.dir).steps[0][2], 'locked');
  assert.match(read(liveProj.dir, 'docs/run-flow.html'), /票 1 就这样跑。/);
});

test('V22-05 files 4/5 放行 scripts/*.py，快跑档依然仅认 .js', windows, () => {
  const rows = [
    ['1', 'AI照规矩', '输入 1', '认出输入：识别。依据：例 1', 'work\\01-认出.txt', '—'],
    ['2', 'AI照规矩', 'work\\01-认出.txt', '落版交付：生成交付物。依据：例 2', 'output\\02-成品.txt', '—'],
    ['3', '你', 'output\\02-成品.txt', '人工签收：查看。依据：例 3', '—', '看成品｜对｜不对退回第2步'],
  ];
  const proj = buildStepsProject('py脚本', rows, { draw: false });
  put(proj.dir, 'work\\01-认出.txt', '共 4 条\n');
  put(proj.dir, 'work\\01-坏输入\\结果.txt', '已拦截\n');
  put(proj.dir, 'scripts\\01_认出输入.js', '// step 1\n');
  put(proj.dir, 'scripts\\07_落版.py', '# python step\n');
  put(proj.dir, 'scripts\\lib_解析.py', '# helper\n');
  put(proj.dir, 'scripts\\__pycache__\\lib_解析.cpython-312.pyc', Buffer.from([0xcb, 0x0d, 0x0d, 0x0a]));
  put(proj.dir, 'docs/tickets/01-认出输入.md', makeTicketDraft(rows[0], {
    how: '写程序（scripts\\01_认出输入.js）',
    checks: ['- work\\01-认出.txt 含 共 4 条', '- work\\01-坏输入\\结果.txt 含 已拦截'],
  }));
  execTool('files', proj.dir, ['4'], '通过');
  const pyCacheScan = fresh('py缓存体检');
  const pyCacheRes = execTool('scan', pyCacheScan, [proj.dir], '通过');
  assert.doesNotMatch(pyCacheRes.body, /\[卡站:多出\]\s*scripts\\__pycache__/);

  // 非 scripts\ 的 __pycache__ 及 scripts\ 下非 .py/.js 杂项仍须拦截
  put(proj.dir, 'foo\\__pycache__\\bar.pyc', Buffer.from([0xcb, 0x0d, 0x0d, 0x0a]));
  assert.match(execTool('files', proj.dir, ['4'], '不通过').body, /多出 foo\\/);
  fs.rmSync(path.join(proj.dir, 'foo'), { recursive: true, force: true });
  put(proj.dir, 'scripts\\杂项.tmp', 'temp\n');
  assert.match(execTool('files', proj.dir, ['4'], '不通过').body, /多出 scripts\\杂项\.tmp/);
  fs.rmSync(path.join(proj.dir, 'scripts\\杂项.tmp'), { force: true });

  put(proj.dir, 'docs/PROJECT_INDEX.md', '当前站：5 收尾交接\n搭建教练版本：v2.2.0\n## 下一步\n换对话时说：直接对项目 AI 说：接着做\n## 已确认\n');
  execTool('files', proj.dir, ['5'], '通过');

  // 快跑档使用 .py 必须继续拦
  put(proj.dir, 'docs/PROJECT_INDEX.md', '当前站：4 一步一票\n搭建教练版本：v2.2.0\n## 已确认\n- 快跑批次：2026-12-09｜01@1、02@1｜按快跑档推进\n');
  put(proj.dir, 'scripts\\01_认出输入.py', '# py\n');
  put(proj.dir, 'docs/tickets/01-认出输入.md', makeTicketDraft(rows[0], {
    omitIO: true, omitWhat: true, how: '写程序（scripts\\01_认出输入.py）',
    checks: ['- work\\01-认出.txt 含 共 4 条', '- work\\01-坏输入\\结果.txt 含 已拦截'],
    confirm: '按快跑档推进',
  }));
  const fastPy = execTool('accept', proj.dir, ['01'], '不通过');
  assert.match(fastPy.body, /独立脚本/);

  // 常规单使用 scripts\01_认出输入.py 全链路闭环：ticket 01 -> accept 01 -> flow --refresh -> files 4
  const pyE2E = buildStepsProject('py单票闭环', rows, { draw: true });
  execTool('flow', pyE2E.dir, [], '通过');
  put(pyE2E.dir, 'scripts\\01_认出输入.py', '# python step 1\n');
  put(pyE2E.dir, 'work\\01-认出.txt', '共 4 条\n');
  put(pyE2E.dir, 'work\\01-坏输入\\坏样例.csv', '单位\n元\n');
  put(pyE2E.dir, 'work\\01-坏输入\\结果.txt', '已拦截01：缺价格列\n');
  const pyDraft = makeTicketDraft(rows[0], {
    how: '写程序（scripts\\01_认出输入.py）', sample: pyE2E.sample, val: '共 4 条',
    source: '样例清点确认：共 4 条', badSample: 'work\\01-坏输入\\坏样例.csv', why: '已拦截01：缺价格列',
  });
  put(pyE2E.dir, 'docs/tickets/01-认出输入.md', pyDraft);
  execTool('ticket', pyE2E.dir, ['01'], '通过');
  const pyConfirmed = pyDraft.replace('## 确认记录\n', '## 确认记录\n- 第 1 次确认（第 1 版）：2026-12-09｜就这样跑\n')
    + '### 第 1 轮｜按第 1 次确认（第 1 版）\n'
    + '实跑取样 ' + JSON.stringify([pyE2E.sample, 'work\\01-认出.txt', '共 4 条', 'work\\01-坏输入\\坏样例.csv', 'work\\01-坏输入\\结果.txt', '已拦截01：缺价格列']) + '\n';
  put(pyE2E.dir, 'docs/tickets/01-认出输入.md', pyConfirmed);
  const pyAcc = execTool('accept', pyE2E.dir, ['01'], '通过');
  const pyReceipt = pyAcc.body.split(/\r?\n/).find((l) => l.startsWith(receiptTag));
  assert.ok(pyReceipt, `常规单 .py accept 未输出 本批核验 行:\n${pyAcc.body}`);
  put(pyE2E.dir, 'docs/tickets/01-认出输入.md', pyConfirmed + pyAcc.body.split(/\r?\n/, 1)[0] + '\n' + pyReceipt + '\n');
  execTool('flow', pyE2E.dir, ['--refresh'], '通过');
  assert.equal(liveMeta(pyE2E.dir).steps[0][2], 'verified');
  execTool('files', pyE2E.dir, ['4'], '通过');
});

test('V22-06 finish() stdout 防压缩失忆＋弹图锚点，不污染任何 .txt 与失败末三行锁', windows, () => {
  const rows = [
    ['1', 'AI照规矩', '输入 1', '认出输入：识别。依据：例 1', 'work\\01-认出.txt', '—'],
    ['2', '你', 'work\\01-认出.txt', '人工签收：查看。依据：例 2', '—', '看数字｜对｜不对退回第1步'],
  ];
  const proj = buildStepsProject('锚点测试', rows, { draw: true });
  const flowPass = execTool('flow', proj.dir, [], '通过');
  assert.match(flowPass.stdout, /💡.*present_files.*run-flow\.html/);
  assert.doesNotMatch(flowPass.body, /💡/);

  const scanDest = fresh('锚点体检');
  const scanPass = execTool('scan', scanDest, [proj.dir], '通过');
  assert.match(scanPass.stdout, /💡.*present_files.*scan-map\.html/);
  assert.doesNotMatch(scanPass.body, /💡/);
  assert.ok(scanPass.body.trimEnd().split(/\r?\n/).length <= 120);
  assert.match(scanPass.body, /^优先预览或双击本轮诊断活地图：/m);

  // files / ticket / accept 通过态也打印锚点且不写进 txt
  const filesPass = execTool('files', proj.dir, ['3'], '通过');
  assert.match(filesPass.stdout, /💡.*📍.*👉/);
  assert.doesNotMatch(filesPass.body, /💡/);

  put(proj.dir, 'work\\01-认出.txt', '共 4 条\n');
  put(proj.dir, 'work\\01-坏输入\\结果.txt', '已拦截\n');
  const ticketDraft = makeTicketDraft(rows[0], {
    checks: ['- work\\01-认出.txt 含 共 4 条', '- work\\01-坏输入\\结果.txt 含 已拦截'],
  });
  put(proj.dir, 'docs/tickets/01-认出输入.md', ticketDraft);
  const ticketPass = execTool('ticket', proj.dir, ['01'], '通过');
  assert.match(ticketPass.stdout, /💡.*📍.*👉/);
  assert.doesNotMatch(ticketPass.body, /💡/);

  // accept 失败态末三行锁（无确认记录失败 + 有确认记录自检失败）+ accept.txt 末行锁 + 通过态
  const accUnconfirmed = execTool('accept', proj.dir, ['01'], '不通过');
  assert.match(accUnconfirmed.stdout, /💡/);
  const accUnconfTail = accUnconfirmed.stdout.trimEnd().split(/\r?\n/).slice(-3);
  assert.match(accUnconfTail[0], /^📍 当前进度：/);
  assert.match(accUnconfTail[1], /^👉 你现在只需要回：/);
  assert.equal(accUnconfTail[2], '未通过：禁止报修好/已通过');
  assert.equal(accUnconfirmed.stdout.split('未通过：禁止报修好/已通过').length, 2);
  assert.doesNotMatch(accUnconfirmed.body, /💡/);

  put(proj.dir, 'docs/tickets/01-认出输入.md', ticketDraft.replace('## 确认记录\n', '## 确认记录\n- 第 1 次确认（第 1 版）：2026-12-09｜确认\n'));
  put(proj.dir, 'work\\01-认出.txt', '内容不符\n');
  const accFail = execTool('accept', proj.dir, ['01'], '不通过');
  assert.match(accFail.stdout, /💡/);
  const accTail = accFail.stdout.trimEnd().split(/\r?\n/).slice(-3);
  assert.match(accTail[0], /^📍 当前进度：/);
  assert.match(accTail[1], /^👉 你现在只需要回：/);
  assert.equal(accTail[2], '未通过：禁止报修好/已通过');
  assert.equal(accFail.stdout.split('未通过：禁止报修好/已通过').length, 2);
  assert.equal(accFail.body.trimEnd().split(/\r?\n/).at(-1), '这只是 AI 自检，结论由你判');
  assert.doesNotMatch(accFail.body, /💡/);

  put(proj.dir, 'work\\01-认出.txt', '共 4 条\n');
  const accPass = execTool('accept', proj.dir, ['01'], '通过');
  assert.match(accPass.stdout, /💡.*📍.*👉/);
  assert.equal(accPass.body.trimEnd().split(/\r?\n/).at(-1), '这只是 AI 自检，结论由你判');
  assert.doesNotMatch(accPass.body, /💡/);

  // scan 失败态末三行锁 + 锚点
  const badTarget = fresh('失败体检目标');
  put(badTarget, 'AGENTS.md', '读 C:\\别的项目\\原件.md\n');
  const failScanDest = fresh('失败体检报告');
  const scanFail = execTool('scan', failScanDest, [badTarget], '不通过');
  assert.match(scanFail.stdout, /💡/);
  const scanTail = scanFail.stdout.trimEnd().split(/\r?\n/).slice(-3);
  assert.match(scanTail[0], /^📍 当前进度：项目体检/);
  assert.match(scanTail[1], /^👉 你现在只需要回：/);
  assert.equal(scanTail[2], '未通过：禁止报修好/已通过');
  assert.doesNotMatch(scanFail.body, /💡/);
});

test('V22-07 Playwright 真浏览器实测新版活地图：后台保底角标、折叠指哪改哪小框、唯一 textarea 与 >=70% 场景面积', windows, async (t) => {
  const browserPath = requirePlaywright(t);
  if (!browserPath) return;
  const rows = [
    ['1', 'AI照规矩', '输入 1', '认出输入：读取当批报价表。依据：例 1', 'work\\01-认出.txt', '—'],
    ['2', 'AI照规矩', 'work\\01-认出.txt', '清洗数据：剔除空行。依据：例 1', 'work\\02-清洗.txt', '—'],
    ['3', 'AI照规矩', 'work\\02-清洗.txt', '算均价：计算平均价格。依据：例 2', 'output\\03-周报.txt', '—'],
    ['4', '你', 'output\\03-周报.txt', '人工签收：查看交付。依据：例 3', '—', '核均价｜账实相符｜不对退回第3步'],
  ];
  const proj = buildStepsProject('活地图新版', rows, { draw: true });
  execTool('flow', proj.dir, [], '通过');
  runAndAcceptStep(proj, rows[0]);
  runAndAcceptStep(proj, rows[1]);
  execTool('flow', proj.dir, ['--refresh'], '通过');

  const htmlPath = path.join(proj.dir, 'docs/run-flow.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  assert.doesNotMatch(html, /<details\b[^>]*\bopen\b|\.innerHTML\b/);

  const { chromium } = await import(browserPath === '1' ? 'playwright' : pathToFileURL(browserPath).href);
  const browser = await chromium.launch({ executablePath: chromium.executablePath(), headless: true });
  t.after(() => browser.close());

  for (const [width, height] of [[728, 900], [390, 844]]) for (const theme of ['light', 'dark']) {
    await t.test(`${width}x${height}-${theme}`, async () => {
      const granted = theme === 'light';
      const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme, offline: true, serviceWorkers: 'block' });
      try {
        await context.grantPermissions(granted ? ['clipboard-read', 'clipboard-write'] : []);
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        const requests = [], errors = [];
        page.on('request', (req) => requests.push(req.url()));
        page.on('pageerror', (err) => errors.push(err.message));
        page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
        const url = pathToFileURL(htmlPath).href;
        await page.goto(url);

        const scene = page.locator('.scene:visible');
        const rect = await scene.boundingBox();
        const visibleArea = (Math.min(width, rect.x + rect.width) - Math.max(0, rect.x)) *
          (Math.min(height, rect.y + rect.height) - Math.max(0, rect.y)) / (width * height);
        assert.ok(visibleArea >= 0.70, `首屏场景面积 ${visibleArea}`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
        assert.equal(await page.locator('details[open]').count(), 0);

        // 检查第 1、2 步有后台保底角标，第 3、4 步没有
        for (const [stepNum, expectBg] of [[1, true], [2, true], [3, false], [4, false]]) {
          await scene.locator(`[data-step="${stepNum}"]`).click();
          const card = page.locator(`.card[data-card="${stepNum}"]:visible`);
          assert.equal(await card.locator('.bg-badge').count(), expectBg ? 1 : 0);
          assert.equal(await scene.locator(`[data-step="${stepNum}"] .bg-tag`).count(), expectBg ? 1 : 0);
          assert.equal(await card.locator('textarea').count(), 1);
          assert.equal(await card.locator('.edit-box').count(), 1);
          assert.equal(await card.locator('.edit-box[open]').count(), 0);
          assert.equal(await card.locator('.edit-box [data-copy]').count(), 0);
        }

        // 在第 3 步展开指哪改哪小框，分别测试留空和输入内容后复制
        await scene.locator('[data-step="3"]').click();
        const card3 = page.locator('.card[data-card="3"]:visible');
        const oldCopies = await card3.locator('[data-copy]').evaluateAll((ns) => ns.map((n) => n.dataset.copy));
        assert.deepEqual(oldCopies, ['请按运行表为第 3 步准备任务单，列出好坏样本让我确认。']);
        await card3.locator('.edit-box summary').click();
        assert.equal(await card3.locator('.edit-box').evaluate((el) => el.open), true);

        const btn = card3.locator('[data-edit-copy="3"]');
        await btn.click();
        const expectEmpty = '我要改第 3 步「算均价」：<写明要怎么改>。请先用大白话和我对齐改动范围，再同步更新运行表、活地图和对应任务单。';
        if (granted) {
          await card3.getByText('已复制', { exact: true }).waitFor();
          assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'), expectEmpty);
        } else {
          await card3.getByText('请按 Ctrl+C', { exact: true }).waitFor();
          assert.equal(await card3.locator('textarea').evaluate((f) => f.value), expectEmpty);
        }

        const editInput = card3.locator('.edit-input');
        await editInput.click();
        await editInput.fill('删掉第 3 列');
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('ArrowRight');
        assert.equal(await page.locator('.card:visible').getAttribute('data-card'), '3');
        await btn.click();
        const expectFilled = '我要改第 3 步「算均价」：删掉第 3 列。请先用大白话和我对齐改动范围，再同步更新运行表、活地图和对应任务单。';
        if (granted) {
          await card3.getByText('已复制', { exact: true }).waitFor();
          assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'), expectFilled);
        } else {
          await card3.getByText('请按 Ctrl+C', { exact: true }).waitFor();
          assert.equal(await card3.locator('textarea').evaluate((f) => f.value), expectFilled);
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
        assert.deepEqual(requests, [url]);
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }

  await t.test('bgSafeSteps 边界校验：AI看情况、人工停点、洗稿、清洗后汇总均不显示后台保底角标', async () => {
    const cases = [
      {
        name: '第1步AI看情况',
        rows: [
          ['1', 'AI看情况', '输入 1', '认出输入：识别。依据：例 1', 'work\\01-认出.txt', '—'],
          ['2', 'AI照规矩', 'work\\01-认出.txt', '清洗数据：清洗。依据：例 1', 'output\\02-清洗.txt', '—'],
          ['3', '你', 'output\\02-清洗.txt', '人工签收：查看。依据：例 2', '—', '核对｜对｜不对退回第2步'],
        ],
        expectBg: [false, false, false],
      },
      {
        name: '第1步有人工停点',
        rows: [
          ['1', 'AI照规矩', '输入 1', '认出输入：识别。依据：例 1', 'work\\01-认出.txt', '核输入｜无误｜不对退回第1步'],
          ['2', 'AI照规矩', 'work\\01-认出.txt', '清洗数据：清洗。依据：例 1', 'output\\02-清洗.txt', '—'],
          ['3', '你', 'output\\02-清洗.txt', '人工签收：查看。依据：例 2', '—', '核对｜对｜不对退回第2步'],
        ],
        expectBg: [false, false, false],
      },
      {
        name: '第2步短名为洗稿',
        rows: [
          ['1', 'AI照规矩', '输入 1', '认出输入：识别。依据：例 1', 'work\\01-认出.txt', '—'],
          ['2', 'AI照规矩', 'work\\01-认出.txt', '洗稿：润色正文。依据：例 1', 'output\\02-洗稿.txt', '—'],
          ['3', '你', 'output\\02-洗稿.txt', '人工签收：查看。依据：例 2', '—', '核对｜对｜不对退回第2步'],
        ],
        expectBg: [true, false, false],
      },
      {
        name: '第2步短名为清洗后汇总',
        rows: [
          ['1', 'AI照规矩', '输入 1', '认出输入：识别。依据：例 1', 'work\\01-认出.txt', '—'],
          ['2', 'AI照规矩', 'work\\01-认出.txt', '清洗后汇总：输出总表。依据：例 1', 'output\\02-汇总.txt', '—'],
          ['3', '你', 'output\\02-汇总.txt', '人工签收：查看。依据：例 2', '—', '核对｜对｜不对退回第2步'],
        ],
        expectBg: [true, false, false],
      },
      ...['清洗数据并出周报', '清洗数据并汇总', '预处理并出报告', '清洗和汇总', '清洗、出表'].map((shortName) => ({
        name: `第2步短名为${shortName}`,
        rows: [
          ['1', 'AI照规矩', '输入 1', '认出输入：识别。依据：例 1', 'work\\01-认出.txt', '—'],
          ['2', 'AI照规矩', 'work\\01-认出.txt', `${shortName}：处理并生成。依据：例 1`, 'output\\02-汇总.txt', '—'],
          ['3', '你', 'output\\02-汇总.txt', '人工签收：查看。依据：例 2', '—', '核对｜对｜不对退回第2步'],
        ],
        expectBg: [true, false, false],
      })),
    ];
    const context = await browser.newContext({ viewport: { width: 728, height: 900 }, offline: true, serviceWorkers: 'block' });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      for (const c of cases) {
        const p = buildStepsProject('bg-' + c.name, c.rows, { draw: true });
        execTool('flow', p.dir, [], '通过');
        await page.goto(pathToFileURL(path.join(p.dir, 'docs/run-flow.html')).href);
        for (const [idx, wantBg] of c.expectBg.entries()) {
          const stepNum = idx + 1;
          assert.equal(await page.locator(`.card[data-card="${stepNum}"] .bg-badge`).count(), wantBg ? 1 : 0, `${c.name} 第${stepNum}步 card .bg-badge`);
          assert.equal(await page.locator(`.scene:visible [data-step="${stepNum}"] .bg-tag`).count(), wantBg ? 1 : 0, `${c.name} 第${stepNum}步 scene .bg-tag`);
        }
      }
    } finally {
      await context.close();
    }
  });
});

test('V22-08 双历史版本真包兼容：v2.0.0 与 v2.1.0 生成的活地图无损识别并升级到 v2.2.0', windows, () => {
  const rows = [
    ['1', 'AI照规矩', '输入 1', '认出输入：读取。依据：例 1', 'work\\01-认出.txt', '—'],
    ['2', 'AI照规矩', 'work\\01-认出.txt', '清洗数据：清洗。依据：例 1', 'output\\02-结果.txt', '—'],
    ['3', '你', 'output\\02-结果.txt', '人工签收：核对。依据：例 2', '—', '核对｜对｜不对退回第2步'],
  ];
  for (const [ver, zipRel] of [
    ['v2.0.0', 'releases/v2.0.0/agent-coach-v2.0.0-20261120.zip'],
    ['v2.1.0', 'releases/v2.1.0/agent-coach-v2.1.0-20261125.zip'],
  ]) {
    const zipPath = path.join(repo, zipRel);
    assert.ok(fs.existsSync(zipPath), `缺少历史包 ${zipPath}`);
    const oldSkill = fresh('旧包-' + ver);
    unpack(zipPath, oldSkill);
    const oldChecker = path.join(oldSkill, '工具/coach-check.mjs');

    const proj = buildStepsProject('升级-' + ver, rows, { draw: true, version: ver });
    execTool('flow', proj.dir, [], '通过', oldChecker);
    const oldHtml = fs.readFileSync(path.join(proj.dir, 'docs/run-flow.html'), 'utf8');

    // v2.2.0 必须识别为合法旧活地图（地图已过期），绝不报整页复算不一致 / 图源异常
    const checkOld = execTool('flow', proj.dir, [], '不通过');
    assert.match(checkOld.body, /地图已过期/, `${ver}\n${checkOld.body}`);
    assert.doesNotMatch(checkOld.body, /图源异常|整页复算不一致/, `${ver}\n${checkOld.body}`);
    assert.equal(read(proj.dir, 'docs/run-flow.html'), oldHtml);

    // 显式刷新无损升级到 v2.2.0
    const upgraded = execTool('flow', proj.dir, ['--refresh'], '通过');
    assert.match(upgraded.body, /刷新项目活地图/, upgraded.body);
    const newHtml = read(proj.dir, 'docs/run-flow.html');
    assert.match(newHtml, /class="edit-box"/);
    assert.match(newHtml, /后台保底·默认连跑/);
    assert.match(execTool('flow', proj.dir, [], '通过').body, /项目活地图与现有文件一致/);

    // 对历史旧页做 1 字节篡改（HTML 与脚本）均须报整页复算不一致
    for (const tampered of [
      oldHtml.replace('width=device-width', 'width=Device-width'),
      oldHtml.replace('feedback.textContent', 'feedback.otherText'),
    ]) {
      assert.notEqual(tampered, oldHtml);
      put(proj.dir, 'docs/run-flow.html', tampered);
      const r = execTool('flow', proj.dir, ['--refresh'], '不通过');
      assert.match(r.body, /整页复算不一致/, `${ver}\n${r.body}`);
    }
  }
});

test('V22-09 版号、纯 CRLF、行号锁、禁词安全、27 成员包校验及文档净增 <= 8%', windows, () => {
  const cc = fs.readFileSync(checker, 'utf8');
  assert.doesNotMatch(cc.replaceAll('\r\n', ''), /[\r\n]/, 'coach-check.mjs 含裸 LF 或裸 CR');
  const forbidden = /child_process|spawnSync|USERPROFILE|homedir|nextAction|solutionKind|currentState|guideVersion|施工单|评审席|执笔席|\.innerHTML/;
  assert.doesNotMatch(cc, forbidden);
  assert.doesNotMatch(fs.readFileSync(renderer, 'utf8'), forbidden);

  const agents = read(product, 'AGENTS.md').split('\n');
  assert.equal(agents[0], '# Agent 搭建教练 v2.2.0 (2026-12-09)');
  assert.ok(agents[6].includes('v2.2.0 (2026-12-09)'), agents[6]);
  assert.ok(read(product, '做法/1-建项目.md').split('\n')[3].includes('v2.2.0 (2026-12-09)'));
  const line19 = read(product, '做法/5-收尾交接.md').split('\n')[18];
  assert.doesNotMatch(line19, /\r/);
  assert.ok(line19.includes('docs\\run-flow.html') && line19.includes('docs\\check\\run-flow.txt'), line19);
  assert.doesNotMatch(read(product, 'SKILL.md').split('---')[1], /^slug:|^version:/m);

  // 文档总字符数净增 <= 8%（相对 releases/v2.1.0 原包基线）
  const v210Dir = fresh('v210基线');
  unpack(path.join(repo, 'releases/v2.1.0/agent-coach-v2.1.0-20261125.zip'), v210Dir);
  const docFiles = [
    'SKILL.md', 'AGENTS.md',
    ...fs.readdirSync(path.join(product, '做法')).filter((f) => f.endsWith('.md')).map((f) => '做法/' + f),
    ...fs.readdirSync(path.join(product, '模板')).filter((f) => f.endsWith('.md')).map((f) => '模板/' + f),
    ...fs.readdirSync(path.join(product, '模板/docs')).filter((f) => f.endsWith('.md')).map((f) => '模板/docs/' + f),
  ];
  const sumLen = (base) => docFiles.reduce((acc, rel) => acc + fs.readFileSync(path.join(base, rel), 'utf8').length, 0);
  const oldLen = sumLen(v210Dir), newLen = sumLen(product);
  const growth = (newLen - oldLen) / oldLen;
  assert.ok(growth <= 0.08, `规则文档净增 ${(growth * 100).toFixed(2)}% 超过 8% (${oldLen} -> ${newLen})`);

  // 发布包校验：27 成员与 SHA256SUMS
  const relDir = path.join(repo, 'releases/v2.2.0');
  const zipName = 'agent-coach-v2.2.0-20261209.zip';
  const zipFile = path.join(relDir, zipName);
  assert.ok(fs.existsSync(zipFile), `缺少发布包 ${zipFile}`);
  const sumText = fs.readFileSync(path.join(relDir, 'SHA256SUMS.txt'), 'utf8').trim();
  assert.equal(sumText, `${sha(fs.readFileSync(zipFile))}  ${zipName}`);
  const unpacked = fresh('v220校验');
  unpack(zipFile, unpacked);
  const members = fs.readdirSync(unpacked, { recursive: true })
    .filter((r) => fs.statSync(path.join(unpacked, r)).isFile())
    .map((r) => r.replaceAll('\\', '/')).sort();
  assert.equal(members.length, 27, members.join(', '));
});

test('V22-10 运行表删步或调序未重编步号时 ticket 与 accept 均清晰报不通过、无崩溃、无假通过', windows, () => {
  const errRe = /运行表第 3 步缺失、步号未顺序连编或为人工步骤，不应出票/;

  // 1) 运行表删步后未重编步号（行 1, 3）
  const delRows = [
    ['1', 'AI照规矩', '输入 1', '认出输入：识别。依据：例 1', 'work\\01-认出.txt', '—'],
    ['3', 'AI照规矩', 'work\\01-认出.txt', '落版交付：生成周报。依据：例 2', 'output\\03-周报.txt', '—'],
  ];
  const delProj = buildStepsProject('删步未重编', delRows, { draw: false });
  put(delProj.dir, 'work\\01-认出.txt', '共 4 条\n');
  put(delProj.dir, 'output\\03-周报.txt', '实测值03：4\n');
  put(delProj.dir, 'work\\03-坏输入\\坏样例.csv', '单位\n元\n');
  put(delProj.dir, 'work\\03-坏输入\\结果.txt', '已拦截03：缺价格列\n');
  put(delProj.dir, 'scripts\\03_步骤.js', '// step 3\n');
  const delDraft = makeTicketDraft(delRows[1], {
    how: '写程序（scripts\\03_步骤.js）', sample: delProj.sample, val: '实测值03：4',
    source: '边界小样核定：4 条对得上', badSample: 'work\\03-坏输入\\坏样例.csv',
    why: '已拦截03：缺价格列',
  });
  put(delProj.dir, 'docs/tickets/03-落版交付.md', delDraft);
  assert.match(execTool('ticket', delProj.dir, ['03'], '不通过').body, errRe);
  put(delProj.dir, 'docs/tickets/03-落版交付.md', delDraft.replace('## 确认记录\n', '## 确认记录\n- 第 1 次确认（第 1 版）：2026-12-09｜就这样跑\n'));
  const accDel = execTool('accept', delProj.dir, ['03'], '不通过');
  assert.equal(accDel.stderr, '');
  assert.match(accDel.body, errRe);

  // 2) 运行表调序未重编步号（行 1, 3, 2）且缺 output\03-周报.txt 实物
  const reorderRows = [
    ['1', 'AI照规矩', '输入 1', '认出输入：识别。依据：例 1', 'work\\01-认出.txt', '—'],
    ['3', 'AI照规矩', 'work\\01-认出.txt', '落版交付：生成周报。依据：例 2', 'output\\03-周报.txt', '—'],
    ['2', '你', 'output\\03-周报.txt', '人工签收：查看。依据：例 3', '—', '核对｜对｜不对退回第3步'],
  ];
  const reorderProj = buildStepsProject('调序未重编', reorderRows, { draw: false });
  put(reorderProj.dir, 'work\\01-认出.txt', '共 4 条\n');
  put(reorderProj.dir, 'work\\03-坏输入\\坏样例.csv', '单位\n元\n');
  put(reorderProj.dir, 'work\\03-坏输入\\结果.txt', '已拦截03：缺价格列\n');
  put(reorderProj.dir, 'scripts\\03_步骤.js', '// step 3\n');
  const reorderDraft = makeTicketDraft(reorderRows[1], {
    how: '写程序（scripts\\03_步骤.js）', sample: reorderProj.sample, val: '实测值03：4',
    source: '边界小样核定：4 条对得上', badSample: 'work\\03-坏输入\\坏样例.csv',
    why: '已拦截03：缺价格列', checks: ['- work\\03-坏输入\\结果.txt 含 已拦截03：缺价格列'],
  });
  put(reorderProj.dir, 'docs/tickets/03-落版交付.md', reorderDraft);
  assert.match(execTool('ticket', reorderProj.dir, ['03'], '不通过').body, errRe);
  put(reorderProj.dir, 'docs/tickets/03-落版交付.md', reorderDraft.replace('## 确认记录\n', '## 确认记录\n- 第 1 次确认（第 1 版）：2026-12-09｜就这样跑\n'));
  const accReorder = execTool('accept', reorderProj.dir, ['03'], '不通过');
  assert.equal(accReorder.stderr, '');
  assert.match(accReorder.body, errRe);
});
