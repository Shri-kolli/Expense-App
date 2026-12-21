const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('frontend/js/app.js', 'utf8');
const helperStart = source.indexOf('function getMiniExpenseCategoryIds(');
const helperEnd = source.indexOf('\nfunction handleDailySpendingDayClick(', helperStart);
const start = source.indexOf('function renderDailySpendingDetails(');
const end = source.indexOf('\nfunction displayCategorySpending(', start);
assert.notEqual(start, -1, 'daily spending details renderer exists');
assert.notEqual(end, -1, 'daily spending details renderer has a following function');
assert.notEqual(helperStart, -1, 'Mini expense category helper exists');

const context = {
    calendarTransactions: [
        { type: 'expense', date: '2026-12-01', amount: 10, categoryId: 'food' },
        { type: 'expense', date: '2026-12-02', amount: 20, categoryId: 'mini' },
        { type: 'expense', date: '2026-12-03', amount: 30, categoryId: 'farm', businessId: 'farm' },
        { type: 'expense', date: '2026-12-04', amount: 5, categoryId: 'mini-child' },
        { type: 'income', date: '2026-12-04', amount: 100, categoryId: 'food' },
        { type: 'expense', date: '2026-11-30', amount: 200, categoryId: 'food' },
    ],
    categories: [
        { categoryId: 'mini', type: 'expense', name: 'To Mini' },
        { categoryId: 'mini-child', type: 'expense', parentCategoryId: 'mini', name: 'Mini child' },
        { categoryId: 'farm', type: 'expense', name: 'Farm' },
    ],
    formatTodoDate: date => date,
    formatMonthDisplay: month => ({
        '2026-12': 'December 2026',
        '2026-11': 'November 2026',
    })[month] || month,
    formatCurrency: amount => `₹${amount}`,
    escapeHtml: value => value,
    document: {
        getElementById: () => context.details,
    },
    details: {},
};

vm.createContext(context);
vm.runInContext(`${source.slice(helperStart, helperEnd)}\n${source.slice(start, end)}`, context);
context.renderDailySpendingDetails('2026-12-01');

assert.match(context.details.innerHTML, /Total expenses <strong>₹10<\/strong>/);
assert.match(context.details.innerHTML, /Shri expenses<\/span><strong>₹10<\/strong>/);
assert.match(context.details.innerHTML, /Meenu expenses<\/span><strong>₹0<\/strong>/);
assert.match(context.details.innerHTML, /Business expenses<\/span><strong>₹0<\/strong>/);
assert.match(context.details.innerHTML, /December 2026 – Monthly Summary/);
assert.match(context.details.innerHTML, /class="monthly-spending-total personal"><span>Shri<\/span><strong>₹10<\/strong>/);
assert.match(context.details.innerHTML, /class="monthly-spending-total to-mini"><span>Meenu<\/span><strong>₹25<\/strong>/);
assert.match(context.details.innerHTML, /class="monthly-spending-total business"><span>Business<\/span><strong>₹30<\/strong>/);

context.renderDailySpendingDetails('2026-12-02');
assert.match(context.details.innerHTML, /December 2026 – Monthly Summary/);
assert.match(context.details.innerHTML, /class="monthly-spending-total personal"><span>Shri<\/span><strong>₹10<\/strong>/);

context.renderDailySpendingDetails('2026-11-30');
assert.match(context.details.innerHTML, /November 2026 – Monthly Summary/);
assert.match(context.details.innerHTML, /class="monthly-spending-total personal"><span>Shri<\/span><strong>₹200<\/strong>/);

console.log('Monthly expense summary checks passed.');
