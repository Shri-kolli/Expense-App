// Global state
let categories = [];
let currentMonth = getLocalDateString(new Date()).slice(0, 7);
let summaryCarryover = {};
let selectedTodoDate = getLocalDateString(new Date());
let selectedCalendarDate = getLocalDateString(new Date());
let calendarTransactions = [];
let todoCalendarMonth = selectedTodoDate.slice(0, 7);
let todosForCalendar = [];
let selectedDateTodos = [];
let repeatTodosForToday = [];
let repeatTodoDate = getLocalDateString(new Date());
let repeatTodoCalendarMonth = repeatTodoDate.slice(0, 7);
let pendingHalfDoneTodo = null;
let businessTransactions = {};
let businessGoalsByMonth = {};
let businessGoalsStartMonth = currentMonth;
let businessGoalsOpenMonth = currentMonth;
let businessGoalsFocusBusinessId = null;
let businessGoalsDirtyMonths = new Set();
let businessGoalsExpandedBusinesses = new Set();
let businessGoalsSelectedWeek = getBusinessGoalWeekStart(getLocalDateString(new Date()));
let businessTransactionContext = null;
let editingTransactionBusinessId = null;
let jewelryInventory = { locations: [], items: [] };
let jewelryDraft = null;
let jewelryEditPin = null;

// Initialize app
document.addEventListener('DOMContentLoaded', async () => {
    if (!await initializeAuthentication()) return;

    // Set current month display
    document.getElementById('currentMonth').textContent = formatHeaderMonth(currentMonth);

    // Set default date to today
    document.getElementById('date').valueAsDate = new Date();

    // Setup tab navigation
    setupTabs();

    // Setup form handlers
    setupForms();

    // Load initial data
    await loadCategories();
    await loadDashboard();

    // Check if first time setup needed
    if (categories.length === 0) {
        if (confirm('No categories found. Would you like to initialize default categories?')) {
            await initializeDefaultData();
            await loadCategories();
            await loadDashboard();
        }
    }
});

// Tab Navigation
function setupTabs() {
    const tabBtns = document.querySelectorAll('.tab-btn');
    const tabContents = document.querySelectorAll('.tab-content');

    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const tabName = btn.dataset.tab;
            if (tabName !== 'jewelry' && jewelryDraft) {
                const draft = readJewelryDraftFromEditor();
                const changed = JSON.stringify(draft) !== JSON.stringify(jewelryInventory);
                if (changed && !window.confirm('Discard your unsaved jewellery changes and leave edit mode?')) {
                    return;
                }
                jewelryDraft = null;
                jewelryEditPin = null;
                document.getElementById('jewelryEditorControls').hidden = true;
                document.getElementById('jewelryEditButton').hidden = false;
                renderJewelryTable();
            }
            if (tabName !== 'add-transaction' && businessTransactionContext) {
                clearBusinessTransactionContext();
            }

            // Remove active class from all
            tabBtns.forEach(b => b.classList.remove('active'));
            tabContents.forEach(c => c.classList.remove('active'));

            // Add active class to clicked
            btn.classList.add('active');
            document.getElementById(tabName).classList.add('active');

            // Load data for specific tabs
            if (tabName === 'dashboard') {
                loadDashboard();
            } else if (tabName === 'transactions') {
                loadTransactions();
            } else if (tabName === 'categories') {
                loadCategoriesPage();
            } else if (tabName === 'todos') {
                document.getElementById('repeatTodosPage').hidden = true;
                document.getElementById('todoOverviewPage').hidden = false;
                loadTodoPage();
            } else if (tabName === 'jewelry') {
                loadJewelryPage();
            }
        });
    });
}

// Form Setup
function setupForms() {
    // Transaction form
    document.getElementById('transactionForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        await handleAddTransaction();
    });

    // Category form
    document.getElementById('categoryForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        await handleSaveCategory();
    });

    // Edit transaction form
    document.getElementById('editTransactionForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        await handleUpdateTransaction();
    });

    // Type radio change - update categories
    document.querySelectorAll('input[name="type"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
            if (businessTransactionContext) {
                businessTransactionContext.type = e.target.value;
                const business = categories.find(
                    category => category.categoryId === businessTransactionContext.businessId
                );
                document.getElementById('businessTransactionLabel').textContent =
                    `${business?.name || 'Business'} · Add ${e.target.value}`;
            }
            populateCategoryDropdown(e.target.value, businessTransactionContext?.businessId || null);
            updateTransactionSubcategories();
        });
    });

    document.getElementById('transactionLedger').addEventListener('change', handleTransactionLedgerChange);
    document.getElementById('category').addEventListener('change', updateTransactionSubcategories);
    document.getElementById('categoryType').addEventListener('change', updateCategoryFormFields);
    document.getElementById('parentCategory').addEventListener('change', updateCategoryFormFields);
    document.getElementById('categoryBusiness').addEventListener('change', updateCategoryFormFields);
    document.getElementById('businessCategories').addEventListener('click', handleBusinessCategoryClick);
    document.getElementById('businessDashboard').addEventListener('click', handleBusinessCategoryClick);
    document.getElementById('expenseCategories').addEventListener('click', handleDriverTaskShortcut);
    document.getElementById('openBusinessGoals').addEventListener('click', () => openBusinessGoalsSheet());
    document.getElementById('closeBusinessGoals').addEventListener('click', closeBusinessGoalsSheet);
    document.getElementById('closeBusinessGoalCreate').addEventListener('click', closeBusinessGoalCreateSheet);
    document.getElementById('cancelBusinessGoalCreate').addEventListener('click', closeBusinessGoalCreateSheet);
    document.getElementById('businessGoalCreateModal').addEventListener('click', event => {
        if (event.target.id === 'businessGoalCreateModal') closeBusinessGoalCreateSheet();
    });
    document.getElementById('businessGoalCreateForm').addEventListener('submit', handleBusinessGoalCreateSubmit);
    document.getElementById('addBusinessGoalWeek').addEventListener('click', () => addBusinessGoalCreateWeek());
    document.getElementById('businessGoalsPreviousMonth').addEventListener('click', () => shiftBusinessGoalsTimeline(-1));
    document.getElementById('businessGoalsNextMonth').addEventListener('click', () => shiftBusinessGoalsTimeline(1));
    document.getElementById('businessGoalsSheet').addEventListener('click', handleBusinessGoalsClick);
    document.getElementById('businessGoalsSheet').addEventListener('change', handleBusinessGoalsChange);
    document.getElementById('businessGoalsSheet').addEventListener('submit', handleBusinessGoalWeekSubmit);
    document.getElementById('leaveBusinessTransaction').addEventListener('click', clearBusinessTransactionContext);
    document.getElementById('previousMonth').addEventListener('click', () => changeDashboardMonth(-1));
    document.getElementById('nextMonth').addEventListener('click', () => changeDashboardMonth(1));
    document.getElementById('dailySpendingCalendar').addEventListener('click', handleDailySpendingDayClick);
    document.getElementById('todoDate').value = selectedTodoDate;
    document.getElementById('repeatTodoDate').value = repeatTodoDate;
    document.getElementById('todoOwner').addEventListener('change', updateTodoAddLimit);
    document.getElementById('todoOwner').addEventListener('change', updateTodoAddPrompt);
    document.getElementById('todoDate').addEventListener('change', async (event) => {
        if (!event.target.value) return;
        selectedTodoDate = event.target.value;
        todoCalendarMonth = selectedTodoDate.slice(0, 7);
        await loadTodoPage();
    });
    document.getElementById('todoPreviousMonth').addEventListener('click', () => changeTodoCalendarMonth(-1));
    document.getElementById('todoNextMonth').addEventListener('click', () => changeTodoCalendarMonth(1));
    document.getElementById('todoForm').addEventListener('submit', handleAddTodo);
    document.getElementById('todoTasksList').addEventListener('click', handleTodoAction);
    document.getElementById('todoTasksList').addEventListener('submit', handleTodoSubtaskSubmit);
    document.getElementById('jewelryEditButton').addEventListener('click', openJewelryPinModal);
    document.getElementById('jewelryPinForm').addEventListener('submit', handleJewelryUnlock);
    document.getElementById('closeJewelryPinModal').addEventListener('click', closeJewelryPinModal);
    document.getElementById('cancelJewelryPin').addEventListener('click', closeJewelryPinModal);
    document.getElementById('jewelryAddGold').addEventListener('click', () => addJewelryDraftItem('gold'));
    document.getElementById('jewelryAddSilver').addEventListener('click', () => addJewelryDraftItem('silver'));
    document.getElementById('jewelryAddDiamond').addEventListener('click', () => addJewelryDraftItem('diamond'));
    document.getElementById('jewelryAddLocation').addEventListener('click', addJewelryDraftLocation);
    document.getElementById('jewelrySaveButton').addEventListener('click', saveJewelryDraft);
    document.getElementById('jewelryCancelButton').addEventListener('click', cancelJewelryEdit);
    document.getElementById('jewelrySections').addEventListener('click', handleJewelryTableClick);
    document.getElementById('jewelrySections').addEventListener('change', handleJewelryCategoryChange);
    document.getElementById('jewelryLocationsEditor').addEventListener('click', handleJewelryTableClick);
    document.getElementById('repeatTodosBack').addEventListener('click', closeRepeatTodosPage);
    document.getElementById('repeatTodosPage').addEventListener('click', handleRepeatTodoPageClick);
    document.getElementById('repeatTodoDate').addEventListener('change', async (event) => {
        if (!event.target.value) return;
        repeatTodoDate = event.target.value;
        repeatTodoCalendarMonth = repeatTodoDate.slice(0, 7);
        await loadRepeatTodosPage();
    });
    document.getElementById('repeatTodoPreviousMonth').addEventListener('click', () => changeRepeatTodoCalendarMonth(-1));
    document.getElementById('repeatTodoNextMonth').addEventListener('click', () => changeRepeatTodoCalendarMonth(1));
    document.getElementById('repeatTodoCalendar').addEventListener('click', handleRepeatTodoCalendarClick);
    document.getElementById('repeatTodoForm').addEventListener('submit', handleRepeatTodoSubmit);
    document.getElementById('closeRepeatTodoModal').addEventListener('click', closeRepeatTodoModal);
    document.getElementById('cancelRepeatTodo').addEventListener('click', closeRepeatTodoModal);
    document.getElementById('todoCalendar').addEventListener('click', handleTodoCalendarClick);
    document.getElementById('halfDoneForm').addEventListener('submit', handleSaveHalfDone);
    document.getElementById('closeHalfDoneModal').addEventListener('click', closeHalfDoneModal);
    document.getElementById('cancelHalfDone').addEventListener('click', closeHalfDoneModal);

    // Initial category population
    populateCategoryDropdown('expense');
    updateTransactionSubcategories();
    updateCategoryFormFields();
}

// ================ DASHBOARD ================

async function loadDashboard() {
    document.getElementById('calendarMonthLabel').textContent = formatMonthDisplay(currentMonth);
    const summaryData = await getMonthlySummary(currentMonth);

    if (!summaryData || !summaryData.summary) {
        console.error('Failed to load summary');
        return;
    }

    const summary = summaryData.summary;
    summaryCarryover = summary.categoryCarryoverFromPrevious || {};

    // Update summary cards
    document.getElementById('totalIncome').textContent = formatCurrency(summary.totalIncome);
    document.getElementById('totalExpense').textContent = formatCurrency(summary.totalExpense);
    document.getElementById('currentBalance').textContent = formatCurrency(summary.currentBalance);
    document.getElementById('carryover').textContent = formatCurrency(summary.carryoverFromPrevious);

    // Update category spending bars
    displayCategorySpending(summary.categorySpending);
    await loadBusinessTransactions();
    renderBusinessDashboard();

    // Load the month's daily spending and transaction history.
    const transactionsData = await getTransactions(currentMonth, null, true);
    if (transactionsData && transactionsData.transactions) {
        renderDailySpendingCalendar(transactionsData.transactions, currentMonth);
        displayRecentTransactions(transactionsData.transactions.filter(transaction => !transaction.businessId));
    } else {
        renderDailySpendingCalendar([], currentMonth);
        displayRecentTransactions([]);
    }
}

// ================ JEWELLERY INVENTORY ================

async function loadJewelryPage() {
    const inventory = await getJewelryInventory();
    if (!inventory || !Array.isArray(inventory.items) || !Array.isArray(inventory.locations)) return;
    jewelryInventory = {
        ...inventory,
        items: inventory.items.map(item => ({
            ...item,
            category: ['gold', 'silver', 'diamond'].includes(item.category) ? item.category : '',
            amount: item.amount ?? ''
        }))
    };
    if (!jewelryDraft) renderJewelryTable();
}

function openJewelryPinModal() {
    document.getElementById('jewelryPin').value = '';
    document.getElementById('jewelryPinModal').classList.add('active');
    document.getElementById('jewelryPin').focus();
}

function closeJewelryPinModal() {
    document.getElementById('jewelryPinModal').classList.remove('active');
    document.getElementById('jewelryPin').value = '';
}

async function handleJewelryUnlock(event) {
    event.preventDefault();
    const pin = document.getElementById('jewelryPin').value;
    const result = await unlockJewelry(pin);
    if (!result?.unlocked) return;
    jewelryEditPin = pin;
    jewelryDraft = JSON.parse(JSON.stringify(jewelryInventory));
    closeJewelryPinModal();
    document.getElementById('jewelryEditorControls').hidden = false;
    document.getElementById('jewelryEditButton').hidden = true;
    document.getElementById('jewelryMessage').hidden = true;
    renderJewelryTable();
}

function renderJewelryTable() {
    const editing = Boolean(jewelryDraft);
    const inventory = editing ? jewelryDraft : jewelryInventory;
    const categories = [
        { id: 'gold', label: 'Gold' },
        { id: 'silver', label: 'Silver' },
        { id: 'diamond', label: 'Diamond' }
    ];
    const sections = categories.map(category => ({
        ...category,
        items: inventory.items.filter(item => item.category === category.id)
    }));
    const unassignedItems = inventory.items.filter(item => !['gold', 'silver', 'diamond'].includes(item.category));
    if (unassignedItems.length) {
        sections.push({ id: 'unassigned', label: 'Needs category', items: unassignedItems });
    }
    const locationsEditor = document.getElementById('jewelryLocationsEditor');
    locationsEditor.hidden = !editing;
    locationsEditor.innerHTML = editing
        ? `<h3>Places</h3>
           ${inventory.locations.length
                ? `<div class="jewelry-location-list">
                       ${inventory.locations.map(location => `
                           <div class="jewelry-location-editor-row">
                               <input type="text" maxlength="100" required aria-label="Place name"
                                      value="${escapeHtml(location.name)}"
                                      data-jewelry-location-name="${escapeHtml(location.id)}">
                               <button type="button" class="jewelry-remove-button"
                                       data-jewelry-action="remove-location"
                                       data-location-id="${escapeHtml(location.id)}">Remove place</button>
                           </div>
                       `).join('')}
                   </div>`
                : '<p class="todo-muted">Add a place before assigning jewellery.</p>'}`
        : '';
    document.getElementById('jewelrySections').innerHTML = sections.map(section =>
        renderJewelryCategorySection(section, inventory.locations, editing)
    ).join('');
}

