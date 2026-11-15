const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const ux = fs.readFileSync(require.resolve('../src/pages/index/index.ux'), 'utf8');
const template = ux.split('<template>')[1].split('</template>')[0];
const style = ux.split('<style>')[1].split('</style>')[0];
const rules = [];
for (const match of style.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const declarations = Object.fromEntries([...match[2].matchAll(/([\w-]+)\s*:\s*([^;]+)\s*;/g)].map((item) => [item[1], item[2].trim()]));
  for (const selector of match[1].split(',').map((item) => item.trim())) rules.push({ selector, declarations, order: rules.length });
}

function matchingRules(tag, classes, selector) {
  if (selector === tag) return { specificity: 1 };
  if (/^\.[\w-]+$/.test(selector) && classes.includes(selector.slice(1))) return { specificity: 10 };
  return null;
}

function resolvedDeclaration(tag, classes, property) {
  const matches = rules.map((rule) => ({ rule, match: matchingRules(tag, classes, rule.selector) }))
    .filter((entry) => entry.match && Object.prototype.hasOwnProperty.call(entry.rule.declarations, property))
    .sort((a, b) => a.match.specificity - b.match.specificity || a.rule.order - b.rule.order);
  return matches.length ? matches[matches.length - 1].rule.declarations[property] : undefined;
}

function declaration(selector, property) {
  const tag = selector === 'text' ? 'text' : selector === 'input' ? 'input' : '';
  const classes = selector.startsWith('.') ? [selector.slice(1)] : [];
  const value = resolvedDeclaration(tag, classes, property);
  assert.ok(value, `${selector} must declare ${property}`);
  return value;
}

function dp(selector, property) {
  const value = declaration(selector, property);
  const match = value.match(/^([\d.]+)dp$/);
  assert.ok(match, `${selector} ${property} must use dp, got ${value}`);
  return Number(match[1]);
}

