const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('frontend/js/app.js', 'utf8');
const start = source.indexOf('function createTodoCard(');
const end = source.indexOf('\nfunction renderTodoCalendar(', start);
assert.notEqual(start, -1, 'Todo card renderer exists');
assert.notEqual(end, -1, 'Todo card renderer has a following function');

const context = {
    selectedTodoDate: '2026-12-21',
    getTodoDuration: todo => Number(todo.durationDays || 1),
    getTodoEndDate: todo => todo.date,
    isTodoDoneOnDate: () => false,
    getTodoDayNumber: () => 1,
    formatTodoDate: date => date,
    escapeHtml: value => String(value),
};
vm.createContext(context);
vm.runInContext(`${source.slice(start, end)}\nthis.renderTodo = createTodoCard;`, context);

const dailyTodo = { todoId: 'daily', title: 'Evening walk', owner: 'hubby', date: '2026-12-21', status: 'open' };
const openHtml = context.renderTodo(dailyTodo);
assert.match(openHtml, /data-action="edit-move"/);
assert.match(openHtml, /data-action="half-done"/);

const halfDoneHtml = context.renderTodo({ ...dailyTodo, status: 'half_done' });
assert.doesNotMatch(halfDoneHtml, /data-action="edit-move"/);

const multiDayHtml = context.renderTodo({ ...dailyTodo, todoId: 'multi', durationDays: 2 });
assert.doesNotMatch(multiDayHtml, /data-action="edit-move"/);

console.log('Todo edit and reschedule checks passed.');