function renderJewelryCategorySection(section, locations, editing) {
    const amountLabels = { gold: 'Weight (tola)', silver: 'Weight (grams)', diamond: 'Value (₹)', unassigned: 'Weight / value' };
    const amountUnits = { gold: 'tola', silver: 'g', diamond: '₹' };
    const sectionAmount = section.items.reduce((total, item) => total + (Number.parseFloat(item.amount) || 0), 0);
    const amountDisplay = section.id === 'diamond'
        ? `₹${sectionAmount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
        : `${sectionAmount.toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${amountUnits[section.id] || ''}`.trim();
    const amountLabel = amountLabels[section.id] || 'Amount';
    const itemRows = section.items.length
        ? section.items.map(item => `
            <tr>
                <td data-label="Jewellery">
                    ${editing
                        ? `<div class="jewelry-item-editor">
                               <input type="text" maxlength="160" required aria-label="Jewellery name"
                                      value="${escapeHtml(item.name)}"
                                      data-jewelry-item-name="${escapeHtml(item.id)}">
                               <select aria-label="Jewellery type"
                                       data-jewelry-item-category="${escapeHtml(item.id)}">
                                   <option value="" disabled ${item.category ? '' : 'selected'}>Choose category</option>
                                   <option value="gold" ${item.category === 'gold' ? 'selected' : ''}>Gold</option>
                                   <option value="silver" ${item.category === 'silver' ? 'selected' : ''}>Silver</option>
                                   <option value="diamond" ${item.category === 'diamond' ? 'selected' : ''}>Diamond</option>
                               </select>
                           </div>`
                        : `<strong>${escapeHtml(item.name)}</strong>`}
                </td>
                ${locations.map(location => `
                    <td data-label="${escapeHtml(location.name)}">
                        ${editing
                            ? `<label class="jewelry-location-choice">
                                   <input type="radio" name="jewelry-location-${escapeHtml(item.id)}"
                                          aria-label="${escapeHtml(item.name)} stored at ${escapeHtml(location.name)}"
                                          value="${escapeHtml(location.id)}"
                                          ${item.locationId === location.id ? 'checked' : ''}>
                               </label>`
                            : item.locationId === location.id
                                ? '<span class="jewelry-check" aria-label="Stored here">✓</span>'
                                : '<span aria-hidden="true">—</span>'}
                    </td>
                `).join('')}
                ${editing
                    ? `<td data-label="Actions"><button type="button" class="jewelry-remove-button"
                                   data-jewelry-action="remove-item"
                                   data-item-id="${escapeHtml(item.id)}">Remove</button></td>`
                    : ''}
                <td class="jewelry-amount-cell" data-label="${amountLabel}">
                    ${editing
                        ? `<input type="number" min="0" step="any" inputmode="decimal"
                                 aria-label="${amountLabel} for ${escapeHtml(item.name)}"
                                 value="${escapeHtml(item.amount ?? '')}"
                                 data-jewelry-item-amount="${escapeHtml(item.id)}">`
                        : item.amount !== '' && item.amount !== null && item.amount !== undefined
                            ? `<strong>${section.id === 'diamond' ? '₹' : ''}${Number(item.amount).toLocaleString('en-IN', { maximumFractionDigits: 3 })}${section.id === 'gold' ? ' tola' : section.id === 'silver' ? ' g' : ''}</strong>`
                            : '<span class="todo-muted">—</span>'}
                </td>
            </tr>
        `).join('')
        : `<tr><td colspan="${Math.max(locations.length + (editing ? 3 : 2), 2)}" class="todo-muted">
               ${editing ? 'No items in this section yet.' : 'No jewellery items in this section yet.'}
           </td></tr>`;

    return `
        <details class="jewelry-section" open>
            <summary><span>${section.label}</span><span class="jewelry-section-count">${section.items.length}</span></summary>
            <div class="jewelry-section-content">
                <div class="jewelry-section-inner">
                    <div class="jewelry-net-total"><span>${section.id === 'diamond' ? 'Total value' : 'Net weight'}</span><strong>${sectionAmount ? amountDisplay : '—'}</strong></div>
                <table class="jewelry-table">
                    <thead>
                        <tr>
                            <th scope="col">Jewellery</th>
                            ${locations.map(location => `
                                <th scope="col">${escapeHtml(location.name)}</th>
                            `).join('')}
                            ${editing ? '<th scope="col">Actions</th>' : ''}
                            <th scope="col">${amountLabel}</th>
                        </tr>
                    </thead>
                    <tbody>${itemRows}</tbody>
                </table>
                </div>
            </div>
        </details>
    `;
}

function readJewelryDraftFromEditor() {
    if (!jewelryDraft) return jewelryInventory;
    const sections = document.getElementById('jewelrySections');
    const locationsEditor = document.getElementById('jewelryLocationsEditor');
    const locations = jewelryDraft.locations.map(location => {
        const input = Array.from(locationsEditor.querySelectorAll('[data-jewelry-location-name]'))
            .find(element => element.dataset.jewelryLocationName === location.id);
        return { ...location, name: input?.value.trim() ?? location.name };
    });
    const items = jewelryDraft.items.map(item => {
        const nameInput = Array.from(sections.querySelectorAll('[data-jewelry-item-name]'))
            .find(element => element.dataset.jewelryItemName === item.id);
        const categoryInput = Array.from(sections.querySelectorAll('[data-jewelry-item-category]'))
            .find(element => element.dataset.jewelryItemCategory === item.id);
        const amountInput = Array.from(sections.querySelectorAll('[data-jewelry-item-amount]'))
            .find(element => element.dataset.jewelryItemAmount === item.id);
        const selectedLocation = Array.from(sections.querySelectorAll('input[type="radio"]:checked'))
            .find(element => element.name === `jewelry-location-${item.id}`);
        return {
            ...item,
            name: nameInput?.value.trim() ?? item.name,
            category: categoryInput?.value ?? item.category ?? '',
            locationId: selectedLocation?.value ?? '',
            amount: amountInput?.value ?? item.amount ?? ''
        };
    });
    return { locations, items };
}

function addJewelryDraftItem(category) {
    jewelryDraft = readJewelryDraftFromEditor();
    const item = {
        id: crypto.randomUUID(),
        name: '',
        locationId: '',
        category,
        amount: ''
    };
    jewelryDraft.items.push(item);
    renderJewelryTable();
    Array.from(document.querySelectorAll('#jewelrySections [data-jewelry-item-name]'))
        .find(input => input.dataset.jewelryItemName === item.id)?.focus();
}

function addJewelryDraftLocation() {
    jewelryDraft = readJewelryDraftFromEditor();
    jewelryDraft.locations.push({
        id: crypto.randomUUID(),
        name: ''
    });
    renderJewelryTable();
}

function handleJewelryTableClick(event) {
    const locationButton = event.target.closest('[data-jewelry-action="remove-location"]');
    const itemButton = event.target.closest('[data-jewelry-action="remove-item"]');
    if ((!locationButton && !itemButton) || !jewelryDraft) return;
    jewelryDraft = readJewelryDraftFromEditor();
    if (locationButton) {
        const locationId = locationButton.dataset.locationId;
        jewelryDraft.locations = jewelryDraft.locations.filter(location => location.id !== locationId);
        jewelryDraft.items.forEach(item => {
            if (item.locationId === locationId) item.locationId = '';
        });
    } else {
        jewelryDraft.items = jewelryDraft.items.filter(item => item.id !== itemButton.dataset.itemId);
    }
    renderJewelryTable();
}

function handleJewelryCategoryChange(event) {
    if (!event.target.matches('[data-jewelry-item-category]') || !jewelryDraft) return;
    jewelryDraft = readJewelryDraftFromEditor();
    renderJewelryTable();
}

function describeJewelryChanges(before, after) {
    const changes = [];
    const oldLocations = new Map(before.locations.map(location => [location.id, location]));
    const newLocations = new Map(after.locations.map(location => [location.id, location]));
    for (const location of after.locations) {
        const old = oldLocations.get(location.id);
        if (!old) changes.push(`Added place: ${location.name}`);
        else if (old.name !== location.name) {
            changes.push(`Renamed place: ${old.name} → ${location.name}`);
        }
    }
    for (const location of before.locations) {
        if (!newLocations.has(location.id)) changes.push(`Removed place: ${location.name}`);
    }

    const oldItems = new Map(before.items.map(item => [item.id, item]));
    const newItems = new Map(after.items.map(item => [item.id, item]));
    const locationName = (locations, locationId) =>
        locations.find(location => location.id === locationId)?.name || 'No place selected';
    for (const item of after.items) {
        const old = oldItems.get(item.id);
        if (!old) {
            changes.push(
                `Added ${getJewelryCategoryLabel(item.category)} jewellery: ${item.name} — ${locationName(after.locations, item.locationId)}`
            );
        } else {
            if (old.name !== item.name) changes.push(`Renamed jewellery: ${old.name} → ${item.name}`);
            if (old.category !== item.category) {
                changes.push(
                    `Moved ${item.name}: ${getJewelryCategoryLabel(old.category)} → ${getJewelryCategoryLabel(item.category)}`
                );
            }
            if (old.locationId !== item.locationId) {
                changes.push(
                    `Moved ${item.name}: ${locationName(before.locations, old.locationId)} → ${locationName(after.locations, item.locationId)}`
                );
            }
            if ((old.amount ?? '') !== (item.amount ?? '')) {
                changes.push(`Updated ${getJewelryCategoryLabel(item.category).toLowerCase()} ${item.category === 'diamond' ? 'value' : 'weight'} for ${item.name}: ${old.amount || '—'} → ${item.amount || '—'}`);
            }
        }
    }
    for (const item of before.items) {
        if (!newItems.has(item.id)) changes.push(`Removed jewellery: ${item.name}`);
    }
    return changes;
}

function getJewelryCategoryLabel(category) {
    if (category === 'gold') return 'Gold';
    if (category === 'silver') return 'Silver';
    if (category === 'diamond') return 'Diamond';
    return 'Needs category';
}

async function saveJewelryDraft() {
    const inventory = readJewelryDraftFromEditor();
    if (inventory.locations.some(location => !location.name) ||
        inventory.items.some(item => !item.name || !item.locationId ||
            !['gold', 'silver', 'diamond'].includes(item.category))) {
        alert('Enter a name and category for every jewellery item and place, and select one place for each item.');
        return;
    }
    const uniqueLocationNames = inventory.locations.map(location => location.name.toLocaleLowerCase());
    const uniqueItemNames = inventory.items.map(item => item.name.toLocaleLowerCase());
    if (new Set(uniqueLocationNames).size !== uniqueLocationNames.length ||
        new Set(uniqueItemNames).size !== uniqueItemNames.length) {
        alert('Jewellery item names and place names must each be unique.');
        return;
    }

    const changes = describeJewelryChanges(jewelryInventory, inventory);
    if (!changes.length) {
        alert('There are no changes to save.');
        return;
    }
    if (!window.confirm(`Review these jewellery changes before saving:\n\n${changes.map(change => `• ${change}`).join('\n')}\n\nSave these changes?`)) {
        return;
    }

    const result = await saveJewelryInventory(inventory, jewelryEditPin);
    if (!result || !Array.isArray(result.items)) return;
    jewelryInventory = result;
    jewelryDraft = null;
    jewelryEditPin = null;
    document.getElementById('jewelryEditorControls').hidden = true;
    document.getElementById('jewelryEditButton').hidden = false;
    document.getElementById('jewelryMessage').textContent = 'Jewellery inventory updated.';
    document.getElementById('jewelryMessage').hidden = false;
    renderJewelryTable();
}

function cancelJewelryEdit() {
    const draft = readJewelryDraftFromEditor();
    const changed = JSON.stringify(draft) !== JSON.stringify(jewelryInventory);
    if (changed && !window.confirm('Discard your unsaved jewellery changes?')) return;
    jewelryDraft = null;
    jewelryEditPin = null;
    document.getElementById('jewelryEditorControls').hidden = true;
    document.getElementById('jewelryEditButton').hidden = false;
    renderJewelryTable();
}

// ================ HOUSEHOLD TODOS ================

async function loadTodoPage() {
    const dateInput = document.getElementById('todoDate');
    dateInput.value = selectedTodoDate;
    document.getElementById('todoDayTitle').textContent = formatTodoDate(selectedTodoDate);
    document.getElementById('todoCalendarMonthLabel').textContent =
        formatMonthDisplay(todoCalendarMonth);

    const previousMonth = getPreviousTodoMonth(getLocalDateString(new Date()).slice(0, 7));
    const [monthData, rewardData, previousRewardData, repeatData, overrideData] = await Promise.all([
        getTodosForMonth(todoCalendarMonth),
        getTodoReward(todoCalendarMonth),
        getTodoReward(previousMonth),
        getRepeatTodos(selectedTodoDate),
        getTodoOverrides()
    ]);

    if (!monthData || !Array.isArray(monthData.todos)) return;
    todosForCalendar = monthData.todos;
    selectedDateTodos = todosForCalendar.filter(todo => isTodoScheduledOnDate(todo, selectedTodoDate));
    repeatTodosForToday = repeatData?.repeatTodos || [];
    renderTodoTasks();
    renderTodoCalendar();
    updateTodoAddLimit();
    if (overrideData) renderTodoOverrides(overrideData.overrides || []);
    if (rewardData) renderTodoReward(rewardData, previousRewardData);
}

function getPreviousTodoMonth(month) {
    const [year, monthNumber] = month.split('-').map(Number);
    const previous = new Date(year, monthNumber - 2, 1);
    return `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, '0')}`;
}

function renderTodoReward(reward, previousReward = null) {
    document.getElementById('todoRewardMonth').textContent =
        `${formatShortMonth(reward.month)} rewards`;
    document.getElementById('todoRewardBreakdown').innerHTML = `
        <span class="todo-reward-person todo-reward-wifey"><span>Wifey</span><strong>${formatCurrency(reward.rewards.wifey)}</strong></span>
        <span class="todo-reward-person todo-reward-hubby"><span>Hubby</span><strong>${formatCurrency(reward.rewards.hubby)}</strong></span>
    `;
    if (previousReward) {
        document.getElementById('todoPreviousRewardMonth').textContent =
            `${formatShortMonth(previousReward.month)} final`;
        document.getElementById('todoPreviousRewardBreakdown').innerHTML = `
            <span class="todo-reward-person todo-reward-wifey"><span>Wifey</span><strong>${formatCurrency(previousReward.rewards.wifey)}</strong></span>
            <span class="todo-reward-person todo-reward-hubby"><span>Hubby</span><strong>${formatCurrency(previousReward.rewards.hubby)}</strong></span>
        `;
    }
}

function renderTodoTasks() {
    const container = document.getElementById('todoTasksList');
    const owners = [
        { id: 'wifey', label: 'Wifey', heart: '♡' },
        { id: 'hubby', label: 'Hubby', heart: '♥' },
        { id: 'driver', label: 'Driver', heart: '' }
    ];
    document.getElementById('todoMessage').hidden = true;

    container.innerHTML = owners.map(owner => {
        const ownerTodos = selectedDateTodos.filter(todo => todo.owner === owner.id);
        const completed = ownerTodos.filter(todo => isTodoDoneOnDate(todo, selectedTodoDate)).length;
        const cards = ownerTodos.length
            ? ownerTodos.map(createTodoCard).join('')
            : `<p class="todo-empty">Nothing planned yet. Keep it light or add one small win.</p>`;
        return `
            <section class="todo-owner-group todo-owner-${owner.id}" aria-labelledby="todo-${owner.id}-title">
                <div class="todo-owner-heading">
                    <h3 id="todo-${owner.id}-title">${owner.label} <span aria-hidden="true">${owner.heart}</span></h3>
                    ${owner.id !== 'driver' ? `<button type="button" class="todo-repeat-link" data-open-repeat="${owner.id}">Repeat-Todo</button>` : ''}
                    <span>${completed}/${ownerTodos.length} done · ${ownerTodos.length}/6 tasks</span>
                </div>
                <div class="todo-owner-list">${cards}</div>
            </section>
        `;
    }).join('');
}

function createTodoCard(todo) {
    const duration = getTodoDuration(todo);
    const multiDay = duration > 1;
    const dayDone = Boolean(todo.dailyStatuses?.[selectedTodoDate]);
    const fullyCompleted = multiDay && todo.status === 'completed';
    const status = multiDay
        ? (dayDone || fullyCompleted ? 'completed' : 'open')
        : (['open', 'half_done', 'completed'].includes(todo.status) ? todo.status : 'open');
    const subtasks = Array.isArray(todo.subtasks) ? todo.subtasks : [];
    const statusLabel = multiDay
        ? (fullyCompleted ? 'Task complete' : dayDone ? 'Done for today' : `Day ${getTodoDayNumber(todo, selectedTodoDate)} of ${duration}`)
        : status === 'completed' ? 'Done' : status === 'half_done' ? 'Half done' : 'To do';
    const statusActions = multiDay
        ? (fullyCompleted
            ? (selectedTodoDate === todo.completedOn
                ? '<button type="button" class="todo-action-button" data-action="reopen-task">Undo completion</button>'
                : '')
            : `<button type="button" class="todo-action-button todo-done-button" data-action="toggle-day-done">
                   ${dayDone ? 'Undo done' : '✓ Done'}
               </button>
               <button type="button" class="todo-action-button todo-done-button" data-action="complete-task">✓ Completely finished</button>
               ${selectedTodoDate === getTodoEndDate(todo)
                    ? (duration < 30
                        ? '<button type="button" class="todo-action-button" data-action="extend-day">＋ Extend one day</button>'
                        : '<span class="todo-muted">Beyond 30 days not allowed</span>')
                    : ''}`)
        : `${status === 'completed'
            ? '<button type="button" class="todo-action-button" data-action="reopen">Undo done</button>'
            : `<button type="button" class="todo-action-button todo-done-button" data-action="complete">✓ Done</button>
               ${status === 'open'
                    ? '<button type="button" class="todo-action-button todo-half-button" data-action="half-done">Half done</button>'
                    : ''}`}`;
    return `
        <article class="todo-card todo-status-${status}" data-todo-id="${escapeHtml(todo.todoId)}">
            <div class="todo-card-main">
                <button type="button" class="todo-task-summary" data-action="expand"
                        aria-expanded="false">
                    <span class="todo-status-dot" aria-hidden="true"></span>
                    <span class="todo-task-title">${escapeHtml(todo.title)}</span>
                    <span class="todo-status-label">${statusLabel}</span>
                </button>
                <div class="todo-details" hidden>
                    ${multiDay ? `<p class="todo-muted">Scheduled ${formatTodoDate(todo.date)} – ${formatTodoDate(getTodoEndDate(todo))}</p>` : ''}
                    <div class="todo-card-actions">
                        ${statusActions}
                        <button type="button" class="todo-action-button todo-delete-button" data-action="delete">Remove</button>
                    </div>
                    <p class="todo-checkpoint-heading">Checkpoints <span>${subtasks.length}/5</span></p>
                    ${subtasks.length
                        ? `<ul class="todo-subtask-list">${subtasks.map(subtask => `
                            <li class="${subtask.completed ? 'subtask-completed' : ''}">
                                <button type="button" data-action="toggle-subtask"
                                        data-subtask-id="${escapeHtml(subtask.id)}"
                                        aria-pressed="${Boolean(subtask.completed)}"
                                        aria-label="${subtask.completed ? 'Uncheck' : 'Complete'} ${escapeHtml(subtask.text)}">
                                    <span class="todo-checkmark">${subtask.completed ? '✓' : ''}</span>
                                    <span>${escapeHtml(subtask.text)}</span>
                                </button>
                                <button type="button" class="todo-subtask-remove" data-action="remove-subtask"
                                        data-subtask-id="${escapeHtml(subtask.id)}" aria-label="Remove checkpoint">×</button>
                            </li>
                        `).join('')}</ul>`
                        : '<p class="todo-muted">No checkpoints yet. Add them only if they help.</p>'}
                    ${subtasks.length < 5 ? `
                        <form class="todo-subtask-form">
                            <label class="sr-only" for="subtask-${escapeHtml(todo.todoId)}">Add a checkpoint</label>
                            <input id="subtask-${escapeHtml(todo.todoId)}" name="subtask"
                                   maxlength="160" placeholder="Add a checkpoint" required>
                            <button type="submit" class="btn btn-small">Add</button>
                        </form>
                    ` : ''}
                </div>
            </div>
        </article>
    `;
}

function renderTodoCalendar() {
    const [year, monthNumber] = todoCalendarMonth.split('-').map(Number);
    const firstDay = new Date(year, monthNumber - 1, 1);
    const daysInMonth = new Date(year, monthNumber, 0).getDate();
    const offset = (firstDay.getDay() + 6) % 7;
    const todosByDate = new Map();
    todosForCalendar.forEach(todo => {
        todoDatesForCalendar(todo, todoCalendarMonth).forEach(date => {
            todosByDate.set(date, (todosByDate.get(date) || []).concat(todo));
        });
    });

    const cells = [];
    for (let blank = 0; blank < offset; blank += 1) {
        cells.push('<div class="todo-calendar-day todo-calendar-empty" role="presentation"></div>');
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
        const date = `${year}-${String(monthNumber).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const dayTodos = todosByDate.get(date) || [];
        const complete = dayTodos.filter(todo => isTodoDoneOnDate(todo, date)).length;
        const classes = [
            'todo-calendar-day',
            date === selectedTodoDate ? 'selected' : '',
            dayTodos.length && complete === dayTodos.length ? 'all-done' : '',
            dayTodos.length && complete < dayTodos.length ? 'has-open-tasks' : ''
        ].filter(Boolean).join(' ');
        cells.push(`
            <button type="button" class="${classes}" data-calendar-date="${date}"
                    aria-label="${date}, ${dayTodos.length} tasks, ${complete} completed"
                    aria-pressed="${date === selectedTodoDate}">
                <span>${day}</span>
                ${dayTodos.length ? `<small>${complete}/${dayTodos.length}</small>` : ''}
            </button>
        `);
    }
    document.getElementById('todoCalendar').innerHTML = cells.join('');
}

