import { getPreference, loadPlan, readTimerSettings, scheduleSettings, timerSnapshot } from './preferences.mjs';

let running = false;
// Runs are serialized. Keep one logging policy through all callbacks of a run.
let verbose = false;

async function exclusive(prefix, task) {
    if (running) {
        if (verbose) console.info(`Xpunge ESR: ${prefix} busy`);
        return 'busy';
    }
    running = true;
    verbose = false;
    try {
        const stored = prefix === 'timer' ? await readTimerSettings(true) : await browser.storage.local.get(null);
        verbose = await getPreference('verbose_logging', stored) === true;
        if (prefix === 'timer') return await task(stored);
        const plan = await loadPlan(prefix, stored);
        if (plan.missing.length) return await report(plan.missing);
        return await task(plan, stored);
    } catch {
        await report([{ operation: 'run', status: 'failed' }]);
        return 'failed';
    } finally {
        running = false;
    }
}

function complete(item) {
    return item.status === 'success' || item.status === 'notApplicable';
}

export async function refreshBadge() {
    const stored = await browser.storage.local.get(['preferences_show_badge', 'lastRun']);
    const enabled = await getPreference('show_badge', stored);
    const incomplete = stored.lastRun?.results.some(item => !complete(item));
    await browser.browserAction.setBadgeText({ text: enabled && incomplete ? '!' : '' });
}

async function report(results) {
    const incomplete = results.filter(item => !complete(item));
    await browser.storage.local.set({ lastRun: { at: Date.now(), results } });
    await refreshBadge();
    if (!verbose) return;
    if (incomplete.length) console.warn(`Xpunge ESR: incomplete run ${JSON.stringify(incomplete)}`);
    else console.info(`Xpunge ESR: run complete ${JSON.stringify(results)}`);
}

async function run(junk, trash, compact, interactive, recursive, snapshot) {
    const plan = { interactive, junk: junk.length, trash: trash.length, compact: compact.length };
    if (verbose) console.info(`Xpunge ESR: plan ${JSON.stringify(plan)}`);
    const results = [];
    const failed = new Set();
    const whole = new Set(compact.filter(f => f.isRoot).map(f => f.accountId));
    for (const [operation, folders] of [['emptyJunk', junk], ['emptyTrash', trash], ['compact', compact]]) {
        for (const folder of folders) {
            const { accountId } = folder;
            if (operation === 'compact' && !folder.isRoot && whole.has(accountId)) {
                if (verbose) console.info(`Xpunge ESR: covered by compactAll ${JSON.stringify({ accountId, path: folder.path })}`);
                continue;
            }
            if (!interactive && timerSnapshot(await readTimerSettings()) !== snapshot) {
                results.push({ operation, accountId, status: 'cancelled' });
                return report(results);
            }
            let result = failed.has(accountId) ? { status: 'skipped', reason: 'previous' }
                : operation === 'emptyTrash' ? await browser.Xpunge.emptyTrash(folder, interactive, verbose, recursive)
                : await browser.Xpunge[operation](folder, interactive, verbose);
            // The account resolved; only its optional Junk role is absent.
            // Do not broaden existing unattended cleanup plans.
            if (interactive && operation === 'emptyJunk' && result.status === 'skipped' && result.reason === 'missing') {
                result = { ...result, status: 'notApplicable' };
            }
            results.push({ operation, accountId, ...result });
            if (result.status === 'timeout') return report(results);
            if (!complete(result)) failed.add(accountId);
        }
    }
    await report(results);
}

export function xpungeAccount(folder) {
    if (!folder?.isRoot) return;
    return exclusive('single', preferences => single(preferences, folder));
}

function trashScope(selected, recursive) {
    if (!selected) return '';
    return `\n\n${browser.i18n.getMessage(recursive ? 'esr_deleteTree' : 'esr_deleteDirect')}`;
}

async function single(preferences, folder) {
    if (preferences.confirm_single_action) {
        const account = await browser.accounts.get(folder.accountId, false);
        if (!account) throw new Error('Cannot confirm target');
        const dialogTitle = browser.i18n.getMessage("xpunge_single_str_confirm_dialog_title");
        const dialogMsg = browser.i18n.getMessage(
            "xpunge_single_str_confirm_msg_body",
            [
                account.name,
                getYesOrNo(preferences.empty_trash),
                getYesOrNo(preferences.empty_junk),
                getYesOrNo(preferences.compact_folders),
            ]
        );
        const scope = trashScope(preferences.empty_trash, preferences.recursive_trash);
        if (!await browser.Xpunge.confirm(dialogTitle, dialogMsg + scope)) {
            if (verbose) console.info('Xpunge ESR: single cancelled before execution');
            return;
        }
    }
    await run(preferences.empty_junk ? [folder] : [], preferences.empty_trash ? [folder] : [],
        preferences.compact_folders ? [folder] : [], true, preferences.recursive_trash);
}

