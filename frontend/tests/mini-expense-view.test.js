const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('frontend/js/app.js', 'utf8');
const start = source.indexOf('function setMiniExpenseViewVisible(');
const end = source.indexOf('\nfunction displayRecentTransactions(', start);
assert.notEqual(start, -1, 'Mini expense view functions exist');
assert.notEqual(end, -1, 'Mini expense view functions have a following function');

const containers = {
    categoryBars: { innerHTML: '', children: [], appendChild(child) { this.children.push(child); } },
    miniExpenseCategoryBars: { innerHTML: '', children: [], appendChild(child) { this.children.push(child); } },
};
const views = {
    personalBudgetView: { hidden: false },
    miniExpenseView: { hidden: true },
    openBalancedLife: { hidden: false },
    recentTransactionsSection: { hidden: false },
};
const context = {
    categories: [
        { categoryId: 'home', type: 'expense', name: 'Home', monthlyLimit: 1000, color: '#aaa' },
        { categoryId: 'mini', type: 'expense', name: 'To Mini', monthlyLimit: 2000, color: '#bbb' },
        { categoryId: 'parlour', type: 'expense', name: 'Parlour', parentCategoryId: 'mini', monthlyLimit: 500, color: '#ccc' },
        { categoryId: 'farm', type: 'expense', name: 'Farm', businessId: 'farm' },
    ],
    document: {
        getElementById: id => containers[id] || views[id],
        createElement: () => ({ innerHTML: '' }),
    },
    summaryCarryover: {},
    formatNumber: value => String(value),
    escapeHtml: value => String(value),
};

vm.createContext(context);
vm.runInContext(`${source.slice(start, end)}\nthis.showMini = setMiniExpenseViewVisible; this.renderCategories = displayCategorySpending;`, context);
context.renderCategories({}, 'categoryBars');
context.renderCategories({}, 'miniExpenseCategoryBars', true);

assert.equal(containers.categoryBars.children.length, 1);
assert.match(containers.categoryBars.children[0].innerHTML, /Home/);
assert.doesNotMatch(containers.categoryBars.children[0].innerHTML, /To Mini|Parlour|Farm/);
assert.equal(containers.miniExpenseCategoryBars.children.length, 1);
assert.match(containers.miniExpenseCategoryBars.children[0].innerHTML, /To Mini/);
assert.match(containers.miniExpenseCategoryBars.children[0].innerHTML, /Parlour/);
assert.doesNotMatch(containers.miniExpenseCategoryBars.children[0].innerHTML, /Show expense history/);
assert.doesNotMatch(containers.miniExpenseCategoryBars.children[0].innerHTML, /Home|Farm/);

context.showMini(true);
assert.equal(views.personalBudgetView.hidden, true);
assert.equal(views.miniExpenseView.hidden, false);
assert.equal(views.openBalancedLife.hidden, true);
assert.equal(views.recentTransactionsSection.hidden, true);
context.showMini(false);
assert.equal(views.personalBudgetView.hidden, false);
assert.equal(views.miniExpenseView.hidden, true);
assert.equal(views.openBalancedLife.hidden, false);
assert.equal(views.recentTransactionsSection.hidden, false);

const categoryIdsStart = source.indexOf('function getMiniExpenseCategoryIds(');
const categoryIdsEnd = source.indexOf('\nfunction handleDailySpendingDayClick(', categoryIdsStart);
const historyStart = source.indexOf('function renderMiniExpenseHistory(');
const historyEnd = source.indexOf('\n// ================ ADD TRANSACTION', historyStart);
assert.notEqual(categoryIdsStart, -1, 'Mini category tree helper exists');
assert.notEqual(historyStart, -1, 'Mini expense history renderer exists');