function todoDatesForCalendar(todo, month) {
    const startDate = todo.date;
    const endDate = getTodoEndDate(todo);
    const monthStart = `${month}-01`;
    const [year, monthNumber] = month.split('-').map(Number);
    const monthEnd = `${month}-${String(new Date(year, monthNumber, 0).getDate()).padStart(2, '0')}`;
    if (startDate > monthEnd || endDate < monthStart) return [];
    const firstDate = startDate < monthStart ? monthStart : startDate;
    const lastDate = endDate > monthEnd ? monthEnd : endDate;
    const dates = [];
    for (let date = firstDate; date <= lastDate; date = addDaysToDate(date, 1)) {
        dates.push(date);
    }
    return dates;
}

function getTodoDuration(todo) {
    const duration = Number(todo.durationDays || 1);
    return Number.isInteger(duration) && duration >= 1 && duration <= 30 ? duration : 1;
}

function getTodoEndDate(todo) {
    return addDaysToDate(todo.date, getTodoDuration(todo) - 1);
}

function getTodoDayNumber(todo, date) {
    const [startYear, startMonth, startDay] = todo.date.split('-').map(Number);
    const [year, month, day] = date.split('-').map(Number);
    return (Date.UTC(year, month - 1, day) -
        Date.UTC(startYear, startMonth - 1, startDay)) / 86400000 + 1;
}

function isTodoScheduledOnDate(todo, date) {
    return todo.date <= date && getTodoEndDate(todo) >= date;
}

function isTodoDoneOnDate(todo, date) {
    if (getTodoDuration(todo) === 1) return todo.status === 'completed';
    return todo.status === 'completed' || Boolean(todo.dailyStatuses?.[date]);
}

