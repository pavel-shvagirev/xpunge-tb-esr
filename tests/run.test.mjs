import test from 'node:test';
import assert from 'node:assert/strict';
import { due, xpungeAccount, xpungeMultiple, handleXpungeTimer } from '../modules/xpunge.mjs';
import { exportSettings, importSettings } from '../modules/preferences.mjs';

function fixture() {
    const state = {};
    const folder = { isRoot: true, accountId: 'a', id: 'a://', path: '/' };
    globalThis.browser = {
        storage: { local: { get: () => state, set: values => Object.assign(state, values) } },
        folders: { get: () => folder },
        browserAction: { setBadgeText: ({ text }) => { state.badge = text; } },
        Xpunge: {},
    };
    return state;
}

test('new installs are inert; restore never enables timers or suppresses prompts', async () => {
    const state = fixture();
    const backup = await exportSettings();
    assert.equal(backup.settings.empty_trash, false);
    assert.equal(backup.settings.timer_interval_enabled, false);
    backup.settings.timer_interval_enabled = true;
    backup.settings.confirm_multi_action = false;
    await importSettings(backup);
    assert.equal(state.preferences_timer_interval_enabled, false);
    assert.ok(state.importRevision && state.timerRevision);
    assert.equal(state.preferences_confirm_multi_action, true);
    backup.settings.multi_compact_folders = ['unknown'];
    await assert.rejects(importSettings(backup));
});

test('Trash scope defaults on and follows settings for Single and Multi', async () => {
    const state = fixture();
    const backup = await exportSettings();
    assert.equal(backup.settings.recursive_trash, true);
    backup.settings.recursive_trash = false;
    await importSettings(backup);
    assert.equal((await exportSettings()).settings.recursive_trash, false);
    const scopes = [];
    browser.Xpunge.emptyTrash = (_folder, _interactive, _verbose, recursive) => {
        scopes.push(recursive);
        return { status: 'success' };
    };
    Object.assign(state, { preferences_empty_trash: true, preferences_multi_trash_accounts: ['a://'],
        preferences_confirm_single_action: false, preferences_confirm_multi_action: false });
    await xpungeAccount(browser.folders.get());
    await xpungeMultiple();
    state.preferences_recursive_trash = true;
    await xpungeMultiple();
    assert.deepEqual(scopes, [false, false, true]);
    for (const prior of [true, false]) {
        state.preferences_recursive_trash = prior;
        delete backup.settings.recursive_trash;
        await importSettings(backup);
        assert.equal(state.preferences_recursive_trash, false);
        backup.settings.recursive_trash = prior;
        await importSettings(backup);
        assert.equal(state.preferences_recursive_trash, prior);
    }
});

test('backups: validate before lookup and resolve each ID once', async () => {
    const state = fixture();
    const backup = await exportSettings();
    const settings = backup.settings;
    settings.multi_junk_accounts = ['a://', 'a://'];
    settings.timer_trash_accounts = ['a://'];
    const get = browser.folders.get;
    let calls = 0;
    browser.folders.get = () => { calls++; return get(); };
    for (const invalid of [{ timer_absolute: '24:00' }, { timer_absolute: '00:60' },
        { timer_interval_loop: '100000' }, { timer_interval_startup: '-1' },
        { recursive_trash: 'false' }, { timer_compact_folders: Array(1001).fill('a://') },
        { timer_compact_folders: [''] }, { timer_compact_folders: [1] }]) {
        await assert.rejects(importSettings({ ...backup, settings: { ...settings, ...invalid } }));
    }
    assert.equal(calls, 0);
    assert.deepEqual(state, {});
    settings.timer_absolute = '23:59';
    settings.timer_interval_loop = '99999';
    await importSettings(backup);
    assert.equal(calls, 1);
    assert.deepEqual(state.preferences_multi_junk_accounts, ['a://']);
});

test('logging requires opt-in, including after legacy import', async () => {
    const state = fixture();
    const backup = await exportSettings();
    assert.equal(backup.settings.verbose_logging, false);
    backup.settings.verbose_logging = true;
    backup.settings.show_badge = false;
    await importSettings(backup);
    assert.equal((await exportSettings()).settings.verbose_logging, true);
    assert.equal(state.preferences_show_badge, false);
    delete backup.settings.show_badge;
    delete backup.settings.verbose_logging;
    await importSettings(backup);
    assert.equal(state.preferences_show_badge, true);
    assert.equal(state.preferences_verbose_logging, false);
});

