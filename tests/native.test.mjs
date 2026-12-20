import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync('api/Xpunge/implementation.js', 'utf8');
const blocked = 0x80550025;
const target = { accountId: 'account1', path: '/', isRoot: true };

function fixture(version = 162, type = 'imap') {
    const calls = [];
    const logs = [];
    const flags = { OfflineEvents: 4, Virtual: 8, Junk: 16, Trash: 32, ImapNoselect: 64,
        Queue: 2048, Inbox: 128, SentMail: 256, Drafts: 512, Templates: 1024, Archive: 4096 };
    flags.SpecialUse = flags.Junk | flags.Trash | flags.Queue | flags.Inbox | flags.SentMail |
        flags.Drafts | flags.Templates | flags.Archive;
    const root = {
        server: { type }, isServer: true, flags: 0, descendants: [],
        compactAll(listener, ...args) {
            calls.push(args);
            listener.OnStopRunningUrl(null, calls.length === 1 ? blocked : 0);
        },
    };
    root.rootFolder = root;
    const timers = { setTimeout: (fn, ms) => setTimeout(fn, ms >= 90000 ? 50 : 1), clearTimeout };
    const scope = {
        console: { info: line => logs.push(line) },
        ChromeUtils: { importESModule: () => ({ ...timers, MailServices: { mailSession: {
            AddFolderListener() {}, RemoveFolderListener() {},
        } } }) },
        ExtensionCommon: { ExtensionAPI: class {} },
        Services: { appinfo: { version: String(version) }, io: { offline: false },
            wm: { getMostRecentWindow: () => ({}) }, prompt: { confirm: () => true } },
        Ci: { nsMsgFolderFlags: flags, nsIFolderListener: { intPropertyChanged: 1 } },
        Components: { isSuccessCode: n => n === 0 },
    };
    vm.runInNewContext(source, scope);
    const api = new scope.Xpunge().getAPI({ extension: {
        folderManager: { get: () => root }, localizeMessage: key => key,
    } }).Xpunge;
    return { root, api, calls, scope, logs };
}

test('the toolbar action is MultiXpunge, not the extension name', () => {
    const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
    assert.equal(manifest.name, 'Xpunge ESR');
    assert.equal(manifest.browser_action.default_title, 'MultiXpunge');
});

test('allow Thunderbird 153.0 and later without an installation ceiling', () => {
    const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
    const gecko = manifest.browser_specific_settings.gecko;
    assert.equal(gecko.strict_min_version, '153.0');
    assert.equal('strict_max_version' in gecko, false);
});

test('reject older and invalid versions before native work', async () => {
    for (const version of [152, 'unknown']) {
        const { api, calls } = fixture(version);
        assert.equal((await api.compact(target, true)).status, 'failed');
        assert.equal(calls.length, 0);
    }
});

for (const version of [153, 160, 161, 162, 163, 170]) {
    test(`TB ${version}: do not retry implicit IMAP EXPUNGE`, async () => {
        const { api, calls } = fixture(version);
        const result = await api.compact(target, true);
        if (version < 161) {
            assert.equal(result.status, 'deferred');
            assert.equal(result.code, blocked);
            assert.deepEqual(calls, [[null]]);
        } else {
            assert.equal(result.status, 'success');
            const args = [version === 161 ? null : true, false];
            assert.deepEqual(calls, [args, args]);
        }
    });
}

test('offline, virtual and unattended implicit expunge are refused', async () => {
    const { root, api, calls, scope } = fixture(153);
    assert.equal((await api.compact(target, false)).status, 'skipped');
    scope.Services.io.offline = true;
    assert.equal((await api.compact(target, true)).status, 'deferred');
    scope.Services.io.offline = false;
    root.flags = 8;
    assert.equal((await api.compact(target, true)).status, 'failed');
    assert.equal(calls.length, 0);
});

test('blocked compaction has a finite budget; no other failures are retried', async () => {
    const { root, api } = fixture();
    let count = 0;
    root.compactAll = listener => { count++; listener.OnStopRunningUrl(null, blocked | 0); };
    assert.equal((await api.compact(target, true)).status, 'deferred');
    assert.equal(count, 4);
    root.compactAll = listener => { count++; listener.OnStopRunningUrl(null, 0x80004005); };
    assert.equal((await api.compact(target, true)).status, 'failed');
    assert.equal(count, 5);
});

test('timeout does not release an outstanding native call', async () => {
    const { root, api } = fixture();
    let pending;
    root.compactAll = listener => { pending = listener; };
    assert.equal((await api.compact(target, true)).status, 'timeout');
    assert.equal((await api.compact(target, true)).status, 'deferred');
    pending.OnStopRunningUrl(null, 0);
});