function renderRepeatTodoCalendar(days) {
    const [year, monthNumber] = repeatTodoCalendarMonth.split('-').map(Number);
    const firstDay = new Date(year, monthNumber - 1, 1);
    const daysInMonth = new Date(year, monthNumber, 0).getDate();
    const offset = (firstDay.getDay() + 6) % 7;
    const cells = [];
    for (let blank = 0; blank < offset; blank += 1) {
        cells.push('<div class="todo-calendar-day todo-calendar-empty" role="presentation"></div>');
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
        const date = `${year}-${String(monthNumber).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const dayData = days[date] || { total: 0, completed: 0 };
        const classes = [
            'todo-calendar-day',
            date === repeatTodoDate ? 'selected' : '',
            dayData.total && dayData.total === dayData.completed ? 'all-done' : '',
            dayData.total && dayData.completed < dayData.total ? 'has-open-tasks' : ''
        ].filter(Boolean).join(' ');
        cells.push(`
            <button type="button" class="${classes}" data-repeat-calendar-date="${date}"
                    aria-label="${date}, ${dayData.total} repeat tasks, ${dayData.completed} completed"
                    aria-pressed="${date === repeatTodoDate}">
                <span>${day}</span>
                ${dayData.total ? `<small>${dayData.completed}/${dayData.total}</small>` : ''}
            </button>
        `);
    }
    document.getElementById('repeatTodoCalendar').innerHTML = cells.join('');
}

function handleRepeatTodoCalendarClick(event) {
    const dayButton = event.target.closest('[data-repeat-calendar-date]');
    if (!dayButton) return;
    repeatTodoDate = dayButton.dataset.repeatCalendarDate;
    document.getElementById('repeatTodoDate').value = repeatTodoDate;
    loadRepeatTodosPage();
}

function changeRepeatTodoCalendarMonth(offset) {
    const [year, month] = repeatTodoCalendarMonth.split('-').map(Number);
    const next = new Date(year, month - 1 + offset, 1);
    repeatTodoCalendarMonth = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
    repeatTodoDate = `${repeatTodoCalendarMonth}-01`;
    document.getElementById('repeatTodoDate').value = repeatTodoDate;
    loadRepeatTodosPage();
}

function isSameDayAfterTodoCutoff(date) {
    if (!date) return false;
    const istParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(new Date());
    const values = Object.fromEntries(istParts.map(part => [part.type, part.value]));
    const istDate = `${values.year}-${values.month}-${values.day}`;
    const istMinute = (Number(values.hour) * 60) + Number(values.minute);
    return date === istDate && istMinute >= (11 * 60);
}

function renderTodoOverrides(overrides) {
    const container = document.getElementById('todoOverrideHistory');
    if (!container) return;
    const istParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit'
    }).formatToParts(new Date());
    const currentMonthParts = Object.fromEntries(istParts.map(part => [part.type, part.value]));
    const currentMonth = `${currentMonthParts.year}-${currentMonthParts.month}`;
    const monthlyOverrides = overrides.filter(item =>
        typeof item.createdAt === 'string' && item.createdAt.slice(0, 7) === currentMonth
    );
    container.innerHTML = monthlyOverrides.length
        ? monthlyOverrides.map(item => `
            <article class="todo-override-entry">
                <div>
                    <strong>${escapeHtml(item.title)}</strong>
                    <span>${item.owner === 'wifey' ? 'Wifey' : item.owner === 'driver' ? 'Driver' : 'Hubby'} · ${escapeHtml(item.date)}</span>
                </div>
                <time>${escapeHtml(formatTodoDate(item.createdAt?.slice(0, 10) || item.date))}</time>
            </article>
        `).join('')
        : '<p class="todo-muted">No overrides yet.</p>';
}

function handleDriverTaskShortcut(event) {
    if (!event.target.closest('[data-driver-task]')) return;
    document.getElementById('todoOwner').value = 'driver';
    updateTodoAddPrompt();
    document.querySelector('.tab-btn[data-tab="todos"]').click();
    document.getElementById('todoTitle').focus();
    document.getElementById('todoForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function handleAddTodo(event) {
    event.preventDefault();
    const titleInput = document.getElementById('todoTitle');
    const todoData = {
        title: titleInput.value,
        owner: document.getElementById('todoOwner').value,
        date: selectedTodoDate,
        durationDays: Number(document.getElementById('todoDurationDays').value)
    };
    if (isSameDayAfterTodoCutoff(selectedTodoDate)) {
        const overridePin = window.prompt('Today is past 11:00 AM IST. Enter the override PIN:');
        if (overridePin === null) return;
        todoData.overridePin = overridePin;
    }
    const result = await addTodo(todoData);
    if (!result) return;
    titleInput.value = '';
    document.getElementById('todoDurationDays').value = '1';
    await loadTodoPage();
    showTodoMessage('Added to your todo calendar. You’ve got this!');
    titleInput.focus();
}

function updateTodoAddPrompt() {
    const owner = document.getElementById('todoOwner').value;
    document.querySelector('.todo-add-title').textContent =
        owner === 'driver' ? 'What does the Driver need to do?' : 'What needs doing?';
    document.getElementById('todoTitle').placeholder =
        owner === 'driver' ? 'Add a task for the driver' : 'Add one small, doable task';
}

async function openRepeatTodosPage() {
    repeatTodoDate = getLocalDateString(new Date());
    repeatTodoCalendarMonth = repeatTodoDate.slice(0, 7);
    document.getElementById('repeatTodoDate').value = repeatTodoDate;
    document.getElementById('todoOverviewPage').hidden = true;
    document.getElementById('repeatTodosPage').hidden = false;
    await loadRepeatTodosPage();
}

function closeRepeatTodosPage() {
    document.getElementById('repeatTodosPage').hidden = true;
    document.getElementById('todoOverviewPage').hidden = false;
    loadTodoPage();
}

async function loadRepeatTodosPage() {
    document.getElementById('repeatTodosDate').textContent =
        `Repeat schedule and completion for ${formatTodoDate(repeatTodoDate)}`;
    document.getElementById('repeatTodoDate').value = repeatTodoDate;
    document.getElementById('repeatTodoCalendarMonthLabel').textContent =
        formatMonthDisplay(repeatTodoCalendarMonth);
    const [data, calendarData] = await Promise.all([
        getRepeatTodos(repeatTodoDate),
        getRepeatTodosForMonth(repeatTodoCalendarMonth)
    ]);
    if (!data || !Array.isArray(data.repeatTodos)) return;
    repeatTodosForToday = data.repeatTodos;
    renderRepeatTodos();
    if (calendarData?.days) renderRepeatTodoCalendar(calendarData.days);
    const reward = await getTodoReward(repeatTodoCalendarMonth);
    if (reward) renderTodoReward(reward);
}

function renderRepeatTodos() {
    const ownerLists = {
        wifey: document.getElementById('repeatWifeyTasks'),
        hubby: document.getElementById('repeatHubbyTasks')
    };
    for (const [owner, container] of Object.entries(ownerLists)) {
        const ownerTasks = repeatTodosForToday.filter(task => task.owner === owner);
        ownerTasks.sort((first, second) =>
            Number(second.scheduledToday) - Number(first.scheduledToday)
        );
        const todayTasks = ownerTasks.filter(task => task.scheduledToday);
        const otherTasks = ownerTasks.filter(task => !task.scheduledToday);
        container.innerHTML = ownerTasks.length
            ? `
                <section class="repeat-task-group" aria-label="Tasks due on selected date">
                    <h4>Due ${escapeHtml(formatTodoDate(repeatTodoDate))}</h4>
                    ${todayTasks.length
                        ? todayTasks.map(createRepeatTodoCard).join('')
                        : '<p class="todo-muted">No tasks due on this date.</p>'}
                </section>
                ${otherTasks.length ? `
                    <section class="repeat-task-group repeat-task-group-other" aria-label="Other repeat tasks">
                        <h4>Other schedule days</h4>
                        ${otherTasks.map(createRepeatTodoCard).join('')}
                    </section>
                ` : ''}
            `
            : '<p class="todo-empty">No repeat tasks yet. Add one whenever you like.</p>';
        const countLabel = document.getElementById(
            owner === 'wifey' ? 'repeatWifeyTitle' : 'repeatHubbyTitle'
        );
        const person = owner === 'wifey' ? 'Wifey ♡' : 'Hubby ♥';
        countLabel.textContent =
            `${person} — repeat tasks for ${formatTodoDate(repeatTodoDate)} (${todayTasks.filter(task => task.status === 'completed').length}/${todayTasks.length} done)`;
    }
}

function createRepeatTodoCard(task) {
    const daysLabel = formatRepeatDays(task.days);
    const statusLabel = task.scheduledToday
        ? (task.status === 'completed' ? 'Done' : 'To do')
        : daysLabel;
    return `
        <article class="repeat-task-card ${task.status === 'completed' ? 'repeat-task-completed' : ''}"
                 data-repeat-task-id="${escapeHtml(task.repeatTaskId)}">
            <button type="button" class="todo-task-summary repeat-task-summary"
                    data-repeat-action="expand" aria-expanded="false">
                <span class="todo-status-dot" aria-hidden="true"></span>
                <span class="todo-task-title">${escapeHtml(task.title)}</span>
                <span class="todo-status-label">${escapeHtml(statusLabel)}</span>
            </button>
            <div class="repeat-task-details" hidden>
                <p class="todo-muted">Repeats: ${escapeHtml(daysLabel)}</p>
                <div class="todo-card-actions">
                    ${task.scheduledToday ? `
                        <button type="button" class="todo-action-button ${task.status === 'completed' ? '' : 'todo-done-button'}"
                                data-repeat-action="toggle-status">
                            ${task.status === 'completed' ? 'Undo done' : '✓ Done'}
                        </button>
                    ` : ''}
                    <button type="button" class="todo-action-button" data-repeat-action="edit">Edit</button>
                    <button type="button" class="todo-action-button todo-delete-button" data-repeat-action="delete">Remove</button>
                </div>
            </div>
        </article>
    `;
}

function formatRepeatDays(days) {
    const labels = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
    return days.map(day => labels[day]).join(', ');
}

function openRepeatTodoModal(owner, task = null) {
    const form = document.getElementById('repeatTodoForm');
    form.reset();
    document.getElementById('repeatTaskId').value = task?.repeatTaskId || '';
    document.getElementById('repeatTaskOwner').value = owner;
    document.getElementById('repeatTaskTitle').value = task?.title || '';
    document.getElementById('repeatTodoModalTitle').textContent =
        task ? 'Edit repeat task' : `Add ${owner === 'wifey' ? 'Wifey’s' : 'Hubby’s'} repeat task`;
    const selectedDays = task?.days || [repeatDayForDate(repeatTodoDate)];
    form.querySelectorAll('input[name="repeatDay"]').forEach(input => {
        input.checked = selectedDays.includes(input.value);
    });
    document.getElementById('repeatTodoModal').classList.add('active');
    document.getElementById('repeatTaskTitle').focus();
}

async function handleRepeatTodoSubmit(event) {
    event.preventDefault();
    const days = Array.from(
        document.querySelectorAll('#repeatTodoForm input[name="repeatDay"]:checked'),
        input => input.value
    );
    if (!days.length) {
        alert('Select at least one day for this repeat task.');
        return;
    }
    const repeatTaskId = document.getElementById('repeatTaskId').value;
    const taskData = {
        title: document.getElementById('repeatTaskTitle').value,
        owner: document.getElementById('repeatTaskOwner').value,
        days,
        date: repeatTodoDate
    };
    const result = repeatTaskId
        ? await updateRepeatTodo({ ...taskData, repeatTaskId })
        : await addRepeatTodo(taskData);
    if (!result) return;
    closeRepeatTodoModal();
    await loadRepeatTodosPage();
}

function closeRepeatTodoModal() {
    document.getElementById('repeatTodoModal').classList.remove('active');
}

async function handleRepeatTodoPageClick(event) {
    const toggleOwner = event.target.closest('[data-repeat-toggle]');
    if (toggleOwner) {
        const content = document.getElementById(
            toggleOwner.dataset.repeatToggle === 'wifey' ? 'repeatWifeyContent' : 'repeatHubbyContent'
        );
        content.hidden = !content.hidden;
        toggleOwner.setAttribute('aria-expanded', String(!content.hidden));
        return;
    }

    const addButton = event.target.closest('[data-repeat-owner]');
    if (addButton) {
        openRepeatTodoModal(addButton.dataset.repeatOwner);
        return;
    }

    const actionButton = event.target.closest('[data-repeat-action]');
    if (!actionButton) return;
    const card = actionButton.closest('[data-repeat-task-id]');
    const task = repeatTodosForToday.find(item => item.repeatTaskId === card?.dataset.repeatTaskId);
    if (!task) return;

    const action = actionButton.dataset.repeatAction;
    if (action === 'expand') {
        const details = card.querySelector('.repeat-task-details');
        details.hidden = !details.hidden;
        card.classList.toggle('todo-card-expanded', !details.hidden);
        actionButton.setAttribute('aria-expanded', String(!details.hidden));
        return;
    }
    if (action === 'edit') {
        openRepeatTodoModal(task.owner, task);
        return;
    }
    if (action === 'delete') {
        if (!confirm(`Remove "${task.title}" from today and future days?`)) return;
        const result = await deleteRepeatTodo({
            repeatTaskId: task.repeatTaskId,
            date: repeatTodoDate
        });
        if (result) await loadRepeatTodosPage();
        return;
    }
    if (action === 'toggle-status') {
        const result = await updateRepeatTodoStatus({
            repeatTaskId: task.repeatTaskId,
            date: repeatTodoDate,
            completed: task.status !== 'completed'
        });
        if (result) await loadRepeatTodosPage();
    }
}

async function handleTodoAction(event) {
    const repeatLink = event.target.closest('[data-open-repeat]');
    if (repeatLink) {
        await openRepeatTodosPage();
        return;
    }
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const card = button.closest('[data-todo-id]');
    if (!card) return;
    const todo = selectedDateTodos.find(item => item.todoId === card.dataset.todoId);
    if (!todo) return;

    const action = button.dataset.action;
    if (action === 'expand') {
        const details = card.querySelector('.todo-details');
        details.hidden = !details.hidden;
        card.classList.toggle('todo-card-expanded', !details.hidden);
        button.setAttribute('aria-expanded', String(!details.hidden));
        return;
    }
    if (action === 'half-done') {
        openHalfDoneModal(todo);
        return;
    }
    if (action === 'delete') {
        if (!confirm(`Remove "${todo.title}" from this day?`)) return;
        const result = await deleteTodo({
            todoId: todo.todoId,
            date: todo.date,
            owner: todo.owner
        });
        if (result) await loadTodoPage();
        return;
    }
    if (action === 'toggle-day-done') {
        const result = await updateTodo({
            todoId: todo.todoId,
            date: todo.date,
            dayDate: selectedTodoDate,
            dayDone: !todo.dailyStatuses?.[selectedTodoDate]
        });
        if (result) await loadTodoPage();
        return;
    }
    if (action === 'complete-task' || action === 'reopen-task') {
        const result = await updateTodo({
            todoId: todo.todoId,
            date: todo.date,
            completionDate: selectedTodoDate,
            status: action === 'complete-task' ? 'completed' : 'open'
        });
        if (result) await loadTodoPage();
        return;
    }
    if (action === 'extend-day') {
        if (getTodoDuration(todo) <= 1) {
            showTodoMessage('Single-day tasks cannot be extended.');
            return;
        }
        const result = await updateTodo({
            todoId: todo.todoId,
            date: todo.date,
            extendByDays: 1
        });
        if (result) {
            selectedTodoDate = addDaysToDate(todo.date, getTodoDuration(todo));
            todoCalendarMonth = selectedTodoDate.slice(0, 7);
            await loadTodoPage();
        }
        return;
    }
    if (action === 'toggle-subtask' || action === 'remove-subtask') {
        const subtasks = (todo.subtasks || []).map(subtask => ({ ...subtask }));
        const index = subtasks.findIndex(item => item.id === button.dataset.subtaskId);
        if (index < 0) return;
        if (action === 'toggle-subtask') {
            subtasks[index].completed = !subtasks[index].completed;
        } else {
            subtasks.splice(index, 1);
        }
        const result = await updateTodo({ todoId: todo.todoId, date: todo.date, subtasks });
        if (result) await loadTodoPage();
        return;
    }

    const status = action === 'complete' ? 'completed' : action === 'reopen' ? 'open' : null;
    if (status) {
        const result = await updateTodo({ todoId: todo.todoId, date: todo.date, status });
        if (result) await loadTodoPage();
    }
}

function repeatDayForDate(dateString) {
    const [year, month, day] = dateString.split('-').map(Number);
    return ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][
        new Date(year, month - 1, day).getDay()
    ];
}

async function handleTodoSubtaskSubmit(event) {
    if (!event.target.matches('.todo-subtask-form')) return;
    event.preventDefault();
    const card = event.target.closest('[data-todo-id]');
    const todo = selectedDateTodos.find(item => item.todoId === card?.dataset.todoId);
    const input = event.target.elements.subtask;
    const text = input.value.trim();
    if (!todo || !text) return;
    const subtasks = [...(todo.subtasks || []), {
        id: crypto.randomUUID(),
        text,
        completed: false
    }];
    const result = await updateTodo({ todoId: todo.todoId, date: todo.date, subtasks });
    if (result) await loadTodoPage();
}

function openHalfDoneModal(todo) {
    pendingHalfDoneTodo = todo;
    document.getElementById('continuationTitle').value = todo.title;
    document.getElementById('continuationDate').value = addDaysToDate(todo.date, 1);
    document.getElementById('halfDoneModal').classList.add('active');
    document.getElementById('continuationTitle').focus();
}

async function handleSaveHalfDone(event) {
    event.preventDefault();
    if (!pendingHalfDoneTodo) return;
    const continuationDate = document.getElementById('continuationDate').value;
    const result = await markTodoHalfDone({
        todoId: pendingHalfDoneTodo.todoId,
        date: pendingHalfDoneTodo.date,
        continuationDate,
        continuationTitle: document.getElementById('continuationTitle').value
    });
    if (result) {
        selectedTodoDate = continuationDate;
        todoCalendarMonth = continuationDate.slice(0, 7);
        closeHalfDoneModal();
        await loadTodoPage();
        showTodoMessage('Progress saved. The remaining task is on the date you chose.');
    }
}

function closeHalfDoneModal() {
    document.getElementById('halfDoneModal').classList.remove('active');
    pendingHalfDoneTodo = null;
}

function handleTodoCalendarClick(event) {
    const dayButton = event.target.closest('[data-calendar-date]');
    if (!dayButton) return;
    selectedTodoDate = dayButton.dataset.calendarDate;
    document.getElementById('todoDate').value = selectedTodoDate;
    loadTodoPage();
}

function changeTodoCalendarMonth(offset) {
    const [year, month] = todoCalendarMonth.split('-').map(Number);
    const next = new Date(year, month - 1 + offset, 1);
    todoCalendarMonth = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
    selectedTodoDate = `${todoCalendarMonth}-01`;
    document.getElementById('todoDate').value = selectedTodoDate;
    loadTodoPage();
}

function showTodoMessage(message) {
    const element = document.getElementById('todoMessage');
    element.textContent = message;
    element.hidden = false;
}

function updateTodoAddLimit() {
    const owner = document.getElementById('todoOwner').value;
    const count = selectedDateTodos.filter(todo => todo.owner === owner).length;
    const button = document.querySelector('#todoForm button[type="submit"]');
    const isFull = count >= 6;
    button.disabled = isFull;
    button.textContent = isFull ? 'Daily limit reached' : owner === 'driver' ? 'Add Driver task' : 'Add task';
}

function getLocalDateString(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function addDaysToDate(dateString, days) {
    const [year, month, day] = dateString.split('-').map(Number);
    const date = new Date(year, month - 1, day + days);
    return getLocalDateString(date);
}

function formatTodoDate(dateString) {
    const [year, month, day] = dateString.split('-').map(Number);
    return new Date(year, month - 1, day).toLocaleDateString('en-IN', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
    });
}

function formatShortMonth(monthString) {
    const [year, month] = monthString.split('-').map(Number);
    const label = new Date(year, month - 1, 1).toLocaleDateString('en-IN', { month: 'short' });
    return `${label}-${String(year).slice(-2)}`;
}

function formatHeaderMonth(monthString) {
    return formatShortMonth(monthString);
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[character]);
}

function changeDashboardMonth(offset) {
    const [year, month] = currentMonth.split('-').map(Number);
    const next = new Date(year, month - 1 + offset, 1);
    currentMonth = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
    document.getElementById('currentMonth').textContent = formatHeaderMonth(currentMonth);
    loadDashboard();
}

function renderDailySpendingCalendar(transactions, month) {
    const [year, monthNumber] = month.split('-').map(Number);
    const firstDay = new Date(year, monthNumber - 1, 1);
    const daysInMonth = new Date(year, monthNumber, 0).getDate();
    const mondayFirstOffset = (firstDay.getDay() + 6) % 7;
    calendarTransactions = transactions;
    if (!selectedCalendarDate.startsWith(`${month}-`)) {
        const today = getLocalDateString(new Date());
        selectedCalendarDate = today.startsWith(`${month}-`) ? today : `${month}-01`;
    }
    const dailyTotals = {};

    transactions.forEach(transaction => {
        if (transaction.type !== 'expense' || !transaction.date) return;
        dailyTotals[transaction.date] = (dailyTotals[transaction.date] || 0) + Number(transaction.amount || 0);
    });

    const cells = [];
    for (let blank = 0; blank < mondayFirstOffset; blank += 1) {
        cells.push('<div class="calendar-day calendar-day-empty" role="presentation"></div>');
    }

    for (let day = 1; day <= daysInMonth; day += 1) {
        const dateLabel = `${year}-${String(monthNumber).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const total = dailyTotals[dateLabel] || 0;
        cells.push(`
            <button type="button" class="calendar-day ${total > 0 ? 'has-spending' : ''} ${selectedCalendarDate === dateLabel ? 'selected' : ''}"
                    role="gridcell" aria-pressed="${selectedCalendarDate === dateLabel}"
                    aria-label="${dateLabel}${total > 0 ? `, spent ${formatCurrency(total)}` : ', no expenses'}"
                    data-calendar-date="${dateLabel}">
                <span class="calendar-day-number">${day}</span>
                ${total > 0
                    ? `<span class="calendar-day-total" title="${formatCurrency(total)}">${formatCalendarAmount(total)}</span>`
                    : ''}
            </button>
        `);
    }

    document.getElementById('dailySpendingCalendar').innerHTML = cells.join('');
    renderDailySpendingDetails(selectedCalendarDate);
}

function handleDailySpendingDayClick(event) {
    const dayButton = event.target.closest('[data-calendar-date]');
    if (!dayButton) return;
    selectedCalendarDate = dayButton.dataset.calendarDate;
    renderDailySpendingCalendar(calendarTransactions, currentMonth);
}

function renderDailySpendingDetails(date) {
    const details = document.getElementById('dailySpendingDetails');
    if (!details) return;
    const expenses = calendarTransactions.filter(transaction =>
        transaction.type === 'expense' && transaction.date === date
    );
    const toMiniRoots = new Set(categories
        .filter(category => category.type === 'expense' && !category.businessId &&
            category.name.trim().toLocaleLowerCase() === 'to mini')
        .map(category => category.categoryId));
    let addedRoot = true;
    while (addedRoot) {
        addedRoot = false;
        categories.forEach(category => {
            if (category.type === 'expense' && !category.businessId && category.parentCategoryId &&
                toMiniRoots.has(category.parentCategoryId) && !toMiniRoots.has(category.categoryId)) {
                toMiniRoots.add(category.categoryId);
                addedRoot = true;
            }
        });
    }

    let personalTotal = 0;
    let toMiniTotal = 0;
    const businessTotals = {};
    expenses.forEach(transaction => {
        const amount = Number(transaction.amount || 0);
        if (transaction.businessId) {
            businessTotals[transaction.businessId] = (businessTotals[transaction.businessId] || 0) + amount;
        } else if (toMiniRoots.has(transaction.categoryId)) {
            toMiniTotal += amount;
        } else {
            personalTotal += amount;
        }
    });
    const businessTotal = Object.values(businessTotals).reduce((sum, amount) => sum + amount, 0);
    const dayTotal = personalTotal + toMiniTotal + businessTotal;
    const businessRows = Object.entries(businessTotals).map(([businessId, amount]) => {
        const name = categories.find(category => category.categoryId === businessId)?.name || 'Business';
        return `<li><span>${escapeHtml(name)}</span><strong>${formatCurrency(amount)}</strong></li>`;
    }).join('');
    details.hidden = false;
    details.innerHTML = `
        <div class="daily-spending-details-heading">
            <div><h3>${escapeHtml(formatTodoDate(date))}</h3><p>Total expenses <strong>${formatCurrency(dayTotal)}</strong></p></div>
        </div>
        <div class="daily-spending-breakdown">
            <article class="daily-spending-breakdown-card personal"><span>Shri expenses</span><strong>${formatCurrency(personalTotal)}</strong></article>
            <article class="daily-spending-breakdown-card to-mini"><span>Meenu expenses</span><strong>${formatCurrency(toMiniTotal)}</strong></article>
            <article class="daily-spending-breakdown-card business"><span>Business expenses</span><strong>${formatCurrency(businessTotal)}</strong>
                ${businessRows ? `<ul>${businessRows}</ul>` : ''}</article>
        </div>`;
}

function displayCategorySpending(categorySpending) {
    const container = document.getElementById('categoryBars');
    container.innerHTML = '';
    categorySpending = categorySpending || {};

    const expenseCategories = categories.filter(c =>
        c.type === 'expense' && !c.parentCategoryId && !c.businessId
    );
    if (expenseCategories.length === 0) {
        container.innerHTML = '<p class="empty-state">No expenses recorded yet</p>';
        return;
    }

    expenseCategories.forEach(cat => {
        const children = categories.filter(
            child => child.parentCategoryId === cat.categoryId && !child.businessId
        );
        const categorySpent = Number(categorySpending[cat.categoryId] || 0);
        const categoryCarryover = Number(summaryCarryover[cat.categoryId] || 0);
        const childSpent = children.reduce(
            (total, child) => total + Number(categorySpending[child.categoryId] || 0),
            0
        );
        const childBudget = children.reduce(
            (total, child) => total + Number(child.monthlyLimit || 0),
            0
        );
        const childCarryover = children.reduce(
            (total, child) => total + Number(summaryCarryover[child.categoryId] || 0),
            0
        );
        const spent = categorySpent + childSpent;
        const carryover = categoryCarryover + childCarryover;
        const baseLimit = Number(cat.monthlyLimit || 0) + childBudget;
        const limit = Math.max(0, baseLimit + carryover);
        const percentage = limit > 0 ? (spent / limit) * 100 : 0;
        const isOverLimit = spent > limit && baseLimit > 0;

        const barDiv = document.createElement('div');
        barDiv.className = 'category-bar';
        barDiv.innerHTML = `
            <div class="category-bar-header">
                <button class="category-bar-name category-quick-add"
                        onclick="quickAddExpense('${cat.categoryId}')"
                        type="button">${cat.icon} ${cat.name} <span>+ Add</span></button>
                <span class="category-bar-amount">
                    ₹${formatNumber(spent)}${limit > 0 ? ` / ₹${formatNumber(limit)}` : ''}
                </span>
            </div>
            ${carryover !== 0 ? `<div class="category-limit">Carry-forward: ₹${formatNumber(carryover)}</div>` : ''}
            ${limit > 0 ? `
                <div class="progress-bar-container">
                    <div class="progress-bar ${isOverLimit ? 'over-limit' : ''}"
                         style="width: ${Math.min(percentage, 100)}%; background-color: ${cat.color}">
                        ${percentage > 0 ? Math.round(percentage) + '%' : ''}
                    </div>
                </div>
            ` : ''}
            ${children.map(child => {
                const childSpent = Number(categorySpending[child.categoryId] || 0);
                const childCarryover = Number(summaryCarryover[child.categoryId] || 0);
                const childLimit = Math.max(0, Number(child.monthlyLimit || 0) + childCarryover);
                const childPercentage = childLimit > 0 ? (childSpent / childLimit) * 100 : 0;
                const childOverLimit = childSpent > childLimit;
                return `
                    <div class="subcategory-dashboard-row">
                        <button class="category-quick-add subcategory-quick-add"
                                onclick="quickAddExpense('${cat.categoryId}', '${child.categoryId}')"
                                type="button">${child.icon} ${child.name} <span>+ Add</span></button>
                        <span class="category-bar-amount">
                            ₹${formatNumber(childSpent)} / ₹${formatNumber(childLimit)}
                        </span>
                        ${childCarryover !== 0
                            ? `<div class="category-limit">Carry-forward: ₹${formatNumber(childCarryover)}</div>`
                            : ''}
                        <div class="progress-bar-container">
                            <div class="progress-bar ${childOverLimit ? 'over-limit' : ''}"
                                 style="width: ${Math.min(childPercentage, 100)}%; background-color: ${child.color}">
                                ${childPercentage > 0 ? Math.round(childPercentage) + '%' : ''}
                            </div>
                        </div>
                    </div>
                `;
            }).join('')}
        `;
        container.appendChild(barDiv);
    });
}

function displayRecentTransactions(transactions) {
    const container = document.getElementById('recentTransactionsList');

    if (transactions.length === 0) {
        container.innerHTML = '<p class="empty-state">No transactions yet</p>';
        return;
    }

    container.innerHTML = transactions.map(txn => createTransactionCard(txn)).join('');
}

// ================ ADD TRANSACTION ================

async function handleAddTransaction() {
    const type = document.querySelector('input[name="type"]:checked').value;
    const parentCategoryId = document.getElementById('category').value;
    const subcategoryId = document.getElementById('subcategory').value;
    const category = categories.find(item => item.categoryId === (subcategoryId || parentCategoryId));
    const amount = parseFloat(document.getElementById('amount').value);
    const date = document.getElementById('date').value;
    const description = document.getElementById('description').value;

    if (!parentCategoryId || !category || !amount || !date) {
        alert('Please fill in all required fields');
        return;
    }

    const transactionData = {
        type,
        categoryId: category.categoryId,
        categoryName: subcategoryId
            ? `${categories.find(item => item.categoryId === parentCategoryId).name} / ${category.name}`
            : category.name,
        amount,
        date,
        description
    };
    if (businessTransactionContext) {
        transactionData.businessId = businessTransactionContext.businessId;
    }

    const result = await addTransaction(transactionData);

    if (result) {
        alert('Transaction added successfully!');
        const transactionContext = businessTransactionContext;
        const returnToBusiness = Boolean(transactionContext?.returnAfterSave);
        const returnTab = businessTransactionContext?.returnTab || 'categories';
        document.getElementById('transactionForm').reset();
        document.getElementById('date').valueAsDate = new Date();
        if (returnToBusiness) {
            clearBusinessTransactionContext();
            document.querySelector(`.tab-btn[data-tab="${returnTab}"]`).click();
            return;
        }
        if (transactionContext?.businessId) {
            document.querySelector(`input[name="type"][value="${transactionContext.type}"]`).checked = true;
            document.getElementById('transactionLedger').value =
                `business:${transactionContext.businessId}`;
        } else {
            document.getElementById('transactionLedger').value = 'personal';
        }
        populateCategoryDropdown(
            document.querySelector('input[name="type"]:checked').value,
            transactionContext?.businessId || null
        );
        updateTransactionSubcategories();

        // Reload dashboard
        await loadDashboard();
    }
}

// ================ TRANSACTIONS LIST ================

async function loadTransactions() {
    const monthFilter = document.getElementById('monthFilter').value;
    const transactionsData = await getTransactions(monthFilter || null, null, true);

    const container = document.getElementById('transactionsList');

    if (!transactionsData || !transactionsData.transactions || transactionsData.transactions.length === 0) {
        container.innerHTML = '<div class="empty-state">No transactions found</div>';
        return;
    }

    container.innerHTML = transactionsData.transactions.map(txn => createTransactionCard(txn, true)).join('');
}

function createTransactionCard(txn, showActions = false, businessId = null) {
    const isIncome = txn.type === 'income';
    const sign = isIncome ? '+' : '-';
    const effectiveBusinessId = txn.businessId || businessId;
    const businessName = categories.find(category => category.categoryId === effectiveBusinessId)?.name;

    return `
        <div class="transaction-item ${txn.type}">
            <div class="transaction-info">
                <div class="transaction-header">
                    <span class="transaction-amount ${txn.type}">${sign}₹${formatNumber(txn.amount)}</span>
                    <span class="transaction-category">${txn.categoryName}</span>
                    ${businessName ? `<span class="transaction-business-badge">${escapeHtml(businessName)}</span>` : ''}
                </div>
                ${txn.description ? `<div class="transaction-description">${txn.description}</div>` : ''}
                <div class="transaction-date">${formatDate(txn.date)}</div>
            </div>
            ${showActions ? `
                <div class="transaction-actions">
                    <button onclick="editTransaction('${txn.transactionId}', '${txn.SK}', '${effectiveBusinessId || ''}')" class="btn btn-small">Edit</button>
                    <button onclick="confirmDeleteTransaction('${txn.transactionId}', '${effectiveBusinessId || ''}')" class="btn btn-small btn-danger">Delete</button>
                </div>
            ` : ''}
        </div>
    `;
}

async function editTransaction(transactionId, sk, businessId = '') {
    // Get transaction data
    editingTransactionBusinessId = businessId || null;
    const transactionsData = await getTransactions(null, editingTransactionBusinessId);
    const txn = transactionsData?.transactions?.find(t => t.transactionId === transactionId);

    if (!txn) {
        alert('Transaction not found');
        return;
    }

    // Populate edit form
    document.getElementById('editTransactionId').value = transactionId;
    document.getElementById('editTransactionSK').value = sk;
    document.getElementById('editAmount').value = txn.amount;
    document.getElementById('editDate').value = txn.date;
    document.getElementById('editDescription').value = txn.description || '';

    // Populate categories for edit
    const categorySelect = document.getElementById('editCategory');
    const relevantCategories = categories.filter(c =>
        c.type === txn.type &&
        (editingTransactionBusinessId
            ? c.businessId === editingTransactionBusinessId
            : !c.businessId)
    );
    categorySelect.innerHTML = relevantCategories.map(cat =>
        `<option value="${cat.categoryId}" ${cat.categoryId === txn.categoryId ? 'selected' : ''}>
            ${cat.parentCategoryId
                ? `&nbsp;&nbsp;${cat.icon} ${categories.find(parent => parent.categoryId === cat.parentCategoryId)?.name || ''} / ${cat.name}`
                : `${cat.icon} ${cat.name}`}
        </option>`
    ).join('');

    // Show modal
    document.getElementById('editTransactionModal').classList.add('active');
}

async function handleUpdateTransaction() {
    const transactionId = document.getElementById('editTransactionId').value;
    const sk = document.getElementById('editTransactionSK').value;
    const amount = parseFloat(document.getElementById('editAmount').value);
    const categoryId = document.getElementById('editCategory').value;
    const category = categories.find(item => item.categoryId === categoryId);
    const parent = category?.parentCategoryId
        ? categories.find(item => item.categoryId === category.parentCategoryId)
        : null;
    const categoryName = parent ? `${parent.name} / ${category.name}` : category.name;
    const date = document.getElementById('editDate').value;
    const description = document.getElementById('editDescription').value;

    if (!date || !Number.isFinite(amount) || amount <= 0 || !category) {
        alert('Enter a valid date, amount, and category before saving.');
        return;
    }

    const updateData = {
        transactionId,
        SK: sk,
        amount,
        categoryId,
        categoryName,
        ...(editingTransactionBusinessId ? { businessId: editingTransactionBusinessId } : {}),
        date,
        description
    };

    const result = await updateTransaction(updateData);

    if (result) {
        alert(result.summaryUpdated === false
            ? 'Transaction saved, but monthly totals could not refresh. Reload the dashboard shortly to recalculate them.'
            : 'Transaction updated successfully!');
        const businessId = editingTransactionBusinessId;
        closeEditTransactionModal();
        if (businessId) {
            await loadCategoriesPage();
            await loadDashboard();
            if (document.querySelector('.tab-btn[data-tab="transactions"]').classList.contains('active')) {
                await loadTransactions();
            }
        } else {
            await loadTransactions();
            await loadDashboard();
        }
    }
}

async function confirmDeleteTransaction(transactionId, businessId = '') {
    if (!confirm('Are you sure you want to delete this transaction?')) {
        return;
    }

    const result = await deleteTransaction(transactionId);

    if (result) {
        alert('Transaction deleted successfully!');
        if (businessId) {
            await loadCategoriesPage();
            await loadDashboard();
            if (document.querySelector('.tab-btn[data-tab="transactions"]').classList.contains('active')) {
                await loadTransactions();
            }
        } else {
            await loadTransactions();
            await loadDashboard();
        }
    }
}

function closeEditTransactionModal() {
    document.getElementById('editTransactionModal').classList.remove('active');
    editingTransactionBusinessId = null;
}

// ================ CATEGORIES ================

async function loadCategories() {
    const data = await getCategories();
    if (data && data.categories) {
        categories = data.categories;
        populateTransactionLedgerDropdown();
        populateCategoryDropdown('expense', businessTransactionContext?.businessId || null);
    }
}

function populateTransactionLedgerDropdown() {
    const select = document.getElementById('transactionLedger');
    const selectedBusinessId = businessTransactionContext?.businessId || (
        select.value.startsWith('business:') ? select.value.slice('business:'.length) : null
    );
    const businesses = getBusinessCategories();
    select.innerHTML = `
        <option value="personal">Personal</option>
        ${businesses.map(business =>
            `<option value="business:${escapeHtml(business.categoryId)}">${escapeHtml(business.name)}</option>`
        ).join('')}
    `;
    select.value = businesses.some(business => business.categoryId === selectedBusinessId)
        ? `business:${selectedBusinessId}`
        : 'personal';
}

function handleTransactionLedgerChange() {
    const value = document.getElementById('transactionLedger').value;
    const businessId = value.startsWith('business:')
        ? value.slice('business:'.length)
        : null;
    businessTransactionContext = businessId
        ? {
            businessId,
            type: document.querySelector('input[name="type"]:checked').value,
            returnAfterSave: false
        }
        : null;
    const business = categories.find(category => category.categoryId === businessId);
    document.getElementById('businessTransactionLabel').textContent =
        business ? `${business.name} · Business ledger` : '';
    document.getElementById('businessTransactionContext').hidden = !business;
    populateCategoryDropdown(
        document.querySelector('input[name="type"]:checked').value,
        businessId
    );
    updateTransactionSubcategories();
}

function populateCategoryDropdown(type, businessId = null) {
    const select = document.getElementById('category');
    const relevantCategories = categories.filter(c =>
        c.type === type &&
        !c.parentCategoryId &&
        (businessId ? c.businessId === businessId : !c.businessId)
    );

    select.innerHTML = '<option value="">Select Category</option>' +
        relevantCategories.map(cat =>
            `<option value="${escapeHtml(cat.categoryId)}">${escapeHtml(cat.icon)} ${escapeHtml(cat.name)}</option>`
        ).join('');
}

function updateTransactionSubcategories(selectedId = '') {
    const categoryId = document.getElementById('category').value;
    const type = document.querySelector('input[name="type"]:checked').value;
    const group = document.getElementById('subcategoryGroup');
    const select = document.getElementById('subcategory');
    const children = categories.filter(
        category =>
            category.type === type &&
            category.parentCategoryId === categoryId &&
            (businessTransactionContext
                ? category.businessId === businessTransactionContext.businessId
                : !category.businessId)
    );

    select.innerHTML = '<option value="">Use category directly</option>' +
        children.map(child =>
            `<option value="${escapeHtml(child.categoryId)}">${escapeHtml(child.icon)} ${escapeHtml(child.name)}</option>`
        ).join('');
    select.value = children.some(child => child.categoryId === selectedId) ? selectedId : '';
    group.hidden = children.length === 0;
}

function quickAddExpense(categoryId, subcategoryId = '') {
    document.querySelector('input[name="type"][value="expense"]').checked = true;
    populateCategoryDropdown('expense');
    document.getElementById('category').value = categoryId;
    updateTransactionSubcategories(subcategoryId);

    document.querySelector('.tab-btn[data-tab="add-transaction"]').click();
    document.getElementById('amount').focus();
}

async function loadCategoriesPage() {
    await loadCategories();

    const expenseContainer = document.getElementById('expenseCategories');
    const incomeContainer = document.getElementById('incomeCategories');
    const businessContainer = document.getElementById('businessCategories');

    const expenseCategories = categories.filter(c =>
        c.type === 'expense' && !c.parentCategoryId && !c.businessId
    );
    const incomeCategories = categories.filter(c =>
        c.type === 'income' && !c.parentCategoryId && !c.businessId
    );
    const businesses = getBusinessCategories();
    await loadBusinessTransactions();

    expenseContainer.innerHTML = expenseCategories.length > 0
        ? expenseCategories.map(cat => `
            ${createCategoryCard(cat)}
            ${categories
                .filter(child => child.parentCategoryId === cat.categoryId)
                .map(child => createCategoryCard(child, cat))
                .join('')}
        `).join('')
        : '<p class="empty-state">No expense categories</p>';

    incomeContainer.innerHTML = incomeCategories.length > 0
        ? incomeCategories.map(cat => createCategoryCard(cat)).join('')
        : '<p class="empty-state">No income categories</p>';
    businessContainer.innerHTML = businesses.length
        ? businesses.map(createBusinessCard).join('')
        : '<p class="empty-state">No businesses yet. Add one using + Add Category.</p>';
    document.querySelector('.businesses-month-label').textContent =
        'All-time totals and transactions · business entries stay separate from personal totals';
}

function getBusinessCategories() {
    return categories.filter(category => category.type === 'business');
}

async function loadBusinessTransactions() {
    const businesses = getBusinessCategories();
    const transactionsByBusiness = await Promise.all(businesses.map(async business => {
        const data = await getTransactions(null, business.categoryId);
        return [business.categoryId, data?.transactions || []];
    }));
    businessTransactions = Object.fromEntries(transactionsByBusiness);
}

function renderBusinessDashboard() {
    document.getElementById('businessDashboardMonth').textContent =
        'All-time totals · separate from personal monthly figures';
    const businesses = getBusinessCategories();
    document.getElementById('businessDashboard').innerHTML = businesses.length
        ? businesses.map(business => createBusinessCard(business, 'dashboard')).join('')
        : '<p class="empty-state">No businesses yet. Add one from Categories.</p>';
}

function createBusinessCard(business, view = 'category') {
    const businessId = business.categoryId;
    const transactions = businessTransactions[businessId] || [];
    const incomeTotal = transactions
        .filter(txn => txn.type === 'income')
        .reduce((total, txn) => total + Number(txn.amount), 0);
    const expenseTotal = transactions
        .filter(txn => txn.type === 'expense')
        .reduce((total, txn) => total + Number(txn.amount), 0);
    const businessCategories = categories.filter(category => category.businessId === businessId);
    const incomeCategories = businessCategories.filter(category => category.type === 'income');
    const expenseCategories = businessCategories.filter(category => category.type === 'expense');
    const safeId = escapeHtml(businessId);
    const detailsId = `business-details-${view}-${safeId}`;

    return `
        <article class="business-card" data-business-id="${safeId}">
            <div class="business-summary-row">
                <button type="button" class="business-summary" data-business-action="toggle"
                        aria-expanded="false" aria-controls="${detailsId}">
                    <span class="business-summary-name">
                        <span class="category-icon">${escapeHtml(business.icon || '🏢')}</span>
                        <strong>${escapeHtml(business.name)}</strong>
                    </span>
                    <span class="business-summary-totals">
                        <span class="business-income-total" title="All-time income">↑ ${formatCurrency(incomeTotal)}</span>
                        <span class="business-expense-total" title="All-time expenses">↓ ${formatCurrency(expenseTotal)}</span>
                    </span>
                    <span aria-hidden="true" class="business-chevron">⌄</span>
                </button>
                <button type="button" class="business-goals-button" data-business-action="open-goals"
                        aria-label="Open ${escapeHtml(business.name)} goals" title="${escapeHtml(business.name)} goals">🎯</button>
            </div>
            <div class="business-details" id="${detailsId}" hidden>
                <div class="business-detail-actions">
                    <button type="button" class="btn btn-small"
                            onclick="editCategory('${safeId}')">Edit business</button>
                </div>
                <div class="business-category-grid">
                    <section class="business-category-group business-income-group">
                        <div class="business-category-heading">
                            <h4>Income categories</h4>
                            <div class="business-category-heading-actions">
                                <button type="button" class="btn btn-small"
                                        data-business-action="add-transaction" data-type="income">＋ Add income</button>
                                <button type="button" class="btn btn-small"
                                        data-business-action="add-category" data-type="income">＋ Category</button>
                            </div>
                        </div>
                        ${createBusinessCategoryList(incomeCategories, transactions)}
                    </section>
                    <section class="business-category-group business-expense-group">
                        <div class="business-category-heading">
                            <h4>Expense categories</h4>
                            <div class="business-category-heading-actions">
                                <button type="button" class="btn btn-small"
                                        data-business-action="add-transaction" data-type="expense">＋ Add expense</button>
                                <button type="button" class="btn btn-small"
                                        data-business-action="add-category" data-type="expense">＋ Category</button>
                            </div>
                        </div>
                        ${createBusinessCategoryList(expenseCategories, transactions)}
                    </section>
                </div>
                <section class="business-ledger">
                    <h4>All transactions</h4>
                    ${transactions.length
                        ? transactions.map(txn => createTransactionCard(txn, true, businessId)).join('')
                        : '<p class="empty-state">No business transactions yet.</p>'}
                </section>
            </div>
        </article>
    `;
}

function createBusinessCategoryList(businessCategories, transactions) {
    return businessCategories.length
        ? `<ul>${businessCategories.map(category => {
            const total = transactions
                .filter(txn => txn.categoryId === category.categoryId)
                .reduce((sum, txn) => sum + Number(txn.amount), 0);
            return `
                <li>
                    <span>${escapeHtml(category.icon)} ${escapeHtml(category.name)}</span>
                    <span>${formatCurrency(total)}</span>
                    <span class="business-category-actions">
                        <button type="button" class="btn btn-small"
                                onclick="editCategory('${escapeHtml(category.categoryId)}')">Edit</button>
                        <button type="button" class="btn btn-small btn-danger"
                                onclick="confirmDeleteCategory('${escapeHtml(category.categoryId)}')">Delete</button>
                    </span>
                </li>
            `;
        }).join('')}</ul>`
        : '<p class="todo-muted">No categories yet.</p>';
}

async function openBusinessGoalsSheet(focusBusinessId = null) {
    businessGoalsFocusBusinessId = focusBusinessId;
    const data = await getBusinessGoals();
    if (!data || !data.months) return;
    businessGoalsByMonth = data.months;
    businessGoalsDirtyMonths = new Set();
    businessGoalsExpandedBusinesses = new Set(
        getBusinessCategories().map(business => `${currentMonth}:${business.categoryId}`)
    );
    businessGoalsStartMonth = currentMonth;
    businessGoalsOpenMonth = currentMonth;
    businessGoalsSelectedWeek = getBusinessGoalWeekStart(getLocalDateString(new Date()));
    renderBusinessGoalsSheet();
    document.getElementById('businessGoalsModal').classList.add('active');
}

function closeBusinessGoalsSheet() {
    if (document.getElementById('businessGoalCreateModal').classList.contains('active')) {
        closeBusinessGoalCreateSheet();
    }
    if (businessGoalsDirtyMonths.size && !window.confirm('Close without saving your business goal changes?')) return;
    document.getElementById('businessGoalsModal').classList.remove('active');
    businessGoalsFocusBusinessId = null;
}

function openBusinessGoalCreateSheet(month, business) {
    const modal = document.getElementById('businessGoalCreateModal');
    const form = document.getElementById('businessGoalCreateForm');
    form.reset();
    document.getElementById('businessGoalCreateBusiness').textContent = `${business.icon || '🏢'} ${business.name}`;
    document.getElementById('businessGoalCreateBusinessId').value = business.categoryId;
    document.getElementById('businessGoalCreateMonth').value = month;
    const today = getLocalDateString(new Date());
    const targetInput = document.getElementById('businessGoalCreateTarget');
    targetInput.min = today;
    targetInput.value = '';
    document.getElementById('businessGoalCreateWeeks').innerHTML = '';
    addBusinessGoalCreateWeek(getBusinessGoalWeekStart(today));
    modal.classList.add('active');
    modal.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => document.getElementById('businessGoalCreateName').focus({ preventScroll: true }));
}