test('Single and Multi show the effective Trash scope only when selected', async () => {
    const state = fixture();
    browser.accounts = { get: () => ({ name: 'A' }) };
    browser.i18n = { getMessage: key => key };
    const prompts = [];
    browser.Xpunge.confirm = (_title, body) => { prompts.push(body); return false; };
    for (const scope of [true, false, null]) {
        state.preferences_empty_trash = scope !== null;
        state.preferences_multi_trash_accounts = scope === null ? [] : ['a://'];
        state.preferences_recursive_trash = scope;
        await xpungeAccount(browser.folders.get());
        await xpungeMultiple();
    }
    assert.equal(prompts.length, 6);
    for (const message of prompts.slice(0, 2)) assert.match(message, /esr_deleteTree/);
    for (const message of prompts.slice(2, 4)) assert.match(message, /esr_deleteDirect/);
    for (const message of prompts.slice(4)) assert.doesNotMatch(message, /esr_delete/);
    assert.equal(state.lastRun, undefined);
});

test('quiet runs still report errors and the badge follows its own preference', async t => {
    const state = fixture();
    const info = t.mock.method(console, 'info', () => {});
    const warn = t.mock.method(console, 'warn', () => {});
    Object.assign(state, { preferences_multi_junk_accounts: ['a://'], preferences_confirm_multi_action: false,
        preferences_show_badge: false });
    let logging;
    browser.Xpunge.emptyJunk = (_target, _interactive, verbose) => {
        logging = verbose;
        return { status: 'failed', code: 2153054241 };
    };
    await xpungeMultiple();
    assert.equal(logging, false);
    assert.equal(state.lastRun.results[0].code, 2153054241);
    assert.equal(state.badge, '');
    assert.equal(info.mock.callCount() + warn.mock.callCount(), 0);
    const { refreshBadge } = await import('../modules/xpunge.mjs');
    state.preferences_show_badge = true;
    await refreshBadge();
    assert.equal(state.badge, '!');
    state.preferences_show_badge = false;
    await refreshBadge();
    assert.equal(state.badge, '');
});

test('timer and manual entry share a gate; failed removal stops compaction', async () => {
    const state = fixture();
    state.preferences_multi_junk_accounts = ['a://', 'a://'];
    state.preferences_multi_compact_folders = ['a://'];
    state.preferences_confirm_multi_action = false;
    let deleted = 0;
    browser.Xpunge.emptyJunk = () => { deleted++; return { status: 'failed' }; };
    const run = xpungeMultiple();
    assert.equal(await handleXpungeTimer(), 'busy');
    await run;
    assert.equal(deleted, 1);
    assert.deepEqual(state.lastRun.results.map(r => r.status), ['failed', 'skipped']);
    assert.equal(state.lastRun.results[1].reason, 'previous');
    assert.equal(state.badge, '!');
});

test('four accounts: missing Junk does not block selected Trash or compaction', async () => {
    const state = fixture();
    const ids = ['a', 'b', 'c', 'd'];
    state.preferences_confirm_multi_action = false;
    state.preferences_multi_junk_accounts = ids;
    state.preferences_multi_trash_accounts = ids;
    state.preferences_multi_compact_folders = ids;
    browser.folders.get = id => ({ id, accountId: id, isRoot: true });
    const calls = [];
    browser.Xpunge.emptyJunk = f => f.id === 'b' ? { status: 'skipped', reason: 'missing' } : { status: 'success' };
    browser.Xpunge.emptyTrash = f => { calls.push(f.id); return { status: 'success' }; };
    browser.Xpunge.compact = f => { calls.push(f.id); return { status: 'success' }; };
    await xpungeMultiple();
    assert.deepEqual(calls, [...ids, ...ids]);
    assert.equal(state.lastRun.results[1].status, 'notApplicable');
    assert.equal(state.badge, '');
});

test('interval starts at startup, not the Unix epoch', () => {
    const prefs = { timer_interval_enabled: true, timer_interval_loop: '5', timer_interval_startup: '0' };
    assert.equal(due(prefs, 600001, 600000, 0), false);
    assert.equal(due(prefs, 900000, 600000, 0), true);
    prefs.timer_interval_loop = '-1';
    assert.equal(due(prefs, 900000, 600000, 0), false);
});

function scheduled() {
    const state = fixture();
    Object.assign(state, { startup: 1, lastTimerRun: 0, preferences_timer_interval_enabled: true,
        preferences_timer_interval_loop: '1', preferences_timer_junk_accounts: ['a://'],
        preferences_timer_trash_accounts: ['a://'] });
    browser.storage.local.get = () => structuredClone(state);
    return state;
}

test('timer honors the same Trash scope as manual cleanup', async () => {
    for (const recursive of [true, false]) {
        const state = scheduled();
        state.preferences_timer_junk_accounts = [];
        state.preferences_recursive_trash = recursive;
        const calls = [];
        browser.Xpunge.emptyTrash = (_folder, manual, verbose, scope) => {
            calls.push([manual, verbose, scope]);
            return { status: 'success' };
        };
        await handleXpungeTimer();
        assert.deepEqual(calls, [[false, false, recursive]]);
    }
});