export function xpungeMultiple() {
    return exclusive('multi', multiple);
}

async function multiple(preferences) {
    const { multi_junk_accounts: junk_folders, multi_trash_accounts: trash_folders,
        multi_compact_folders: compact_folders } = preferences;
    if (preferences.confirm_multi_action) {
        const accounts = new Map();
        const dialogTitle = browser.i18n.getMessage("xpunge_multi_str_confirm_dialog_title");
        const dialogMsg = browser.i18n.getMessage(
            "xpunge_multi_str_confirm_msg_body",
            [
                await prettyPrintFolderList(accounts, trash_folders),
                await prettyPrintFolderList(accounts, junk_folders),
                await prettyPrintFolderList(accounts, compact_folders, true),
            ]
        );
        const scope = trashScope(trash_folders.length, preferences.recursive_trash);
        if (!await browser.Xpunge.confirm(dialogTitle, dialogMsg + scope)) {
            if (verbose) console.info('Xpunge ESR: multi cancelled before execution');
            return;
        }
    }

    await run(junk_folders, trash_folders, compact_folders, true, preferences.recursive_trash);
}

function deadlines(prefs, now, startup, lastInterval, lastDaily) {
    const date = new Date(now);
    const clock = [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
    const day = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
    const slot = `${day}T${clock}`;
    const updates = {};
    if (prefs.timer_absolute_enabled && prefs.timer_absolute === clock && lastDaily !== slot) {
        updates.lastDailySlot = slot;
    }
    const { timer_interval_startup: delay, timer_interval_loop: loop } = prefs;
    if (prefs.timer_interval_enabled && [delay, loop].every(value => /^\d+$/.test(value))) {
        const minutes = !lastInterval && Number(delay) ? Number(delay) : Number(loop);
        if (minutes > 0 && now - (lastInterval || startup) >= minutes * 60000) {
            updates.lastIntervalRun = now;
        }
    }
    return updates;
}

export function due(prefs, now, startup, lastInterval, lastDaily) {
    return Object.keys(deadlines(prefs, now, startup, lastInterval, lastDaily)).length > 0;
}

export function handleXpungeTimer() {
    return exclusive('timer', async stored => {
        const now = Date.now();
        const updates = deadlines(scheduleSettings(stored), now, stored.startup ?? now,
            stored.lastIntervalRun, stored.lastDailySlot);
        if (!Object.keys(updates).length) return;
        const snapshot = timerSnapshot(stored);
        const prefs = await loadPlan('timer', stored);
        if (timerSnapshot(await readTimerSettings()) !== snapshot) {
            return report([{ operation: 'timer', status: 'cancelled' }]);
        }
        await browser.storage.local.set(updates);
        if (prefs.missing.length) return report(prefs.missing);
        await run(prefs.timer_junk_accounts, prefs.timer_trash_accounts, prefs.timer_compact_folders,
            false, prefs.recursive_trash, snapshot);
    });
}

function getYesOrNo(value) {
    return browser.i18n.getMessage(value ? "xpunge_str_yes" : "xpunge_str_no");
}

async function prettyPrintFolderList(accounts, folders, isForCompacting = false) {
    if (folders.length == 0) {
        return ""
    }
    const list = [];
    for (const folder of folders) {
        try {
            if (!accounts.has(folder.accountId)) {
                accounts.set(folder.accountId, await browser.accounts.get(folder.accountId, false));
            }
            const account = accounts.get(folder.accountId);
            if (folder.isRoot) {
                if (isForCompacting) {
                    list.push(` - ${account.name} ${browser.i18n.getMessage("xpunge_multi_str_compact_whole")}`)
                } else {
                    list.push(` - ${account.name}`)
                }
            } else {
                list.push(` - ${folder.name} @ ${account.name}`)
            }
        } catch {
            throw new Error('Cannot confirm target');
        }
    }
    return `\n${list.join("\n")}`;
}