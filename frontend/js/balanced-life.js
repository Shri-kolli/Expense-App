let balancedLifePin = null;
let balancedLifeUnlockTimer = null;
function balancedLifeLocalPeriod() { const date = new Date(); return { month: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`, year: String(date.getFullYear()) }; }
let balancedLifeMonth = balancedLifeLocalPeriod().month;
let balancedLifeYear = balancedLifeLocalPeriod().year;
let balancedLifeMonthlyData = null;
let balancedLifeAnnualData = null;
let balancedLifeManageKind = 'month';
let balancedLifeManageDefinitions = { month: [], year: [] };
let balancedLifeManageBaseline = { month: '[]', year: '[]' };
let balancedLifeSaving = false;
let balancedLifeTodosForMonth = [];
let balancedLifeScheduleActivityId = null;
let balancedLifeScheduleError = '';
let balancedLifeScheduleDraft = { additions: [], removals: [] };
let balancedLifeScheduleSaving = false;

window.addEventListener('DOMContentLoaded', () => {
    ['pointerdown', 'keydown', 'input'].forEach(type => document.addEventListener(type, () => { if (!document.getElementById('balancedLifePage').hidden) refreshBalancedLifeLockTimer(); }));
    document.getElementById('openBalancedLife').addEventListener('click', openBalancedLifePin);
    document.getElementById('closeBalancedLifePin').addEventListener('click', closeBalancedLifePin);
    document.getElementById('balancedLifePinModal').addEventListener('click', e => { if (e.target.id === 'balancedLifePinModal') closeBalancedLifePin(); });
    document.getElementById('balancedLifePinForm').addEventListener('submit', unlockBalancedLifePage);
    document.getElementById('lockBalancedLife').addEventListener('click', () => { void lockBalancedLife(); });
    document.getElementById('balancedLifePage').addEventListener('click', handleBalancedLifeClick);
    document.getElementById('balancedLifePage').addEventListener('input', refreshBalancedLifeLockTimer);
    document.getElementById('balancedLifeScheduleSave').addEventListener('click', () => { void saveBalancedLifeSchedule(); });
    document.getElementById('balancedLifeScheduleDiscard').addEventListener('click', discardBalancedLifeSchedule);
    document.getElementById('manageBalancedLife').addEventListener('click', openBalancedLifeManager);
    document.getElementById('closeBalancedLifeManage').addEventListener('click', closeBalancedLifeManager);
    document.getElementById('cancelBalancedLifeManage').addEventListener('click', closeBalancedLifeManager);
    document.getElementById('addBalancedLifeActivity').addEventListener('click', addBalancedLifeManageRow);
    document.getElementById('saveBalancedLifeManage').addEventListener('click', saveBalancedLifeManager);
    document.querySelectorAll('[data-manage-kind]').forEach(button => button.addEventListener('click', () => { balancedLifeManageKind = button.dataset.manageKind; renderBalancedLifeManager(); }));
    document.getElementById('balancedLifeManageModal').addEventListener('click', e => { if (e.target.id === 'balancedLifeManageModal') closeBalancedLifeManager(); });
    document.getElementById('balancedLifeManageList').addEventListener('input', event => {
        const row = event.target.closest('[data-manage-id]');
        const item = balancedLifeManageDefinitions[balancedLifeManageKind].find(entry => entry.id === row?.dataset.manageId);
        if (!item) return;
        if (event.target.type === 'text') item.name = event.target.value;
        else if (event.target.type === 'number') item.target = Number(event.target.value);
        else if (event.target.matches('[data-manage-archive]')) item.archived = event.target.checked;
        updateBalancedLifeManageState();
    });
    document.getElementById('balancedLifeManageList').addEventListener('change', event => {
        if (event.target.matches('[data-manage-archive]')) {
            const row = event.target.closest('[data-manage-id]');
            const item = balancedLifeManageDefinitions[balancedLifeManageKind].find(entry => entry.id === row?.dataset.manageId);
            if (item) item.archived = event.target.checked;
            updateBalancedLifeManageState();
        }
    });
    window.addEventListener('beforeunload', event => {
        if (!balancedLifeHasUnsavedTargets() && !hasBalancedLifeScheduleDraft()) return;
        event.preventDefault(); event.returnValue = '';
    });
});

function openBalancedLifePin() {
    const modal = document.getElementById('balancedLifePinModal');
    modal.classList.add('active'); modal.setAttribute('aria-hidden', 'false');
    const error = document.getElementById('balancedLifePinError'); error.hidden = true; error.textContent = '';
    requestAnimationFrame(() => document.getElementById('balancedLifePin').focus());
}
function closeBalancedLifePin() {
    const modal = document.getElementById('balancedLifePinModal'); modal.classList.remove('active'); modal.setAttribute('aria-hidden', 'true');
    document.getElementById('balancedLifePin').value = '';
}
async function unlockBalancedLifePage(event) {
    event.preventDefault();
    const pin = document.getElementById('balancedLifePin').value;
    const error = document.getElementById('balancedLifePinError'); error.hidden = true;
    const result = await unlockBalancedLife(pin);
    if (result?.error || !result?.unlocked) { error.textContent = result?.error || 'Could not unlock Balanced Life. Try again.'; error.hidden = false; document.getElementById('balancedLifePin').select(); return; }
    balancedLifePin = pin; closeBalancedLifePin();
    document.querySelectorAll('.tab-content').forEach(el => { el.hidden = true; el.classList.remove('active'); });
    document.querySelector('.tabs').hidden = true; document.getElementById('balancedLifePage').hidden = false;
    await Promise.all([loadBalancedLifePeriod('month'), loadBalancedLifePeriod('year')]); startBalancedLifeLockTimer();
}
function startBalancedLifeLockTimer() { clearTimeout(balancedLifeUnlockTimer); balancedLifeUnlockTimer = setTimeout(lockBalancedLife, 15 * 60 * 1000); }
function refreshBalancedLifeLockTimer() { if (balancedLifePin) startBalancedLifeLockTimer(); }
async function lockBalancedLife() {
    if (hasBalancedLifeScheduleDraft()) {
        if (!confirm('Your experience schedule has unsaved changes. Save them before locking?')) return;
        if (!await saveBalancedLifeSchedule()) return;
    }
    if (balancedLifeHasUnsavedTargets()) {
        if (confirm('You have unsaved target changes. Click OK to save them, or Cancel to stay on this page.')) {
            for (const kind of ['month', 'year']) {
                if (JSON.stringify(balancedLifeManageDefinitions[kind]) === balancedLifeManageBaseline[kind]) continue;
                balancedLifeManageKind = kind; renderBalancedLifeManager();
                if (!await saveBalancedLifeManager(false)) return;
            }
        } else return;
    }
    clearTimeout(balancedLifeUnlockTimer); balancedLifeUnlockTimer = null; balancedLifePin = null;
    balancedLifeMonthlyData = null; balancedLifeAnnualData = null;
    balancedLifeTodosForMonth = []; balancedLifeScheduleActivityId = null; balancedLifeScheduleError = '';
    balancedLifeScheduleDraft = { additions: [], removals: [] };
    closeBalancedLifeManager();
    document.getElementById('balancedLifePage').hidden = true; document.querySelector('.tabs').hidden = false;
    document.querySelectorAll('.tab-content').forEach(el => { el.hidden = false; el.classList.toggle('active', el.id === 'dashboard'); });
    document.querySelectorAll('.tab-btn').forEach(el => el.classList.toggle('active', el.dataset.tab === 'dashboard'));
}
async function loadBalancedLifePeriod(kind) {
    if (!balancedLifePin) return false;
    const period = kind === 'month' ? balancedLifeMonth : balancedLifeYear;
    const result = await getBalancedLifePeriod(balancedLifePin, kind, period);
    if (result?.error) { showBalancedLifeMessage(kind, result.error); return false; }
    if (!result) return false;
    if (kind === 'month') {
        balancedLifeMonthlyData = result;
        const todos = await getTodosForMonth(period);
        if (!todos || todos.error || !Array.isArray(todos.todos)) {
            balancedLifeTodosForMonth = [];
            balancedLifeScheduleError = todos?.error || 'Could not load the Todo calendar.';
        } else {
            balancedLifeTodosForMonth = todos.todos;
            balancedLifeScheduleError = '';
        }
    } else balancedLifeAnnualData = result;
    renderBalancedLife(); startBalancedLifeLockTimer(); return true;
}
function showBalancedLifeMessage(kind, message) {
    const element = document.getElementById(kind === 'month' ? 'balancedMonthlyActivities' : 'balancedAnnualActivities');
    element.innerHTML = `<p class="balanced-life-summary">${escapeHtml(message)}</p>`;
}
function renderBalancedLife() {
    document.getElementById('balancedMonthLabel').textContent = formatMonthDisplay(balancedLifeMonth);
    document.getElementById('balancedYearLabel').textContent = balancedLifeYear;
    if (balancedLifeMonthlyData) {
        const list = balancedLifeMonthlyData.activities || [];
        const completed = list.reduce((n, item) => n + Number(item.completed || 0), 0);
        const remaining = list.reduce((n, item) => n + Number(item.remaining || 0), 0);
        document.getElementById('balancedMonthlySummary').textContent = `${completed} completed · ${remaining} remaining${list.some(item => item.carryIn) ? ' · carryover included' : ''}`;
        document.getElementById('balancedMonthlyActivities').innerHTML = list.map(item => renderBalancedLifeActivity(item, 'month', balancedLifeMonthlyData)).join('') || '<p class="balanced-life-summary">No targets for this month.</p>';
    }
    if (balancedLifeAnnualData) document.getElementById('balancedAnnualActivities').innerHTML = (balancedLifeAnnualData.activities || []).map(item => renderBalancedLifeActivity(item, 'year', balancedLifeAnnualData)).join('') || '<p class="balanced-life-summary">No goals for this year.</p>';
    renderBalancedLifeScheduleCalendar();
    renderBalancedLifeHistory();
}
function selectBalancedLifeScheduleActivity(activityId) {
    const activity = balancedLifeMonthlyData?.activities?.find(item =>
        item.activityId === activityId && !item.archived
    );
    if (!activity || !balancedLifeMonthlyData.currentPeriod || balancedLifeScheduleError) return;

    balancedLifeScheduleActivityId = activityId;
    document.querySelectorAll('[data-balanced-schedule-activity]').forEach(button => {
        const selected = button.dataset.balancedScheduleActivity === activityId;
        button.classList.toggle('is-selected', selected);
        button.setAttribute('aria-pressed', String(selected));
        button.textContent = selected ? 'Selected · choose dates below' : 'Add to calendar';
    });
    const available = balancedLifeScheduleAvailable(activity);
    setBalancedLifeScheduleStatus(
        `“${activity.name}” selected. ${available} date${available === 1 ? '' : 's'} available. Click dates to add or remove, then save.`,
        'ready'
    );
    renderBalancedLifeScheduleCalendar();
    document.getElementById('balancedLifeScheduleCalendar').scrollIntoView({
        behavior: 'smooth',
        block: 'center'
    });
}
function balancedLifeActivityForSchedule(todo) {
    if (todo.balancedLifeActivityId) return todo.balancedLifeActivityId;
    const title = todo.title?.trim().toLocaleLowerCase();
    return balancedLifeMonthlyData?.activities?.find(activity =>
        activity.name.trim().toLocaleLowerCase() === title
    )?.activityId || null;
}
function balancedLifeScheduledTodos(activityId) {
    return balancedLifeTodosForMonth.filter(todo =>
        todo.balancedLifeExperience === true &&
        balancedLifeActivityForSchedule(todo) === activityId
    );
}
function balancedLifeScheduleAvailable(activity) {
    const scheduled = balancedLifeScheduledTodos(activity.activityId);
    const removedIds = new Set(balancedLifeScheduleDraft.removals.map(todo => todo.todoId));
    const scheduledCount = scheduled.filter(todo => !removedIds.has(todo.todoId)).length;
    const additions = balancedLifeScheduleDraft.additions.filter(item => item.activityId === activity.activityId).length;
    const limit = Math.max(0, Number(activity.target || 0) - Number(activity.completed || 0));
    return Math.max(0, limit - scheduledCount - additions);
}
function balancedLifeScheduleAdditionsWithinTarget() {
    const additionsByActivity = new Map();
    balancedLifeScheduleDraft.additions.forEach(item => {
        additionsByActivity.set(item.activityId, (additionsByActivity.get(item.activityId) || 0) + 1);
    });
    for (const [activityId, additions] of additionsByActivity) {
        const activity = balancedLifeMonthlyData?.activities?.find(item =>
            item.activityId === activityId && !item.archived
        );
        if (!activity) return false;
        const limit = Math.max(0, Number(activity.target || 0) - Number(activity.completed || 0));
        if (balancedLifeScheduledTodos(activityId).length + additions > limit) return false;
    }
    return true;
}
function hasBalancedLifeScheduleDraft() {
    return Boolean(balancedLifeScheduleDraft.additions.length || balancedLifeScheduleDraft.removals.length);
}
function setBalancedLifeScheduleStatus(message, state = 'info') {
    const status = document.getElementById('balancedLifeScheduleStatus');
    status.textContent = message;
    status.dataset.state = state;
}
function updateBalancedLifeScheduleActions() {
    const hasChanges = hasBalancedLifeScheduleDraft();
    const save = document.getElementById('balancedLifeScheduleSave');
    const discard = document.getElementById('balancedLifeScheduleDiscard');
    save.hidden = !hasChanges;
    discard.hidden = !hasChanges;
    save.disabled = balancedLifeScheduleSaving || !hasChanges;
    discard.disabled = balancedLifeScheduleSaving || !hasChanges;
    save.textContent = `Save schedule${hasChanges ? ` (${balancedLifeScheduleDraft.additions.length + balancedLifeScheduleDraft.removals.length})` : ''}`;
}
function renderBalancedLifeScheduleCalendar() {
    const calendar = document.getElementById('balancedLifeScheduleCalendar');
    if (!calendar) return;

    const [year, monthNumber] = balancedLifeMonth.split('-').map(Number);
    const daysInMonth = new Date(year, monthNumber, 0).getDate();
    const firstDayOffset = (new Date(year, monthNumber - 1, 1).getDay() + 6) % 7;
    const currentMonth = balancedLifeLocalPeriod().month;
    const isCurrentMonth = balancedLifeMonth === currentMonth && balancedLifeMonthlyData?.currentPeriod;
    const selectedActivity = balancedLifeMonthlyData?.activities?.find(item =>
        item.activityId === balancedLifeScheduleActivityId && !item.archived
    );
    const canEditSchedule = Boolean(isCurrentMonth && selectedActivity && !balancedLifeScheduleError && !balancedLifeScheduleSaving);
    const status = document.getElementById('balancedLifeScheduleStatus');

    document.getElementById('balancedLifeScheduleMonth').textContent = formatMonthDisplay(balancedLifeMonth);
    if (balancedLifeScheduleError) {
        status.textContent = `Todo calendar unavailable: ${balancedLifeScheduleError}`;
        status.dataset.state = 'error';
    } else if (!isCurrentMonth) {
        status.textContent = 'Scheduled tasks are shown here. New experiences can only be added to the current month.';
        status.dataset.state = 'info';
    } else if (!selectedActivity && !hasBalancedLifeScheduleDraft()) {
        status.textContent = 'Expand a monthly experience and choose “Add to calendar” to get started.';
        status.dataset.state = 'info';
    }

    const todosByDate = new Map();
    balancedLifeTodosForMonth.forEach(todo => {
        if (todo.balancedLifeExperience !== true) return;
        if (balancedLifeScheduleDraft.removals.some(removed => removed.todoId === todo.todoId)) return;
        todoDatesForCalendar(todo, balancedLifeMonth).forEach(date => {
            todosByDate.set(date, (todosByDate.get(date) || []).concat(todo));
        });
    });
    balancedLifeScheduleDraft.additions.forEach(item => {
        todosByDate.set(item.date, (todosByDate.get(item.date) || []).concat({
            title: item.title,
            owner: 'hubby',
            date: item.date,
            draft: true
        }));
    });
    const cells = [];
    for (let blank = 0; blank < firstDayOffset; blank += 1) {
        cells.push('<div class="balanced-life-schedule-day is-empty" role="presentation"></div>');
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
        const date = `${balancedLifeMonth}-${String(day).padStart(2, '0')}`;
        const tasks = todosByDate.get(date) || [];
        const selectedSaved = selectedActivity && balancedLifeScheduledTodos(selectedActivity.activityId).some(todo => todo.date === date);
        const selectedDraft = selectedActivity && balancedLifeScheduleDraft.additions.some(item =>
            item.activityId === selectedActivity.activityId && item.date === date
        );
        const selectedRemoval = selectedActivity && balancedLifeScheduleDraft.removals.some(todo =>
            balancedLifeActivityForSchedule(todo) === selectedActivity.activityId && todo.date === date
        );
        const canAdd = canEditSchedule && date >= getLocalDateString(new Date()) &&
            !selectedSaved && !selectedDraft && balancedLifeScheduleAvailable(selectedActivity) > 0;
        const canToggle = canEditSchedule && (selectedSaved || selectedDraft || selectedRemoval || canAdd);
        const taskList = tasks.length
            ? `<span class="balanced-life-schedule-day-todos">${tasks.map(todo =>
                `<span class="balanced-life-schedule-todo ${todo.draft ? 'is-draft' : ''}"><strong>${todo.draft ? 'Unsaved' : 'Hubby'}</strong> · ${escapeHtml(todo.title)}</span>`
            ).join('')}</span>`
            : '';
        cells.push(`<button type="button" class="balanced-life-schedule-day ${tasks.length ? 'has-todos' : ''}"
            data-balanced-schedule-date="${date}" role="gridcell" aria-label="${escapeHtml(formatTodoDate(date))}, ${tasks.length} scheduled experiences${canToggle ? ', add or remove selected experience' : ''}"
            ${canToggle ? '' : 'disabled'}><span class="balanced-life-schedule-day-number">${day}</span>${taskList}</button>`);
    }
    calendar.innerHTML = cells.join('');
    updateBalancedLifeScheduleActions();
}
function scheduleBalancedLifeActivity(date) {
    if (balancedLifeScheduleSaving) return;
    const activity = balancedLifeMonthlyData?.activities?.find(item =>
        item.activityId === balancedLifeScheduleActivityId && !item.archived
    );
    if (!activity || !balancedLifeMonthlyData?.currentPeriod ||
        balancedLifeMonth !== balancedLifeLocalPeriod().month || balancedLifeScheduleError) return;
    const savedTodo = balancedLifeScheduledTodos(activity.activityId).find(todo => todo.date === date);
    const savedRemovalIndex = balancedLifeScheduleDraft.removals.findIndex(todo =>
        todo.todoId === savedTodo?.todoId
    );
    if (savedRemovalIndex >= 0) {
        balancedLifeScheduleDraft.removals.splice(savedRemovalIndex, 1);
        setBalancedLifeScheduleStatus(`Kept “${activity.name}” on ${formatTodoDate(date)}. Save to keep your changes.`, 'draft');
        renderBalancedLifeScheduleCalendar();
        return;
    }
    if (savedTodo) {
        balancedLifeScheduleDraft.removals.push(savedTodo);
        setBalancedLifeScheduleStatus(`Removed “${activity.name}” from the calendar draft. Press Save to also remove its Hubby Todo.`, 'draft');
        renderBalancedLifeScheduleCalendar();
        return;
    }

    const draftIndex = balancedLifeScheduleDraft.additions.findIndex(item =>
        item.activityId === activity.activityId && item.date === date
    );
    if (draftIndex >= 0) {
        balancedLifeScheduleDraft.additions.splice(draftIndex, 1);
        setBalancedLifeScheduleStatus(`Removed the unsaved “${activity.name}” date. No Hubby Todo was created.`, 'draft');
        renderBalancedLifeScheduleCalendar();
        return;
    }

    if (date < getLocalDateString(new Date())) return;
    if (balancedLifeScheduleAvailable(activity) <= 0) {
        setBalancedLifeScheduleStatus(`You’ve reached the available monthly target for “${activity.name}”. Remove a date or update the target before adding another.`, 'info');
        return;
    }
    balancedLifeScheduleDraft.additions.push({
        activityId: activity.activityId,
        title: activity.name,
        date
    });
    setBalancedLifeScheduleStatus(`Added “${activity.name}” to the draft for ${formatTodoDate(date)}. Press Save to create its Hubby Todo.`, 'draft');
    renderBalancedLifeScheduleCalendar();
}
function discardBalancedLifeSchedule() {
    if (balancedLifeScheduleSaving || !hasBalancedLifeScheduleDraft()) return;
    balancedLifeScheduleDraft = { additions: [], removals: [] };
    setBalancedLifeScheduleStatus('Unsaved experience schedule changes were discarded.', 'info');
    renderBalancedLifeScheduleCalendar();
}
async function saveBalancedLifeSchedule() {
    if (balancedLifeScheduleSaving || !hasBalancedLifeScheduleDraft()) return false;
    balancedLifeScheduleSaving = true;
    updateBalancedLifeScheduleActions();
    setBalancedLifeScheduleStatus('Saving experience schedule…', 'saving');
    try {
        while (balancedLifeScheduleDraft.removals.length) {
            const todo = balancedLifeScheduleDraft.removals[0];
            const result = await deleteTodo({
                todoId: todo.todoId,
                date: todo.date,
                owner: 'hubby',
                balancedLifeExperience: true
            });
            if (!result || result.error) {
                setBalancedLifeScheduleStatus('Could not remove a scheduled Hubby Todo. Your remaining changes are still unsaved.', 'error');
                return false;
            }
            balancedLifeTodosForMonth = balancedLifeTodosForMonth.filter(item => item.todoId !== todo.todoId);
            balancedLifeScheduleDraft.removals.shift();
        }
        if (!balancedLifeScheduleAdditionsWithinTarget()) {
            setBalancedLifeScheduleStatus('Your remaining monthly target changed. Remove extra draft dates before saving.', 'error');
            return false;
        }
        while (balancedLifeScheduleDraft.additions.length) {
            const item = balancedLifeScheduleDraft.additions[0];
            if (item.date < getLocalDateString(new Date())) {
                setBalancedLifeScheduleStatus('A draft date has passed. Remove it before saving the remaining schedule.', 'error');
                return false;
            }
            const todoData = {
                title: item.title,
                owner: 'hubby',
                date: item.date,
                durationDays: 1,
                balancedLifeExperience: true,
                balancedLifeActivityId: item.activityId
            };
            if (isSameDayAfterTodoCutoff(item.date)) {
                const overridePin = window.prompt('Today is past 11:00 AM IST. Enter the override PIN:');
                if (overridePin === null) {
                    setBalancedLifeScheduleStatus('Save paused. Your remaining dates are still unsaved.', 'info');
                    return false;
                }
                todoData.overridePin = overridePin;
            }
            const result = await addTodo(todoData);
            if (!result?.todo) {
                setBalancedLifeScheduleStatus('Could not save an experience to Hubby’s Todo. Your remaining changes are still unsaved.', 'error');
                return false;
            }
            balancedLifeTodosForMonth.push(result.todo);
            balancedLifeScheduleDraft.additions.shift();
        }
        setBalancedLifeScheduleStatus('Saved. Scheduled experiences are now in Hubby’s Todo.', 'saved');
        return true;
    } finally {
        balancedLifeScheduleSaving = false;
        updateBalancedLifeScheduleActions();
        renderBalancedLifeScheduleCalendar();
    }
}
function renderBalancedLifeHistory() {
    const list = document.getElementById('balancedLifeHistoryList');
    if (!list) return;
    const events = [...(balancedLifeMonthlyData?.events || []), ...(balancedLifeAnnualData?.events || [])]
        .filter(event => event.occurredAt)
        .sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt));
    list.innerHTML = events.length ? events.map(event => {
        const date = new Date(event.occurredAt);
        const dateLabel = Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
        const periodLabel = event.kind === 'month' ? formatMonthDisplay(event.period) : event.period;
        const actionLabel = event.action === 'undo' ? 'Undid a completion for' : 'Completed';
        return `<article class="balanced-life-history-item"><span class="balanced-life-history-mark ${event.action === 'undo' ? 'is-undo' : ''}" aria-hidden="true">${event.action === 'undo' ? '↶' : '✓'}</span><span class="balanced-life-history-copy"><strong>${actionLabel} ${escapeHtml(event.activityName || 'activity')}</strong><small>${escapeHtml(periodLabel)} · ${escapeHtml(dateLabel)}</small>${event.comment ? `<small class="balanced-life-history-comment">${escapeHtml(event.comment)}</small>` : ''}</span></article>`;
    }).join('') : '<p class="balanced-life-summary">No completions or changes recorded for these periods yet.</p>';
}
function renderBalancedLifeActivity(item, kind, data) {
    const target = Number(item.target || 0), completed = Number(item.completed || 0), remaining = Number(item.remaining || 0);
    const required = Number(item.totalRequired ?? target), progress = required ? Math.min(100, Math.round(completed / required * 100)) : 0;
    const manualAdjustment = Number(item.manualAdjustment || 0);
    const activityEvents = (data.events || []).filter(event => event.kind === kind && event.period === item.period && event.activityId === item.activityId);
    const undoneEvents = new Set(activityEvents.filter(event => event.action === 'undo').map(event => event.undoesEventId));
    const undoableCompletions = activityEvents.filter(event => event.action === 'done' && !undoneEvents.has(event.eventId));
    const canEdit = data.currentPeriod && !item.archived;
    const selectedForSchedule = kind === 'month' && balancedLifeScheduleActivityId === item.activityId;
    const detailsId = `balanced-${kind}-${item.period}-${item.activityId}`.replace(/[^a-zA-Z0-9_-]/g, '-');
    return `<article class="balanced-life-card balanced-life-card-compact ${item.archived ? 'is-archived' : ''}">
        <button type="button" class="balanced-life-card-toggle" aria-expanded="false" aria-controls="${detailsId}">
            <span class="balanced-life-card-title">${escapeHtml(item.name)}</span>
            <span class="balanced-life-card-at-a-glance"><span>${completed}/${required} done</span><span class="balanced-life-count">${remaining}<small>left</small></span><span class="balanced-life-expand-icon" aria-hidden="true">⌄</span></span>
        </button>
        <div class="balanced-life-card-details" id="${detailsId}" hidden>
        <div class="balanced-life-breakdown"><span>${kind === 'month' ? 'Monthly' : 'Annual'} target: ${target}</span><span>Completed: ${completed}</span>${manualAdjustment ? `<span class="balanced-life-manual-adjustment">Manual adjustment: ${manualAdjustment > 0 ? '+' : ''}${manualAdjustment}</span>` : ''}</div>
        ${kind === 'month' && item.carryIn ? `<span class="balanced-life-carry">${item.carryIn} carried forward</span>` : ''}<progress max="100" value="${progress}" aria-label="${progress}% complete"></progress>
        <div class="balanced-life-card-actions"><button type="button" class="balanced-life-done" data-balanced-action="done" data-kind="${kind}" data-period="${item.period}" data-activity="${escapeHtml(item.activityId)}" ${remaining <= 0 || !canEdit ? 'disabled' : ''}>Done</button>
        ${undoableCompletions.map((completion, index) => `<button type="button" class="balanced-life-undo" data-balanced-action="undo" data-kind="${kind}" data-period="${item.period}" data-activity="${escapeHtml(item.activityId)}" data-event="${escapeHtml(completion.eventId)}">Undo${undoableCompletions.length > 1 ? ` ${index + 1}` : ''}</button>`).join('')}
        ${canEdit ? `<button type="button" class="balanced-life-undo" data-balanced-action="adjust" data-kind="${kind}" data-period="${item.period}" data-activity="${escapeHtml(item.activityId)}" data-delta="-1" ${remaining <= 0 ? 'disabled' : ''} aria-label="Reduce remaining count">−</button><button type="button" class="balanced-life-undo" data-balanced-action="adjust" data-kind="${kind}" data-period="${item.period}" data-activity="${escapeHtml(item.activityId)}" data-delta="1" aria-label="Increase remaining count">＋</button>` : ''}
        ${kind === 'month' && canEdit && !balancedLifeScheduleError ? `<button type="button" class="balanced-life-plan-button ${selectedForSchedule ? 'is-selected' : ''}" data-balanced-schedule-activity="${escapeHtml(item.activityId)}" aria-pressed="${selectedForSchedule}">${selectedForSchedule ? 'Selected · choose dates below' : 'Add to calendar'}</button>` : ''}
        </div>${item.archived ? '<small>Archived · historical record</small>' : ''}</div></article>`;
}
async function handleBalancedLifeClick(event) {
    refreshBalancedLifeLockTimer();
    const scheduleActivity = event.target.closest('[data-balanced-schedule-activity]');
    if (scheduleActivity) {
        selectBalancedLifeScheduleActivity(scheduleActivity.dataset.balancedScheduleActivity);
        return;
    }
    const scheduleDate = event.target.closest('[data-balanced-schedule-date]');
    if (scheduleDate) {
        await scheduleBalancedLifeActivity(scheduleDate.dataset.balancedScheduleDate);
        return;
    }
    const toggle = event.target.closest('.balanced-life-card-toggle');
    if (toggle) {
        const details = document.getElementById(toggle.getAttribute('aria-controls'));
        const expanded = toggle.getAttribute('aria-expanded') === 'true';
        toggle.setAttribute('aria-expanded', String(!expanded));
        if (details) details.hidden = expanded;
        return;
    }
    const button = event.target.closest('[data-balanced-action],[data-balanced-shift]'); if (!button || !balancedLifePin) return;
    if (button.dataset.balancedShift) {
        if (button.dataset.balancedShift === 'month') {
            if (hasBalancedLifeScheduleDraft()) {
                setBalancedLifeScheduleStatus('Save or discard your draft before changing months.', 'info');
                return;
            }
            const [year, month] = balancedLifeMonth.split('-').map(Number);
            const date = new Date(year, month - 1 + Number(button.dataset.offset), 1);
            balancedLifeMonth = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
            balancedLifeScheduleActivityId = null;
            await loadBalancedLifePeriod('month');
        }
        else { balancedLifeYear = String(Number(balancedLifeYear) + Number(button.dataset.offset)); await loadBalancedLifePeriod('year'); }
        return;
    }
    const d = button.dataset;
    if (balancedLifeSaving) return;
    if (d.balancedAction === 'undo' && !d.event) {
        const status = document.getElementById('balancedLifeSaveStatus');
        status.textContent = 'This completion ID is missing. Refresh this month, then try Undo again.';
        status.dataset.state = 'error';
        return;
    }
    const periodData = d.kind === 'month' ? balancedLifeMonthlyData : balancedLifeAnnualData;
    const activity = periodData?.activities?.find(item => item.activityId === d.activity && item.period === d.period);
    if (activity && ['done', 'undo', 'adjust'].includes(d.balancedAction)) {
        const delta = d.balancedAction === 'done' ? -1 : d.balancedAction === 'undo' ? 1 : Number(d.delta);
        const nextCompleted = Number(activity.completed || 0) + (d.balancedAction === 'done' ? 1 : d.balancedAction === 'undo' ? -1 : 0);
        const nextRemaining = Number(activity.remaining || 0) + delta;
        const prompt = `Review your change\n${activity.name}: completed ${activity.completed} → ${nextCompleted}; remaining ${activity.remaining} → ${nextRemaining}\nSave this change?`;
        if (!confirm(prompt)) return;
    }
    let comment = '';
    if (d.balancedAction === 'done') {
        const enteredComment = window.prompt('Add a comment for this completion (optional):', '');
        if (enteredComment === null) return;
        comment = enteredComment.trim();
        if (comment.length > 500) {
            alert('Comments must be 500 characters or fewer.');
            return;
        }
    }
    if (d.balancedAction === 'done') d.event ||= crypto.randomUUID();
    balancedLifeSaving = true;
    const status = document.getElementById('balancedLifeSaveStatus');
    status.textContent = 'Saving…'; status.dataset.state = 'saving';
    const actionButtons = [...document.querySelectorAll('[data-balanced-action]')];
    const disabledBeforeSave = actionButtons.map(actionButton => actionButton.disabled);
    actionButtons.forEach(actionButton => { actionButton.disabled = true; });
    let result;
    try { result = await balancedLifeAction(balancedLifePin, d.kind, d.period, d.activity, d.balancedAction, d.event || null, d.balancedAction === 'adjust' ? Number(d.delta) : null, comment); }
    catch (error) { result = { error: error.message }; }
    finally { balancedLifeSaving = false; }
    if (result?.error) {
        status.textContent = `${result.error} Try again.`; status.dataset.state = 'error';
        actionButtons.forEach((actionButton, index) => { actionButton.disabled = disabledBeforeSave[index]; });
        return;
    }
    const refreshed = await loadBalancedLifePeriod(d.kind);
    status.textContent = refreshed ? 'Saved' : 'Saved, but could not refresh the counts. Reopen this period to verify.';
    status.dataset.state = refreshed ? 'saved' : 'error';
}
async function openBalancedLifeManager() {
    refreshBalancedLifeLockTimer();
    const current = balancedLifeLocalPeriod();
    const [currentYear, currentMonth] = current.month.split('-').map(Number);
    const futureMonth = `${currentMonth === 12 ? currentYear + 1 : currentYear}-${String(currentMonth === 12 ? 1 : currentMonth + 1).padStart(2, '0')}`;
    const futureYear = String(Number(current.year) + 1);
    const [monthly, annual] = await Promise.all([getBalancedLifePeriod(balancedLifePin, 'month', futureMonth), getBalancedLifePeriod(balancedLifePin, 'year', futureYear)]);
    if (monthly?.error || annual?.error) { alert(monthly?.error || annual?.error); return; }
    balancedLifeManageDefinitions = { month: (monthly?.targetDefinitions || []).map(item => ({ ...item })), year: (annual?.targetDefinitions || []).map(item => ({ ...item })) };
    balancedLifeManageBaseline = { month: JSON.stringify(balancedLifeManageDefinitions.month), year: JSON.stringify(balancedLifeManageDefinitions.year) };
    balancedLifeManageKind = 'month'; renderBalancedLifeManager();
    const modal = document.getElementById('balancedLifeManageModal'); modal.classList.add('active'); modal.setAttribute('aria-hidden', 'false');
}
async function closeBalancedLifeManager() {
    if (balancedLifeHasUnsavedTargets()) {
        if (confirm('You have unsaved target changes. Click OK to discard them, or Cancel to keep editing.')) {
            for (const kind of ['month', 'year']) balancedLifeManageDefinitions[kind] = JSON.parse(balancedLifeManageBaseline[kind]);
        } else return;
    }
    const modal = document.getElementById('balancedLifeManageModal'); if (modal) { modal.classList.remove('active'); modal.setAttribute('aria-hidden', 'true'); }
}
function balancedLifeHasUnsavedTargets() { return ['month', 'year'].some(kind => JSON.stringify(balancedLifeManageDefinitions[kind]) !== balancedLifeManageBaseline[kind]); }
function updateBalancedLifeManageState() {
    const dirty = JSON.stringify(balancedLifeManageDefinitions[balancedLifeManageKind]) !== balancedLifeManageBaseline[balancedLifeManageKind];
    const note = document.getElementById('balancedLifeManageNote');
    if (note) note.textContent = dirty ? 'Unsaved changes · review these targets, then save.' : balancedLifeManageKind === 'month' ? 'Edits start next month. Current and historical records stay unchanged.' : 'Edits start next year. Current and historical records stay unchanged.';
    const button = document.getElementById('saveBalancedLifeManage'); if (button) button.textContent = dirty ? 'Save Changes' : 'Save future targets';
}
function renderBalancedLifeManager() {
    document.querySelectorAll('[data-manage-kind]').forEach(button => button.classList.toggle('active', button.dataset.manageKind === balancedLifeManageKind));
    document.getElementById('balancedLifeManageList').innerHTML = (balancedLifeManageDefinitions[balancedLifeManageKind] || []).map(item => `<div class="balanced-life-manage-row" data-manage-id="${escapeHtml(item.id)}"><input type="text" maxlength="120" aria-label="Activity name" value="${escapeHtml(item.name)}"><input type="number" min="0" max="100" step="1" aria-label="Target count" value="${Number(item.target)}"><label title="Archive this activity"><input type="checkbox" data-manage-archive ${item.archived ? 'checked' : ''}> Archive</label></div>`).join('');
    document.getElementById('balancedLifeManageNote').textContent = balancedLifeManageKind === 'month' ? 'Edits start next month. Current and historical records stay unchanged.' : 'Edits start next year. Current and historical records stay unchanged.';
    updateBalancedLifeManageState();
}
function addBalancedLifeManageRow() {
    const id = crypto.randomUUID(); balancedLifeManageDefinitions[balancedLifeManageKind].push({ id, name: '', target: 1, archived: false }); renderBalancedLifeManager();
    document.querySelector(`[data-manage-id="${CSS.escape(id)}"] input[type="text"]`)?.focus();
}
async function saveBalancedLifeManager(closeOnSuccess = true) {
    if (balancedLifeSaving) return false;
    refreshBalancedLifeLockTimer();
    const kind = balancedLifeManageKind;
    const items = [...document.querySelectorAll('#balancedLifeManageList [data-manage-id]')].map(row => ({ id: row.dataset.manageId, name: row.querySelector('[type="text"]').value.trim(), target: Number(row.querySelector('[type="number"]').value), archived: row.querySelector('[data-manage-archive]').checked }));
    if (items.some(item => !item.name || !Number.isInteger(item.target) || item.target < 0 || item.target > 100)) { alert('Add a name and whole-number target from 0 to 100 for every activity.'); return; }
    const newlyArchived = items.filter(item => item.archived && !balancedLifeManageDefinitions[kind].find(old => old.id === item.id)?.archived);
    if (newlyArchived.length && !confirm(`Archive ${newlyArchived.map(item => item.name).join(', ')}? Historical records remain available.`)) return;
    const period = kind === 'month' ? balancedLifeMonth : balancedLifeYear;
    const [year, month] = period.split('-').map(Number);
    const effective = kind === 'month' ? `${month === 12 ? year + 1 : year}-${String(month === 12 ? 1 : month + 1).padStart(2, '0')}` : String(Number(period) + 1);
    const originalItems = JSON.parse(balancedLifeManageBaseline[kind]);
    const originalById = new Map(originalItems.map(item => [item.id, item]));
    const changed = items.filter(item => {
        const original = originalById.get(item.id);
        return !original || item.name !== original.name || item.target !== original.target || item.archived !== original.archived;
    });
    if (changed.length && !confirm(`Review your changes for ${kind === 'month' ? 'monthly experiences' : 'annual travel'}?\n${changed.map(item => {
        const original = originalById.get(item.id);
        return `• ${item.name}: ${original ? `target ${original.target} → ${item.target}` : `new target ${item.target}`}${item.archived && !original?.archived ? ' · archived' : ''}`;
    }).join('\n')}`)) return false;
    balancedLifeSaving = true;
    const button = document.getElementById('saveBalancedLifeManage'); button.disabled = true; button.textContent = 'Saving…';
    let result;
    try { result = await updateBalancedLife(balancedLifePin, kind, effective, items); }
    finally { balancedLifeSaving = false; button.disabled = false; button.textContent = 'Save Changes'; }
    if (result?.error || !result?.saved) { document.getElementById('balancedLifeManageNote').textContent = `${result?.error || 'Save failed.'} Your edits are still here; try again.`; return false; }
    balancedLifeManageDefinitions[kind] = items.map(item => ({ ...item }));
    balancedLifeManageBaseline[kind] = JSON.stringify(balancedLifeManageDefinitions[kind]);
    if (closeOnSuccess) await closeBalancedLifeManager();
    await loadBalancedLifePeriod(kind); return true;
}
