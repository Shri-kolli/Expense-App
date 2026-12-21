const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('frontend/js/app.js', 'utf8');
assert.match(source, /businessGoalDetailModal\.addEventListener\('click', handleBusinessGoalsClick\)/);
assert.match(source, /businessGoalDetailModal\.addEventListener\('change', handleBusinessGoalsChange\)/);
assert.match(source, /businessGoalDetailModal\.addEventListener\('submit', handleBusinessGoalWeekSubmit\)/);

const start = source.indexOf('function handleBusinessGoalsClick(');
const end = source.indexOf('\nfunction handleBusinessGoalWeekSubmit', start);
const handlerSource = source.slice(start, end);
const goal = {
    id: 'goal-1',
    status: 'active',
    todos: [
        { id: 'task-1', done: false, carryoverWeeks: ['2026-12-14'] },
        { id: 'task-2', done: true, carryoverWeeks: [] }
    ]
};
const button = {
    dataset: { goalAction: 'complete-goal', month: '2026-12', businessId: 'business-1', goalId: goal.id }
};
const dirtyMonths = [];
let rendered = false;
let reopenedDetail = false;
const context = {
    window: { confirm: () => true },
    document: { getElementById: () => ({ classList: { contains: () => true } }) },
    businessGoalDetailContext: null,
    getBusinessGoalPanelRecord: () => ({ goals: [goal] }),
    markBusinessGoalsDirty: month => dirtyMonths.push(month),
    renderBusinessGoalsSheet: () => { rendered = true; },
    openBusinessGoalDetail: () => { reopenedDetail = true; },
    getLocalDateString: () => '2026-12-20'
};

vm.createContext(context);
vm.runInContext(`${handlerSource}\nthis.runHandler = handleBusinessGoalsClick;`, context);
context.runHandler({ target: { closest: () => button } });

assert.equal(goal.status, 'completed');
assert.equal(goal.completedAt, '2026-12-20');
assert.equal(goal.todos.every(todo => todo.done), true);
assert.equal(goal.todos.every(todo => todo.carryoverWeeks.length === 0), true);
assert.deepEqual(dirtyMonths, ['2026-12']);
assert.equal(rendered, true);
assert.equal(reopenedDetail, true);

const activeListStart = source.indexOf('function renderBusinessGoalsActiveList(');
const activeListEnd = source.indexOf('\nfunction getBusinessGoalsForMonth', activeListStart);
const activeListSource = source.slice(activeListStart, activeListEnd);
context.businessGoalsActiveListExpanded = true;
context.categories = [
    { categoryId: 'business-1', name: 'Farm', icon: '🌱' },
    { categoryId: 'business-2', name: 'Career', icon: '💼' }
];
context.getBusinessGoalProgress = item => ({
    completed: item.todos.filter(todo => todo.done).length,
    total: item.todos.length,
    percent: 0
});
context.formatTodoDate = date => date;
context.escapeHtml = value => String(value);
vm.runInContext(activeListSource, context);

const activeGoalsHtml = context.renderBusinessGoalsActiveList([
    { month: '2026-12', businessId: 'business-1', goal: { ...goal, id: 'goal-1', text: 'Grow farm sales', status: 'active', targetDate: '2027-01-15' } },
    { month: '2026-12', businessId: 'business-2', goal: { ...goal, id: 'goal-2', text: 'Refresh portfolio', status: 'active', targetDate: '2027-01-30' } }
]);
assert.match(activeGoalsHtml, /Grow farm sales/);
assert.match(activeGoalsHtml, /Refresh portfolio/);
assert.equal((activeGoalsHtml.match(/data-goal-action="complete-goal"/g) || []).length, 2);

console.log('Business goal completion and active-goal list checks passed.');