const historyContainer = { innerHTML: '' };
const historyMonth = { textContent: '' };
const historyTotal = { textContent: '' };
const historyContext = {
    categories: [
        { categoryId: 'mini', type: 'expense', name: 'To Mini' },
        { categoryId: 'home-help', type: 'expense', name: 'House-help', parentCategoryId: 'mini' },
        { categoryId: 'supplies', type: 'expense', name: 'Supplies', parentCategoryId: 'home-help' },
        { categoryId: 'salary', type: 'expense', name: 'Salary', parentCategoryId: 'mini', businessId: 'farm' },
        { categoryId: 'home', type: 'expense', name: 'Home' },
    ],
    currentMonth: '2026-12',
    document: {
        getElementById: id => ({
            miniExpenseTransactions: historyContainer,
            miniExpenseHistoryMonth: historyMonth,
            miniExpenseHistoryTotal: historyTotal,
        })[id],
    },
    formatMonthDisplay: month => month,
    formatCurrency: amount => `₹${amount}`,
    createTransactionCard: transaction => `<article>${transaction.categoryName} ₹${transaction.amount}</article>`,
};
vm.createContext(historyContext);
vm.runInContext(
    `${source.slice(categoryIdsStart, categoryIdsEnd)}\n${source.slice(historyStart, historyEnd)}\nthis.renderHistory = renderMiniExpenseHistory;`,
    historyContext
);
historyContext.renderHistory([
    { type: 'expense', categoryId: 'home-help', categoryName: 'House-help', amount: 300, date: '2026-12-10' },
    { type: 'expense', categoryId: 'supplies', categoryName: 'Supplies', amount: 125, date: '2026-12-21' },
    { type: 'expense', categoryId: 'home', categoryName: 'Home', amount: 500, date: '2026-12-21' },
    { type: 'expense', categoryId: 'supplies', categoryName: 'Business supply', amount: 200, date: '2026-12-21', businessId: 'farm' },
    { type: 'income', categoryId: 'supplies', categoryName: 'Income', amount: 900, date: '2026-12-21' },
]);

assert.match(historyContainer.innerHTML, /House-help/);
assert.match(historyContainer.innerHTML, /Supplies/);
assert.doesNotMatch(historyContainer.innerHTML, /Home|Business supply|Income/);
assert.equal(historyTotal.textContent, '₹425');
assert.equal(historyMonth.textContent, '2026-12');

const categoryHistoryStart = source.indexOf('function getPersonalCategoryHistoryTransactions(');
const categoryHistoryEnd = source.indexOf('\nfunction displayRecentTransactions(', categoryHistoryStart);
assert.notEqual(categoryHistoryStart, -1, 'Personal category history selector exists');
const categoryHistoryContext = {
    categories: [
        { categoryId: 'utilities', type: 'expense', name: 'Utilities' },
        { categoryId: 'power', type: 'expense', name: 'Power', parentCategoryId: 'utilities' },
        { categoryId: 'monthly', type: 'expense', name: 'Monthly', parentCategoryId: 'power' },
        { categoryId: 'fuel', type: 'expense', name: 'Fuel' },
        { categoryId: 'farm-cost', type: 'expense', name: 'Farm cost', parentCategoryId: 'utilities', businessId: 'farm' },
    ],
    calendarTransactions: [
        { type: 'expense', categoryId: 'utilities', description: 'Water bill', amount: 40, date: '2026-12-01' },
        { type: 'expense', categoryId: 'monthly', description: 'Electricity', amount: 70, date: '2026-12-20' },
        { type: 'expense', categoryId: 'fuel', description: 'Car fuel', amount: 50, date: '2026-12-18' },
        { type: 'expense', categoryId: 'farm-cost', description: 'Business fuel', amount: 90, date: '2026-12-21', businessId: 'farm' },
        { type: 'income', categoryId: 'utilities', description: 'Refund', amount: 30, date: '2026-12-22' },
    ],
};
vm.createContext(categoryHistoryContext);
vm.runInContext(
    `${source.slice(categoryHistoryStart, categoryHistoryEnd)}\nthis.getCategoryHistory = getPersonalCategoryHistoryTransactions;`,
    categoryHistoryContext
);
const utilityHistory = categoryHistoryContext.getCategoryHistory('utilities');
assert.deepEqual(Array.from(utilityHistory, transaction => transaction.description), ['Electricity', 'Water bill']);

console.log('Mini expense view checks passed.');
