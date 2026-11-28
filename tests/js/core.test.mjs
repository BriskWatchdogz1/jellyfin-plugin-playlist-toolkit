import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const core = createRequire(import.meta.url)(path.join(here, '../../src/Jellyfin.Plugin.PlaylistToolkit/Web/client.js'));

const entry = (pid, id) => ({ PlaylistItemId: pid, Id: id });

test('ownedEntries: finds session entries wherever they are', () => {
    const queue = [entry('e1', 'a'), entry('x9', 'z'), entry('e7', 'b')];
    assert.deepEqual(core.ownedEntries(queue, ['e7', 'e1']).map((e) => e.PlaylistItemId), ['e1', 'e7']);
    assert.equal(core.ownedEntries(queue, ['gone']).length, 0);
});

test('ownedEntries: a long session keeps ownership (no limit on remembered entries)', () => {
    const ids = Array.from({ length: 300 }, (_, i) => 'e' + i);
    const queue = [entry('e0', 'a')];
    assert.equal(core.ownedEntries(queue, ids).length, 1);
});

test('addedEntries: new entries of the part, tolerant of removals by other scripts', () => {
    const before = [entry('e1', 'a'), entry('e2', 'b'), entry('e3', 'c')];
    // another script removed e2 meanwhile and the part [d, e, f] was appended
    const after = [entry('e1', 'a'), entry('e3', 'c'), entry('e4', 'd'), entry('e5', 'e'), entry('e6', 'f')];
    assert.deepEqual(core.addedEntries(before, after, ['d', 'e', 'f']).map((e) => e.PlaylistItemId), ['e4', 'e5', 'e6']);
});

test('addedEntries: foreign new entries (user queued something else) are not taken', () => {
    const before = [entry('e1', 'a')];
    const after = [entry('e1', 'a'), entry('e2', 'd'), entry('u1', 'zzz')];
    assert.deepEqual(core.addedEntries(before, after, ['d']).map((e) => e.PlaylistItemId), ['e2']);
});

test('staleEntries: removed tracks waiting in the queue, not the running one, not foreign ones', () => {
    const queue = [entry('e1', 'AAAA'), entry('e2', 'bbbb'), entry('e3', 'cccc'), entry('u1', 'dddd'), entry('e4', 'eeee')];
    const entries = ['e1', 'e2', 'e3', 'e4'];
    // playlist lost bbbb, cccc, dddd and eeee; queue position 1 is running
    const stale = core.staleEntries(queue, 1, entries, ['aaaa']);
    assert.deepEqual(stale.map((e) => e.PlaylistItemId), ['e3', 'e4']);
});

test('staleEntries: ids compare without dashes and case', () => {
    const queue = [entry('e1', 'x'), entry('e2', '11111111222233334444555555555555')];
    assert.equal(core.staleEntries(queue, 0, ['e2'], ['11111111-2222-3333-4444-555555555555']).length, 0);
});

test('staleEntries: everything is still in the playlist', () => {
    const queue = [entry('e1', 'a'), entry('e2', 'b')];
    assert.equal(core.staleEntries(queue, 0, ['e1', 'e2'], ['a', 'b']).length, 0);
});

test('staleEntries: the running entry only counts when asked for (a track that started after it was removed)', () => {
    const queue = [entry('e1', 'aaaa'), entry('e2', 'bbbb'), entry('e3', 'cccc')];
    const entries = ['e1', 'e2', 'e3'];
    assert.deepEqual(core.staleEntries(queue, 1, entries, ['aaaa', 'cccc']).map((e) => e.PlaylistItemId), []);
    assert.deepEqual(core.staleEntries(queue, 1, entries, ['aaaa', 'cccc'], true).map((e) => e.PlaylistItemId), ['e2']);
});

test('staleEntries: disliked or queue-removed tracks are stale although they are in the playlist; the entry started on purpose is not', () => {
    const queue = [entry('e1', 'aaaa'), entry('e2', 'bbbb'), entry('e3', 'cccc'), entry('e4', 'bbbb')];
    const entries = ['e1', 'e2', 'e3', 'e4'];
    const all = ['aaaa', 'bbbb', 'cccc'];
    assert.deepEqual(core.staleEntries(queue, 0, entries, all, false, ['BBBB']).map((e) => e.PlaylistItemId), ['e2', 'e4']);
    assert.deepEqual(core.staleEntries(queue, 1, entries, all, true, ['bbbb'], 'e2').map((e) => e.PlaylistItemId), ['e4']);
});

test('splitArticle: a whole first word from the list, with more words after it', () => {
    const list = ['The', 'Die'];
    assert.deepEqual(core.splitArticle('The Pretty Reckless', list), { article: 'The', rest: 'Pretty Reckless' });
    assert.deepEqual(core.splitArticle('die Antwoord', list), { article: 'die', rest: 'Antwoord' });
    for (const name of ['Diesel', 'Theory of a Deadman', 'The', 'Die ', 'Within Temptation', '']) {
        assert.equal(core.splitArticle(name, list), null, name);
    }
    assert.equal(core.splitArticle('The Who', []), null);
});

test('historyClickAction: playlist button opens the window, never plays the row', () => {
    assert.equal(core.historyClickAction({ playlistButton: true, otherButton: true, row: true }), 'playlists');
});

test('historyClickAction: links and stock buttons keep their own action, a bare row plays', () => {
    assert.equal(core.historyClickAction({ link: true, row: true }), 'link');
    assert.equal(core.historyClickAction({ otherButton: true, row: true }), 'none');
    assert.equal(core.historyClickAction({ row: true }), 'play');
    assert.equal(core.historyClickAction({}), 'none');
});

test('firstVisibleRow: "Up next" starts after the row the page marks as playing (remote session, empty local queue)', () => {
    assert.equal(core.firstVisibleRow(4, -1), 5);
    assert.equal(core.firstVisibleRow(4, 0), 5);
});

test('firstVisibleRow: without a marked row the local queue position is used, else everything is shown', () => {
    assert.equal(core.firstVisibleRow(-1, 3), 4);
    assert.equal(core.firstVisibleRow(-1, -1), 0);
});

test('dropIndex: the row under the pointer, clamped to the list', () => {
    assert.equal(core.dropIndex(300, 100, 50, 10), 4);
    assert.equal(core.dropIndex(100, 100, 50, 10), 0);
    assert.equal(core.dropIndex(-500, 100, 50, 10), 0);
    assert.equal(core.dropIndex(99999, 100, 50, 10), 9);
    assert.equal(core.dropIndex(300, 100, 50, 0), 0);
});

test('dropIndex: a table scrolled far up (thousands of rows) still gives the right row', () => {
    // body top is 90,000 px above the viewport, row height 46: pointer at 400 px is row (90000 + 400) / 46
    assert.equal(core.dropIndex(400, -90000, 46, 5000), Math.floor(90400 / 46));
});

test('dropSlot: line below the target when moving down, above it when moving up', () => {
    assert.equal(core.dropSlot(2, 6), 7);
    assert.equal(core.dropSlot(6, 2), 2);
    assert.equal(core.dropSlot(3, 3), 3);
});