function color(selector, property) {
  const value = declaration(selector, property);
  assert.match(value, /^#[\da-f]{6}$/i, `${selector} ${property} must be a literal sRGB hex color`);
  return value;
}

function classNames(element) {
  return [...(element.match(/\bclass="([^"]*)"/) || ['', ''])[1].matchAll(/[\w-]+/g)].map((match) => match[0]);
}

function templateElements() {
  const stack = [];
  const elements = [];
  for (const token of template.matchAll(/<\/?[\w-]+\b[^>]*>|[^<]+/g)) {
    const source = token[0];
    if (!source.startsWith('<')) continue;
    if (/^<\//.test(source)) {
      stack.pop();
      continue;
    }
    const tag = (source.match(/^<([\w-]+)/) || [])[1];
    if (!tag) continue;
    const element = { source, tag, classes: classNames(source), ancestors: [...stack] };
    elements.push(element);
    if (!/\/\s*>$/.test(source) && !['input'].includes(tag)) stack.push(element);
  }
  return elements;
}

function renderedTextInventory() {
  const elements = templateElements();
  return elements.filter((element) => element.tag === 'text' || element.tag === 'input')
    .filter((element) => element.tag === 'input' || element.source.includes('class='))
    .map((element) => {
      const ownBackground = resolvedDeclaration(element.tag, element.classes, 'background-color');
      const painted = [...element.ancestors, ...(ownBackground ? [element] : [])].reverse()
        .find((ancestor) => resolvedDeclaration(ancestor.tag, ancestor.classes, 'background-color'));
      assert.ok(painted, `rendered ${element.tag}.${element.classes.join('.')} must map to a painted surface`);
      const surface = painted.classes.find((name) => resolvedDeclaration(painted.tag, [name], 'background-color')) || painted.tag;
      const foreground = resolvedDeclaration(element.tag, element.classes, 'color') ||
        [...element.ancestors].reverse().map((ancestor) => resolvedDeclaration(ancestor.tag, ancestor.classes, 'color')).find(Boolean);
      const foregroundClass = element.classes.find((name) => resolvedDeclaration(element.tag, [name], 'color')) || element.tag;
      assert.ok(foreground, `rendered ${element.tag}.${element.classes.join('.')} must resolve a foreground color`);
      return { key: `${foregroundClass}@${surface}`, foreground, background: resolvedDeclaration(painted.tag, painted.classes, 'background-color') };
    });
}

function cssLengthDp(value, axis) {
  if (!value) return 0;
  const match = value.match(/^([\d.]+)(dp|px)$/);
  assert.ok(match, `click target ${axis} sizing must use dp or px, got ${value}`);
  return Number(match[1]) * (match[2] === 'px' ? 0.5 : 1);
}

function clickTargetInventory() {
  return templateElements().filter(({ source }) => /\b(?:onclick|onchange)=/.test(source))
    .map(({ source, classes }) => {
      const tag = 'input';
      const sizing = (axis) => {
        const dimension = resolvedDeclaration(tag, classes, axis);
        const minimum = resolvedDeclaration(tag, classes, `min-${axis}`);
        const padding = resolvedDeclaration(tag, classes, axis === 'width' ? 'padding-left' : 'padding-top');
        const paddingEnd = resolvedDeclaration(tag, classes, axis === 'width' ? 'padding-right' : 'padding-bottom');
        return Math.max(cssLengthDp(dimension, axis), cssLengthDp(minimum, `min-${axis}`),
          cssLengthDp(padding, `${axis} padding`) + cssLengthDp(paddingEnd, `${axis} padding`));
      };
      return { label: (source.match(/\bvalue="([^"]*)"/) || ['', '(unlabeled)'])[1], width: sizing('width'), height: sizing('height') };
    });
}

function luminance(hex) {
  const rgb = hex.slice(1).match(/../g).map((part) => parseInt(part, 16) / 255).map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrast(foreground, background) {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

test('source safeguards retain required text pieces and allow wrapping without ellipsis', () => {
  assert.match(template, /class="margin-chip">可用现金 \$\{\{margin\}\}<\/text>/);
  assert.match(template, /class="leverage">\{\{leverage\}\}<\/text>/);
  assert.match(template, /class="pnl">盈亏 \{\{pnlText\}\}<\/text>/);
  assert.match(template, /class="detail">入场价 \{\{entry\}\}<\/text>/);
  assert.match(ux, /\(value >= 0 \? '\+' : '−'\).*money\(Math\.abs\(value\)\)/);
  assert.doesNotMatch(style, /text-overflow\s*:\s*ellipsis|line-clamp|overflow\s*:\s*hidden|white-space\s*:\s*nowrap/i);
  assert.match(template, /仅离线模拟 · 非真实汇率/);
  assert.doesNotMatch(ux, /https?:\/\/|@system\.fetch|@system\.request|bilibilitoy/i);
  for (const selector of ['.eyebrow', '.margin-chip', '.leverage', '.pnl', '.detail']) {
    const whitespace = rules.filter((rule) => rule.selector === selector).map((rule) => rule.declarations['white-space']).filter(Boolean).pop();
    assert.ok(!whitespace || whitespace === 'normal', `${selector} must allow normal wrapping`);
  }
  for (const selector of ['.eyebrow', '.detail', '.noticeText', '.footnoteText', '.pair', '.quote', '.money', '.pnl', '.action', '.reset']) {
    assert.ok(dp(selector, 'font-size') >= 12, `${selector} must remain at least 12dp`);
  }
  console.log('Source-only text safeguards; actual glyph fit requires native Band 10 screenshots.');
});

test('Band 10 header, cards, margin chip and actions match approved geometry', () => {
  assert.equal(declaration('.heading', 'align-items'), 'center');
  for (const selector of ['.balance-card', '.position-card']) assert.equal(declaration(selector, 'border-radius'), '20px');
  assert.equal(declaration('.margin-chip', 'border-radius'), '14px');
  assert.equal(declaration('.action', 'width'), '160px');
  assert.equal(declaration('.action', 'height'), '88px');
  assert.equal(declaration('.action', 'border-radius'), '22px');
  assert.equal(declaration('.action', 'margin-left'), '26px');
  assert.equal(declaration('.action', 'margin-right'), '26px');
});

test('source feed has unconditional top and bottom safe spacers and readable control fonts', () => {
  for (const selector of ['.top-safe', '.bottom-safe']) assert.ok(dp(selector, 'height') >= 20);
  const items = templateElements().filter((element) => element.tag === 'list-item' && element.ancestors.some((ancestor) => ancestor.classes.includes('feed')));
  assert.ok(items[0].classes.includes('top-safe'));
  assert.ok(items.at(-1).classes.includes('bottom-safe'));
  assert.doesNotMatch(items[0].source, /\bif=/);
  assert.doesNotMatch(items.at(-1).source, /\bif=/);
  for (const element of templateElements().filter((item) => (item.tag === 'text' && item.classes.length) || item.tag === 'input')) {
    const size = resolvedDeclaration(element.tag, element.classes, 'font-size');
    assert.match(size || '', /^\d+(?:\.\d+)?dp$/, `font size missing on ${element.source}`);
    assert.ok(Number.parseFloat(size) >= 12, `font size too small on ${element.source}`);
  }
});

test('20 chart cells fit their 160px source container inside 212px design width', () => {
  const px = (selector, prop) => {
    const value = declaration(selector, prop);
    assert.match(value, /^\d+px$/);
    return Number.parseInt(value, 10);
  };
  const cell = px('.bar', 'width') + px('.bar', 'margin-left') + px('.bar', 'margin-right');
  assert.equal(cell * 20, 160);
  assert.equal(px('.chart', 'width'), 160);
  assert.ok(cell * 20 <= 212);
});

test('variable-length records, tutorial and achievement lists use individual expandable rows', () => {
  for (const name of ['recordItems', 'tutorialItems', 'achievementItems', 'positionItems']) {
    assert.match(template, new RegExp(`<list-item for="\\{\\{${name}\\}\\}"[^>]*class="text-screen"`));
  }
  assert.equal(declaration('.text-screen', 'min-height'), '100dp');
  assert.equal(resolvedDeclaration('', ['text-screen'], 'height'), undefined);
  assert.match(template, /<list class="feed" bounces="true">/);
});

test('variable text and control groups have expandable minimum heights instead of fixed heights', () => {
  for (const selector of ['.picker-row', '.order-settings', '.detail-row', '.risk-row', '.balance-card', '.position-card', '.position', '.balance', '.notice', '.actions', '.reset-normal', '.reset-confirm', '.footnote']) {
    assert.ok(declaration(selector, 'min-height'));
    const cls = selector.slice(1);
    assert.equal(resolvedDeclaration('', [cls], 'height'), undefined, `${selector} must expand for wrapped content`);
  }
});

test('every clickable control is at least 44×44dp', () => {
  const targets = clickTargetInventory();
  assert.ok(targets.length > 0, 'template must contain clickable controls');
  for (const target of targets) {
    console.log(`Source CSS hit-box (not runtime bounds): ${target.label} ${target.width.toFixed(1)}×${target.height.toFixed(1)}dp`);
    assert.ok(target.width >= 44, `${target.label} source CSS width ${target.width}dp must be >=44dp`);
    assert.ok(target.height >= 44, `${target.label} source CSS height ${target.height}dp must be >=44dp`);
  }
});

test('every actual rendered foreground/background text pair meets WCAG contrast', () => {
  const expectedKeys = [
    'eyebrow@page', 'pair@page', 'quote@page', 'eyebrow@balance-card', 'money@balance-card', 'detail@balance-card',
    'margin-chip@margin-chip', 'eyebrow@position-card', 'leverage@position-card', 'pnl@position-card',
    'detail@position-card', 'action@close', 'leverage@page', 'action@long', 'action@short', 'nav@nav',
    'noticeText@notice', 'noticeText@page', 'reset@reset', 'detail@page', 'action@confirm', 'footnoteText@page',
  ].sort();
  const inventory = renderedTextInventory();
  const actualKeys = [...new Set(inventory.map((pair) => pair.key))].sort();
  assert.deepEqual(actualKeys, expectedKeys, 'every actual rendered text class/nearest painted surface pair must be explicitly covered');
  for (const { key, foreground, background } of inventory.filter((pair, index, all) => all.findIndex((other) => other.key === pair.key) === index)) {
    assert.match(foreground, /^#[\da-f]{6}$/i, `${key} foreground must be literal sRGB hex`);
    assert.match(background, /^#[\da-f]{6}$/i, `${key} background must be literal sRGB hex`);
    const ratio = contrast(foreground, background);
    console.log(`${key}: ${foreground} on ${background} = ${ratio.toFixed(2)}:1`);
    assert.ok(ratio >= 4.5, `${key} contrast ${ratio.toFixed(2)}:1 must be >=4.5:1`);
  }
});

test('interactive list rows provide enough height for their contents', () => {
  assert.match(ux, /<list class="feed" bounces="true">/);
  assert.ok(dp('.actions', 'min-height') >= 12 + 44 + 44 + 6 + 8);
  assert.ok(dp('.position', 'min-height') >= dp('.position-card', 'min-height') + 44 + 3);
  assert.ok(dp('.reset-normal', 'min-height') >= 44 + 3);
  assert.ok(dp('.reset-confirm', 'min-height') >= 12 + 44 + 44 + 6);
  assert.ok(dp('.position', 'min-height') >= dp('.position-card', 'min-height') + 44 + 44 + 6, 'multiple positions require both navigation and close controls');
});

test('page lifecycle starts one foreground interval and clears it on hide/destroy', () => {
  assert.match(ux, /onShow\(\)\s*\{\s*this\.startTicks\(\)\s*\}/);
  assert.match(ux, /onHide\(\)\s*\{\s*this\.stopTicks\(\)\s*\}/);
  assert.match(ux, /onDestroy\(\)\s*\{\s*this\.destroyed = true\s*this\.stopTicks\(\)\s*\}/);
  assert.match(ux, /if \(this\.timer !== null\) return/);
  assert.match(ux, /clearInterval\(this\.timer\)[\s\S]*?this\.timer = null/);
  assert.match(ux, /\.bind\(this\), 1500\)/);
});

test('approved compact feed exposes mode, pair, and state-preserving subscreen navigation', () => {
  assert.match(template, /onclick="selectMode"/);
  assert.match(template, /onclick="nextPair"/);
  for (const handler of ['showPositions', 'showRecords', 'showTutorial', 'showAchievements', 'showSettings']) assert.match(template, new RegExp(`onclick="${handler}"`));
  assert.match(template, /onclick="goHome"/);
  for (const label of ['模拟', '挑战', '事件回放', '持仓', '记录', '教程', '成就']) assert.ok(ux.includes(label), `missing approved UI label ${label}`);
  assert.match(ux, /screen:\s*'loading'/);
  assert.match(ux, /this\.screen = 'home'/);
  assert.match(ux, /Simulated sequence — not historical prices|模拟序列 · 非历史价格/);
});

test('foreground scheduler supports replay and reset is scoped to the selected mode', () => {
  assert.match(ux, /game\.stepBattle\(this\.state,\s*now\)/);
  assert.match(ux, /game\.resetMode\(this\.state,\s*this\.state\.mode/);
  assert.match(ux, /this\.state\.challenge\.dateKey/);
});

test('risk interruption exposes own-cash repair, permitted loan repair, and dismissal actions', () => {
  for (const handler of ['repairCash', 'repairBorrow', 'dismissRisk']) assert.match(template, new RegExp(`onclick="${handler}"`));
  assert.match(template, /if="\{\{riskVisible\}\}"/);
  assert.match(ux, /game\.resolveRisk\(this\.state, \{ action: action/);
});

test('conditional template event graph exposes the correct actions for each screen and risk state', () => {
  const elements = templateElements();
  function actions(overrides) {
    const state = { screen: 'home', riskVisible: false, mode: 'sim', challengeActive: false,
      hasPosition: true, hasMultiplePositions: true, confirmingOrder: true, confirmingReset: true, latestNews: '', ...overrides };
    const visible = (node) => {
      const expression = (node.source.match(/\bif="\{\{([^}]+)\}\}"/) || [])[1];
      return !expression || Function(...Object.keys(state), `return (${expression})`)(...Object.values(state));
    };
    return elements.filter((node) => node.ancestors.every(visible) && visible(node))
      .map((node) => (node.source.match(/\bon(?:click|change)="(\w+)/) || [])[1]).filter(Boolean);
  }
  const cases = [
    [{ screen: 'home' }, ['selectMode', 'nextPair', 'showPositions', 'showRecords', 'showTutorial', 'showAchievements', 'showSettings', 'openLong', 'openShort', 'confirmOrder', 'cancelOrder', 'closePosition', 'borrowCash', 'repayCash', 'confirmReset', 'cancelReset']],
    [{ screen: 'positions' }, ['selectPosition', 'goHome']],
    [{ screen: 'positionDetail' }, ['changePositionMargin', 'addPositionMargin', 'closePosition', 'backToPositions']],
    [{ screen: 'records' }, ['toggleRecordSort', 'goHome']],
    [{ screen: 'tutorial' }, ['goHome']],
    [{ screen: 'achievements' }, ['selectAchievement', 'goHome']],
    [{ screen: 'achievementDetail' }, ['backToAchievements']],
    [{ screen: 'settings' }, ['toggleNews', 'cycleNewsFrequency', 'goHome']],
    [{ screen: 'challengeLobby', mode: 'challenge' }, ['startChallenge', 'selectMode']],
    [{ screen: 'battlePicker' }, ['pickFranc', 'pickBrexit', 'pickEuro', 'pickYen', 'goHome']],
    [{ mode: 'battle' }, ['changeBattleIndex', 'seekBattleIndex', 'stepReplay', 'seekForward', 'seekBackward', 'togglePlayback', 'setDay', 'setWeek', 'setMonth']],
    [{ mode: 'challenge', challengeActive: true }, ['retireChallenge']],
    [{ mode: 'challenge', challengeActive: false }, ['startChallenge']],
  ];
  for (const [state, expected] of cases) for (const action of expected) assert.ok(actions(state).includes(action), `${JSON.stringify(state)} lacks ${action}`);
  assert.deepEqual(actions({ screen: 'loading' }), []);
  assert.deepEqual(actions({ screen: 'loadError' }), ['retryLoad']);
  for (const screen of ['home', 'positions', 'positionDetail', 'records', 'tutorial', 'achievements', 'achievementDetail', 'settings', 'battlePicker', 'challengeLobby']) {
    assert.deepEqual(actions({ screen, riskVisible: true, mode: 'sim' }), ['changeRepairAmount', 'increaseRepair', 'decreaseRepair', 'repairCash', 'repairBorrow', 'dismissRisk']);
    assert.deepEqual(actions({ screen, riskVisible: true, mode: 'challenge' }), ['changeRepairAmount', 'increaseRepair', 'decreaseRepair', 'repairCash', 'dismissRisk']);
  }
});

test('dynamic content and risk controls are inside expandable rows of the vertical feed', () => {
  const elements = templateElements();
  for (const type of ['position-item', 'record-item', 'tutorial-item', 'achievement-item', 'achievement-detail', 'battle-picker', 'risk']) {
    const row = elements.find((element) => element.tag === 'list-item' && element.source.includes(`type="${type}"`));
    assert.ok(row, `missing ${type}`);
    assert.ok(row.ancestors.some((ancestor) => ancestor.tag === 'list' && ancestor.classes.includes('feed')), `${type} outside feed`);
    assert.equal(resolvedDeclaration(row.tag, row.classes, 'height'), undefined, `${type} fixed height`);
    assert.notEqual(resolvedDeclaration(row.tag, row.classes, 'overflow'), 'hidden', `${type} clipped`);
  }
});

test('event news and every dynamic content row can expand inside the vertical list without source clipping', () => {
  const elements = templateElements();
  assert.match(template, /<list-item[^>]*type="navigation"[^>]*>[\s\S]*?<text[^>]*>\{\{battleNews\}\}<\/text>[\s\S]*?<\/list-item>/);
  for (const type of ['navigation', 'position-header', 'position-item', 'position-detail', 'record-header', 'record-item', 'tutorial-header', 'tutorial-item', 'achievement-header', 'achievement-item', 'achievement-detail', 'battle-picker', 'risk']) {
    const row = elements.find((node) => node.tag === 'list-item' && node.source.includes(`type="${type}"`));
    assert.ok(row, type);
    assert.ok(row.ancestors.some((ancestor) => ancestor.tag === 'list' && ancestor.classes.includes('feed')), type);
    for (const property of ['height', 'max-height']) assert.equal(resolvedDeclaration(row.tag, row.classes, property), undefined, `${type}: ${property}`);
    for (const property of ['overflow', 'overflow-x', 'overflow-y']) assert.notEqual(resolvedDeclaration(row.tag, row.classes, property), 'hidden', `${type}: ${property}`);
  }
  assert.doesNotMatch(style, /line-clamp|text-overflow\s*:\s*ellipsis|white-space\s*:\s*nowrap/i);
});
