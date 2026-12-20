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

window.addEventListener('DOMContentLoaded', () => {
    ['pointerdown', 'keydown', 'input'].forEach(type => document.addEventListener(type, () => { if (!document.getElementById('balancedLifePage').hidden) refreshBalancedLifeLockTimer(); }));
    document.getElementById('openBalancedLife').addEventListener('click', openBalancedLifePin);
    document.getElementById('closeBalancedLifePin').addEventListener('click', closeBalancedLifePin);
    document.getElementById('balancedLifePinModal').addEventListener('click', e => { if (e.target.id === 'balancedLifePinModal') closeBalancedLifePin(); });
    document.getElementById('balancedLifePinForm').addEventListener('submit', unlockBalancedLifePage);
    document.getElementById('lockBalancedLife').addEventListener('click', () => { void lockBalancedLife(); });
    document.getElementById('balancedLifePage').addEventListener('click', handleBalancedLifeClick);
    document.getElementById('balancedLifePage').addEventListener('input', refreshBalancedLifeLockTimer);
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
        if (!balancedLifeHasUnsavedTargets()) return;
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
    balancedLifeMonthlyData = null; balancedLifeAnnualData = null; closeBalancedLifeManager();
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
    if (kind === 'month') balancedLifeMonthlyData = result; else balancedLifeAnnualData = result;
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
    renderBalancedLifeHistory();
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
        ${canEdit ? `<button type="button" class="balanced-life-undo" data-balanced-action="adjust" data-kind="${kind}" data-period="${item.period}" data-activity="${escapeHtml(item.activityId)}" data-delta="-1" ${remaining <= 0 ? 'disabled' : ''} aria-label="Reduce remaining count">−</button><button type="button" class="balanced-life-undo" data-balanced-action="adjust" data-kind="${kind}" data-period="${item.period}" data-activity="${escapeHtml(item.activityId)}" data-delta="1" aria-label="Increase remaining count">＋</button>` : ''}</div>${item.archived ? '<small>Archived · historical record</small>' : ''}</div></article>`;
}
async function handleBalancedLifeClick(event) {
    refreshBalancedLifeLockTimer();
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
        if (button.dataset.balancedShift === 'month') { const [year, month] = balancedLifeMonth.split('-').map(Number); const date = new Date(year, month - 1 + Number(button.dataset.offset), 1); balancedLifeMonth = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`; await loadBalancedLifePeriod('month'); }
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
