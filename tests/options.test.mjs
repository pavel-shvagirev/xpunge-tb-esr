import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const html = readFileSync('options/options.html', 'utf8');
const source = readFileSync('options/options.js', 'utf8').replace(/^import .*$/gm, '');

test('settings layout keeps backup controls below the panels and separates actions', () => {
    assert.match(html, /type="checkbox" data-preference="recursive_trash"/);
    assert.ok(html.indexOf('id="export"') > html.indexOf('id="settingsPanel"'));
    assert.doesNotMatch(html, /style=|<pre /);
    assert.equal(html.match(/<button [^>]*role="tab"/g)?.length, 4);
    assert.equal(html.match(/<th scope="col"/g)?.length, 6);
    assert.equal(html.match(/<\/mail-folder-picker>/g)?.length, 2);
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
    assert.equal(new Set(ids).size, ids.length);
    for (const locale of ['en-US', 'ru']) {
        const messages = JSON.parse(readFileSync(`_locales/${locale}/messages.json`, 'utf8'));
        for (const [, key] of html.matchAll(/__MSG_(.*?)__/g)) assert.ok(messages[key], key);
    }
});

async function page() {
    const nodes = new Map();
    function get(key) {
        if (!nodes.has(key)) nodes.set(key, { addEventListener(type, fn) { this[type] = fn; } });
        return nodes.get(key);
    }
    const saved = [];
    const scope = { navigator: { locks: { request: (_key, fn) => fn() } }, registerMailFolderPicker() {}, i18n: { updateDocument() {} },
        document: { querySelector: get, getElementById: get, querySelectorAll: key => get(key).items ?? [] },
        browser: { accounts: { list: () => [] }, storage: { local: { get: () => ({}) },
            onChanged: { addListener(fn) { scope.change = fn; },
                removeListener(fn) { assert.equal(fn, scope.change); scope.change = null; } } } },
        setPreference: (name, value) => saved.push([name, ...value]),
        addEventListener(type, fn) { scope[type] = fn; } };
    vm.runInNewContext(source, scope);
    await scope.load();
    return { get, saved, change: scope.change, scope };
}

test('all packaged locales describe scope, exports and failed saves', () => {
    for (const locale of ['da', 'de', 'el', 'en-US', 'fr-FR', 'it', 'ja', 'ru']) {
        const messages = JSON.parse(readFileSync(`_locales/${locale}/messages.json`, 'utf8'));
        for (const key of ['esr_deleteTree', 'esr_deleteDirect', 'esr_exportPrivacy', 'esr_saveFailed']) {
            assert.ok(messages[key]?.message, `${locale}: ${key}`);
        }
    }
    assert.equal(html.match(/aria-describedby="exportPrivacy"/g)?.length, 2);
});

test('another page removing an account clears the selection before the next save', async () => {
    const { get, change, scope, saved } = await page();
    const boxes = ['a', 'b'].map(id => ({ checked: id === 'a', getAttribute: () => id }));
    get('[data-timer-trash-id]').items = boxes;
    change({ preferences_timer_trash_accounts: { oldValue: ['a'], newValue: [] } }, 'local');
    assert.equal(boxes[0].checked, false);
    boxes[1].checked = true;
    await scope.editTargets('timer_trash_accounts', ['b'], true);
    assert.deepEqual(saved, [['timer_trash_accounts', 'b']]);
});

test('a stale options page never writes its old list over another edit', async () => {
    const first = await page();
    const second = await page();
    const values = { preferences_timer_trash_accounts: ['a'] };
    for (const { scope } of [first, second]) {
        scope.browser.storage.local.get = () => values;
        scope.setPreference = (key, ids) => { values[`preferences_${key}`] = [...ids]; };
    }
    await first.scope.editTargets('timer_trash_accounts', ['a'], false);
    await second.scope.editTargets('timer_trash_accounts', ['b'], true);
    assert.deepEqual(values.preferences_timer_trash_accounts, ['b']);
});

test('failed timer disable restores saved state and warns the user', async () => {
    const { get, scope } = await page();
    scope.setPreference = () => Promise.reject(new Error('storage'));
    scope.getPreference = () => true;
    scope.browser.i18n = { getMessage: key => key };
    const input = { dataset: { preference: 'timer_interval_enabled', type: 'checkbox' }, checked: false };
    await scope.savePref(input);
    assert.equal(input.checked, true);
    assert.equal(get('#saveError').textContent, 'esr_saveFailed');
});

test('download the displayed results without settings', async () => {
    const { scope, get, change } = await page();
    const run = { at: 100, results: [{ operation: 'emptyTrash', status: 'deferred', reason: 'pending' }] };
    let file;
    let name;
    scope.URL = { createObjectURL(blob) { file = blob; } };
    scope.Blob = Blob;
    scope.setTimeout = () => {};
    scope.browser.i18n = { getMessage: key => key };
    scope.document.createElement = () => ({ dataset: {}, append() {}, click() { name = this.download; } });
    Object.assign(get('#lastRun'), { replaceChildren() {}, append() {} });
    change({ lastRun: { newValue: run } }, 'local');
    get('#saveReport').onclick();
    assert.equal(name, 'xpunge-esr-report.json');
    assert.deepEqual(JSON.parse(await file.text()), run);
});

test('options release the storage listener on pagehide', async () => {
    const { scope, change } = await page();
    scope.pagehide();
    assert.equal(scope.change, null);
    scope.pageshow({ persisted: true });
    assert.equal(scope.change, change);
});