for (const version of [153, 162]) {
    test(`TB ${version}: delete only the Junk snapshot, preserve children`, async () => {
        const { api, root } = fixture(version);
        const junk = { flags: 16, rootFolder: root, messages: [1, 2], subFolders: [{}] };
        root.getFoldersWithFlags = () => [junk];
        const calls = [];
        junk.deleteMessages = (messages, arg, permanent, move, listener, undo) => {
            calls.push([[...messages], arg, permanent, move, undo]);
            listener.onStopCopy(0);
        };
        assert.equal((await api.emptyJunk(target, true)).status, 'success');
        await api.compact(target, true);
        assert.deepEqual(calls, [[[1, 2], version === 162 ? true : null, true, false, false]]);
        junk.flags = 32;
        assert.equal((await api.emptyTrash(target, false)).status, 'skipped');
        root.getFoldersWithFlags = () => [junk, junk];
        assert.equal((await api.emptyTrash(target, true)).status, 'failed');
    });
}

function pendingTrash() {
    const { api, root, scope } = fixture(153);
    const calls = [];
    const trash = { rootFolder: root, flags: 36, subFolders: [],
        emptyTrash(listener) { calls.push('empty'); listener.OnStopRunningUrl(null, blocked); } };
    root.getFoldersWithFlags = () => [trash];
    const service = vm.runInNewContext('mail.mailSession', scope);
    service.AddFolderListener = listener => { service.active = listener; calls.push('wait'); };
    service.RemoveFolderListener = () => { service.active = null; };
    return { api, root, trash, calls, scope, service };
}

test('wait before Trash, never replay a blocked deletion', async () => {
    const { api, trash, calls, service } = pendingTrash();
    const task = api.emptyTrash(target, true);
    assert.deepEqual(calls, ['wait']);
    trash.flags = 32;
    service.active.onFolderIntPropertyChanged(trash, 'FolderFlag', 36, 32);
    assert.equal((await task).code, blocked);
    assert.deepEqual(calls, ['wait', 'empty']);
    assert.equal(service.active, null);
});

test('a ready IMAP Trash is emptied once after its own flag clears', async () => {
    const { api, trash, calls, service } = pendingTrash();
    trash.emptyTrash = listener => { calls.push('empty'); listener.OnStopRunningUrl(null, 0); };
    const task = api.emptyTrash(target, true);
    service.active.onFolderIntPropertyChanged({}, 'FolderFlag', 36, 32);
    assert.ok(service.active);
    trash.flags = 32;
    service.active.onFolderIntPropertyChanged(trash, 'FolderFlag', 36, 32);
    assert.equal((await task).status, 'success');
    assert.deepEqual(calls, ['wait', 'empty']);
});

test('busy Trash has a finite budget and timers never delay deletion', async () => {
    const { api, calls } = pendingTrash();
    assert.equal((await api.emptyTrash(target, false)).reason, 'pending');
    assert.deepEqual(calls, []);
    assert.equal((await api.emptyTrash(target, true)).reason, 'pending');
    assert.deepEqual(calls, ['wait', 'wait', 'wait']);
});

for (const change of ['offline', 'replacement', 'role']) {
    test(`Trash rechecks ${change} after waiting`, async () => {
        const { api, root, scope, trash, calls, service } = pendingTrash();
        const task = api.emptyTrash(target, true);
        trash.flags = change === 'role' ? 48 : 32;
        if (change === 'offline') scope.Services.io.offline = true;
        if (change === 'replacement') root.getFoldersWithFlags = () => [{ ...trash }];
        service.active.onFolderIntPropertyChanged(trash, 'FolderFlag', 36, 32);
        assert.equal((await task).status, 'deferred');
        assert.deepEqual(calls, ['wait']);
    });
}

function nested(type) {
    const f = fixture(153, type);
    const { root, scope, calls } = f;
    const folder = (name, parent, flags = 0) => ({ name, parent, flags, rootFolder: root, subFolders: [] });
    const trash = folder('Trash', root, 32);
    const child = folder('Old', trash);
    const leaf = folder('Nested', child);
    trash.subFolders.push(child);
    child.subFolders.push(leaf);
    root.getFoldersWithFlags = () => [trash];
    scope.Services.prompt.confirm = () => { calls.push('prompt'); return false; };
    trash.emptyTrash = listener => {
        calls.push('empty');
        listener?.OnStopRunningUrl(null, 0);
    };
    return { ...f, trash, child, leaf };
}