function closeBusinessGoalCreateSheet() {
    const modal = document.getElementById('businessGoalCreateModal');
    modal.classList.remove('active');
    modal.setAttribute('aria-hidden', 'true');
}

function addBusinessGoalCreateWeek(weekStart = null) {
    const list = document.getElementById('businessGoalCreateWeeks');
    const current = weekStart || list.lastElementChild?.dataset.weekStart || getBusinessGoalWeekStart(getLocalDateString(new Date()));
    const nextWeek = weekStart || addDaysToDate(current, 7);
    const row = document.createElement('div');
    row.className = 'business-goal-create-week';
    row.dataset.weekStart = nextWeek;
    row.innerHTML = `<div class="business-goal-create-week-heading"><strong>${escapeHtml(formatBusinessGoalWeek(nextWeek))}</strong>
                        <button type="button" class="business-goal-remove" data-remove-create-week aria-label="Remove this week">×</button></div>
                     <label>Task for this week<input type="text" maxlength="500" data-create-week-task placeholder="What progress will you make?"></label>`;
    row.querySelector('[data-remove-create-week]').addEventListener('click', () => {
        if (list.children.length > 1) row.remove();
        else row.querySelector('input').value = '';
    });
    list.appendChild(row);
}

function handleBusinessGoalCreateSubmit(event) {
    event.preventDefault();
    const month = document.getElementById('businessGoalCreateMonth').value;
    const businessId = document.getElementById('businessGoalCreateBusinessId').value;
    const business = categories.find(item => item.categoryId === businessId);
    const text = document.getElementById('businessGoalCreateName').value.trim();
    const targetDate = document.getElementById('businessGoalCreateTarget').value;
    const createdDate = getLocalDateString(new Date());
    if (!business || !text || !targetDate || targetDate < createdDate) {
        alert('Enter a goal and choose a target date that is today or later.');
        return;
    }
    const rows = Array.from(document.querySelectorAll('#businessGoalCreateWeeks .business-goal-create-week'));
    const todos = rows.map(row => ({
        id: crypto.randomUUID(),
        text: row.querySelector('[data-create-week-task]').value.trim(),
        weekStart: row.dataset.weekStart,
        done: false
    })).filter(todo => todo.text);
    if (todos.some(todo => todo.weekStart > targetDate)) {
        alert('A planned task starts after the target date. Change the target date or remove that task.');
        return;
    }
    getBusinessGoalRecord(month, businessId).goals.push({
        id: crypto.randomUUID(), text, createdDate, targetDate,
        status: 'active', extensions: [], todos
    });
    businessGoalsExpandedBusinesses.add(`${month}:${businessId}`);
    markBusinessGoalsDirty(month);
    closeBusinessGoalCreateSheet();
    renderBusinessGoalsSheet();
}

