import { i18n } from "../modules/i18n.mjs";
import { getPreference, setPreference, exportSettings, importSettings } from "../modules/preferences.mjs";
import { registerMailFolderPicker } from "../modules/folderPicker.mjs";

function $(selector) {
    return document.querySelector(selector);
}

function $$(selector) {
    return document.querySelectorAll(selector);
}

function addOption(prefix, info) {
    const accountsList = $(`#xpunge_${prefix}_compact_accounts`);
    if ([...accountsList.options].some(option => option.value === info.folderId)) {
        return;
    }
    const option = document.createElement("option");
    const whole_message = browser.i18n.getMessage(`xpunge_${prefix}_str_compact_whole`);
    const whole = info.level == 0 ? ` ${whole_message}` : ""

    option.value = info.folderId;
    option.textContent = `${info.path}${whole}`
    accountsList.appendChild(option);
}

function updateCompactButtons(prefix) {
    const accountsList = $(`#xpunge_${prefix}_compact_accounts`);
    $(`#xpunge_${prefix}_compact_remove`).disabled = 
        accountsList.length == 0 ||
        !$(`#xpunge_${prefix}_compact_accounts option:checked`);
    $(`#xpunge_${prefix}_compact_remove_all`).disabled = accountsList.length == 0;
}

function switchTab(event) {
    const tabs = [...event.currentTarget.children];
    const index = tabs.indexOf(event.target);
    if (index < 0) return;
    let active = index;
    if (event.type === 'keydown') {
        const keys = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 };
        if (!Object.hasOwn(keys, event.key)) return;
        event.preventDefault();
        active = (keys[event.key] + tabs.length) % tabs.length;
    }
    tabs.forEach((tab, i) => {
        tab.setAttribute('aria-selected', i === active);
        tab.tabIndex = i === active ? 0 : -1;
        document.getElementById(tab.getAttribute('aria-controls')).setAttribute('aria-hidden', i !== active);
    });
    tabs[active].focus();
}

function showSaveError() {
    $('#saveError').textContent = browser.i18n.getMessage('esr_saveFailed');
}

// Apply only the requested edit, never a snapshot from another options page.
async function editTargets(name, ids, add) {
    const key = `preferences_${name}`;
    try {
        await navigator.locks.request(key, async () => {
            const current = new Set((await browser.storage.local.get(key))[key] ?? []);
            if (!ids) current.clear();
            else for (const id of ids) {
                if (add) current.add(id);
                else current.delete(id);
            }
            await setPreference(name, [...current]);
        });
    } catch {
        showSaveError();
        await refreshTargets(name);
    }
}

const refreshes = new Map();
async function refreshTargets(name, ids) {
    const [prefix, kind] = name.split('_');
    const revision = Symbol();
    refreshes.set(name, revision);
    const current = () => refreshes.get(name) === revision;
    if (kind !== 'compact') {
        const selected = new Set(ids ?? (await getPreference(name)).map(folder => folder.id));
        if (!current()) return;
        const attr = `data-${prefix}-${kind}-id`;
        for (const box of $$(`[${attr}]`)) box.checked = selected.has(box.getAttribute(attr));
        return;
    }

    const folders = await getPreference(name);
    const entries = [];
    for (const folder of folders) {
        if (!current()) return;
        try {
            const account = await browser.accounts.get(folder.accountId, false);
            const path = (await browser.folders.getParentFolders(folder.id))
                .filter(f => !f.isRoot).map(f => f.name).reverse();
            path.unshift(account.name);
            if (!folder.isRoot) path.push(folder.name);
            entries.push({ folderId: folder.id, level: path.length - 1, path: path.join(' / ') });
        } catch {
            if (await getPreference('verbose_logging')) {
                console.warn('Xpunge ESR: cannot display a saved compaction target');
            }
        }
    }
    if (!current()) return;
    $(`#xpunge_${prefix}_compact_accounts`).replaceChildren();
    for (const info of entries) addOption(prefix, info);
    updateCompactButtons(prefix);
}

async function loadPref(prefElement) {
    const type = prefElement.dataset.type || prefElement.getAttribute('type') || prefElement.tagName;
    const name = prefElement.dataset.preference;
    if (name.endsWith('_junk_trash_tree')) {
        const prefix = name.split('_')[0];
        await refreshTargets(`${prefix}_trash_accounts`);
        return refreshTargets(`${prefix}_junk_accounts`);
    }
    if (name.endsWith('_compact_folders')) return refreshTargets(name);
    const value = await getPreference(name);
    switch (type.toLowerCase()) {
        case 'checkbox':
            prefElement.checked = value;
            prefElement.addEventListener('change', () => savePref(prefElement));
            break;
        case 'time':
        case 'text':
            prefElement.value = value;
            prefElement.addEventListener('change', () => savePref(prefElement));
            break;
    }
}

async function savePref(prefElement) {
    const type = prefElement.dataset.type || prefElement.getAttribute('type');
    const name = prefElement.dataset.preference;
    const field = type === 'checkbox' ? 'checked' : 'value';
    try {
        await setPreference(name, prefElement[field]);
    } catch {
        showSaveError();
        prefElement[field] = await getPreference(name);
    }
}