for (const type of ['imap', 'none', 'pop3']) {
    test(`${type}: one recursive manual Trash call, no extra prompt, log real scope`, async () => {
        const { api, calls, logs, trash } = nested(type);
        trash.URI = 'imap://private@example.invalid/Trash';
        assert.equal((await api.emptyTrash(target, false)).status, 'skipped');
        assert.deepEqual(calls, []);
        assert.equal((await api.emptyTrash(target, true, true)).status, 'success');
        assert.deepEqual(calls, ['empty']);
        const text = logs.join('\n');
        assert.match(text, /Trash\/Old\/Nested/);
        assert.match(text, /account1/);
        const events = logs.map(line => JSON.parse(line.slice('Xpunge ESR: '.length)));
        assert.deepEqual(events.filter(e => e.interactive).map(e => e.event), [
            'target', 'resolved', 'inspectChild', 'inspectChild', 'dispatch',
            type === 'imap' ? 'callback' : 'returned', 'result',
        ]);
        assert.equal(events.at(-1).status, 'success');
        assert.equal(events.at(-1).folder, '/Trash');
        assert.doesNotMatch(text, /private@example/);
    });
}

for (const type of ['imap', 'none', 'pop3', 'rss']) {
    test(`${type}: non-recursive Trash only deletes direct messages`, async () => {
        const { api, calls, trash, child } = nested(type);
        trash.messages = [1];
        child.messages = [2];
        trash.deleteMessages = (items, win, permanent, move, listener, undo) => {
            trash.messages.push(3);
            calls.push([[...items], win, permanent, move, undo]);
            listener.onStopCopy(0);
        };
        assert.equal((await api.emptyTrash(target, false, true, false)).status, 'skipped');
        const result = await api.emptyTrash(target, true, true, false);
        assert.equal(result.status, 'success');
        assert.equal(result.reason, 'topOnly');
        assert.deepEqual(calls, [[[1], null, true, false, false]]);
        assert.deepEqual(child.messages, [2]);
    });
}

test('non-recursive Trash never falls back to emptyTrash, even without visible children', async () => {
    const { api, calls, trash } = nested('imap');
    trash.subFolders = [];
    trash.messages = [];
    assert.equal((await api.emptyTrash(target, true, true, false)).reason, 'topOnly');
    trash.messages = [1];
    trash.deleteMessages = (_items, _win, _permanent, _move, listener) => {
        calls.push('delete');
        listener.onStopCopy(blocked);
    };
    assert.equal((await api.emptyTrash(target, true, true, false)).status, 'deferred');
    assert.deepEqual(calls, ['delete']);
});

test('native diagnostics require an explicit opt-in', async () => {
    const { api, logs } = nested('imap');
    await api.emptyTrash(target, true);
    assert.deepEqual(logs, []);
});

test('quiet native requests do not log paths or callbacks', async () => {
    const { api, logs, calls } = nested('imap');
    assert.equal((await api.emptyTrash(target, true, false)).status, 'success');
    assert.deepEqual(calls, ['empty']);
    assert.deepEqual(logs, []);
});

test('reject unsafe or busy descendants before calling emptyTrash', async () => {
    for (const key of ['foreign', 'virtual', 'special', 'pending', 'cycle']) {
        const { api, calls, leaf, trash } = nested('imap');
        if (key === 'foreign') leaf.rootFolder = {};
        if (key === 'virtual') leaf.flags = 8;
        if (key === 'special') leaf.flags = 128;
        if (key === 'pending') leaf.flags = 4;
        if (key === 'cycle') leaf.subFolders.push(trash);
        assert.equal((await api.emptyTrash(target, true)).status, key === 'pending' ? 'deferred' : 'failed');
        assert.deepEqual(calls, []);
    }
});

test('folder listener wakes only for this account and unregisters', async () => {
    const { api, root, scope, calls } = fixture();
    const service = vm.runInNewContext('mail.mailSession', scope);
    let active;
    service.AddFolderListener = listener => { active = listener; };
    service.RemoveFolderListener = listener => { assert.equal(listener, active); active = null; };
    const child = { flags: 4, rootFolder: root };
    root.descendants = [child];
    const task = api.compact(target, false);
    active.onFolderIntPropertyChanged({}, 'FolderFlag', 4, 0);
    assert.ok(active);
    assert.equal(calls.length, 0);
    child.flags = 0;
    active.onFolderIntPropertyChanged(child, 'FolderFlag', 4, 0);
    assert.equal(active, null);
    assert.equal((await task).status, 'success');
    assert.equal(active, null);
});

