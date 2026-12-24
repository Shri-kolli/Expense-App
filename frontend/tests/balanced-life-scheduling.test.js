const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('frontend/js/balanced-life.js', 'utf8');
const activityStart = source.indexOf('function renderBalancedLifeActivity(');
const activityEnd = source.indexOf('\nasync function handleBalancedLifeClick(', activityStart);
assert.notEqual(activityStart, -1, 'Balanced Life activity renderer exists');

const activityContext = {
    balancedLifeScheduleActivityId: 'walk',
    balancedLifeScheduleError: '',
    escapeHtml: value => String(value),
};
vm.createContext(activityContext);
vm.runInContext(
    `${source.slice(activityStart, activityEnd)}\nthis.renderActivity = renderBalancedLifeActivity;`,
    activityContext
);
const monthlyCard = activityContext.renderActivity(
    { activityId: 'walk', name: 'Evening walk', target: 3, completed: 0, remaining: 3, period: '2026-12' },
    'month',
    { currentPeriod: true, events: [] }
);
const annualCard = activityContext.renderActivity(
    { activityId: 'trip', name: 'Family trip', target: 1, completed: 0, remaining: 1, period: '2026' },
    'year',
    { currentPeriod: true, events: [] }
);
assert.match(monthlyCard, /data-balanced-schedule-activity="walk"/);
assert.doesNotMatch(annualCard, /data-balanced-schedule-activity/);

const scheduleStart = source.indexOf('function balancedLifeActivityForSchedule(');
const scheduleEnd = source.indexOf('\nfunction renderBalancedLifeHistory(', scheduleStart);
assert.notEqual(scheduleStart, -1, 'Balanced Life schedule draft helpers exist');
const calendarElement = { innerHTML: '' };
const calendarMonthLabel = { textContent: '' };
const calendarStatus = { textContent: '', dataset: {} };
const saveButton = { hidden: true, disabled: false, textContent: '' };
const discardButton = { hidden: true, disabled: false, textContent: '' };
const existingTodo = {
    todoId: 'saved-walk',
    title: 'Evening walk',
    owner: 'hubby',
    date: '2026-12-10',
    durationDays: 1,
    balancedLifeExperience: true,
    balancedLifeActivityId: 'walk',
};
const addedTodos = [];
const deletedTodos = [];
const scheduleContext = {
    balancedLifeMonth: '2026-12',
    balancedLifeLocalPeriod: () => ({ month: '2026-12' }),
    getLocalDateString: () => '2026-12-01',
    balancedLifeMonthlyData: {
        currentPeriod: true,
        activities: [
            { activityId: 'walk', name: 'Evening walk', target: 3, completed: 1, archived: false },
            { activityId: 'dinner', name: 'Dinner with wife', target: 1, completed: 0, archived: false },
        ],
    },
    balancedLifeScheduleActivityId: 'walk',
    balancedLifeScheduleError: '',
    balancedLifeScheduleDraft: { additions: [], removals: [] },
    balancedLifeScheduleSaving: false,
    balancedLifeTodosForMonth: [
        { title: 'Goal set', owner: 'hubby', date: '2026-12-09', durationDays: 1 },
        existingTodo,
    ],
    document: {
        getElementById: id => ({
            balancedLifeScheduleCalendar: calendarElement,
            balancedLifeScheduleMonth: calendarMonthLabel,
            balancedLifeScheduleStatus: calendarStatus,
            balancedLifeScheduleSave: saveButton,
            balancedLifeScheduleDiscard: discardButton,
        })[id],
    },
    todoDatesForCalendar: todo => [todo.date],
    formatMonthDisplay: month => month,
    formatTodoDate: date => date,
    escapeHtml: value => String(value),
    isSameDayAfterTodoCutoff: () => false,
    addTodo: async todo => {
        addedTodos.push(todo);
        return { todo: { ...todo, todoId: `todo-${addedTodos.length}` } };
    },
    deleteTodo: async todo => {
        deletedTodos.push(todo);
        return { message: 'Todo deleted' };
    },
    window: { prompt: () => null },
};
vm.createContext(scheduleContext);
vm.runInContext(
    `${source.slice(scheduleStart, scheduleEnd)}
     this.renderScheduleCalendar = renderBalancedLifeScheduleCalendar;
     this.stageScheduleDate = scheduleBalancedLifeActivity;
     this.saveSchedule = saveBalancedLifeSchedule;
     this.discardSchedule = discardBalancedLifeSchedule;`,
    scheduleContext
);

(async () => {
    scheduleContext.renderScheduleCalendar();
    assert.equal(calendarMonthLabel.textContent, '2026-12');
    assert.match(calendarElement.innerHTML, /Evening walk/);
    assert.doesNotMatch(calendarElement.innerHTML, /Goal set/);

    scheduleContext.stageScheduleDate('2026-12-04');
    assert.equal(addedTodos.length, 0, 'date selection must not create a Todo before Save');
    assert.equal(scheduleContext.balancedLifeScheduleDraft.additions.length, 1);
    scheduleContext.stageScheduleDate('2026-12-05');
    assert.equal(scheduleContext.balancedLifeScheduleDraft.additions.length, 1, 'target minus completed count caps available dates');
    assert.match(calendarStatus.textContent, /reached the available monthly target/);

    scheduleContext.stageScheduleDate('2026-12-04');
    assert.equal(scheduleContext.balancedLifeScheduleDraft.additions.length, 0, 'clicking a draft date removes it');
    assert.equal(addedTodos.length, 0);

    scheduleContext.stageScheduleDate('2026-12-04');
    assert.equal(addedTodos.length, 0, 'adding a draft still waits for Save');
    scheduleContext.balancedLifeMonthlyData.activities[0].completed = 2;
    assert.equal(await scheduleContext.saveSchedule(), false, 'Save rechecks the target if completion changed after drafting');
    assert.equal(addedTodos.length, 0);
    scheduleContext.balancedLifeMonthlyData.activities[0].completed = 1;
    assert.equal(await scheduleContext.saveSchedule(), true);
    assert.deepEqual(addedTodos.map(todo => todo.date), ['2026-12-04']);
    assert.equal(addedTodos[0].balancedLifeActivityId, 'walk');
    assert.equal(addedTodos[0].balancedLifeExperience, true);
    assert.equal(addedTodos[0].owner, 'hubby');

    scheduleContext.stageScheduleDate('2026-12-10');
    assert.equal(deletedTodos.length, 0, 'removing a saved date waits for Save');
    const removedDateCell = calendarElement.innerHTML.match(
        /<button[^>]*data-balanced-schedule-date="2026-12-10"[\s\S]*?<\/button>/
    )[0];
    assert.doesNotMatch(removedDateCell, /Evening walk/);
    assert.equal(await scheduleContext.saveSchedule(), true);
    assert.deepEqual(JSON.parse(JSON.stringify(deletedTodos)), [{
        todoId: 'saved-walk',
        date: '2026-12-10',
        owner: 'hubby',
        balancedLifeExperience: true,
    }]);
    assert.equal(scheduleContext.balancedLifeTodosForMonth.some(todo => todo.todoId === 'saved-walk'), false);

    scheduleContext.stageScheduleDate('2026-12-06');
    assert.equal(addedTodos.length, 1);
    scheduleContext.discardSchedule();
    assert.equal(scheduleContext.balancedLifeScheduleDraft.additions.length, 0);
    assert.equal(addedTodos.length, 1, 'discarding the draft must not create a Todo');
    console.log('Balanced Life schedule draft, save, removal, and target-limit checks passed.');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