function getBusinessGoalRecord(month, businessId) {
    const monthData = businessGoalsByMonth[month] || (businessGoalsByMonth[month] = {});
    let record = monthData[businessId];
    if (!record) record = monthData[businessId] = { goals: [] };
    if (!Array.isArray(record.goals)) record.goals = [];
    record.goals = record.goals.map(goal => ({
        ...goal,
        createdDate: goal.createdDate || `${month}-01`,
        targetDate: goal.targetDate || `${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()).padStart(2, '0')}`,
        status: goal.status === 'completed' ? 'completed' : 'active',
        extensions: Array.isArray(goal.extensions) ? goal.extensions : [],
        todos: Array.isArray(goal.todos) ? goal.todos : []
    }));
    const legacyTodos = Array.isArray(record.todos) ? record.todos : [];
    const legacyCalendarTasks = Array.isArray(record.calendarTasks) ? record.calendarTasks : [];
    if (legacyTodos.length || legacyCalendarTasks.length) {
        const importedTodos = [...legacyTodos, ...legacyCalendarTasks].map((task, index) => ({
            id: task.id || `legacy-${businessId}-${index}`,
            text: task.text || 'Previously added task',
            date: task.date && task.date.startsWith(`${month}-`) ? task.date : `${month}-01`,
            done: Boolean(task.done)
        }));
        record.goals.push({
            id: `legacy-goal-${businessId}`,
            text: 'Previously added tasks',
            createdDate: `${month}-01`,
            targetDate: `${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()).padStart(2, '0')}`,
            status: 'active',
            extensions: [],
            todos: importedTodos
        });
        delete record.todos;
        delete record.calendarTasks;
    }
    delete record.budget;
    record.goals.forEach(goal => {
        delete goal.budget;
        goal.todos = goal.todos.map(todo => {
            const todoWithoutBudget = { ...todo };
            delete todoWithoutBudget.budget;
            return {
                ...todoWithoutBudget,
                weekStart: todo.weekStart || getBusinessGoalWeekStart(todo.date || `${month}-01`)
            };
        });
    });
    return record;
}

function getBusinessGoalWeekStart(dateString) {
    const [year, month, day] = dateString.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return getLocalDateString(date);
}

function formatBusinessGoalWeek(weekStart) {
    const weekEnd = addDaysToDate(weekStart, 6);
    const [startYear, startMonth, startDay] = weekStart.split('-').map(Number);
    const [endYear, endMonth, endDay] = weekEnd.split('-').map(Number);
    const start = new Date(startYear, startMonth - 1, startDay);
    const end = new Date(endYear, endMonth - 1, endDay);
    const dateOptions = { day: 'numeric', month: 'short' };
    const startLabel = start.toLocaleDateString('en-IN', {
        ...dateOptions,
        ...(startYear !== endYear ? { year: 'numeric' } : {})
    });
    const endLabel = end.toLocaleDateString('en-IN', {
        ...dateOptions,
        ...(startYear !== endYear ? { year: 'numeric' } : {})
    });
    return `${startLabel} – ${endLabel}`;
}

function shiftBusinessGoalsWeek(offset) {
    businessGoalsSelectedWeek = addDaysToDate(businessGoalsSelectedWeek, offset * 7);
    renderBusinessGoalsSheet();
}

function getAllBusinessGoalEntries() {
    return Object.entries(businessGoalsByMonth).flatMap(([month, businesses]) =>
        Object.entries(businesses || {}).flatMap(([businessId, record]) => {
            const normalized = getBusinessGoalRecord(month, businessId);
            return normalized.goals.map(goal => ({ month, businessId, goal }));
        })
    );
}

function renderAllBusinessGoalsWeek() {
    const goalEntries = getAllBusinessGoalEntries();
    const overdueGoals = goalEntries.filter(({ goal }) =>
        goal.status !== 'completed' && goal.targetDate <= getLocalDateString(new Date())
    );
    const overdueReview = overdueGoals.length
        ? `<section class="business-goals-overdue" aria-label="Goals past their target date">
               <h3>Goal target-date check-in</h3>
               ${overdueGoals.map(({ month, businessId, goal }) => {
                   const business = categories.find(item => item.categoryId === businessId);
                   return `<article class="business-goal-review">
                               <strong>${escapeHtml(business?.name || 'Business')} · ${escapeHtml(goal.text)} — is this goal complete?</strong>
                               <button type="button" class="btn btn-small" data-goal-action="complete-goal"
                                   data-business-id="${escapeHtml(businessId)}" data-month="${month}"
                                   data-goal-id="${escapeHtml(goal.id)}">Yes, mark complete</button>
                               <label>New target date
                                   <input type="date" min="${escapeHtml(addDaysToDate(goal.targetDate, 1))}"
                                       data-goal-extension-date="${escapeHtml(goal.id)}">
                               </label>
                               <button type="button" class="btn btn-small" data-goal-action="extend-goal"
                                   data-business-id="${escapeHtml(businessId)}" data-month="${month}"
                                   data-goal-id="${escapeHtml(goal.id)}">No, extend goal</button>
                           </article>`;
               }).join('')}
           </section>`
        : '';
    const weekTodos = goalEntries.flatMap(({ month, businessId, goal }) =>
        goal.status === 'completed' ? [] : (goal.todos || [])
            .filter(todo => todo.weekStart === businessGoalsSelectedWeek)
            .map(todo => ({ month, businessId, goal, todo }))
    );
    const groups = getBusinessCategories().map(business => {
        const tasks = weekTodos.filter(item => item.businessId === business.categoryId);
        if (!tasks.length) return '';
        return `<section class="business-goals-week-business">
                    <h4>${escapeHtml(business.icon || '🏢')} ${escapeHtml(business.name)}</h4>
                    <ul class="business-goal-week-list">${tasks.map(({ month, businessId, goal, todo }) => `
                        <li class="${todo.done ? 'done' : ''}">
                            <label><input type="checkbox" data-goal-action="toggle-todo" data-month="${month}"
                                data-business-id="${escapeHtml(businessId)}" data-goal-id="${escapeHtml(goal.id)}"
                                data-item-id="${escapeHtml(todo.id)}" ${todo.done ? 'checked' : ''}>
                                <span><strong>${escapeHtml(goal.text)}:</strong> ${escapeHtml(todo.text)}</span></label>
                        </li>`).join('')}</ul>
                </section>`;
    }).join('');
    return `${overdueReview}<section class="business-goals-all-week" aria-label="All business todos this week">
                <div class="business-goals-week-heading">
                    <h3>All-business weekly calendar</h3>
                    <div class="business-goals-week-controls">
                        <button type="button" class="calendar-nav" data-goal-action="shift-week" data-offset="-1" aria-label="Previous week">‹</button>
                        <strong>Week of ${escapeHtml(formatBusinessGoalWeek(businessGoalsSelectedWeek))}</strong>
                        <button type="button" class="calendar-nav" data-goal-action="shift-week" data-offset="1" aria-label="Next week">›</button>
                        <button type="button" class="btn btn-primary btn-small" data-goal-action="save-all"
                            ${businessGoalsDirtyMonths.size ? '' : 'disabled'}>Save changes</button>
                    </div>
                </div>
                <p class="business-goals-save-status" data-goals-global-status>${businessGoalsDirtyMonths.size ? 'Unsaved changes' : ''}</p>
                <div class="business-goals-week-businesses">${groups || '<p class="business-goals-empty">No business todos scheduled for this week.</p>'}</div>
            </section>`;
}

