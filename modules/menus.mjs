import {
  xpungeMultiple,
  xpungeAccount
} from "./xpunge.mjs";

import { getPreference, setPreference } from "./preferences.mjs";

export async function createMenuEntries() {
  // Top level tools menu entries.
  browser.menus.create({
    id: "xpunge.menu.single.name",
    contexts: ["tools_menu"],
    title: browser.i18n.getMessage("xpunge.menu.single.name"),
  });
  browser.menus.create({
    id: "xpunge.menu.multi.name",
    contexts: ["tools_menu"],
    title: browser.i18n.getMessage("xpunge.menu.multi.name"),
  });
  browser.menus.create({
    id: "xpunge.menu.timer.name",
    contexts: ["tools_menu"],
    title: browser.i18n.getMessage("xpunge.menu.timer.name"),
  });

  // Sub level tools menu entries.
  browser.menus.create({
    parentId: "xpunge.menu.single.name",
    contexts: ["tools_menu"],
    title: browser.i18n.getMessage("xpunge.menu.single.call.label"),
    onclick: async () => {
      const selectedFolders = await browser.mailTabs.getSelectedFolders();
      if (
        selectedFolders.length == 1 &&
        selectedFolders[0].isRoot
      ) {
        await xpungeAccount(selectedFolders[0]);
      } else {
        console.info("XPUNGE: Only applicable for a single root folder.");
      }
    },
  });
  browser.menus.create({
    parentId: "xpunge.menu.multi.name",
    contexts: ["tools_menu"],
    title: browser.i18n.getMessage("xpunge.menu.multi.call.label"),
    onclick: () => xpungeMultiple(),
  });
  for (const [name, id, label] of [
    ['timer_interval_enabled', 'xpunge.menu.timer.auto.check', 'xpunge.menu.timer.relative.disable.label'],
    ['timer_absolute_enabled', 'xpunge.menu.timer.auto.absolute.check', 'xpunge.menu.timer.absolute.disable.label'],
  ]) {
    const title = browser.i18n.getMessage(label);
    browser.menus.create({
      id, title, parentId: 'xpunge.menu.timer.name', contexts: ['tools_menu'],
      type: 'checkbox', checked: !(await getPreference(name)),
      onclick: async info => {
        try {
          await setPreference(name, !info.checked);
        } catch {
          await browser.menus.update(id, {
            checked: !(await getPreference(name)),
            title: `${title} — ${browser.i18n.getMessage('esr_saveFailed')}`,
          });
        }
      },
    });
    browser.storage.onChanged.addListener((changes, area) => {
      const change = changes[`preferences_${name}`];
      if (area === 'local' && change) browser.menus.update(id, { title, checked: !change.newValue });
    });
  }

  // Folder pane context menu.
  browser.menus.create({
    id: "folder_pane_xpunge_menu_entry",
    contexts: ["folder_pane"],
    title: browser.i18n.getMessage("xpunge.menu.single.call.label"),
    visible: false,
    onclick: async (info) => {
      if (
        info.selectedFolders?.length == 1 &&
        info.selectedFolders[0].isRoot
      ) {
        await xpungeAccount(info.selectedFolders[0]);
      } else {
        console.info("XPUNGE: Only applicable for a single root folder.");
      }
    },
  });
  browser.menus.onShown.addListener(async (info) => {
    // If the folder_pane context menu shown for a root folder, enforce visibility
    // of the folder_pane_xpunge_menu_entry.
    if (info.contexts.includes("folder_pane")) {
      const visible =
        info.selectedFolders?.length == 1 &&
        info.selectedFolders[0].isRoot;
      if (visible != info.menuIds.includes("folder_pane_xpunge_menu_entry")) {
        await browser.menus.update("folder_pane_xpunge_menu_entry", { visible });
        await browser.menus.refresh();
        await browser.menus.update("folder_pane_xpunge_menu_entry", { visible: false });
      }
    }
  })


}