test('moveInList: the entry ends at the given index; bad indexes change nothing', () => {
    assert.deepEqual(core.moveInList(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd']);
    assert.deepEqual(core.moveInList(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c']);
    assert.deepEqual(core.moveInList(['a', 'b'], 0, 5), ['a', 'b']);
    const original = ['a', 'b', 'c'];
    core.moveInList(original, 0, 2);
    assert.deepEqual(original, ['a', 'b', 'c']);
});

test('edgeScroll: scrolls near the edges, faster further in, not in the middle', () => {
    assert.equal(core.edgeScroll(500, 100, 900, 60, 30), 0);
    assert.equal(core.edgeScroll(100, 100, 900, 60, 30), -30);
    assert.ok(core.edgeScroll(130, 100, 900, 60, 30) < 0 && core.edgeScroll(130, 100, 900, 60, 30) > -30);
    assert.equal(core.edgeScroll(900, 100, 900, 60, 30), 30);
    assert.equal(core.edgeScroll(2000, 100, 900, 60, 30), 30);
});

test('positionToIndex: 1-based position typed by the user to the 0-based index of the server', () => {
    assert.equal(core.positionToIndex('1', 40), 0);
    assert.equal(core.positionToIndex('5', 40), 4);
    assert.equal(core.positionToIndex(' 18 ', 40), 17);
    assert.equal(core.positionToIndex('40', 40), 39);
});

test('positionToIndex: anything but a whole number from 1 to count is refused', () => {
    ['0', '41', '-3', '2.5', '', 'abc', '1e1', null, undefined].forEach((value) => assert.equal(core.positionToIndex(value, 40), -1, String(value)));
    assert.equal(core.positionToIndex('1', 0), -1);
});

test('move from position 18 to position 5 and back (UI numbers 1-based, list index 0-based)', () => {
    const list = Array.from({ length: 20 }, (_, i) => 'e' + (i + 1));
    const up = core.moveInList(list, core.positionToIndex('18', 20), core.positionToIndex('5', 20));
    assert.equal(up[4], 'e18');
    assert.deepEqual(up.slice(0, 6), ['e1', 'e2', 'e3', 'e4', 'e18', 'e5']);
    assert.equal(up.length, 20);
    const down = core.moveInList(up, 4, 17);
    assert.deepEqual(down, list);
});

test('moveInList: first and last position, and a track that is in the list twice moves by its place, not by its id', () => {
    assert.deepEqual(core.moveInList(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b']);
    assert.deepEqual(core.moveInList(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a']);
    assert.deepEqual(core.moveInList(['x', 'b', 'x'], 2, 0), ['x', 'x', 'b']);
    assert.deepEqual(core.moveInList(['x', 'b', 'x'], 0, 1), ['b', 'x', 'x']);
});

test('formatCount: exact up to 9999, above that 9999+', () => {
    assert.equal(core.formatCount(0), '0');
    assert.equal(core.formatCount(1), '1');
    assert.equal(core.formatCount(99), '99');
    assert.equal(core.formatCount(100), '100');
    assert.equal(core.formatCount(9999), '9999');
    assert.equal(core.formatCount(10000), '9999+');
    assert.equal(core.formatCount(123456), '9999+');
    assert.equal(core.formatCount(undefined), '0');
    assert.equal(core.formatCount(-4), '0');
});

test('normalizeHex: #RRGGBB in upper case, anything else null', () => {
    assert.equal(core.normalizeHex('#1e88e5'), '#1E88E5');
    assert.equal(core.normalizeHex(' 1E88E5 '), '#1E88E5');
    ['', '#12345', '#1234567', '#GGGGGG', 'red', null, undefined, '#1e88e5;x'].forEach((v) => assert.equal(core.normalizeHex(v), null, String(v)));
});

test('contrastRatio: black on white is 21, equal colours 1', () => {
    assert.ok(Math.abs(core.contrastRatio('#000000', '#FFFFFF') - 21) < 0.001);
    assert.ok(Math.abs(core.contrastRatio('#336699', '#336699') - 1) < 0.001);
});

test('autoTextColor: black on light badges, white on dark ones, and always at least 4.5:1', () => {
    assert.equal(core.autoTextColor('#FBC02D'), '#000000');
    assert.equal(core.autoTextColor('#000000'), '#FFFFFF');
    assert.equal(core.autoTextColor('#1565C0'), '#FFFFFF');
    assert.equal(core.autoTextColor('#00A4DC'), '#000000');
    for (let r = 0; r < 256; r += 51) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) {
        const hex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
        assert.ok(core.isReadable(hex, core.autoTextColor(hex)), hex);
    }
});

test('textColorFor: a chosen colour wins, otherwise automatic; the warning threshold is 4.5', () => {
    assert.equal(core.textColorFor('#000000', '#ffcc00'), '#FFCC00');
    assert.equal(core.textColorFor('#000000', null), '#FFFFFF');
    assert.equal(core.textColorFor('#000000', 'auto'), '#FFFFFF');
    assert.equal(core.isReadable('#FFFFFF', '#767676'), true);    // 4.54:1
    assert.equal(core.isReadable('#FFFFFF', '#777777'), false);   // 4.48:1
    assert.equal(core.isReadable('#00A4DC', '#FFFFFF'), false);   // stock blue with white text is hard to read
});

test('dominantColor: colourful pixels win over grey ones, grey covers give their average, no pixels give null', () => {
    const px = (...rgb) => rgb.flatMap(([r, g, b]) => [r, g, b, 255]);
    assert.equal(core.dominantColor(px([200, 30, 30], [200, 30, 30], [128, 128, 128], [20, 20, 20])), '#C81E1E');
    assert.equal(core.dominantColor(px([100, 100, 100], [100, 100, 100])), '#646464');
    assert.equal(core.dominantColor([]), null);
    assert.equal(core.dominantColor([255, 0, 0, 0]), null);
});

test('historyClickAction: the "more" button opens the menu and never plays the row', () => {
    assert.equal(core.historyClickAction({ moreButton: true, otherButton: true, row: true }), 'more');
    assert.equal(core.historyClickAction({ playlistButton: true, moreButton: false, otherButton: true, row: true }), 'playlists');
});

test('historyPlan: play next inserts only; replay inserts and skips; without a running track the song plays on its own', () => {
    assert.deepEqual(core.historyPlan('next', true), ['playNext']);
    assert.deepEqual(core.historyPlan('replay', true), ['playNext', 'nextTrack']);
    assert.deepEqual(core.historyPlan('replay', false), ['playNow']);
    assert.deepEqual(core.historyPlan('next', false), ['playNow']);
});

test('historyPlan: no step ever replaces or addresses an existing queue entry (no play-now while something runs)', () => {
    ['next', 'replay'].forEach((action) => assert.ok(!core.historyPlan(action, true).includes('playNow'), action));
});

test('sessionCommand: the requests for a remote session (PlayNext with the one item id, then NextTrack)', () => {
    assert.deepEqual(core.sessionCommand('sess 1', 'playNext', 'abc'), { method: 'POST', path: 'Sessions/sess%201/Playing', query: { playCommand: 'PlayNext', itemIds: 'abc' } });
    assert.deepEqual(core.sessionCommand('s1', 'nextTrack', 'abc'), { method: 'POST', path: 'Sessions/s1/Playing/NextTrack', query: {} });
    assert.deepEqual(core.sessionCommand('s1', 'playNow', 'abc').query, { playCommand: 'PlayNow', itemIds: 'abc' });
    const sequence = core.historyPlan('replay', true).map((step) => core.sessionCommand('s1', step, 'abc'));
    assert.deepEqual(sequence.map((c) => c.path), ['Sessions/s1/Playing', 'Sessions/s1/Playing/NextTrack']);
    assert.ok(sequence.every((c) => !('startIndex' in c.query) && !('StartIndex' in c.query)));
});

const rowsOf = (...pairs) => pairs.map(([itemId, entryId]) => ({ itemId, entryId }));

test('runningRow: the session\'s entry id finds the running row, also when the stock marker is stale', () => {
    const rows = rowsOf(['a', 'e1'], ['b', 'e2'], ['c', 'e3'], ['b', 'e4'], ['d', 'e5']);
    assert.deepEqual(core.runningRow(rows, { entryId: 'e4', itemId: 'b' }, 0), { index: 3, stale: false });
    assert.deepEqual(core.runningRow(rows, { entryId: 'e2', itemId: 'b' }, 3), { index: 1, stale: false });
});

test('runningRow: an entry id that is not in the list means the list is stale (nothing may be derived from it)', () => {
    const rows = rowsOf(['a', 'e1'], ['b', 'e2'], ['c', 'e3']);
    assert.deepEqual(core.runningRow(rows, { entryId: 'new-entry', itemId: 'b' }, 1), { index: -1, stale: true });
    // the same track elsewhere in the list must not be taken for it
    assert.deepEqual(core.runningRow(rows, { entryId: 'new-entry', itemId: 'a' }, 2), { index: -1, stale: true });
});

test('runningRow: without an entry id the track decides, never pulling back to an earlier entry of the same track', () => {
    const rows = rowsOf(['a', 'e1'], ['b', 'e2'], ['c', 'e3'], ['b', 'e4']);
    assert.deepEqual(core.runningRow(rows, { itemId: 'b' }, 2), { index: 3, stale: false });
    assert.deepEqual(core.runningRow(rows, { itemId: 'a' }, 2), { index: 2, stale: false });
    assert.deepEqual(core.runningRow(rows, {}, 2), { index: 2, stale: false });
    assert.deepEqual(core.runningRow(rows, null, -1), { index: -1, stale: false });
});

test('visible range with a stale marker: the row after the running one starts "Up next"; a stale list shows everything', () => {
    const rows = rowsOf(['a', 'e1'], ['b', 'e2'], ['c', 'e3'], ['d', 'e4']);
    const running = core.runningRow(rows, { entryId: 'e3', itemId: 'c' }, 0);       // marker still on row 0
    assert.equal(core.firstVisibleRow(running.index, -1), 3);
    const stale = core.runningRow(rows, { entryId: 'x9', itemId: 'c' }, 0);
    assert.equal(stale.stale, true);
});

test('playOrderIds: the whole playlist in stored order from the first entry, whatever order the rows arrive in', () => {
    const rows = [{ Id: 'c', Index: 2 }, { Id: 'a', Index: 0 }, { Id: 'b', Index: 1 }];
    assert.deepEqual(core.playOrderIds(rows, true), ['a', 'b', 'c']);
    assert.equal(rows[0].Id, 'c');   // the caller's list is not reordered
});

test('playOrderIds: disliked songs are left out, but the list is never empty because of it; a track in the list twice stays twice', () => {
    const rows = [{ Id: 'a', Index: 0, IsDisliked: true }, { Id: 'b', Index: 1 }, { Id: 'a', Index: 2, IsDisliked: true }, { Id: 'b', Index: 3 }];
    assert.deepEqual(core.playOrderIds(rows, true), ['b', 'b']);
    assert.deepEqual(core.playOrderIds(rows, false), ['a', 'b', 'a', 'b']);
    assert.deepEqual(core.playOrderIds([{ Id: 'x', Index: 0, IsDisliked: true }], true), ['x']);
    assert.deepEqual(core.playOrderIds([], true), []);
});

test('playOrderIds: more than 300 entries are all queued (the stock button stops at 300)', () => {
    const rows = Array.from({ length: 450 }, (_, i) => ({ Id: 't' + i, Index: i }));
    const ids = core.playOrderIds(rows, true);
    assert.equal(ids.length, 450);
    assert.equal(ids[0], 't0');
    assert.equal(ids[449], 't449');
});

test('badgePlan: known counts are shown at once even when old, and asked for again once they are old or missing', () => {
    assert.deepEqual(core.badgePlan(undefined, 1000, 30000), { show: false, fetch: true });
    assert.deepEqual(core.badgePlan({ info: { Count: 5 }, time: 900 }, 1000, 30000), { show: true, fetch: false });
    assert.deepEqual(core.badgePlan({ info: { Count: 5 }, time: 0 }, 40000, 30000), { show: true, fetch: true });
    assert.deepEqual(core.badgePlan({ info: { Count: 5 }, time: 0, pending: true }, 40000, 30000), { show: true, fetch: false });
    assert.deepEqual(core.badgePlan({ info: null, time: 100 }, 200, 30000), { show: false, fetch: false });
});

test('settingsEntries: the plugin\'s settings in the stock menus follow the rights of the panel menu', () => {
    assert.deepEqual(core.settingsEntries({ CanManage: true, CanShare: true }), ['details', 'badge', 'share']);
    assert.deepEqual(core.settingsEntries({ CanManage: false, CanShare: true }), ['share']);
    assert.deepEqual(core.settingsEntries({ CanManage: true, CanShare: false }), ['details', 'badge']);
    assert.deepEqual(core.settingsEntries({ CanManage: false, CanShare: false }), []);
    assert.deepEqual(core.settingsEntries(null), []);
});

// ---- the plugin's dialogs: every element a dialog looks up by class must be in its own template (a renamed class in one dialog
// once broke "Image and description": the lookup found nothing and the dialog did not open)
import fs from 'node:fs';
const clientSource = fs.readFileSync(path.join(here, '../../src/Jellyfin.Plugin.PlaylistToolkit/Web/client.js'), 'utf8');

function functionBody(name) {
    const start = clientSource.indexOf('    function ' + name + '(');
    assert.ok(start >= 0, name + ' exists');
    const next = clientSource.indexOf('\n    function ', start + 10);
    return clientSource.slice(start, next < 0 ? undefined : next);
}

for (const name of ['detailsDialog', 'badgeDialog', 'shareDialog']) {
    test(`${name}: every class it looks up with querySelector is built by the dialog itself`, () => {
        const full = functionBody(name);
        const body = full.replace(/querySelector(?:All)?\('[^']+'\)/g, '');   // the lookups themselves do not count as "built"
        const looked = [...full.matchAll(/querySelector(?:All)?\('([^']+)'\)/g)].map((m) => m[1]);
        assert.ok(looked.length > 0);
        for (const selector of looked) {
            for (const cls of selector.match(/\.[A-Za-z][\w-]*/g) || []) {
                const name2 = cls.slice(1);
                // either in a template string / className of this dialog, or a stock class (not ours)
                if (!name2.startsWith('pt-')) {
                    continue;
                }
                assert.ok(body.includes(name2), `${name}: ${selector} looks for ${name2}, which the dialog never creates`);
            }
        }
    });
}

test('settingsEntries: every entry key has a dialog to open and a label (head menu, Edit dialog section, panel menu)', () => {
    const keys = core.settingsEntries({ CanManage: true, CanShare: true });
    assert.deepEqual(keys, ['details', 'badge', 'share']);
    const action = functionBody('settingsAction');
    assert.ok(action.includes('detailsDialog(panel)') && action.includes('badgeDialog(panel)') && action.includes('shareDialog(panel)'));
    for (const key of keys) {
        assert.ok(action.includes(`'${key}'`), key);
    }
    assert.match(clientSource, /var SETTINGS_LABEL = \{ details: 'editDetails', badge: 'badgeMenu', share: 'shareUsers' \}/);
});

test('hexFieldState: empty, valid or invalid; an invalid code is never read as "keep the old colour"', () => {
    assert.equal(core.hexFieldState(''), 'empty');
    assert.equal(core.hexFieldState('   '), 'empty');
    assert.equal(core.hexFieldState(null), 'empty');
    assert.equal(core.hexFieldState('#1e88e5'), 'valid');
    assert.equal(core.hexFieldState('1E88E5'), 'valid');
    ['#zzz', '#12345', 'red', '#1234567', '#12 456'].forEach((v) => assert.equal(core.hexFieldState(v), 'invalid', v));
});

test('the duration column hides below 420 px (handle, title, heart, thumb and menu stay reachable at 360 to 480 px)', () => {
    const src = fs.readFileSync(path.join(here, '../../src/Jellyfin.Plugin.PlaylistToolkit/Web/client.js'), 'utf8');
    assert.match(src, /id: 'duration'[^\n]*hideBelow: 420/);
    // fixed widths that remain at 360 px: handle 2.6em + heart 2.4em + thumb 2.4em + menu 2.4em + title minimum 6em
    const fixed = 2.6 + 2.4 * 3 + 6;
    assert.ok(fixed * 16 + 4 * 8 < 360 - 40, 'the remaining columns fit a 320 px table at 16 px text');
});

test('headDuration: the stock form of the running time; nothing for an empty list', () => {
    assert.equal(core.headDuration(5463e7, 40), '1h 31m');
    assert.equal(core.headDuration(9e7, 3), '1m');           // 9 s is shown as 1m, like the stock head
    assert.equal(core.headDuration(27e9, 12), '45m');
    assert.equal(core.headDuration(0, 0), '');
    assert.equal(core.headDuration(3600e7 * 2, 5), '2h 0m');
});

test('countKey: singular only for exactly 1', () => {
    assert.equal(core.countKey(1), 'tracksOne');
    ['0', 2, 100].forEach((n) => assert.equal(core.countKey(Number(n)), 'tracks'));
    assert.equal(core.countKey(0), 'tracks');
});

test('every text key used for counts exists in both languages (head, summary line, admin list)', () => {
    const src = fs.readFileSync(path.join(here, '../../src/Jellyfin.Plugin.PlaylistToolkit/Web/client.js'), 'utf8');
    const en = src.slice(src.indexOf('en: {'), src.indexOf('de: {'));
    const de = src.slice(src.indexOf('de: {'));
    for (const key of ['tracks', 'tracksOne', 'tracksFiltered', 'visShared', 'adminHidden']) {
        assert.match(en, new RegExp(`\\b${key}: `), 'en ' + key);
        assert.match(de.slice(0, de.indexOf('\n    };')), new RegExp(`\\b${key}: `), 'de ' + key);
    }
});

// ---- custom order of the playlist cards
const cards = (...ids) => ids.map((Id) => ({ Id }));
const idsOf = (list) => list.map((c) => c.Id);

test('orderItems: known playlists in the stored order, new ones behind in their own sequence', () => {
    const items = cards('a', 'b', 'c', 'd', 'e');
    assert.deepEqual(idsOf(core.orderItems(items, ['c', 'a', 'x'])), ['c', 'a', 'b', 'd', 'e']);
    assert.deepEqual(idsOf(core.orderItems(items, [])), ['a', 'b', 'c', 'd', 'e']);
});

test('orderItems: ids are compared without dashes and case', () => {
    const items = cards('AA-BB', 'cc-dd');
    assert.deepEqual(idsOf(core.orderItems(items, ['ccdd', 'aabb'])), ['cc-dd', 'AA-BB']);
});

test('reconcileOrder: deleted playlists drop out, new ones go to the end', () => {
    const result = core.reconcileOrder(['c', 'gone', 'a'], ['a', 'b', 'c', 'd']);
    assert.deepEqual(result.order, ['c', 'a', 'b', 'd']);
    assert.equal(result.changed, true);
});

test('reconcileOrder: nothing to do when the order is complete; duplicates are removed', () => {
    assert.equal(core.reconcileOrder(['b', 'a'], ['a', 'b']).changed, false);
    const dup = core.reconcileOrder(['b', 'b', 'a'], ['a', 'b']);
    assert.deepEqual(dup.order, ['b', 'a']);
    assert.equal(dup.changed, true);
});

test('reconcileOrder: first use (empty order) takes the given sequence', () => {
    const result = core.reconcileOrder([], ['x', 'y']);
    assert.deepEqual(result.order, ['x', 'y']);
    assert.equal(result.changed, true);
});

test('moveId: front, back and a position; unknown ids change nothing', () => {
    const order = ['a', 'b', 'c', 'd'];
    assert.deepEqual(core.moveId(order, 'c', 'front'), ['c', 'a', 'b', 'd']);
    assert.deepEqual(core.moveId(order, 'b', 'back'), ['a', 'c', 'd', 'b']);
    assert.deepEqual(core.moveId(order, 'a', 2), ['b', 'c', 'a', 'd']);
    assert.deepEqual(core.moveId(order, 'd', 99), ['a', 'b', 'c', 'd']);
    assert.deepEqual(core.moveId(order, 'zz', 'front'), order);
    assert.deepEqual(order, ['a', 'b', 'c', 'd']);
});

test('slotToIndex: a card let go behind itself ends one index lower', () => {
    assert.equal(core.slotToIndex(1, 4), 3);
    assert.equal(core.slotToIndex(3, 1), 1);
    assert.equal(core.slotToIndex(2, 2), 2);
    assert.equal(core.slotToIndex(2, 3), 2);
});

test('nearestSlot: the gap beside the card under or nearest to the pointer', () => {
    const grid = [0, 1, 2, 3].map((i) => ({ left: (i % 2) * 100, right: (i % 2) * 100 + 90, top: Math.floor(i / 2) * 120, bottom: Math.floor(i / 2) * 120 + 100 }));
    assert.equal(core.nearestSlot(grid, 10, 10), 0);      // left half of card 0
    assert.equal(core.nearestSlot(grid, 80, 10), 1);      // right half of card 0
    assert.equal(core.nearestSlot(grid, 110, 50), 1);     // left half of card 1
    assert.equal(core.nearestSlot(grid, 500, 50), 2);     // far right of row 1: after card 1
    assert.equal(core.nearestSlot(grid, 20, 500), 2);     // below everything: before card 2 (left half of the nearest)
    assert.equal(core.nearestSlot(grid, 190, 500), 4);    // below everything, right: after the last
    assert.equal(core.nearestSlot([], 5, 5), 0);
});

const base = 'http://localhost:18096';
test('planPlaylistsQuery: the Playlists page request is recognised and asks for everything', () => {
    const url = base + '/Items?userId=u1&startIndex=100&limit=100&recursive=true&sortOrder=Ascending&parentId=p1&fields=MediaSourceCount&sortBy=SortName';
    const plan = core.planPlaylistsQuery(url, '#/playlists?topParentId=p1&collectionType=playlists', base);
    assert.equal(plan.start, 100);
    assert.equal(plan.limit, 100);
    assert.equal(plan.filtered, false);
    assert.ok(!/startIndex|limit/i.test(plan.url));
    assert.ok(plan.url.startsWith(base + '/Items?'));
    assert.ok(/parentId=p1/.test(plan.url) && /sortBy=SortName/.test(plan.url));
});

test('planPlaylistsQuery: other requests are left alone', () => {
    const query = '?userId=u1&startIndex=0&limit=100&parentId=p1';
    assert.equal(core.planPlaylistsQuery(base + '/Items' + query, '#/music?topParentId=p1', base), null);
    assert.equal(core.planPlaylistsQuery(base + '/Items' + query + '&includeItemTypes=MusicAlbum', '#/playlists', base), null);
    assert.equal(core.planPlaylistsQuery(base + '/Items/Filters' + query, '#/playlists', base), null);
    assert.equal(core.planPlaylistsQuery(base + '/Items?userId=u1&limit=5', '#/playlists', base), null);
    assert.equal(core.planPlaylistsQuery(base + '/Users/x/Items' + query, '#/details?id=1', base), null);
});

test('planPlaylistsQuery: a filter, a search or the letter picker makes the request filtered', () => {
    const hash = '#/playlists';
    const q = (extra) => core.planPlaylistsQuery(base + '/Items?userId=u&parentId=p&startIndex=0&limit=50' + extra, hash, base);
    assert.equal(q('&Filters=IsFavorite').filtered, true);
    assert.equal(q('&nameStartsWith=B').filtered, true);
    assert.equal(q('&searchTerm=x').filtered, true);
    assert.equal(q('&nameStartsWith=').filtered, false);
});

test('planPlaylistsQuery: works with a relative url', () => {
    const plan = core.planPlaylistsQuery('Items?userId=u&parentId=p&startIndex=2&limit=3', '#/playlists', base);
    assert.equal(plan.start, 2);
    assert.equal(plan.url.indexOf('Items?'), 0);
});

test('applyPlaylistsOrder: cuts the asked page out of the custom order and keeps the total', () => {
    const data = { Items: cards('a', 'b', 'c', 'd', 'e'), TotalRecordCount: 5, StartIndex: 0 };
    const result = core.applyPlaylistsOrder(data, { start: 2, limit: 2 }, true, ['e', 'd', 'c', 'b', 'a']);
    assert.deepEqual(result.ids, ['c', 'b']);
    assert.deepEqual(result.all, ['e', 'd', 'c', 'b', 'a']);
    assert.equal(result.data.TotalRecordCount, 5);
    assert.equal(result.data.StartIndex, 2);
    assert.equal(data.Items.length, 5);
});

test('applyPlaylistsOrder: switched off the server order is only cut into the page; no limit gives the rest', () => {
    const data = { Items: cards('a', 'b', 'c'), TotalRecordCount: 3 };
    assert.deepEqual(core.applyPlaylistsOrder(data, { start: 1, limit: 1 }, false, ['c']).ids, ['b']);
    assert.deepEqual(core.applyPlaylistsOrder(data, { start: 1, limit: 0 }, true, ['c']).ids, ['a', 'b']);
});

test('applyPlaylistsOrder: a page behind the end falls back to the first page', () => {
    const data = { Items: cards('a', 'b', 'c'), TotalRecordCount: 3 };
    const plan = { start: 40, limit: 2 };
    const result = core.applyPlaylistsOrder(data, plan, false, []);
    assert.deepEqual(result.ids, ['a', 'b']);
    assert.equal(result.data.StartIndex, 0);
    assert.equal(plan.start, 0);
    const empty = core.applyPlaylistsOrder({ Items: [], TotalRecordCount: 0 }, { start: 40, limit: 2 }, false, []);
    assert.deepEqual(empty.ids, []);
});

// ---- replay on a player of another device (a remote session)
// A fake remote session: the commands are taken in the order they arrive; NextTrack makes the requested track the running one
// after `switchAfter` state reads (0 = at once), never when `never` is set.
function fakeSession({ item = 'STAY', switchAfter = 0, never = false } = {}) {
    const log = [];
    let running = 'HEADSHOT';
    let skipped = false;
    let reads = 0;
    const io = {
        playNext: async () => { log.push('playNext'); },
        nextTrack: async () => { log.push('nextTrack'); skipped = true; },
        runningId: () => {
            if (skipped && !never && reads++ >= switchAfter) { running = item; }
            return running;
        },
        wait: async (ms) => { log.push('wait ' + ms); }
    };
    return { io, log };
}
const opts = { delay: 1000, step: 250, timeout: 4000 };

test('replayRemote: play next, wait the delay, skip, then the session reports the track', async () => {
    const { io, log } = fakeSession();
    assert.equal(await core.replayRemote(io, 'STAY', 'replay', opts), 'playing');
    assert.deepEqual(log, ['playNext', 'wait 1000', 'nextTrack']);
});

test('replayRemote: a slow switch is waited for within the timeout', async () => {
    const { io, log } = fakeSession({ switchAfter: 6 });
    assert.equal(await core.replayRemote(io, 'STAY', 'replay', opts), 'playing');
    assert.ok(log.filter((l) => l === 'wait 250').length >= 5);
    assert.equal(log.filter((l) => l === 'nextTrack').length, 1);
});

test('replayRemote: the session never reports the track -> notSwitched after the timeout (the skip was sent once)', async () => {
    const { io, log } = fakeSession({ never: true });
    assert.equal(await core.replayRemote(io, 'STAY', 'replay', opts), 'notSwitched');
    assert.equal(log.filter((l) => l === 'nextTrack').length, 1);
    assert.equal(log.filter((l) => l === 'wait 250').length, 16);
});

test('replayRemote: a track that was already running does not need the switch to be noticed twice', async () => {
    const { io } = fakeSession({ item: 'HEADSHOT' });
    assert.equal(await core.replayRemote(io, 'HEADSHOT', 'replay', opts), 'playing');
});

test('replayRemote: play next only inserts, no wait, no skip', async () => {
    const { io, log } = fakeSession();
    assert.equal(await core.replayRemote(io, 'STAY', 'next', opts), 'queued');
    assert.deepEqual(log, ['playNext']);
});

test('replayRemote + makeSerial: two quick clicks never overlap (play next, skip, then the next pair)', async () => {
    const serial = core.makeSerial();
    const order = [];
    const make = (name) => ({
        playNext: async () => { order.push(name + ' playNext'); },
        nextTrack: async () => { order.push(name + ' nextTrack'); },
        runningId: () => name,
        wait: async () => { await new Promise((r) => setTimeout(r, 5)); }
    });
    const o = { delay: 20, step: 5, timeout: 50 };
    await Promise.all([serial(() => core.replayRemote(make('A'), 'A', 'replay', o)), serial(() => core.replayRemote(make('B'), 'B', 'replay', o))]);
    assert.deepEqual(order, ['A playNext', 'A nextTrack', 'B playNext', 'B nextTrack']);
});

test('makeSerial: tasks never overlap and a failure does not block the next', async () => {
    const serial = core.makeSerial();
    const events = [];
    const task = (name, fail) => async () => {
        events.push('start ' + name);
        await new Promise((r) => setTimeout(r, 15));
        events.push('end ' + name);
        if (fail) throw new Error('x');
    };
    const a = serial(task('A', true));
    const b = serial(task('B'));
    const c = serial(task('C'));
    await assert.rejects(a);
    await Promise.all([b, c]);
    assert.deepEqual(events, ['start A', 'end A', 'start B', 'end B', 'start C', 'end C']);
});

// ---- stale queue of a remote session: after a while the best match is used
const stalerows = (...ids) => ids.map((itemId, i) => ({ itemId, entryId: 'e' + i }));

test('runningRow: stale for good (60 s) -> without guess nothing, with guess the list is usable and marked uncertain', () => {
    const rows = stalerows('a', 'b', 'c', 'd');
    const state = { entryId: 'newEntry', itemId: 'c' };
    assert.deepEqual(core.runningRow(rows, state, 1, false), { index: -1, stale: true });
    const guessed = core.runningRow(rows, state, 1, true);
    assert.equal(guessed.index, 2);
    assert.equal(guessed.stale, false);
    assert.equal(guessed.uncertain, true);
});

test('runningRow: guess with the running track known only by its item id (no entry id)', () => {
    const rows = stalerows('a', 'b', 'c');
    assert.deepEqual(core.runningRow(rows, { entryId: '', itemId: 'b' }, 0, true), { index: 1, stale: false });
});

test('runningRow: a track that is in the list twice cannot be guessed: the list stays stale', () => {
    const rows = stalerows('x', 'a', 'x', 'b', 'x');
    assert.deepEqual(core.runningRow(rows, { entryId: 'gone', itemId: 'x' }, 1, true), { index: -1, stale: true });
    assert.equal(core.runningRow(rows, { entryId: 'gone', itemId: 'a' }, 4, true).index, 1);
});

test('runningRow: guess with no match at all stays stale (nothing wrong is shown as certain)', () => {
    assert.deepEqual(core.runningRow(stalerows('a', 'b'), { entryId: 'gone', itemId: 'zzz' }, 1, true), { index: -1, stale: true });
});

test('runningRow: a matching entry id is never uncertain, with or without guess', () => {
    const rows = stalerows('a', 'b');
    assert.deepEqual(core.runningRow(rows, { entryId: 'e1', itemId: 'b' }, 0, true), { index: 1, stale: false });
});

test('runningRow: the TV session of 17:21 (no PlaylistItemId, 200 entries, the running track at index 53 by item id)', () => {
    const rows = Array.from({ length: 200 }, (_, n) => ({ itemId: 'item' + n, entryId: 'playlistItem' + (1000 + n) }));
    const state = { entryId: null, itemId: 'item53' };
    assert.deepEqual(core.runningRow(rows, state, 50, false), { index: 53, stale: false });
    assert.deepEqual(core.runningRow(rows, state, -1, false), { index: 53, stale: false });
    // an entry id the list does not have: stale at first, after the wait found by track id (uncertain)
    assert.equal(core.runningRow(rows, { entryId: 'playlistItem9999', itemId: 'item53' }, 50, false).stale, true);
    const other = core.runningRow(rows, { entryId: 'playlistItem9999', itemId: 'item53' }, 50, true);
    assert.equal(other.index, 53);
    assert.equal(other.uncertain, true);
});

test('runningRow: neither id matches -> stale, also after the wait', () => {
    const rows = stalerows('a', 'b');
    assert.equal(core.runningRow(rows, { entryId: 'gone', itemId: 'zzz' }, 0, false).stale, true);
    assert.equal(core.runningRow(rows, { entryId: 'gone', itemId: 'zzz' }, 0, true).stale, true);
});


// ---- remote control of another device: the queue page (1.7.0.0 DAU findings)
const queue24 = Array.from({ length: 24 }, (_, i) => ({ Id: 'track' + i, PlaylistItemId: 'playlistItem' + i }));
// the form of GET /Sessions for a web player: the entry id is top level (PlayState has none), the queue is the server's copy
const session24 = (entryIndex) => ({ Id: 's1', PlaylistItemId: 'playlistItem' + entryIndex, NowPlayingItem: { Id: 'track' + entryIndex }, NowPlayingQueue: queue24, PlayState: { IsPaused: true } });

test('remoteQueueIndex: 24 entries and the device plays entry 2 -> index 2 from the top-level entry id', () => {
    assert.equal(core.remoteQueueIndex(session24(2)), 2);
    assert.equal(core.remoteQueueIndex(session24(0)), 0);
    assert.equal(core.remoteQueueIndex(session24(23)), 23);
});

test('remoteQueueIndex: a device without entry id is found by its running track; unknown entry, no queue or no session -> -1', () => {
    const noEntry = { NowPlayingItem: { Id: 'track5' }, NowPlayingQueue: queue24 };
    assert.equal(core.remoteQueueIndex(noEntry), 5);
    assert.equal(core.remoteQueueIndex({ PlaylistItemId: 'playlistItem99', NowPlayingItem: { Id: 'track5' }, NowPlayingQueue: queue24 }), -1);
    assert.equal(core.remoteQueueIndex({ PlaylistItemId: 'playlistItem1', NowPlayingItem: { Id: 'track1' } }), -1);
    assert.equal(core.remoteQueueIndex(null), -1);
});

test('the stock list of the entry-2 session: the rows are found by the session\'s entry id (no stale list)', () => {
    const rows = queue24.map((q) => ({ itemId: q.Id, entryId: q.PlaylistItemId }));
    assert.deepEqual(core.runningRow(rows, { entryId: 'playlistItem2', itemId: 'track2' }, -1, false), { index: 2, stale: false });
    assert.equal(core.firstVisibleRow(2, -1), 3);
});

test('jumpCommand: the queue as the session reports it (all entries, same order) and the clicked entry\'s index in it', () => {
    const command = core.jumpCommand(session24(2), 'playlistItem17');
    assert.equal(command.itemIds.length, 24);
    assert.deepEqual(command.itemIds, queue24.map((q) => q.Id));
    assert.equal(command.startIndex, 17);
    assert.equal(command.itemId, 'track17');
    // a queue with a track twice: the entry id decides, not the track
    const twice = { NowPlayingQueue: [{ Id: 'a', PlaylistItemId: 'e1' }, { Id: 'b', PlaylistItemId: 'e2' }, { Id: 'a', PlaylistItemId: 'e3' }] };
    assert.equal(core.jumpCommand(twice, 'e3').startIndex, 2);
    assert.deepEqual(core.jumpCommand(twice, 'e3').itemIds, ['a', 'b', 'a']);
});

test('jumpCommand: an entry the queue does not have -> null (nothing is sent)', () => {
    assert.equal(core.jumpCommand(session24(2), 'playlistItem500'), null);
    assert.equal(core.jumpCommand({ Id: 's' }, 'playlistItem1'), null);
});

test('jumpWindow: a queue that fits is sent whole; a longer one as the window around the clicked entry (the click stays in it)', () => {
    const command = core.jumpCommand(session24(2), 'playlistItem17');
    assert.deepEqual(core.jumpWindow(command, 200), command);
    const big = Array.from({ length: 2237 }, (_, i) => ({ Id: 't' + i, PlaylistItemId: 'e' + i }));
    for (const click of [0, 5, 1000, 2236]) {
        const whole = core.jumpCommand({ NowPlayingQueue: big }, 'e' + click);
        const cut = core.jumpWindow(whole, 200);
        assert.equal(cut.itemIds.length, 200);
        assert.equal(cut.itemIds[cut.startIndex], 't' + click);
    }
});

test('runningRow with a pending replay: the device runs a new entry of the replayed track -> the rows behind the old running row come next', () => {
    const rows = queue24.map((q) => ({ itemId: q.Id, entryId: q.PlaylistItemId }));
    // track 13 was replayed while entry 2 ran: its new entry is unknown to the stale list, the track is at row 13 of it as well
    const state = { entryId: 'playlistItem24', itemId: 'track13' };
    assert.deepEqual(core.runningRow(rows, state, 2, true, []), { index: 13, stale: false, uncertain: true });   // guessed: wrong (row 13)
    const pending = [{ itemId: 'track13', index: 2 }];
    assert.deepEqual(core.runningRow(rows, state, 2, false, pending), { index: 2, stale: false, predicted: true });
    assert.equal(core.firstVisibleRow(2, -1), 3);   // "Up next" goes on with entry 3, the songs that really come
});

test('runningRow with a pending jump: the device starts the clicked track under a new entry id', () => {
    const rows = queue24.map((q) => ({ itemId: q.Id, entryId: q.PlaylistItemId }));
    const pending = [{ itemId: 'track9', index: 9 }];
    assert.deepEqual(core.runningRow(rows, { entryId: 'playlistItem40', itemId: 'track9' }, 2, false, pending), { index: 9, stale: false, predicted: true });
    // another track under an unknown entry: not covered by it
    assert.equal(core.runningRow(rows, { entryId: 'playlistItem41', itemId: 'track10' }, 2, false, pending).stale, true);
});

test('pendingUpdate: "play next" is shown as queued until the device reports it; several newest first by the caller', () => {
    const known = queue24.map((q) => q.PlaylistItemId);
    const pending = [{ itemId: 'x1', index: 2, known, at: 1 }];
    // the session still has the old queue, track 2 runs
    let result = core.pendingUpdate(pending, session24(2));
    assert.equal(result.rows.length, 1);
    assert.equal(result.pending.length, 1);
    // the device reports: its queue now has a new entry of x1
    const reported = { ...session24(3), NowPlayingQueue: [...queue24, { Id: 'x1', PlaylistItemId: 'playlistItem24' }] };
    result = core.pendingUpdate(pending, reported);
    assert.equal(result.rows.length, 0);
    assert.equal(result.pending.length, 0);
});

test('pendingUpdate: a pending track that runs is no row any more; it is dropped when another track runs afterwards', () => {
    const known = queue24.map((q) => q.PlaylistItemId);
    const pending = [{ itemId: 'x1', index: 2, known, at: 1 }];
    const running = { ...session24(2), PlaylistItemId: 'playlistItem24', NowPlayingItem: { Id: 'x1' } };
    let result = core.pendingUpdate(pending, running);
    assert.equal(result.rows.length, 0);
    assert.equal(result.pending.length, 1);
    result = core.pendingUpdate(result.pending, session24(3));
    assert.equal(result.pending.length, 0);
});

test('pendingUpdate: a pending jump (silent) is never a row', () => {
    const known = queue24.map((q) => q.PlaylistItemId);
    const result = core.pendingUpdate([{ itemId: 'track9', index: 9, known, at: 1, silent: true }], session24(2));
    assert.equal(result.rows.length, 0);
    assert.equal(result.pending.length, 1);
});

// ---- 1.7.0.0 DAU findings, playlist and queue pages
test('planPlaylistsQuery: the Playlists page opened without a library (no ParentId) is the stock request and is left alone', () => {
    const hash = '#/playlists';
    const without = 'http://h/Items?startIndex=0&limit=100&recursive=true&sortBy=SortName&userId=u';
    assert.equal(core.planPlaylistsQuery(without, hash, 'http://h/web/'), null);
    const withParent = 'http://h/Items?parentId=abc&startIndex=0&limit=100&userId=u';
    assert.ok(core.planPlaylistsQuery(withParent, '#/playlists?topParentId=abc', 'http://h/web/'));
    // another page's request is never touched
    assert.equal(core.planPlaylistsQuery(withParent, '#/music?topParentId=abc', 'http://h/web/'), null);
});

test('formatMinutes: the stock header\'s style (whole minutes, at least 1m)', () => {
    assert.equal(core.formatMinutes(57 * 10000000), '1m');
    assert.equal(core.formatMinutes(93 * 10000000), '2m');
    assert.equal(core.formatMinutes(65 * 60 * 10000000), '1h 5m');
    assert.equal(core.formatMinutes(120 * 60 * 10000000), '2h 0m');
});

test('sheetTop: a popup is kept inside the window; one taller than the window starts at the margin', () => {
    assert.equal(core.sheetTop(100, 300, 700, 8), 100);
    assert.equal(core.sheetTop(500, 300, 700, 8), 392);
    assert.equal(core.sheetTop(103, 378, 420, 8), 34);
    assert.equal(core.sheetTop(103, 500, 420, 8), 8);
    assert.equal(core.sheetTop(-30, 200, 700, 8), 8);
});

test('m3uName: the #PLAYLIST line names the import, else the file name', () => {
    assert.equal(core.m3uName('#EXTM3U\n#PLAYLIST:Road Trip \n#EXTINF:1,a\nx.mp3', 'a.m3u'), 'Road Trip');
    assert.equal(core.m3uName('﻿#PLAYLIST:Mix\r\nx.mp3', 'a.m3u8'), 'Mix');
    assert.equal(core.m3uName('#EXTM3U\nx.mp3', 'Evening.m3u8'), 'Evening');
    assert.equal(core.m3uName('#PLAYLIST:   \nx.mp3', 'Evening.M3U'), 'Evening');
});

test('publicAccessLocked: only owner and administrators (share right) change public access', () => {
    assert.equal(core.publicAccessLocked({ CanShare: true }), false);
    assert.equal(core.publicAccessLocked({ CanShare: false, CanEditItems: true }), true);
    assert.equal(core.publicAccessLocked(null), false);
});

test('saveFailure: a refused image upload is the image field, not the description', () => {
    assert.deepEqual(core.saveFailure('image', { status: 400, body: 'The body is not an image of the declared type.' }), { field: 'image' });
});

test('saveFailure: only a clearly recognised description refusal becomes "too long"', () => {
    assert.deepEqual(core.saveFailure('description', { status: 400, body: 'Description is longer than 2000 characters.' }), { field: 'description', limit: 2000 });
    assert.deepEqual(core.saveFailure('description', { status: 400, body: 'something else' }), { field: 'other' });
    assert.deepEqual(core.saveFailure('image', { status: 500, body: '' }), { field: 'other' });
    assert.deepEqual(core.saveFailure('description', null), { field: 'other' });
});

test('creationOrder / reconcileOrder: new playlists go to the end, the oldest first (not in the order of the stock sort)', () => {
    // the stock sort sent the newest first (P003, P002, P001); P000 is already in the stored order
    const items = [
        { Id: 'p3', DateCreated: '2026-11-25T10:03:00.0000000Z' },
        { Id: 'p2', DateCreated: '2026-11-25T10:02:00.0000000Z' },
        { Id: 'p1', DateCreated: '2026-11-25T10:01:00.0000000Z' },
        { Id: 'p0', DateCreated: '2026-11-25T09:00:00.0000000Z' },
    ];
    const ids = core.creationOrder(items).map((i) => i.Id);
    assert.deepEqual(ids, ['p0', 'p1', 'p2', 'p3']);
    assert.deepEqual(core.reconcileOrder(['p0'], ids).order, ['p0', 'p1', 'p2', 'p3']);
    // shown before the order is saved: known ones in their place, new ones at the end by age
    assert.deepEqual(core.orderItems(items, ['p0']).map((i) => i.Id), ['p0', 'p1', 'p2', 'p3']);
    assert.deepEqual(core.orderItems(items, ['p2', 'p0']).map((i) => i.Id), ['p2', 'p0', 'p1', 'p3']);
});

test('creationOrder: without dates the order of the server stays', () => {
    assert.deepEqual(core.creationOrder([{ Id: 'b' }, { Id: 'a' }]).map((i) => i.Id), ['b', 'a']);
});

test('creationOrder: the same creation second is ordered by id, whatever order the server sent', () => {
    const t = '2026-11-25T10:00:00.0000000Z';
    const a = { Id: 'AA-11', DateCreated: t };
    const b = { Id: 'bb22', DateCreated: t };
    const c = { Id: 'cc33', DateCreated: '2026-11-25T09:00:00.0000000Z' };
    assert.deepEqual(core.creationOrder([b, a, c]).map((i) => i.Id), ['cc33', 'AA-11', 'bb22']);
    assert.deepEqual(core.creationOrder([a, c, b]).map((i) => i.Id), ['cc33', 'AA-11', 'bb22']);
    assert.deepEqual(core.orderItems([b, a], []).map((i) => i.Id), ['AA-11', 'bb22']);
});

test('planPlaylistsQuery: the creation date is asked for, once', () => {
    const url = 'http://localhost/Users/u/Items?ParentId=x&SortBy=SortName&Fields=PrimaryImageAspectRatio&StartIndex=0&Limit=100';
    const plan = core.planPlaylistsQuery(url, '#/playlists?topParentId=x', 'http://localhost/');
    assert.match(plan.url, /Fields=PrimaryImageAspectRatio/);
    assert.match(plan.url, /Fields=DateCreated/);
    const again = core.planPlaylistsQuery(plan.url, '#/playlists?topParentId=x', 'http://localhost/');
    assert.equal((again.url.match(/DateCreated/g) || []).length, 1);
    const many = core.planPlaylistsQuery('http://localhost/Items?ParentId=x&fields=A&fields=B', '#/playlists', 'http://localhost/');
    assert.match(many.url, /fields=A&fields=B&Fields=DateCreated/);
    const none = core.planPlaylistsQuery('http://localhost/Users/u/Items?ParentId=x', '#/playlists', 'http://localhost/');
    assert.match(none.url, /Fields=DateCreated/);
});

test('views of the playlists page: the view of the cards shown is found again (a filter cleared from the data cache)', () => {
    const full = { ids: ['a', 'B', 'c', 'd'], start: 0, filtered: false };
    const letter = { ids: ['d', 'a'], start: 0, filtered: true };
    let seen = core.rememberView([], full, 8);
    seen = core.rememberView(seen, letter, 8);
    // the page shows all cards again without asking the server: the first view is the one that belongs to them
    assert.equal(core.viewForCards(seen, ['c', 'd', 'b', 'a']), full);
    assert.equal(core.viewForCards(seen, ['a', 'd']), letter);
    assert.equal(core.viewForCards(seen, ['x']), null);
    // the same cards seen again replace the older view, the list stays short
    const again = { ids: ['a', 'b', 'c', 'd'], start: 0, filtered: false };
    seen = core.rememberView(seen, again, 8);
    assert.equal(seen.length, 2);
    assert.equal(seen[0], again);
    const many = Array.from({ length: 12 }, (_, i) => ({ ids: ['p' + i], start: 0, filtered: false }));
    assert.equal(many.reduce((list, view) => core.rememberView(list, view, 8), []).length, 8);
});

test('positionText: the real place of a playlist, also while a letter or filter shows only some', () => {
    const order = ['a', 'b', 'c', 'd', 'e'];
    assert.equal(core.positionText({ filtered: false, ids: ['a', 'b'], start: 0 }, order, 'b'), '2');
    assert.equal(core.positionText({ filtered: false, ids: ['c', 'd'], start: 2 }, order, 'D'), '4');
    // filtered: the numbers are the places in the whole order, not 1, 2, 3 of the shown cards
    assert.equal(core.positionText({ filtered: true, ids: ['d', 'e'], start: 0 }, order, 'e'), '5');
    assert.equal(core.positionText({ filtered: true, ids: ['x'], start: 0 }, order, 'x'), '');
});

test('jumpLocked: clicks in "Up next" wait while a jump runs and a moment after it, never longer than the limit', () => {
    assert.equal(core.jumpLocked(null, 0, 1000, 4000), false);
    assert.equal(core.jumpLocked({ at: 1000 }, 0, 1500, 4000), true);
    assert.equal(core.jumpLocked({ at: 1000 }, 0, 5001, 4000), false);
    // the device reported the track (jump cleared): the list needs a moment more
    assert.equal(core.jumpLocked(null, 2000, 1900, 4000), true);
    assert.equal(core.jumpLocked(null, 2000, 2000, 4000), false);
});

// ---- duplicates in the queue of a remote session (1.7.0.1) ----
// The stock remote player fetches its items by track id (a track twice in the queue comes back once) and pairs them with the entries by position.
const mk = (...pairs) => pairs.map(([id, pid]) => ({ Id: id, PlaylistItemId: pid, Name: 'Song ' + id }));
const stockList = (queue) => {
    const seen = new Set();
    const items = queue.filter((q) => !seen.has(q.Id) && seen.add(q.Id)).map((q) => ({ Id: q.Id, Name: 'Song ' + q.Id }));
    return items.map((item, i) => Object.assign({}, item, { PlaylistItemId: queue[i].PlaylistItemId }));
};
const upNext = (rows, state) => {
    const running = core.runningRow(rows.map((r) => ({ itemId: r.Id, entryId: r.PlaylistItemId })), state, 0, false, []);
    return { stale: running.stale, ids: running.stale ? [] : rows.slice(running.index + 1).map((r) => r.Id).join('') };
};

test('queueDetails: queue 1,5,2,3,4,5,6 with the new 5 running: every entry is kept, in order, with its own entry id', () => {
    const queue = mk(['1', 'e0'], ['5', 'e6'], ['2', 'e1'], ['3', 'e2'], ['4', 'e3'], ['5', 'e4'], ['6', 'e5']);
    const stock = stockList(queue);
    assert.equal(stock.length, 6);                       // the stock list lost the later 5 ...
    assert.equal(core.listMatches(stock, queue), false); // ... and is detected as wrong
    const fixed = core.queueDetails(queue, stock);
    assert.equal(fixed.missing, false);
    assert.equal(core.listMatches(fixed.list, queue), true);
    assert.deepEqual(fixed.list.map((e) => e.Id + ':' + e.PlaylistItemId), ['1:e0', '5:e6', '2:e1', '3:e2', '4:e3', '5:e4', '6:e5']);
    assert.equal(fixed.list[5].Name, 'Song 5');
    // the page then shows 2,3,4,5,6 behind the running new 5 (not 2,3,4,6)
    assert.deepEqual(upNext(fixed.list, { entryId: 'e6', itemId: '5' }), { stale: false, ids: '23456' });
});

test('queueDetails: server queue 1,5,3,5,2,3,4,5,6 after a replay: running is the first 5, the rest stays in order', () => {
    const queue = mk(['1', 'a'], ['5', 'b'], ['3', 'c'], ['5', 'd'], ['2', 'e'], ['3', 'f'], ['4', 'g'], ['5', 'h'], ['6', 'i']);
    const fixed = core.queueDetails(queue, stockList(queue));
    assert.deepEqual(fixed.list.map((e) => e.PlaylistItemId).join(''), 'abcdefghi');
    assert.deepEqual(upNext(fixed.list, { entryId: 'b', itemId: '5' }), { stale: false, ids: '35234 56'.replace(' ', '') });
    // the second 5 is running: what follows is 2,3,4,5,6
    assert.deepEqual(upNext(fixed.list, { entryId: 'd', itemId: '5' }), { stale: false, ids: '23456' });
});

test('queueDetails: a track without details is reported missing (the stale rules decide), and the entry stays as the session has it', () => {
    const queue = mk(['1', 'a'], ['9', 'b']);
    const fixed = core.queueDetails(queue, [{ Id: '1', PlaylistItemId: 'a', Name: 'One' }]);
    assert.equal(fixed.missing, true);
    assert.equal(fixed.list[1].Id, '9');
});

test('queueDetails: ids compare without dashes and case', () => {
    const queue = [{ Id: 'AB-CD', PlaylistItemId: 'x' }, { Id: 'ab-cd', PlaylistItemId: 'y' }];
    const fixed = core.queueDetails(queue, [{ Id: 'abcd', Name: 'N' }]);
    assert.equal(fixed.missing, false);
    assert.deepEqual(fixed.list.map((e) => e.PlaylistItemId), ['x', 'y']);
});

test('repeatedClick: the same row twice within the time counts once, another row or another action does not', () => {
    const last = { id: 'a', action: 'replay', at: 1000 };
    assert.equal(core.repeatedClick(last, 'a', 'replay', 1700, 1500), true);
    assert.equal(core.repeatedClick(last, 'A', 'replay', 1700, 1500), true);
    assert.equal(core.repeatedClick(last, 'b', 'replay', 1700, 1500), false);
    assert.equal(core.repeatedClick(last, 'a', 'next', 1700, 1500), false);
    assert.equal(core.repeatedClick(last, 'a', 'replay', 2600, 1500), false);
    assert.equal(core.repeatedClick(null, 'a', 'replay', 1, 1500), false);
});

// ---- DAU part A (1.7.0.1): remote control
// Queue of the DAU test: songs 1,3,5,5,2,3,4,5,6 (3 and 5 twice or more), entries e0..e8.
const dupQueue = ['t1', 't3', 't5', 't5', 't2', 't3', 't4', 't5', 't6'].map((id, i) => entry('e' + i, id));
const dupSession = (client, running) => ({ Client: client, PlaylistItemId: 'e' + running, NowPlayingItem: { Id: dupQueue[running].Id }, NowPlayingQueue: dupQueue });
const planOpts = { windowClients: ['Wholphin'], maxSteps: 6 };

test('jumpPlan: queue with a track twice, web client: no PlayNow, "next track" once per entry in between', () => {
    const second5 = core.jumpPlan(dupSession('Jellyfin Web', 0), 'e3', planOpts);
    assert.equal(second5.kind, 'steps');
    assert.equal(second5.steps, 3);
    assert.deepEqual(second5.entries, ['e1', 'e2', 'e3']);
    const four = core.jumpPlan(dupSession('Jellyfin Web', 0), 'e6', planOpts);
    assert.deepEqual(four.entries, ['e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
});

test('jumpPlan: too far ahead or not ahead at all is blocked, never a PlayNow', () => {
    assert.equal(core.jumpPlan(dupSession('Jellyfin Web', 0), 'e8', planOpts).kind, 'blocked');
    assert.equal(core.jumpPlan(dupSession('Jellyfin Web', 3), 'e1', planOpts).kind, 'blocked');
});

test('jumpPlan: Wholphin keeps the window jump, also with a track twice (name compared without case)', () => {
    const plan = core.jumpPlan(dupSession('wholphin', 0), 'e6', planOpts);
    assert.equal(plan.kind, 'playNow');
    assert.equal(plan.command.startIndex, 6);
    assert.equal(plan.command.itemIds.length, 9);
});

test('jumpPlan: without a duplicate every client gets the PlayNow with the whole queue', () => {
    const queue = ['t1', 't2', 't3'].map((id, i) => entry('e' + i, id));
    const plan = core.jumpPlan({ Client: 'Jellyfin Web', PlaylistItemId: 'e0', NowPlayingItem: { Id: 't1' }, NowPlayingQueue: queue }, 'e2', planOpts);
    assert.equal(plan.kind, 'playNow');
    assert.deepEqual(plan.command.itemIds, ['t1', 't2', 't3']);
});

test('jumpPlan: the running entry is not in the session\'s queue (the device started something new): nothing is sent', () => {
    const session = { Client: 'Jellyfin Web', PlaylistItemId: 'new-entry', NowPlayingItem: { Id: 'tX' }, NowPlayingQueue: dupQueue };
    assert.equal(core.jumpPlan(session, 'e4', planOpts).kind, 'unconfirmed');
    const noQueueMatch = { Client: 'Wholphin', PlaylistItemId: 'new-entry', NowPlayingItem: { Id: 'tX' }, NowPlayingQueue: dupQueue };
    assert.equal(core.jumpPlan(noQueueMatch, 'e4', planOpts).kind, 'unconfirmed');
    assert.equal(core.jumpPlan(session, 'nowhere', planOpts), null);      // an entry the queue does not have at all
});

test('stepJump: one next track per entry, the next only after the session reports the previous one', async () => {
    let running = 'e0';
    const sent = [];
    const io = {
        nextTrack: async () => { sent.push(running); const now = running; setTimeout(() => { running = 'e' + (Number(now.slice(1)) + 1); }, 20); },
        runningEntry: () => running,
        wait: (ms) => new Promise((r) => setTimeout(r, ms))
    };
    const result = await core.stepJump(io, ['e1', 'e2', 'e3'], { timeout: 500, step: 5 });
    assert.deepEqual(result, { done: 3, ok: true });
    assert.deepEqual(sent, ['e0', 'e1', 'e2']);
});

test('stepJump: stops when another entry than the expected one runs, or when none arrives in time', async () => {
    let running = 'e0';
    const wrong = { nextTrack: async () => { running = 'e5'; }, runningEntry: () => running, wait: (ms) => new Promise((r) => setTimeout(r, ms)) };
    assert.deepEqual(await core.stepJump(wrong, ['e1', 'e2'], { timeout: 100, step: 5 }), { done: 0, ok: false });
    running = 'e0';
    const silent = { nextTrack: async () => { }, runningEntry: () => running, wait: (ms) => new Promise((r) => setTimeout(r, ms)) };
    assert.deepEqual(await core.stepJump(silent, ['e1'], { timeout: 30, step: 5 }), { done: 0, ok: false });
});

test('parsePlayNow: a PlayNow to another device, with ids and start index', () => {
    const url = 'http://x/Sessions/abc123/Playing?playCommand=PlayNow&itemIds=a1%2Cb2%2Cc3&startIndex=1&mediaSourceId=zz';
    assert.deepEqual(core.parsePlayNow('POST', url), { sessionId: 'abc123', itemIds: ['a1', 'b2', 'c3'], startIndex: 1 });
    assert.equal(core.parsePlayNow('POST', 'http://x/Sessions/abc/Playing?playCommand=PlayNext&itemIds=a'), null);
    assert.equal(core.parsePlayNow('GET', url), null);
    assert.deepEqual(core.parsePlayNow('post', 'http://x/Sessions/s/Playing?playCommand=PlayNow&itemIds=a,b').startIndex, 0);
});

test('sentView: the queue this page sent, behind the running track; nothing when the track is not or twice in it', () => {
    const sent = { sessionId: 's', itemIds: ['A', 'B', 'C', 'D'], startIndex: 1 };
    assert.deepEqual(core.sentView(sent, { itemId: 'b' }), { index: 1, ids: ['C', 'D'] });
    assert.deepEqual(core.sentView(sent, { itemId: 'D' }), { index: 3, ids: [] });
    assert.equal(core.sentView(sent, { itemId: 'A' }), null);          // before the start index: not part of what plays
    assert.equal(core.sentView(sent, { itemId: 'X' }), null);
    assert.equal(core.sentView({ sessionId: 's', itemIds: ['A', 'B', 'B'], startIndex: 0 }, { itemId: 'B' }), null);
    assert.equal(core.sentView(null, { itemId: 'A' }), null);
});

test('Play next several times before the device reports: device 1,5,2,6 -> newest first, none missing', () => {
    // running 1, queue 1,6 on the server; "Play next" of 2, then of 5; the device has not reported
    const base = [entry('e1', 't1'), entry('e6', 't6')];
    const session = { PlaylistItemId: 'e1', NowPlayingItem: { Id: 't1' }, NowPlayingQueue: base };
    const known = ['e1', 'e6'];
    const pending = [{ itemId: 't5', index: 0, known, silent: false }, { itemId: 't2', index: 0, known, silent: false }];   // newest first
    const update = core.pendingUpdate(pending, session);
    assert.deepEqual(core.queuedOrder(update.rows).map((e) => e.itemId), ['t5', 't2']);
    assert.equal(update.pending.length, 2);
    // the device reports 2 (queue 1,2,6): 2 is done, 5 is still shown
    const reported = { PlaylistItemId: 'e1', NowPlayingItem: { Id: 't1' }, NowPlayingQueue: [entry('e1', 't1'), entry('n2', 't2'), entry('e6', 't6')] };
    assert.deepEqual(core.pendingUpdate(update.pending, reported).rows.map((e) => e.itemId), ['t5']);
});

test('history order: newest first, equal times keep their order', () => {
    const sorted = core.byTimeDescending([{ at: 100, index: 0 }, { at: 300, index: 1 }, { at: 100, index: 2 }, { at: 200, index: 3 }]);
    assert.deepEqual(sorted.map((e) => e.index), [1, 3, 0, 2]);
    assert.deepEqual(core.rowTimes([0, 5, -1, 7]), [5, 7]);
});

test('sentView by entry: the first new entry is the start index, later ones follow the list, an own start of the device ends the view', () => {
    const mk = () => ({ sessionId: 's', itemIds: ['A', 'B', 'C', 'D'], startIndex: 0, before: 'old' });
    const sent = mk();
    assert.equal(core.sentView(sent, { entryId: 'old', itemId: 'X' }), null);                        // still the old entry: not dead
    assert.deepEqual(core.sentView(sent, { entryId: 'n1', itemId: 'A' }), { index: 0, ids: ['B', 'C', 'D'] });
    assert.deepEqual(core.sentView(sent, { entryId: 'n2', itemId: 'B' }), { index: 1, ids: ['C', 'D'] });
    assert.deepEqual(core.sentView(sent, { entryId: 'n1', itemId: 'A' }), { index: 0, ids: ['B', 'C', 'D'] });  // seen entries keep their place
    // the device starts a list of its own whose first track is the sent list's first track: the sent list is not shown any more
    assert.equal(core.sentView(sent, { entryId: 'own', itemId: 'A' }), null);
    assert.equal(core.sentView(sent, { entryId: 'n3', itemId: 'C' }), null);                         // and stays gone
    const other = mk();
    assert.equal(core.sentView(other, { entryId: 'n1', itemId: 'B' }), null);                        // not the start index: not ours
    const skip = mk();
    core.sentView(skip, { entryId: 'n1', itemId: 'A' });
    assert.deepEqual(core.sentView(skip, { entryId: 'n9', itemId: 'D' }), { index: 3, ids: [] });  // a skip may pass places
});

test('mixPlan: running song stays, entries after it go, mix without the seed follows', () => {
    const queue = [entry('e1', 'AAAA'), entry('e2', 'bbbb'), entry('e3', 'cccc'), entry('e4', 'dddd')];
    const mix = [{ Id: 'bbbb' }, { Id: 'xx-11' }, { Id: 'BBBB' }, { Id: 'yy22' }];
    const plan = core.mixPlan(queue, 'e2', 'BB-BB', mix);
    assert.deepEqual(plan.remove, ['e3', 'e4']);
    assert.deepEqual(plan.add.map((i) => i.Id), ['xx-11', 'yy22']);
});

test('mixPlan: history before the running entry is not touched; running last entry removes nothing', () => {
    const queue = [entry('e1', 'AAAA'), entry('e2', 'bbbb')];
    assert.deepEqual(core.mixPlan(queue, 'e2', 'bbbb', [{ Id: 'zzzz' }]).remove, []);
});

test('mixPlan: seed is not the running song, or the entry is gone: null (stock behaviour)', () => {
    const queue = [entry('e1', 'AAAA'), entry('e2', 'bbbb')];
    assert.equal(core.mixPlan(queue, 'e1', 'bbbb', [{ Id: 'zzzz' }]), null);
    assert.equal(core.mixPlan(queue, 'gone', 'bbbb', [{ Id: 'zzzz' }]), null);
    assert.equal(core.mixPlan(queue, 'e2', '', [{ Id: 'zzzz' }]), null);
});

test('mixPlan: a mix with only the seed has nothing to add', () => {
    const queue = [entry('e1', 'AAAA'), entry('e2', 'bbbb')];
    assert.deepEqual(core.mixPlan(queue, 'e1', 'aaaa', [{ Id: 'AAAA' }]).add, []);
    assert.deepEqual(core.mixPlan(queue, 'e1', 'aaaa', undefined).add, []);
});

test('isSortableColumn: only the text and number columns can be kept sorted', () => {
    for (const c of ['title', 'artist', 'album', 'duration']) {
        assert.equal(core.isSortableColumn(c), true, c);
    }
    for (const c of ['index', 'fav', 'dislike', '', undefined]) {
        assert.equal(core.isSortableColumn(c), false, String(c));
    }
});

test('sortLabelKey: names the text of "Title (A-Z)" and its reverse', () => {
    assert.equal(core.sortLabelKey('title', false), 'sortTitleAsc');
    assert.equal(core.sortLabelKey('duration', true), 'sortDurationDesc');
});

test('viewDiffersFromKept: the note shows only when the table sort is another order than the kept one', () => {
    const kept = { Column: 'title', Descending: false };
    assert.equal(core.viewDiffersFromKept({ column: 'index', descending: false }, kept), false);
    assert.equal(core.viewDiffersFromKept({ column: 'title', descending: false }, kept), false);
    assert.equal(core.viewDiffersFromKept({ column: 'title', descending: true }, kept), true);
    assert.equal(core.viewDiffersFromKept({ column: 'artist', descending: false }, kept), true);
    assert.equal(core.viewDiffersFromKept({ column: 'artist', descending: false }, null), false);
});
