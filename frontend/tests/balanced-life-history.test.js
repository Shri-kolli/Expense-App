const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('frontend/js/balanced-life.js', 'utf8');
const start = source.indexOf('function renderBalancedLifeHistory()');
const end = source.indexOf('\nfunction renderBalancedLifeActivity(', start);
assert.notEqual(start, -1, 'Balanced Life history renderer exists');
assert.notEqual(end, -1, 'Balanced Life history renderer has a following function');

const context = {
    balancedLifeMonthlyData: {
        events: [{
            action: 'done',
            activityName: 'Breakfast outside',
            comment: '<script>not markup</script>',
            kind: 'month',
            period: '2026-12',
            occurredAt: '2026-12-01T10:00:00+00:00',
        }],
    },
    balancedLifeAnnualData: { events: [] },
    document: { getElementById: () => context.historyList },
    escapeHtml: value => String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;'),
    formatMonthDisplay: month => month === '2026-12' ? 'December 2026' : month,
    historyList: {},
};

vm.createContext(context);
vm.runInContext(source.slice(start, end), context);
context.renderBalancedLifeHistory();

assert.match(context.historyList.innerHTML, /December 2026/);
assert.match(context.historyList.innerHTML, /&lt;script&gt;not markup&lt;\/script&gt;/);
assert.doesNotMatch(context.historyList.innerHTML, /<script>/);

console.log('Balanced Life history comment checks passed.');
