import { createMenuEntries } from './modules/menus.mjs';
import { xpungeMultiple, handleXpungeTimer, refreshBadge } from './modules/xpunge.mjs';

await browser.storage.local.set({ startup: Date.now(), lastIntervalRun: 0 });
browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.preferences_show_badge) return refreshBadge();
});
await refreshBadge();
await createMenuEntries();
browser.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === 'xpunge') return handleXpungeTimer();
});
browser.alarms.create('xpunge', { periodInMinutes: 1 });
browser.browserAction.onClicked.addListener(xpungeMultiple);