test('Multi resolves each account once per confirmation', async () => {
    const state = fixture();
    state.preferences_multi_junk_accounts = state.preferences_multi_trash_accounts = ['a://'];
    let lookups = 0;
    browser.accounts = { get: () => ({ name: `Account ${++lookups}` }) };
    browser.i18n = { getMessage: (_key, args) => args?.join("|") ?? "" };
    const prompts = [];
    browser.Xpunge.confirm = (_title, lines) => { prompts.push(lines); return false; };
    await xpungeMultiple();
    await xpungeMultiple();
    assert.equal(lookups, 2);
    assert.deepEqual(prompts.map(body => body.split('|').slice(0, 2)), [1, 2].map(n =>
        Array(2).fill(`\n - Account ${n}`)));
});

test('timer reads only selected keys and rechecks the revision', async () => {
    const state = scheduled();
    const reads = [];
    browser.storage.local.get = keys => {
        reads.push(keys);
        return Object.fromEntries((keys ?? Object.keys(state)).map(key => [key, state[key]]));
    };
    browser.Xpunge.emptyJunk = () => {
        state.timerRevision = 'changed';
        return { status: 'success' };
    };
    await handleXpungeTimer();
    assert.equal(state.lastRun.results.at(-1).status, 'cancelled');
    assert.deepEqual(reads.pop(), ['preferences_show_badge', 'lastRun']);
    assert.ok(reads.every(keys => Array.isArray(keys) && !keys.includes('lastRun')));
});

test('missing Junk never expands an unattended plan', async () => {
    const state = scheduled();
    let calls = 0;
    browser.Xpunge.emptyJunk = () => ({ status: 'skipped', reason: 'missing' });
    browser.Xpunge.emptyTrash = () => { calls++; return { status: 'success' }; };
    await handleXpungeTimer();
    assert.equal(calls, 0);
    assert.equal(state.lastRun.results.at(-1).reason, 'previous');
    assert.equal(state.badge, '!');
});

for (const phase of ['lookup', 'between operations']) {
    test(`timer changes during ${phase} invalidate remaining targets`, async () => {
        const state = scheduled();
        const calls = [];
        const lookup = browser.folders.get;
        browser.folders.get = id => {
            if (phase === 'lookup') state.preferences_timer_interval_enabled = false;
            return lookup(id);
        };
        browser.Xpunge.emptyJunk = () => {
            calls.push('junk');
            state.preferences_timer_trash_accounts = [];
            return { status: 'success' };
        };
        browser.Xpunge.emptyTrash = () => { calls.push('trash'); return { status: 'success' }; };
        await handleXpungeTimer();
        assert.deepEqual(calls, phase === 'lookup' ? [] : ['junk']);
        assert.equal(state.lastRun.results.at(-1).status, 'cancelled');
    });
}

for (const ids of [['missing'], ['missing', 'a://']]) {
    test(`unresolved IDs stop unsafe partial runs (${ids.length} targets)`, async () => {
        const state = fixture();
        state.preferences_multi_junk_accounts = ids;
        state.preferences_confirm_multi_action = false;
        let calls = 0;
        browser.Xpunge.emptyJunk = () => { calls++; return { status: 'success' }; };
        await xpungeMultiple();
        assert.equal(calls, 0);
        assert.equal(state.badge, '!');
        assert.equal(state.lastRun.results[0].status, 'failed');
    });
}

test('off then on cannot revive the old timer plan', async () => {
    const { setPreference } = await import('../modules/preferences.mjs');
    const state = scheduled();
    let calls = 0;
    browser.Xpunge.emptyJunk = async () => {
        await setPreference('timer_interval_enabled', false);
        await setPreference('timer_interval_enabled', true);
        return { status: 'success' };
    };
    browser.Xpunge.emptyTrash = () => { calls++; return { status: 'success' }; };
    await handleXpungeTimer();
    assert.equal(calls, 0);
    assert.equal(state.lastRun.results.at(-1).status, 'cancelled');
});

test('daily and startup schedules are independent and coalesce when both due', async t => {
    t.mock.method(Date, 'now', () => new Date(2026, 9, 1, 10, 15).getTime());
    const state = scheduled();
    const now = new Date(Date.now());
    Object.assign(state, { preferences_timer_absolute_enabled: true,
        preferences_timer_absolute: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
        preferences_timer_interval_loop: '0', preferences_timer_interval_startup: '5',
        preferences_timer_trash_accounts: [], startup: Date.now() });
    let count = 0;
    browser.Xpunge.emptyJunk = () => { count++; return { status: 'success' }; };
    await handleXpungeTimer();
    assert.equal(count, 1);
    state.startup -= 360000;
    await handleXpungeTimer();
    assert.equal(count, 2);
    await handleXpungeTimer();
    assert.equal(count, 2);
    delete state.lastDailySlot;
    delete state.lastIntervalRun;
    await handleXpungeTimer();
    assert.equal(count, 3);
    assert.ok(state.lastDailySlot);
    assert.equal(state.lastIntervalRun, Date.now());
    await handleXpungeTimer();
    assert.equal(count, 3);
});