async function init() {
    i18n.updateDocument();
    registerMailFolderPicker();
    const render = run => {
        if (!run) return;
        $('#saveReport').disabled = false;
        $('#saveReport').onclick = () => download(run, 'xpunge-esr-report.json');
        const log = $('#lastRun');
        const date = document.createElement('time');
        date.textContent = new Date(run.at).toLocaleString();
        log.replaceChildren(date);
        if (!run.results.length) log.append(browser.i18n.getMessage('esr_noRun'));
        for (const item of run.results) {
            const row = document.createElement('div');
            row.className = 'result';
            row.dataset.status = item.status;
            const operation = item.operation === 'compact' ? 'compactOp' : item.operation;
            const status = browser.i18n.getMessage(`esr_${item.status}`) || item.status;
            const code = item.code ? ` (0x${item.code.toString(16)})` : '';
            const reason = item.reason ? ` — ${browser.i18n.getMessage(`esr_${item.reason}`) || item.reason}` : '';
            for (const text of [item.accountId ?? '—', browser.i18n.getMessage(`esr_${operation}`) || item.operation, status + code + reason]) {
                const cell = document.createElement('span');
                cell.textContent = text;
                row.append(cell);
            }
            log.append(row);
        }
    };
    render((await browser.storage.local.get('lastRun')).lastRun);
    const onStorageChange = (changes, area) => {
        if (area !== 'local') return;
        if (changes.importRevision?.newValue !== changes.importRevision?.oldValue) {
            document.body.inert = true;
            location.reload();
            return;
        }
        render(changes.lastRun?.newValue);
        for (const [key, { oldValue, newValue }] of Object.entries(changes)) {
            if (!key.startsWith('preferences_') || oldValue === newValue) continue;
            const name = key.slice('preferences_'.length);
            if (/^(multi|timer)_((trash|junk)_accounts|compact_folders)$/.test(name)) {
                refreshTargets(name, newValue).catch(showSaveError);
            } else if (typeof newValue === 'boolean' || typeof newValue === 'string') {
                if (!/^[a-z_]+$/.test(name)) continue;
                const input = $(`[data-preference="${name}"]`);
                if (input) input[typeof newValue === 'boolean' ? 'checked' : 'value'] = newValue;
            }
        }
    };
    browser.storage.onChanged.addListener(onStorageChange);
    globalThis.addEventListener('pagehide', () => browser.storage.onChanged.removeListener(onStorageChange));
    globalThis.addEventListener('pageshow', event => {
        if (event.persisted) browser.storage.onChanged.addListener(onStorageChange);
    });
    function download(data, filename) {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)],
            { type: 'application/json' }));
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
    $('#export').onclick = async () => download(await exportSettings(), 'xpunge-esr.json');
    $('#chooseImport').onclick = () => {
        $('#importError').textContent = '';
        $('#import').value = '';
        $('#import').click();
    };
    $('#import').onchange = async event => {
        const file = event.target.files[0];
        if (!file || !confirm(browser.i18n.getMessage('esr_confirm'))) return;
        try {
            if (file.size > 1048576) throw new Error('Too large');
            // The import revision refreshes every open options page, including this one.
            await importSettings(JSON.parse(await file.text()));
        } catch {
            $('#importError').textContent = browser.i18n.getMessage('esr_invalid');
        }
    };

    const tabList = document.getElementById('tabList');
    tabList.addEventListener('click', switchTab);
    tabList.addEventListener('keydown', switchTab);
    const accounts = await browser.accounts.list(false);

    // Init multi-xpunge-tab and timer-expunge-tab.
    for (const prefix of ["multi", "timer"]) {
        // Init elements for junk and trash.
        for (const account of accounts) {
            const row = $(`#xpunge_${prefix}_tree tbody`).insertRow();
            row.insertCell().textContent = account.name;
            for (const kind of ['trash', 'junk']) {
                const cell = row.insertCell();
                cell.className = 'tree_checkbox';
                const box = document.createElement('input');
                box.type = 'checkbox';
                box.setAttribute(`data-${prefix}-${kind}-id`, account.rootFolder.id);
                const title = browser.i18n.getMessage(`xpunge.options.${prefix}.emptied.col.${kind}`);
                box.setAttribute('aria-label', `${account.name}: ${title}`);
                cell.appendChild(box);
            }
        }

        const roots = accounts.map(account => account.rootFolder.id);
        for (const kind of ['trash', 'junk']) {
            const name = `${prefix}_${kind}_accounts`;
            const attr = `data-${prefix}-${kind}-id`;
            for (const box of $$(`[${attr}]`)) {
                box.addEventListener('change', () => editTargets(name, [box.getAttribute(attr)], box.checked));
            }
            $(`#xpunge_${prefix}_${kind}_add_all`).addEventListener('click', () => editTargets(name, roots, true));
            $(`#xpunge_${prefix}_${kind}_remove_all`).addEventListener('click', () => editTargets(name, null, false));
        }

        const compact = `${prefix}_compact_folders`;
        $(`#xpunge_${prefix}_compact_add`).addEventListener('click', () => {
            const info = $(`#xpunge_${prefix}_mail_folder_picker`).selectedFolderInfo;
            if (info?.folderId) return editTargets(compact, [info.folderId], true);
        });
        $(`#xpunge_${prefix}_compact_add_all`).addEventListener('click', () => editTargets(compact, roots, true));
        $(`#xpunge_${prefix}_compact_remove`).addEventListener('click', () => {
            const selected = $$(`#xpunge_${prefix}_compact_accounts option:checked`);
            return editTargets(compact, Array.from(selected, option => option.value), false);
        });
        $(`#xpunge_${prefix}_compact_remove_all`).addEventListener('click', () => editTargets(compact, null, false));

        $(`#xpunge_${prefix}_mail_folder_picker`).addEventListener("change", () => {
            $(`#xpunge_${prefix}_compact_add`).disabled = false;
        });
        $(`#xpunge_${prefix}_compact_accounts`).addEventListener("change", () => {
            updateCompactButtons(prefix)
        });
    }

    // Load preferences and attach onchange listeners for auto save.
    const prefElements = $$('*[data-preference]');
    for (const prefElement of prefElements) {
        await loadPref(prefElement);
    }

}

globalThis.addEventListener('load', init);
