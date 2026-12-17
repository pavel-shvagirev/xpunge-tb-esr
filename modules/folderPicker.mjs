/*
 * This file is provided by the addon-developer-support repository at
 * https://github.com/thunderbird/addon-developer-support
 *
 * For usage descriptions, please check:
 * https://github.com/thunderbird/addon-developer-support/
 *
 * Version 1.0
 *
 */

// Native selection keeps keyboard access and the popup within the host window.
class MailFolderPicker extends HTMLElement {
    get selectedFolderInfo() {
        return this.firstElementChild.selectedOptions[0]?.dataset;
    }

    connectedCallback() {
        if (this.firstElementChild) return;
        const select = document.createElement('select');
        const prompt = browser.i18n.getMessage('esr_pick');
        select.setAttribute('aria-label', prompt);
        const placeholder = new Option(prompt, '', true, true);
        placeholder.disabled = true;
        select.add(placeholder);
        this.appendChild(select);

        const addFolderLevel = async (folderId, path = []) => {
            const entries = folderId ? await browser.folders.getSubFolders(folderId, false)
                : (await browser.accounts.list(false)).map(account => ({
                    id: account.rootFolder.id, name: account.name,
                }));
            for (const entry of entries) {
                const current = [...path, entry.name];
                const label = current.join(' / ');
                const option = new Option(label, entry.id);
                Object.assign(option.dataset, { folderId: entry.id, path: label, level: path.length });
                select.add(option);
                try {
                    await addFolderLevel(entry.id, current);
                } catch {
                    console.warn('Xpunge ESR: cannot list child folders');
                }
            }
        };
        addFolderLevel();
    }
}

export function registerMailFolderPicker() {
    if (!customElements.get("mail-folder-picker")) {
        customElements.define("mail-folder-picker", MailFolderPicker);
    }
}