test('arrow keys wrap tabs and keep only one panel visible', async () => {
    const { get } = await page();
    const list = get('tabList');
    list.children = ['single', 'multi', 'timer', 'settings'].map(name => {
        const panel = get(`${name}Panel`);
        panel.setAttribute = (key, value) => { panel[key] = value; };
        return { getAttribute: () => `${name}Panel`, focus() { this.focused = true; },
            setAttribute(key, value) { this[key] = value; } };
    });
    list.keydown({ currentTarget: list, target: list.children[0], type: 'keydown',
        key: 'ArrowLeft', preventDefault() {} });
    assert.deepEqual(list.children.map(tab => tab.tabIndex), [-1, -1, -1, 0]);
    assert.equal(get('settingsPanel')['aria-hidden'], false);
    assert.equal(get('singlePanel')['aria-hidden'], true);
    assert.ok(list.children[3].focused);
});

test('native picker retains the full path and ID for duplicate names', async () => {
    let Picker;
    const select = { setAttribute() {}, options: [], add(item) { this.options.push(item); } };
    const scope = {
        HTMLElement: class { appendChild(node) { this.firstElementChild = node; } },
        Option: class { constructor() { this.dataset = {}; } },
        customElements: { get() {}, define(_tag, ctor) { Picker = ctor; } },
        document: { createElement: () => select },
        browser: { i18n: { getMessage: () => 'Choose' },
            accounts: { list: () => ['A', 'B'].map(name => ({ name, rootFolder: { id: name } })) },
            folders: { getSubFolders: id => id.length === 1 ? [{ id: id + '/X', name: 'X' }] : [] } },
    };
    const pickerSource = readFileSync('modules/folderPicker.mjs', 'utf8').replace('export function', 'function');
    vm.runInNewContext(pickerSource + '\nregisterMailFolderPicker();', scope);
    const picker = new Picker();
    picker.connectedCallback();
    await new Promise(resolve => setImmediate(resolve));
    select.selectedOptions = [select.options.at(-1)];
    assert.equal(picker.selectedFolderInfo.folderId, 'B/X');
    assert.equal(picker.selectedFolderInfo.path, 'B / X');
});

test('a rejected menu change restores the actual timer switch', async () => {
    const entries = new Map();
    const menus = { create: item => entries.set(item.id, item), onShown: { addListener() {} },
        update: (id, fields) => Object.assign(entries.get(id), fields) };
    const scope = { browser: { menus, i18n: { getMessage: key => key }, storage: { onChanged: { addListener() {} } } },
        getPreference: () => true, setPreference: () => { throw new Error('storage'); } };
    const menuSource = readFileSync('modules/menus.mjs', 'utf8')
        .replace(/import [^;]+;/g, '').replace('export async', 'async');
    vm.runInNewContext(menuSource, scope);
    await scope.createMenuEntries();
    for (const item of entries.values()) {
        if (item.type !== 'checkbox') continue;
        item.checked = true;
        await item.onclick({ checked: true, menuItemId: item.id });
        assert.equal(item.checked, false);
        assert.match(item.title, /esr_saveFailed/);
    }
});

test('open options follow timer changes from the menu', async () => {
    const { get, change } = await page();
    for (const key of ['timer_absolute_enabled', 'timer_interval_enabled']) {
        for (const enabled of [true, false]) {
            change({ [`preferences_${key}`]: { newValue: enabled } }, 'local');
            assert.equal(get(`[data-preference="${key}"]`).checked, enabled);
        }
    }
});

test('import invalidates another open settings page', async () => {
    const { scope, change } = await page();
    let reloads = 0;
    scope.location = { reload() { reloads++; } };
    scope.document.body = {};
    change({ importRevision: { newValue: 'next' } }, 'local');
    assert.equal(reloads, 1);
    assert.equal(scope.document.body.inert, true);
});

for (const prefix of ['multi', 'timer']) {
    test(`${prefix}: remove and save all selected entries once`, async () => {
        const { get, saved, scope } = await page();
        const list = `#xpunge_${prefix}_compact_accounts`;
        const tag = html.split(`<select id="${list.slice(1)}"`)[1].split('>')[0];
        assert.ok(tag.includes('multiple='));
        const options = get(`${list} option`);
        options.items = ['a', 'b', 'c'].map(id => ({ value: id, getAttribute: () => id,
            remove() { options.items = options.items.filter(item => item !== this); } }));
        const selected = get(`${list} option:checked`);
        selected.items = options.items.slice(0, 2);
        selected.remove = () => selected.items[0].remove();
        const name = `preferences_${prefix}_compact_folders`;
        scope.browser.storage.local.get = () => ({ [name]: ['a', 'b', 'c'] });
        await get(`#xpunge_${prefix}_compact_remove`).click();
        assert.deepEqual(saved, [[`${prefix}_compact_folders`, 'c']]);
        const next = await page();
        const restored = next.get(list);
        restored.replaceChildren = () => { restored.options = []; };
        restored.appendChild = item => restored.options.push(item);
        next.scope.document.createElement = () => ({});
        next.scope.browser.accounts.get = () => ({ name: 'Test' });
        next.scope.browser.folders = { getParentFolders: () => [] };
        next.scope.browser.i18n = { getMessage: () => '' };
        next.scope.getPreference = () => saved[0].slice(1).map(id => ({ id, isRoot: true }));
        await next.scope.loadPref({ dataset: { preference: saved[0][0], type: 'select' } });
        assert.deepEqual(restored.options.map(item => item.value), ['c']);
    });
}
