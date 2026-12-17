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
    verbose_logging: true,
}

export function timerSnapshot(stored) {
    return JSON.stringify([stored.timerRevision, ...Object.keys(DEFAULTS)
        .filter(key => key.startsWith('timer_') || key === 'recursive_trash')
        .map(key => stored[`preferences_${key}`] ?? DEFAULTS[key])]);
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
            if (stored?.preferences_verbose_logging !== false) console.warn('Xpunge ESR: saved folder unavailable');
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

export async function importSettings({ format, settings }) {
    if (format !== 'xpunge-esr-1') throw new Error('Unknown settings format');
    const update = { importRevision: crypto.randomUUID(), timerRevision: crypto.randomUUID() };
    for (const [name, fallback] of Object.entries(DEFAULTS)) {
        let value = settings[name];
        // Older backups predate the diagnostics and Trash scope controls.
        if (value === undefined && ['show_badge', 'verbose_logging', 'recursive_trash'].includes(name)) value = fallback;
        if (Array.isArray(fallback)) {
            if (!Array.isArray(value)) throw new Error('Expected folder IDs');
            for (const id of value) {
                if (typeof id !== 'string') throw new Error('Invalid ID');
                const folder = await browser.folders.get(id);
                if (folder.id !== id || (name.endsWith('_accounts') && !folder.isRoot)) {
                    throw new Error('Invalid target');
                }
            }
        } else if (typeof value !== typeof fallback) throw new Error('Invalid value');
        if (name.endsWith('_enabled')) value = false;
        if (name.startsWith('confirm_')) value = true;
        update[`preferences_${name}`] = value;
    }
    await browser.storage.local.set(update);
}