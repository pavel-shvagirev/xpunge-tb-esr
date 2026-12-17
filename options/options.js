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

async function saveTrash(prefix) {
    const trash = [];
    $$(`[data-${prefix}-trash-id]`).forEach(element => {
        if (element.checked) {
            trash.push(element.getAttribute(`data-${prefix}-trash-id`));
        }
    })
    await setPreference(`${prefix}_trash_accounts`, trash);
}
async function saveJunk(prefix) {
    const junk = [];
    $$(`[data-${prefix}-junk-id]`).forEach(element => {
        if (element.checked) {
            junk.push(element.getAttribute(`data-${prefix}-junk-id`));
        }
    })
    await setPreference(`${prefix}_junk_accounts`, junk);
}
async function saveCompact(prefix) {
    const compact = [];
    $$(`#xpunge_${prefix}_compact_accounts option`).forEach(element => {
        compact.push(element.getAttribute(`value`));
    });
    await setPreference(`${prefix}_compact_folders`, compact);
}

async function loadPref(prefElement) {
    const type = prefElement.dataset.type || prefElement.getAttribute('type') || prefElement.tagName;
    const name = prefElement.dataset.preference;
    
    if (["multi_junk_trash_tree","timer_junk_trash_tree"].includes(name)) {
        const prefix = name.split("_")[0];
        const trash_folders = await getPreference(`${prefix}_trash_accounts`);
        
        $$(`[data-${prefix}-trash-id]`).forEach(element => {
            if (trash_folders.find(f => f.id == element.getAttribute(`data-${prefix}-trash-id`))) {
                element.checked = true;
            }
        })
        const junk_folders = await getPreference(`${prefix}_junk_accounts`);
        $$(`[data-${prefix}-junk-id]`).forEach(element => {
            if (junk_folders.find(f => f.id == element.getAttribute(`data-${prefix}-junk-id`))) {
                element.checked = true;
            }
        })
        return;
    }

    const value = await getPreference(name);

    if (["multi_compact_folders", "timer_compact_folders"].includes(name)) {
        const prefix = name.split("_")[0];

        for (const folder of value) {
            try {
                const account = await browser.accounts.get(folder.accountId);

                const path = (await browser.folders.getParentFolders(folder.id))
                    .filter(f => !f.isRoot).map(f => f.name);

                path.push(account.name);
                path.reverse();
                if (!folder.isRoot) {
                    path.push(folder.name);
                }

                const info = {
                    folderId: folder.id,
                    level: path.length - 1,
                    path: path.join(" / "),
                };

                addOption(prefix, info);
                updateCompactButtons(prefix);
            } catch {
                if (await getPreference('verbose_logging')) {
                    console.warn('Xpunge ESR: cannot display a saved compaction target');
                }
            }
        }

        return;
    }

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

function savePref(prefElement) {
    const type = prefElement.dataset.type || prefElement.getAttribute('type') || prefElement.tagName;
    const name = prefElement.dataset.preference;
    switch (type.toLowerCase()) {
        case 'checkbox':
            setPreference(name, !!prefElement.checked);
            break;
        case 'time':
        case 'text':
            setPreference(name, prefElement.value);
            break;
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
        for (const name of ['timer_interval_enabled', 'timer_absolute_enabled', 'show_badge', 'verbose_logging', 'recursive_trash']) {
            const change = changes[`preferences_${name}`];
            if (change) $(`[data-preference="${name}"]`).checked = change.newValue === true;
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

        // Init buttons and events for junk and trash.
        $(`#xpunge_${prefix}_trash_add_all`).addEventListener("click", () => {
            $$(`[data-${prefix}-trash-id]`).forEach(element => element.checked = true)
            saveTrash(prefix);
        })
        $(`#xpunge_${prefix}_trash_remove_all`).addEventListener("click", () => {
            $$(`[data-${prefix}-trash-id]`).forEach(element => element.checked = false)
            saveTrash(prefix);
        })
        $(`#xpunge_${prefix}_junk_add_all`).addEventListener("click", () => {
            $$(`[data-${prefix}-junk-id]`).forEach(element => element.checked = true)
            saveJunk(prefix);
        })
        $(`#xpunge_${prefix}_junk_remove_all`).addEventListener("click", () => {
            $$(`[data-${prefix}-junk-id]`).forEach(element => element.checked = false)
            saveJunk(prefix);
        })
        $$(`[data-${prefix}-junk-id]`).forEach(element => {
            element.addEventListener("click", () => saveJunk(prefix))
        })
        $$(`[data-${prefix}-trash-id]`).forEach(element => {
            element.addEventListener("click", () => saveTrash(prefix))
        })

        // Init buttons and events for compact.
        $(`#xpunge_${prefix}_compact_add`).addEventListener("click", () => {
            const info = $(`#xpunge_${prefix}_mail_folder_picker`).selectedFolderInfo;
            if (!info?.folderId) return;
            addOption(prefix, info);
            updateCompactButtons(prefix);
            saveCompact(prefix);
        });
        $(`#xpunge_${prefix}_compact_add_all`).addEventListener("click", () => {
            for (const account of accounts) {
                const info = {
                    level: 0,
                    folderId: account.rootFolder.id,
                    path: account.name,
                }
                addOption(prefix, info);
            }
            updateCompactButtons(prefix);
            saveCompact(prefix);
        });
        $(`#xpunge_${prefix}_compact_remove`).addEventListener("click", () => {
            $$(`#xpunge_${prefix}_compact_accounts option:checked`).forEach(option => option.remove());
            updateCompactButtons(prefix);
            saveCompact(prefix);
        });
        $(`#xpunge_${prefix}_compact_remove_all`).addEventListener("click", () => {
            $$(`#xpunge_${prefix}_compact_accounts option`).forEach(
                element => element.remove()
            );
            updateCompactButtons(prefix);
            saveCompact(prefix);
        });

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