function shiftBusinessGoalsTimeline(offset) {
    const tableScroller = document.querySelector('.business-goals-table-scroll');
    const modalContent = document.querySelector('.business-goals-modal');
    const previousScrollLeft = tableScroller?.scrollLeft || 0;
    const previousScrollTop = modalContent?.scrollTop || 0;
    const [year, month] = businessGoalsStartMonth.split('-').map(Number);
    const shiftedStart = new Date(year, month - 1 + offset, 1);
    businessGoalsStartMonth = `${shiftedStart.getFullYear()}-${String(shiftedStart.getMonth() + 1).padStart(2, '0')}`;
    const lastMonth = getBusinessGoalsMonthAt(11);
    if (!businessGoalsOpenMonth || businessGoalsOpenMonth < businessGoalsStartMonth || businessGoalsOpenMonth > lastMonth) {
        businessGoalsOpenMonth = businessGoalsStartMonth;
    }
    renderBusinessGoalsSheet();

    const nextTableScroller = document.querySelector('.business-goals-table-scroll');
    if (nextTableScroller) nextTableScroller.scrollLeft = previousScrollLeft;
    if (modalContent) modalContent.scrollTop = previousScrollTop;
}

function getBusinessGoalsMonthAt(offset) {
    const [year, month] = businessGoalsStartMonth.split('-').map(Number);
    const date = new Date(year, month - 1 + offset, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function getBusinessGoalsForMonth(month, businessId) {
    const [year, monthNumber] = month.split('-').map(Number);
    const monthStart = `${month}-01`;
    const monthEnd = getLocalDateString(new Date(year, monthNumber, 0));
    return getAllBusinessGoalEntries().filter(entry => {
        if (entry.businessId !== businessId) return false;
        const { goal } = entry;
        if (goal.status === 'completed') {
            return goal.createdDate.slice(0, 7) === month || goal.completedAt?.slice(0, 7) === month;
        }
        return goal.createdDate <= monthEnd && goal.targetDate >= monthStart;
    });
}

function getBusinessGoalTodosForMonth(goals, month) {
    const [year, monthNumber] = month.split('-').map(Number);
    const monthStart = `${month}-01`;
    const monthEnd = getLocalDateString(new Date(year, monthNumber, 0));
    return goals.flatMap(({ goal }) => (goal.todos || []).filter(todo => {
        const weekEnd = addDaysToDate(todo.weekStart, 6);
        return todo.weekStart <= monthEnd && weekEnd >= monthStart;
    }));
}

function renderBusinessGoalsSheet() {
    const businesses = getBusinessCategories();
    const sheet = document.getElementById('businessGoalsSheet');
    document.getElementById('businessGoalsRange').textContent =
        `${formatMonthDisplay(businessGoalsStartMonth)} – ${formatMonthDisplay(getBusinessGoalsMonthAt(11))}`;
    const focusBusiness = businesses.find(business => business.categoryId === businessGoalsFocusBusinessId);
    const focusLabel = document.getElementById('businessGoalsFocusLabel');
    focusLabel.hidden = !focusBusiness;
    focusLabel.textContent = focusBusiness ? `Focused on ${focusBusiness.name}; all businesses remain in this shared sheet.` : '';
    if (!businesses.length) {
        sheet.innerHTML = '<p class="empty-state">Add a business to start its monthly goals.</p>';
        return;
    }

    const monthKeys = Array.from({ length: 12 }, (_, index) => getBusinessGoalsMonthAt(index));
    const rows = monthKeys.map(month => {
        const monthName = formatMonthDisplay(month);
        const monthGoals = businesses.flatMap(business =>
            getBusinessGoalsForMonth(month, business.categoryId)
        );
        const monthTodos = businesses.flatMap(business =>
            getBusinessGoalTodosForMonth(getBusinessGoalsForMonth(month, business.categoryId), month)
        );
        const panels = businesses.map(business => renderBusinessGoalPanel(month, business)).join('');
        const dirty = businessGoalsDirtyMonths.has(month);
        return `<section class="business-goals-month ${month === businessGoalsOpenMonth ? 'is-open' : ''}" data-goals-month-section="${month}">
                    <button type="button" class="business-goals-month-toggle" data-goal-action="toggle-month"
                            data-month="${month}" aria-expanded="${month === businessGoalsOpenMonth}">
                        <span class="business-goals-month-name">${escapeHtml(monthName)}</span>
                        <span class="business-goals-month-summary">${monthGoals.length} goals · ${monthTodos.length} weekly tasks</span>
                        <span class="business-goals-month-chevron" aria-hidden="true">${month === businessGoalsOpenMonth ? '−' : '+'}</span>
                    </button>
                    <div class="business-goals-month-details" data-goals-month-details="${month}"
                         ${month === businessGoalsOpenMonth ? '' : 'hidden'}>
                        <div class="business-goals-save-row">
                            <span class="business-goals-save-status" data-goals-status="${month}">${dirty ? 'Unsaved changes · ' : ''}${monthGoals.length} goals across ${businesses.length} businesses</span>
                        </div>
                        <div class="business-goals-business-panels">${panels}</div>
                    </div>
                </section>`;
    }).join('');

    sheet.innerHTML = `${renderAllBusinessGoalsWeek()}<div class="business-goals-month-list">${rows}</div>`;
    if (focusBusiness) {
        sheet.querySelectorAll(`[data-business-id="${CSS.escape(focusBusiness.categoryId)}"]`)
            .forEach(element => element.classList.add('business-goals-focused'));
    }
}

function getBusinessGoalPlannerWeeks(goal) {
    const goalStartWeek = getBusinessGoalWeekStart(goal.createdDate);
    const firstWeek = businessGoalsSelectedWeek < goalStartWeek ? goalStartWeek : businessGoalsSelectedWeek;
    const weeks = [];
    for (let weekStart = firstWeek; weekStart <= goal.targetDate; weekStart = addDaysToDate(weekStart, 7)) {
        weeks.push(weekStart);
    }
    return weeks;
}

function renderBusinessGoalTodo(goalMonth, businessId, goal, todo, editable) {
    return `<li class="business-goal-week-task ${todo.done ? 'done' : ''}">
                ${editable ? `<input type="checkbox" aria-label="Complete ${escapeHtml(todo.text)}"
                    data-goal-action="toggle-todo" data-business-id="${escapeHtml(businessId)}"
                    data-month="${goalMonth}" data-goal-id="${escapeHtml(goal.id)}"
                    data-item-id="${escapeHtml(todo.id)}" ${todo.done ? 'checked' : ''}>` : ''}
                <span>${escapeHtml(todo.text)}</span>
                <small>${escapeHtml(formatBusinessGoalWeek(todo.weekStart))}</small>
                ${editable ? `<button type="button" class="business-goal-remove" data-goal-action="remove-todo"
                    data-business-id="${escapeHtml(businessId)}" data-month="${goalMonth}"
                    data-goal-id="${escapeHtml(goal.id)}" data-item-id="${escapeHtml(todo.id)}"
                    aria-label="Remove ${escapeHtml(todo.text)}">×</button>` : ''}
            </li>`;
}

function renderBusinessGoalPanel(month, business) {
    const goals = getBusinessGoalsForMonth(month, business.categoryId);
    const todos = getBusinessGoalTodosForMonth(goals, month);
    const businessKey = `${month}:${business.categoryId}`;
    const expanded = businessGoalsExpandedBusinesses.has(businessKey);
    const goalCards = goals.map(({ month: goalMonth, goal }) => {
        const plannerWeeks = goal.status === 'completed' ? [] : getBusinessGoalPlannerWeeks(goal);
        const plannerWeekSet = new Set(plannerWeeks);
        const plannedWeeks = plannerWeeks.map(weekStart => {
            const weekTodos = goal.todos.filter(todo => todo.weekStart === weekStart);
            return `<section class="business-goal-week">
                        <div class="business-goal-week-heading">
                            <strong>${escapeHtml(formatBusinessGoalWeek(weekStart))}</strong>
                            <span>${weekTodos.filter(todo => todo.done).length}/${weekTodos.length} done</span>
                        </div>
                        <ul class="business-goal-week-list">${weekTodos.length
                            ? weekTodos.map(todo => renderBusinessGoalTodo(goalMonth, business.categoryId, goal, todo, true)).join('')
                            : '<li class="business-goals-empty">No tasks planned yet.</li>'}</ul>
                        <form class="business-goal-week-add" data-goal-week-form data-business-id="${escapeHtml(business.categoryId)}"
                              data-month="${goalMonth}" data-goal-id="${escapeHtml(goal.id)}" data-week-start="${weekStart}">
                            <input type="text" maxlength="500" required placeholder="What needs to be done this week?"
                                   aria-label="Todo for week of ${escapeHtml(formatBusinessGoalWeek(weekStart))}">
                            <button type="submit" class="btn btn-small">＋ Add task</button>
                        </form>
                    </section>`;
        }).join('');
        const otherTodos = goal.todos.filter(todo => !plannerWeekSet.has(todo.weekStart));
        const otherWeeks = otherTodos.length
            ? `<details class="business-goal-other-weeks">
                   <summary>Other scheduled weeks (${otherTodos.length})</summary>
                   <ul class="business-goal-week-list">${otherTodos.map(todo =>
                       renderBusinessGoalTodo(goalMonth, business.categoryId, goal, todo, goal.status !== 'completed')
                   ).join('')}</ul>
               </details>`
            : '';
        const completedTodos = goal.status === 'completed'
            ? `<ul class="business-goal-week-list">${goal.todos.map(todo =>
                   renderBusinessGoalTodo(goalMonth, business.categoryId, goal, todo, false)
               ).join('') || '<li class="business-goals-empty">No tasks were added.</li>'}</ul>`
            : '';
        return `<article class="business-goal-card" data-goal-id="${escapeHtml(goal.id)}">
                    <div class="business-goal-card-heading">
                        <div><h4>${escapeHtml(goal.text)}</h4>
                            <span class="business-goal-target-summary">${goal.status === 'completed' ? 'Completed' : `Target ${escapeHtml(formatTodoDate(goal.targetDate))}`}</span>
                        </div>
                        <button type="button" class="business-goal-remove" data-goal-action="remove-goal"
                            data-business-id="${escapeHtml(business.categoryId)}" data-month="${goalMonth}"
                            data-goal-id="${escapeHtml(goal.id)}" aria-label="Remove goal">×</button>
                    </div>
                    ${goal.status === 'completed' ? '' : `<label class="business-goal-target">Target date
                        <input type="date" min="${escapeHtml(goal.createdDate)}" value="${escapeHtml(goal.targetDate)}"
                            data-goal-target-date data-business-id="${escapeHtml(business.categoryId)}"
                            data-month="${goalMonth}" data-goal-id="${escapeHtml(goal.id)}">
                    </label>`}
                    ${goal.extensions.length ? `<p class="business-goal-extension-history">Extended from: ${goal.extensions.map(date => escapeHtml(date)).join(' · ')}</p>` : ''}
                    ${goal.status === 'completed'
                        ? `<p class="business-goal-completed">Completed ${escapeHtml(goal.completedAt || '')}</p>${completedTodos}`
                        : `<h5 class="business-goal-planner-title">Weekly plan · ${plannerWeeks.length} weeks until target</h5>
                           <p class="business-goal-planner-hint">Scroll through the weeks and add tasks toward this goal.</p>
                           <div class="business-goal-planner">${plannedWeeks || '<p class="business-goals-empty">No planning weeks remain before this target date.</p>'}</div>
                           ${otherWeeks}`}
                </article>`;
    }).join('');
    return `<section class="business-goal-panel ${business.categoryId === businessGoalsFocusBusinessId ? 'business-goals-focused' : ''}"
                     data-business-id="${escapeHtml(business.categoryId)}">
                <button type="button" class="business-goals-business-toggle" data-goal-action="toggle-business"
                        data-month="${month}" data-business-id="${escapeHtml(business.categoryId)}"
                        aria-expanded="${expanded}">
                    <span class="business-goals-business-title">${escapeHtml(business.icon || '🏢')} ${escapeHtml(business.name)}</span>
                    <span class="business-goals-business-summary">${goals.length} goals · ${todos.length} weekly tasks</span>
                    <span class="business-goals-month-chevron" aria-hidden="true">${expanded ? '−' : '+'}</span>
                </button>
                <div class="business-goals-business-content" data-goals-business-details="${businessKey}" ${expanded ? '' : 'hidden'}>
                    <div class="business-goal-add-prompt">
                        <div><strong>Ready to plan something?</strong><span>Create a goal and map out the first weekly actions.</span></div>
                        <button type="button" class="btn btn-primary" data-goal-action="add-goal"
                            data-business-id="${escapeHtml(business.categoryId)}" data-month="${month}">＋ Create goal</button>
                    </div>
                    <div class="business-goal-cards">${goalCards || '<p class="business-goals-empty">No goals for this month yet. Add one above.</p>'}</div>
                </div>
            </section>`;
}

function markBusinessGoalsDirty(month) {
    businessGoalsDirtyMonths.add(month);
    const status = document.querySelector(`[data-goals-status="${month}"]`);
    if (status) status.textContent = 'Unsaved changes';
    const globalStatus = document.querySelector('[data-goals-global-status]');
    if (globalStatus) globalStatus.textContent = 'Unsaved changes';
    document.querySelector('[data-goal-action="save-all"]')?.removeAttribute('disabled');
}

function getBusinessGoalPanelRecord(button) {
    return getBusinessGoalRecord(button.dataset.month, button.dataset.businessId);
}

function handleBusinessGoalsClick(event) {
    const button = event.target.closest('[data-goal-action]');
    if (!button) return;
    const action = button.dataset.goalAction;
    const month = button.dataset.month;
    if (action === 'shift-week') {
        shiftBusinessGoalsWeek(Number(button.dataset.offset));
        return;
    }
    if (action === 'toggle-month') {
        const details = document.querySelector(`[data-goals-month-details="${month}"]`);
        details.hidden = !details.hidden;
        businessGoalsOpenMonth = details.hidden ? null : month;
        button.setAttribute('aria-expanded', String(!details.hidden));
        button.querySelector('.business-goals-month-chevron').textContent = details.hidden ? '+' : '−';
        button.closest('.business-goals-month').classList.toggle('is-open', !details.hidden);
        return;
    }
    if (action === 'toggle-business') {
        const key = `${month}:${button.dataset.businessId}`;
        if (businessGoalsExpandedBusinesses.has(key)) {
            businessGoalsExpandedBusinesses.delete(key);
        } else {
            businessGoalsExpandedBusinesses.add(key);
        }
        renderBusinessGoalsSheet();
        return;
    }
    if (action === 'save-month' || action === 'save-all') {
        saveAllBusinessGoals();
        return;
    }
    if (action === 'add-goal') {
        const business = categories.find(item => item.categoryId === button.dataset.businessId);
        if (business) openBusinessGoalCreateSheet(month, business);
        return;
    }
    if (action === 'complete-goal') {
        const goal = getBusinessGoalPanelRecord(button).goals.find(item => item.id === button.dataset.goalId);
        if (goal) {
            goal.status = 'completed';
            goal.completedAt = getLocalDateString(new Date());
        }
        markBusinessGoalsDirty(month);
        renderBusinessGoalsSheet();
        return;
    }
    if (action === 'extend-goal') {
        const goal = getBusinessGoalPanelRecord(button).goals.find(item => item.id === button.dataset.goalId);
        const targetDate = button.closest('.business-goal-review').querySelector('[data-goal-extension-date]').value;
        if (!goal) return;
        if (!targetDate || targetDate <= goal.targetDate) {
            alert('Choose a new target date after the current target date.');
            return;
        }
        goal.extensions.push(goal.targetDate);
        goal.targetDate = targetDate;
        goal.status = 'active';
        delete goal.completedAt;
        markBusinessGoalsDirty(month);
        renderBusinessGoalsSheet();
        return;
    }
    if (action === 'remove-goal') {
        const record = getBusinessGoalPanelRecord(button);
        record.goals = record.goals.filter(goal => goal.id !== button.dataset.goalId);
        markBusinessGoalsDirty(month);
        renderBusinessGoalsSheet();
        return;
    }
    if (action === 'remove-todo') {
        const record = getBusinessGoalPanelRecord(button);
        const goal = record.goals.find(item => item.id === button.dataset.goalId);
        if (goal) goal.todos = goal.todos.filter(todo => todo.id !== button.dataset.itemId);
        markBusinessGoalsDirty(month);
        renderBusinessGoalsSheet();
    }
}

function handleBusinessGoalWeekSubmit(event) {
    const form = event.target.closest('form[data-goal-week-form]');
    if (!form) return;
    event.preventDefault();
    const { month, businessId, goalId, weekStart } = form.dataset;
    const text = form.querySelector('input').value.trim();
    const goal = getBusinessGoalRecord(month, businessId).goals.find(item => item.id === goalId);
    if (!goal || goal.status === 'completed' || !text) return;
    if (weekStart < getBusinessGoalWeekStart(goal.createdDate) || weekStart > goal.targetDate) {
        alert('Choose a week between the goal start and its target date.');
        return;
    }
    goal.todos.push({ id: crypto.randomUUID(), text, weekStart, done: false });
    markBusinessGoalsDirty(month);
    renderBusinessGoalsSheet();
}

function handleBusinessGoalsChange(event) {
    const { target } = event;
    const month = target.dataset.month;
    const businessId = target.dataset.businessId;
    if (target.matches('[data-goal-action="toggle-todo"]')) {
        const goal = getBusinessGoalRecord(month, businessId).goals.find(item => item.id === target.dataset.goalId);
        const todo = goal?.todos.find(item => item.id === target.dataset.itemId);
        if (todo) {
            todo.done = target.checked;
            target.closest('li')?.classList.toggle('done', todo.done);
            markBusinessGoalsDirty(month);
            renderBusinessGoalsSheet();
        }
        return;
    }
    if (target.matches('[data-goal-target-date]')) {
        const goal = getBusinessGoalRecord(month, businessId).goals.find(item => item.id === target.dataset.goalId);
        if (!goal) return;
        if (!target.value || target.value < goal.createdDate) {
            alert('Choose a target date on or after the goal start date.');
            target.value = goal.targetDate;
            return;
        }
        if (goal.todos.some(todo => todo.weekStart > target.value)) {
            alert('The new target date cannot be before a week that already has todos.');
            target.value = goal.targetDate;
            return;
        }
        if (target.value > goal.targetDate) goal.extensions.push(goal.targetDate);
        goal.targetDate = target.value;
        markBusinessGoalsDirty(month);
        renderBusinessGoalsSheet();
        return;
    }
}

async function saveBusinessGoalsMonth(month) {
    const monthBusinesses = businessGoalsByMonth[month] || {};
    for (const record of Object.values(monthBusinesses)) {
        for (const goal of record.goals || []) {
            if (!goal.text.trim() || !goal.targetDate || goal.targetDate < goal.createdDate) {
                alert('Every goal needs a name and a valid target date.');
                return false;
            }
            for (const todo of goal.todos || []) {
                if (!todo.text.trim() || !todo.weekStart ||
                    todo.weekStart !== getBusinessGoalWeekStart(todo.weekStart) ||
                    todo.weekStart > goal.targetDate) {
                    alert('Each todo needs a task and a week before the goal target date.');
                    return false;
                }
            }
        }
    }
    const result = await saveBusinessGoals(month, businessGoalsByMonth[month] || {});
    if (!result || !result.businesses) return false;
    businessGoalsByMonth[month] = result.businesses;
    businessGoalsDirtyMonths.delete(month);
    return true;
}

async function saveAllBusinessGoals() {
    for (const month of Array.from(businessGoalsDirtyMonths)) {
        if (!await saveBusinessGoalsMonth(month)) {
            renderBusinessGoalsSheet();
            return;
        }
    }
    renderBusinessGoalsSheet();
}

async function handleBusinessCategoryClick(event) {
    const actionButton = event.target.closest('[data-business-action]');
    if (!actionButton) return;
    const businessCard = actionButton.closest('[data-business-id]');
    const businessId = businessCard?.dataset.businessId;
    const business = categories.find(category => category.categoryId === businessId);
    if (!business) return;

    if (actionButton.dataset.businessAction === 'open-goals') {
        openBusinessGoalsSheet(businessId);
        return;
    }

    if (actionButton.dataset.businessAction === 'toggle') {
        const details = businessCard.querySelector('.business-details');
        details.hidden = !details.hidden;
        actionButton.setAttribute('aria-expanded', String(!details.hidden));
        businessCard.classList.toggle('business-card-expanded', !details.hidden);
        return;
    }

    if (actionButton.dataset.businessAction === 'add-transaction') {
        startBusinessTransaction(business, actionButton.dataset.type);
        return;
    }

    if (actionButton.dataset.businessAction === 'add-category') {
        showAddCategoryModal(actionButton.dataset.type, businessId);
    }
}

function startBusinessTransaction(business, type) {
    businessTransactionContext = {
        businessId: business.categoryId,
        type,
        returnAfterSave: true,
        returnTab: document.querySelector('.tab-btn[data-tab="dashboard"]').classList.contains('active')
            ? 'dashboard'
            : 'categories'
    };
    document.getElementById('transactionLedger').value = `business:${business.categoryId}`;
    document.querySelector(`input[name="type"][value="${type}"]`).checked = true;
    populateCategoryDropdown(type, business.categoryId);
    updateTransactionSubcategories();
    document.getElementById('businessTransactionLabel').textContent =
        `${business.name} · Add ${type}`;
    document.getElementById('businessTransactionContext').hidden = false;
    document.getElementById('date').valueAsDate = new Date();
    document.querySelector('.tab-btn[data-tab="add-transaction"]').click();
    if (document.getElementById('category').options.length <= 1) {
        alert(`Add a ${type} category for ${business.name} before recording a transaction.`);
    }
}

function clearBusinessTransactionContext() {
    businessTransactionContext = null;
    document.getElementById('transactionLedger').value = 'personal';
    document.getElementById('businessTransactionContext').hidden = true;
    document.getElementById('businessTransactionLabel').textContent = '';
    document.querySelector('input[name="type"][value="expense"]').checked = true;
    populateCategoryDropdown('expense');
    updateTransactionSubcategories();
}

function createCategoryCard(cat, parent = null) {
    const limitLabel = parent
        ? `${cat.budgetPeriod === 'yearly' ? 'Yearly' : 'Monthly'} budget: ₹${formatNumber(cat.budgetAmount)}`
            + (cat.budgetPeriod === 'yearly'
                ? ` (₹${formatNumber(cat.monthlyLimit)} per month)`
                : '')
        : cat.type === 'expense' && cat.monthlyLimit > 0
            ? `Monthly limit: ₹${formatNumber(cat.monthlyLimit)}`
            : '';
    const isDriverSalary = cat.type === 'expense' &&
        cat.name.trim().toLocaleLowerCase() === 'salary - driver';

    return `
        <div class="category-list-item ${parent ? 'subcategory-list-item' : ''}" style="border-left-color: ${cat.color}">
            <div class="category-list-info">
                <span class="category-icon">${cat.icon}</span>
                <div class="category-details">
                    <div class="category-name">${parent ? `${parent.name} / ` : ''}${cat.name}</div>
                    ${limitLabel ? `<div class="category-limit">${limitLabel}</div>` : ''}
                </div>
            </div>
            <div class="category-actions">
                ${isDriverSalary ? '<button type="button" class="btn btn-small" data-driver-task>＋ Driver task</button>' : ''}
                <button onclick="editCategory('${cat.categoryId}')" class="btn btn-small">Edit</button>
                <button onclick="confirmDeleteCategory('${cat.categoryId}')" class="btn btn-small btn-danger">Delete</button>
            </div>
        </div>
    `;
}

function showAddCategoryModal(type = 'expense', businessId = '') {
    document.getElementById('categoryModalTitle').textContent = 'Add Category';
    document.getElementById('categoryForm').reset();
    document.getElementById('editCategoryId').value = '';
    document.getElementById('categoryType').value = type;
    document.getElementById('categoryIcon').value = '💰';
    document.getElementById('categoryColor').value = '#4CAF50';
    document.getElementById('budgetPeriod').value = 'monthly';
    populateBusinessCategoryDropdown();
    document.getElementById('categoryBusiness').value = businessId;
    populateParentCategoryDropdown();
    updateCategoryFormFields();
    document.getElementById('categoryModal').classList.add('active');
}

function editCategory(categoryId) {
    const cat = categories.find(c => c.categoryId === categoryId);
    if (!cat) return;

    document.getElementById('categoryModalTitle').textContent = 'Edit Category';
    document.getElementById('editCategoryId').value = categoryId;
    document.getElementById('categoryName').value = cat.name;
    document.getElementById('categoryType').value = cat.type;
    document.getElementById('monthlyLimit').value = cat.monthlyLimit;
    document.getElementById('categoryIcon').value = cat.icon;
    document.getElementById('categoryColor').value = cat.color;
    populateBusinessCategoryDropdown();
    document.getElementById('categoryBusiness').value = cat.businessId || '';
    populateParentCategoryDropdown();
    document.getElementById('parentCategory').value = cat.parentCategoryId || '';
    document.getElementById('budgetPeriod').value = cat.budgetPeriod || 'monthly';
    document.getElementById('budgetAmount').value = cat.budgetAmount || '';
    updateCategoryFormFields();

    document.getElementById('categoryModal').classList.add('active');
}

function populateParentCategoryDropdown() {
    const select = document.getElementById('parentCategory');
    const categoryId = document.getElementById('editCategoryId').value;
    const parents = categories.filter(category =>
        category.type === 'expense' &&
        !category.businessId &&
        !category.parentCategoryId &&
        category.categoryId !== categoryId
    );
    select.innerHTML = '<option value="">No parent (top-level category)</option>' +
        parents.map(parent =>
            `<option value="${parent.categoryId}">${parent.icon} ${parent.name}</option>`
        ).join('');
}

function updateCategoryFormFields() {
    const categoryType = document.getElementById('categoryType').value;
    const businessId = document.getElementById('categoryBusiness').value;
    const isExpense = categoryType === 'expense';
    const isBusinessCategory = categoryType === 'business';
    const isSubcategory = isExpense && !businessId &&
        Boolean(document.getElementById('parentCategory').value);
    document.getElementById('categoryBusinessGroup').hidden = isBusinessCategory;
    document.getElementById('categoryBusiness').disabled = isBusinessCategory;
    document.getElementById('categoryBusiness').required = false;
    document.getElementById('parentCategoryGroup').hidden = !isExpense;
    document.getElementById('parentCategoryGroup').hidden = !isExpense || Boolean(businessId);
    document.getElementById('categoryMonthlyLimitGroup').hidden =
        !isExpense || isSubcategory || Boolean(businessId);
    document.getElementById('subcategoryBudgetGroup').hidden = !isSubcategory;
    document.getElementById('budgetAmount').required = isSubcategory;
}

function populateBusinessCategoryDropdown() {
    const select = document.getElementById('categoryBusiness');
    const selected = select.value;
    const businesses = categories.filter(category => category.type === 'business');
    select.innerHTML = '<option value="">Personal category</option>' +
        businesses.map(business =>
            `<option value="${escapeHtml(business.categoryId)}">${escapeHtml(business.icon)} ${escapeHtml(business.name)}</option>`
        ).join('');
    if (businesses.some(business => business.categoryId === selected)) {
        select.value = selected;
    }
}

async function handleSaveCategory() {
    const categoryId = document.getElementById('editCategoryId').value;
    const name = document.getElementById('categoryName').value;
    const type = document.getElementById('categoryType').value;
    const businessId = type === 'business' ? '' : document.getElementById('categoryBusiness').value;
    const parentCategoryId = type === 'expense'
        ? document.getElementById('parentCategory').value
        : '';
    const monthlyLimit = parseFloat(document.getElementById('monthlyLimit').value) || 0;
    const icon = document.getElementById('categoryIcon').value;
    const color = document.getElementById('categoryColor').value;

    const categoryData = {
        name,
        type,
        monthlyLimit,
        icon,
        color,
        parentCategoryId: parentCategoryId || null,
        businessId: businessId || null
    };
    if (parentCategoryId) {
        categoryData.budgetPeriod = document.getElementById('budgetPeriod').value;
        categoryData.budgetAmount = parseFloat(document.getElementById('budgetAmount').value);
    }

    let result;
    if (categoryId) {
        // Update existing
        categoryData.categoryId = categoryId;
        result = await updateCategory(categoryData);
    } else {
        // Add new
        result = await addCategory(categoryData);
    }

    if (result && !result.error) {
        alert('Category saved successfully!');
        closeCategoryModal();
        await loadCategories();
        await loadCategoriesPage();
        await loadDashboard();
    }
}

async function confirmDeleteCategory(categoryId) {
    if (!confirm('Are you sure you want to delete this category? This cannot be undone.')) {
        return;
    }

    const result = await deleteCategory(categoryId);

    if (result && !result.error) {
        alert('Category deleted successfully!');
        await loadCategories();
        await loadCategoriesPage();
        await loadDashboard();
    }
}

function closeCategoryModal() {
    document.getElementById('categoryModal').classList.remove('active');
}

// ================ UTILITY FUNCTIONS ================

function formatCurrency(amount) {
    return '₹' + formatNumber(amount);
}

function formatCalendarAmount(amount) {
    if (amount >= 100000) {
        return `₹${(amount / 100000).toFixed(amount >= 1000000 ? 0 : 1)}L`;
    }
    if (amount >= 1000) {
        return `₹${(amount / 1000).toFixed(amount >= 10000 ? 0 : 1)}k`;
    }
    return formatCurrency(amount);
}

function formatNumber(num) {
    if (num === null || num === undefined) return '0';
    return parseFloat(num).toLocaleString('en-IN', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2
    });
}

function formatDate(dateString) {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-IN', {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
    });
}

function formatMonthDisplay(monthString) {
    const [year, month] = monthString.split('-');
    const date = new Date(year, month - 1);
    return date.toLocaleDateString('en-IN', {
        year: 'numeric',
        month: 'long'
    });
}

// Close modals on outside click
window.onclick = function(event) {
    const categoryModal = document.getElementById('categoryModal');
    const editModal = document.getElementById('editTransactionModal');
    const halfDoneModal = document.getElementById('halfDoneModal');
    const repeatTodoModal = document.getElementById('repeatTodoModal');

    if (event.target === categoryModal) {
        closeCategoryModal();
    }
    if (event.target === editModal) {
        closeEditTransactionModal();
    }
    if (event.target === halfDoneModal) {
        closeHalfDoneModal();
    }
    if (event.target === repeatTodoModal) {
        closeRepeatTodoModal();
    }
};
