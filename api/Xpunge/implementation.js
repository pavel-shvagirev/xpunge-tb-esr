// Native Thunderbird contracts. Keep version checks out of the UI.
const { MailServices: mail } = ChromeUtils.importESModule('resource:///modules/MailServices.sys.mjs');
const timers = ChromeUtils.importESModule('resource://gre/modules/Timer.sys.mjs');
const flags = Ci.nsMsgFolderFlags;
const major = Number.parseInt(Services.appinfo.version, 10);
const BLOCKED = 0x80550025;
const delays = [15000, 30000, 60000];
const windowArg = interactive => major >= 162 ? interactive : null;

function outcome(status, code = 0, reason) {
    const result = { status, code: code >>> 0 };
    if (reason) result.reason = reason;
    return result;
}

function failure(error) {
    const code = (error?.result ?? error) >>> 0;
    return code === BLOCKED ? outcome('deferred', code, 'pending') : outcome('failed', code);
}

function confirm(title, message) {
    const parent = Services.wm.getMostRecentWindow('mail:3pane');
    return Boolean(parent && Services.prompt.confirm(parent, title, message));
}

function eligible(folder) {
    return folder && !(folder.flags & (flags.Virtual | flags.ImapNoselect));
}

function folderPath(folder) {
    const parts = [];
    const seen = new Set();
    for (let item = folder; item && !item.isServer; item = item.parent) {
        if (seen.has(item)) return null;
        seen.add(item);
        parts.push(item.name ?? '?');
    }
    return `/${parts.reverse().join('/')}`;
}

function inspectTrash(root, trash, log) {
    const seen = new Set([trash]);
    const stack = [trash];
    while (stack.length) {
        const parent = stack.pop();
        for (const child of parent.subFolders) {
            if (!eligible(child) || seen.has(child) || child.parent !== parent || child.isServer ||
                child.rootFolder !== root || !Number.isInteger(child.flags) || (child.flags & flags.SpecialUse)) {
                log('unsafeChild', { parent: folderPath(parent), name: child?.name });
                return outcome('failed', 0, 'unsafeChild');
            }
            seen.add(child);
            const pending = Boolean(child.flags & flags.OfflineEvents);
            log('inspectChild', { folder: folderPath(child), pending });
            if (pending) return outcome('deferred', 0, 'pending');
            stack.push(child);
        }
    }
    return null;
}

// Resolve the caller on timeout, but keep the native gate until a late callback.
class Session {
    pending = false;
    closed = false;
    cancel = null;

    close() {
        this.closed = true;
        this.cancel?.();
    }

    listen(start, log) {
        if (this.pending || this.closed) return outcome('deferred', 0, 'busy');
        this.pending = true;
        return new Promise(resolve => {
            let done = false;
            let timedOut = false;
            const timer = timers.setTimeout(() => {
                timedOut = true;
                log('timeout', { pending: true });
                resolve(outcome('timeout'));
            }, 120000);
            const finish = result => {
                if (done) return;
                done = true;
                timers.clearTimeout(timer);
                this.pending = false;
                this.cancel = null;
                resolve(result);
            };
            this.cancel = () => finish(outcome('deferred'));
            // Local folders may call onStopCopy before the native call returns.
            // A subsequent synchronous throw must win over that early success.
            let starting = true;
            let earlyResult;
            const stop = code => {
                log('callback', { code: code >>> 0, late: timedOut });
                const result = Components.isSuccessCode(code) ? outcome('success') : failure(code);
                if (!starting) finish(result);
                else if (earlyResult?.status !== 'failed') earlyResult = result;
            };
            try {
                start({
                    OnStartRunningUrl() {},
                    OnStopRunningUrl(_url, code) { stop(code); },
                    onStartCopy() {}, onProgress() {}, setMessageKey() {},
                    getMessageId() { return null; }, onStopCopy: stop,
                });
                starting = false;
                if (earlyResult) finish(earlyResult);
            } catch (error) {
                finish(failure(error));
            }
        });
    }

    wait(folder, delay) {
        return new Promise(resolve => {
            const listener = {
                onFolderIntPropertyChanged(item, property, before, after) {
                    if (property === 'FolderFlag' && (before & flags.OfflineEvents) &&
                        !(after & flags.OfflineEvents) &&
                        (item === folder || (folder.isServer && item.rootFolder === folder))) {
                        finish();
                    }
                },
            };
            const finish = () => {
                if (this.cancel !== finish) return;
                timers.clearTimeout(timer);
                mail.mailSession.RemoveFolderListener(listener);
                this.cancel = null;
                resolve();
            };
            mail.mailSession.AddFolderListener(listener, Ci.nsIFolderListener.intPropertyChanged);
            const timer = timers.setTimeout(finish, delay);
            this.cancel = finish;
        });
    }

    async compact(folder, interactive, log) {
        const imap = folder.server.type === 'imap';
        const implicitExpunge = imap && (!folder.isServer || major < 161);
        if (implicitExpunge && !interactive) return outcome('skipped', 0, 'manual');
        const arg = windowArg(interactive);
        for (let attempt = 0; ; attempt++) {
            if (this.closed || (imap && Services.io.offline)) return outcome('deferred', 0, 'unavailable');
            const busy = imap && (folder.isServer ? folder.descendants : [folder])
                .find(item => eligible(item) && (item.flags & flags.OfflineEvents));
            let result = outcome('deferred', BLOCKED, 'pending');
            if (busy) log('pending', { folder: folderPath(busy) });
            if (busy && implicitExpunge) return result;
            if (!busy) {
                result = await this.listen(listener => {
                    log('dispatch', { method: folder.isServer ? 'compactAll' : 'compact', implicitExpunge });
                    if (!folder.isServer) folder.compact(listener, arg);
                    else if (major < 161) folder.compactAll(listener, arg);
                    else folder.compactAll(listener, arg, false);
                }, log);
                // Even a blocked batch may already have performed server EXPUNGE.
                if (result.code !== BLOCKED || implicitExpunge) return result;
            }
            if (attempt >= delays.length || this.closed) return result;
            log('wait', { maxMs: delays[attempt] });
            await this.wait(folder, delays[attempt]);
        }
    }

