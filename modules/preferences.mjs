const DEFAULTS = {
    empty_trash: false,
    recursive_trash: true,
    empty_junk: false,
    compact_folders: false,
    multi_trash_accounts: [],
    multi_junk_accounts: [],
    multi_compact_folders: [],
    timer_trash_accounts: [],
    timer_junk_accounts: [],
    timer_compact_folders: [],
    timer_interval_enabled: false,
    timer_interval_startup: "0",
    timer_interval_loop: "0",
    timer_absolute_enabled: false,
    timer_absolute: "00:00",
    confirm_single_action: true,
    confirm_multi_action: true,
    show_badge: true,
    verbose_logging: false,
}

const timerNames = Object.keys(DEFAULTS).filter(key => key.startsWith('timer_') || key === 'recursive_trash');
const timerKeys = ['timerRevision', ...timerNames.map(name => `preferences_${name}`)];
const scheduleKeys = [...timerKeys, 'startup', 'lastIntervalRun', 'lastDailySlot', 'preferences_verbose_logging'];

export function readTimerSettings(includeSchedule = false) {
    return browser.storage.local.get(includeSchedule ? scheduleKeys : timerKeys);
}

export function timerSnapshot(stored) {
    return JSON.stringify([stored.timerRevision, ...timerNames.map(name => stored[`preferences_${name}`] ?? DEFAULTS[name])]);
}

export function scheduleSettings(stored) {
    const schedule = {};
    for (const [name, fallback] of Object.entries(DEFAULTS)) {
        if (name.startsWith('timer_') && !Array.isArray(fallback)) {
            schedule[name] = stored[`preferences_${name}`] ?? fallback;
        }
    }
    return schedule;
}

export async function loadPlan(prefix, stored) {
    const plan = { missing: [], recursive_trash: await getPreference('recursive_trash', stored) };
    for (const name of Object.keys(DEFAULTS)) {
        if (name.startsWith(`${prefix}_`) || name === `confirm_${prefix}_action` ||
            (prefix === 'single' && ['empty_junk', 'empty_trash', 'compact_folders'].includes(name))) {
            plan[name] = await getPreference(name, stored, plan.missing);
        }
    }
    return plan;
}

export async function getPreference(name, stored, missing) {
    const key = `preferences_${name}`;
    const value = (stored ?? await browser.storage.local.get(key))[key] ?? DEFAULTS[name];
    if (!Array.isArray(DEFAULTS[name])) return value;
    const folders = [];
    for (const id of new Set(value)) {
        try {
            const folder = await browser.folders.get(id);
            if (folder?.id === id && (!name.endsWith('_accounts') || folder.isRoot)) {
                folders.push(folder);
                continue;
            }
        } catch {
            if (stored?.preferences_verbose_logging === true) console.warn('Xpunge ESR: saved folder unavailable');
        }
        missing?.push({ operation: name, status: 'failed' });
    }
    return folders;
}

export function setPreference(name, value) {
    const update = { [`preferences_${name}`]: value };
    if (name.startsWith('timer_') || name === 'recursive_trash') update.timerRevision = crypto.randomUUID();
    return browser.storage.local.set(update);
}

export async function exportSettings() {
    const stored = await browser.storage.local.get(null);
    const settings = {};
    for (const [name, fallback] of Object.entries(DEFAULTS)) {
        settings[name] = stored[`preferences_${name}`] ?? fallback;
    }
    return { format: 'xpunge-esr-1', settings };
}

function validateSettings(settings) {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('Invalid settings');
    const update = {};
    for (const [name, fallback] of Object.entries(DEFAULTS)) {
        let value = settings[name];
        // Missing scope in an older backup must not enable recursive deletion.
        if (value === undefined && name === 'recursive_trash') value = false;
        if (value === undefined && ['show_badge', 'verbose_logging'].includes(name)) value = fallback;
        if (Array.isArray(fallback)) {
            if (!Array.isArray(value) || value.length > 1000 || value.some(id => typeof id !== 'string' || !id.trim())) {
                throw new Error('Invalid folder list');
            }
            value = [...new Set(value)];
        } else if (typeof value !== typeof fallback) throw new Error('Invalid value');
        if (name === 'timer_absolute' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('Invalid time');
        if (['timer_interval_startup', 'timer_interval_loop'].includes(name) && !/^\d{1,5}$/.test(value)) {
            throw new Error('Invalid interval');
        }
        if (name.endsWith('_enabled')) value = false;
        if (name.startsWith('confirm_')) value = true;
        update[`preferences_${name}`] = value;
    }
    return update;
}

export async function importSettings({ format, settings }) {
    if (format !== 'xpunge-esr-1') throw new Error('Unknown settings format');
    const update = validateSettings(settings);
    const roots = new Map();
    for (const [key, ids] of Object.entries(update)) {
        if (!Array.isArray(ids)) continue;
        for (const id of ids) {
            if (!roots.has(id)) {
                const folder = await browser.folders.get(id);
                if (folder?.id !== id) throw new Error('Invalid target');
                roots.set(id, folder.isRoot);
            }
            if (key.endsWith('_accounts') && !roots.get(id)) throw new Error('Expected account');
        }
    }
    await browser.storage.local.set({ ...update, importRevision: crypto.randomUUID(), timerRevision: crypto.randomUUID() });
}