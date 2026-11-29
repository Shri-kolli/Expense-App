// API Helper Functions

async function apiRequest(endpoint, method = 'GET', body = null) {
    if (!isApiConfigured()) {
        console.error('API not configured yet');
        alert('Please configure your API endpoint in config.js');
        return null;
    }

    const options = {
        method,
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${await getAuthorizationToken()}`
        }
    };

    if (body) {
        options.body = JSON.stringify(body);
    }

    try {
        const response = await fetch(getApiUrl(endpoint), options);
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.error || `Request failed (${response.status})`);
        }
        return data;
    } catch (error) {
        console.error('API Error:', error);
        alert('Error communicating with server: ' + error.message);
        return null;
    }
}

// Categories API
async function getCategories() {
    return await apiRequest(API_CONFIG.endpoints.categories);
}

async function addCategory(categoryData) {
    return await apiRequest(API_CONFIG.endpoints.categories, 'POST', categoryData);
}

async function updateCategory(categoryData) {
    return await apiRequest(API_CONFIG.endpoints.categories, 'PUT', categoryData);
}

async function deleteCategory(categoryId) {
    return await apiRequest(API_CONFIG.endpoints.categories, 'DELETE', { categoryId });
}

// Business goals are stored separately from household Todo.
async function getBusinessGoals() {
    return await apiRequest('/api/business-goals');
}

async function saveBusinessGoals(month, businesses) {
    return await apiRequest('/api/business-goals', 'PUT', { month, businesses });
}

// Jewellery inventory API
async function getJewelryInventory() {
    return await apiRequest('/api/jewelry');
}

async function unlockJewelry(pin) {
    return await apiRequest('/api/jewelry/unlock', 'POST', { pin });
}

async function saveJewelryInventory(inventory, pin) {
    return await apiRequest('/api/jewelry', 'PUT', { inventory, pin });
}

// Transactions API
async function getTransactions(month = null, businessId = null, includeBusiness = false) {
    let endpoint = API_CONFIG.endpoints.transactions;
    const query = new URLSearchParams();
    if (month) query.set('month', month);
    if (businessId) query.set('businessId', businessId);
    if (includeBusiness) query.set('includeBusiness', 'true');
    const queryString = query.toString();
    if (queryString) {
        endpoint += `?${queryString}`;
    }
    return await apiRequest(endpoint);
}

async function addTransaction(transactionData) {
    return await apiRequest(API_CONFIG.endpoints.transactions, 'POST', transactionData);
}

async function updateTransaction(transactionData) {
    return await apiRequest(API_CONFIG.endpoints.transactions, 'PUT', transactionData);
}

async function deleteTransaction(transactionId) {
    return await apiRequest(API_CONFIG.endpoints.transactions, 'DELETE', { transactionId });
}

// Household todos API
async function getTodosForMonth(month) {
    return await apiRequest(`/api/todos?month=${encodeURIComponent(month)}`);
}

async function getTodoReward(month) {
    return await apiRequest(`/api/todos/reward?month=${encodeURIComponent(month)}`);
}

async function getTodoOverrides() {
    return await apiRequest('/api/todos/overrides');
}

async function addTodo(todoData) {
    return await apiRequest('/api/todos', 'POST', todoData);
}

async function updateTodo(todoData) {
    return await apiRequest('/api/todos', 'PUT', todoData);
}

async function deleteTodo(todoData) {
    return await apiRequest('/api/todos', 'DELETE', todoData);
}

async function markTodoHalfDone(todoData) {
    return await apiRequest('/api/todos/half-done', 'POST', todoData);
}

async function getRepeatTodos(date) {
    return await apiRequest(`/api/todos/repeat?date=${encodeURIComponent(date)}`);
}

async function getRepeatTodosForMonth(month) {
    return await apiRequest(`/api/todos/repeat?month=${encodeURIComponent(month)}`);
}

async function addRepeatTodo(todoData) {
    return await apiRequest('/api/todos/repeat', 'POST', todoData);
}

async function updateRepeatTodo(todoData) {
    return await apiRequest('/api/todos/repeat', 'PUT', todoData);
}

async function deleteRepeatTodo(todoData) {
    return await apiRequest('/api/todos/repeat', 'DELETE', todoData);
}

async function updateRepeatTodoStatus(todoData) {
    return await apiRequest('/api/todos/repeat/status', 'PUT', todoData);
}

// Summary API
async function getMonthlySummary(month = null) {
    let endpoint = API_CONFIG.endpoints.summary;
    if (month) {
        endpoint += `?month=${month}`;
    }
    return await apiRequest(endpoint);
}

// Initialize default data
async function initializeDefaultData() {
    return await apiRequest(API_CONFIG.endpoints.initialize, 'POST');
}