    async empty(root, junk, interactive, resolveRoot, log, recursive) {
        const type = root.server.type;
        const local = ['none', 'pop3'].includes(type);
        if (local && !interactive) return outcome('skipped', 0, 'manual');
        const special = junk ? flags.Junk : flags.Trash;
        const folders = root.getFoldersWithFlags(special);
        if (!folders.length) return outcome('skipped', 0, 'missing');
        const folder = folders[0];
        const valid = entries => entries.length === 1 && entries[0] === folder && eligible(folder) &&
            !folder.isServer && folder.rootFolder === root && flags.SpecialUse &&
            (folder.flags & flags.SpecialUse) === special;
        if (!valid(folders)) return outcome('failed');
        log('resolved', { folder: folderPath(folder) });
        const unchanged = () => !this.closed && !this.pending && resolveRoot() === root &&
            root.isServer && eligible(root) && root.server.type === type && valid(root.getFoldersWithFlags(special));
        // Only readiness checks repeat. No native deletion has started yet.
        if (interactive && !junk && type === 'imap') {
            for (const delay of delays) {
                if (!(folder.flags & flags.OfflineEvents)) break;
                log('wait', { maxMs: delay, reason: 'pending' });
                await this.wait(folder, delay);
                if (Services.io.offline) return outcome('deferred', 0, 'offline');
                if (!unchanged()) return outcome('deferred', 0, 'changed');
            }
        }
        if (folder.flags & flags.OfflineEvents) return outcome('deferred', 0, 'pending');
        if (!interactive && !junk && folder.subFolders.length) return outcome('skipped', 0, 'children');
        // Native emptyTrash can discover children not present in the local tree.
        if (junk || !recursive) {
            const messages = [...folder.messages];
            log('snapshot', { count: messages.length });
            const result = messages.length ? await this.listen(listener => {
                log('dispatch', { method: 'deleteMessages', count: messages.length });
                folder.deleteMessages(messages, windowArg(interactive), true, false, listener, false);
            }, log) : outcome('success');
            if (!junk && result.status === 'success') result.reason = 'topOnly';
            return result;
        }
        const problem = inspectTrash(root, folder, log);
        if (problem) return problem;
        // Thunderbird owns recursion. Never issue additional deletes for descendants.
        const empty = listener => {
            log('dispatch', { method: 'emptyTrash', recursive: true });
            folder.emptyTrash(listener);
        };
        if (type === 'imap') return this.listen(empty, log);
        empty(null);
        log('returned', { callback: false });
        return outcome('success');
    }
}

// deno-lint-ignore no-var no-unused-vars -- Thunderbird loads the global by name.
var Xpunge = class extends ExtensionCommon.ExtensionAPI {
    session = new Session();
    sequence = 0;

    onShutdown() {
        this.session.close();
    }

    getAPI(context) {
        const execute = async (operation, target, interactive, verbose = false, recursive = true) => {
            const started = Date.now();
            const info = { request: ++this.sequence, accountId: target.accountId, operation, interactive, folder: target.path };
            if (operation === 'trash') info.recursive = recursive;
            const log = (event, fields) => {
                if (!verbose) return;
                if (event === 'resolved') info.folder = fields.folder;
                try {
                    const data = { ...info, event, elapsedMs: Date.now() - started, ...fields };
                    const line = `Xpunge ESR: ${JSON.stringify(data)}`;
                    if (globalThis.console?.info) globalThis.console.info(line);
                    else Services.console.logStringMessage(line);
                } catch {
                    // Console teardown must not prevent a late callback from releasing the gate.
                }
            };
            const result = await invoke(operation, target, interactive, info, log);
            log('result', result);
            return result;
        };
        const invoke = async (operation, target, interactive, info, log) => {
            try {
                if (this.session.pending || this.session.closed) return outcome('deferred', 0, 'busy');
                const resolveFolder = () => context.extension.folderManager.get(target.accountId, target.path);
                const folder = resolveFolder();
                if (!Number.isInteger(major) || major < 153 || !eligible(folder) ||
                    !['imap', 'none', 'pop3', 'rss'].includes(folder.server.type) ||
                    folder.isServer !== target.isRoot) return outcome('failed');
                info.type = folder.server.type;
                log('target');
                if (folder.server.type === 'imap' && Services.io.offline) return outcome('deferred', 0, 'offline');
                if (operation === 'compact') return await this.session.compact(folder, interactive, log);
                if (!folder.isServer) return outcome('failed');
                return await this.session.empty(folder, operation === 'junk', interactive, resolveFolder, log, info.recursive);
            } catch (error) {
                return failure(error);
            }
        };
        return { Xpunge: {
            confirm(title, message) { return Promise.resolve(confirm(title, message)); },
            emptyJunk: (folder, interactive, verbose) => execute('junk', folder, interactive, verbose),
            emptyTrash: (folder, interactive, verbose, recursive) => execute('trash', folder, interactive, verbose, recursive),
            compact: (folder, interactive, verbose) => execute('compact', folder, interactive, verbose),
        } };
    }
};