test('manual folder compaction has no second prompt; timers still skip', async () => {
    const { root, api, scope } = fixture();
    root.isServer = false;
    let prompts = 0;
    scope.Services.prompt.confirm = () => { prompts++; return false; };
    const leaf = { ...target, isRoot: false, path: '/test' };
    assert.equal((await api.compact(leaf, false)).status, 'skipped');
    root.compact = listener => listener.OnStopRunningUrl(null, 0);
    assert.equal((await api.compact(leaf, true)).status, 'success');
    assert.equal(prompts, 0);
});

test('native throw takes priority over an early success callback', async () => {
    const { root, api } = fixture(162, 'none');
    const junk = { rootFolder: root, flags: 16, messages: [1],
        deleteMessages(_messages, _arg, _storage, _move, listener) {
            listener.onStopCopy(0);
            throw Object.assign(new Error('Storage write failed'), { result: 0x80004005 });
        } };
    root.getFoldersWithFlags = () => [junk];
    const result = await api.emptyJunk(target, true);
    assert.equal(result.status, 'failed');
    assert.equal(result.code, 0x80004005);
});

test('manual local Junk checks readiness without a second prompt', async () => {
    const { root, api, scope } = fixture(153, 'none');
    const prompts = [];
    scope.Services.prompt.confirm = (_, __, text) => { prompts.push(text); return false; };
    const junk = { flags: 16, rootFolder: root, messages: [] };
    root.getFoldersWithFlags = () => [];
    assert.equal((await api.emptyJunk(target, true)).reason, 'missing');
    root.getFoldersWithFlags = () => [junk];
    assert.equal((await api.emptyJunk(target, true)).status, 'success');
    junk.messages.push(1);
    junk.flags |= 4;
    assert.equal((await api.emptyJunk(target, true)).reason, 'pending');
    assert.equal(prompts.length, 0);
    junk.flags = 16;
    junk.deleteMessages = (_messages, _arg, _storage, _move, listener) => listener.onStopCopy(0);
    assert.equal((await api.emptyJunk(target, true)).status, 'success');
    assert.equal(prompts.length, 0);
});

test('scheduled cleanup cannot mark POP3 originals from shared storage', async () => {
    for (const type of ['pop3', 'none']) {
        const { root, api } = fixture(162, type);
        root.getFoldersWithFlags = () => [{ rootFolder: root, flags: 32, subFolders: [], emptyTrash() {} }];
        assert.equal((await api.emptyTrash(target, false)).status, 'skipped');
    }
});

test('local Trash uses no callback and a foreign target is refused', async () => {
    const { root, api } = fixture(162, 'pop3');
    const calls = [];
    const trash = { flags: 32, rootFolder: root, subFolders: [], emptyTrash: x => calls.push(x) };
    root.getFoldersWithFlags = () => [trash];
    assert.equal((await api.emptyTrash(target, true)).status, 'success');
    trash.rootFolder = {};
    assert.equal((await api.emptyTrash(target, true)).status, 'failed');
    assert.deepEqual(calls, [null]);
});

test('conflicting special roles never reach deletion, including Queue', async () => {
    const { api, root, scope } = fixture();
    const f = scope.Ci.nsMsgFolderFlags;
    let calls = 0;
    const folder = { rootFolder: root, messages: [1], subFolders: [],
        deleteMessages() { calls++; }, emptyTrash() { calls++; } };
    root.getFoldersWithFlags = () => [folder];
    for (const [role, action] of [[f.Junk, 'emptyJunk'], [f.Trash, 'emptyTrash']]) {
        for (const other of [f.Queue, f.Junk, f.Trash, f.Inbox, f.SentMail, f.Drafts, f.Templates, f.Archive]) {
            if (role === other) continue;
            folder.flags = role | other;
            assert.equal((await api[action](target, false)).status, 'failed');
        }
    }
    assert.equal(calls, 0);
});

for (const version of [153, 162]) {
    test(`TB ${version}: busy implicit expunge needs a new request, not delayed consent`, async () => {
        const { api, root, scope, calls } = fixture(version);
        root.isServer = version === 153;
        root.descendants = [{ flags: 4 }];
        root.flags = 4;
        let prompts = 0;
        scope.Services.prompt.confirm = () => { prompts++; return true; };
        const result = await api.compact({ ...target, isRoot: root.isServer }, true);
        assert.equal(result.status, 'deferred');
        assert.equal(prompts, 0);
        assert.equal(calls.length, 0);
    });
}
