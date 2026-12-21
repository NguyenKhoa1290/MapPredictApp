const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { readAssessmentSource } = require('./assessment_sources.cjs');
const { JSDOM } = require('../../frontend/node_modules/jsdom');
const script = readAssessmentSource('frontend/src/pages/assessment/engine/assistant.js');
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
const vm = require('node:vm');
const historyContext = vm.createContext({ Blob, structuredClone, setTimeout, clearTimeout });
vm.runInContext(fs.readFileSync(require('node:path').join(__dirname, '../../frontend/public/workspace_store.js'), 'utf8'), historyContext);
const WorkspaceHistory = historyContext.WorkspaceHistory;

test('stalled browser save aborts instead of locking draft review indefinitely', async () => {
    let expire, cleared = false, aborted = false;
    const context = vm.createContext({ Blob, structuredClone,
        setTimeout(callback, ms) { assert.equal(ms, 30000); expire = callback; return 1; },
        clearTimeout() { cleared = true; } });
    vm.runInContext(fs.readFileSync(require('node:path').join(__dirname, '../../frontend/public/workspace_store.js'), 'utf8'), context);
    const store = new context.WorkspaceStore();
    const tx = { objectStore: () => ({ get: () => ({}) }),
        abort() { aborted = true; this.onabort(); } };
    store.db = { transaction: () => tx };
    const saved = store.write({}, new Map());
    const rejected = assert.rejects(saved, /quá thời gian/);
    expire();
    await rejected;
    assert.equal(aborted, true);
    assert.equal(cleared, true);
    assert.equal(store.revision, 0);
});

test('joined parcel clicks show a safe name popup without zoom while base layer clicks still zoom', () => {
    const path = require('node:path');
    const read = readAssessmentSource;
    const html = read('quality/fixtures/assessment.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { url: 'http://localhost/legacy/', runScripts: 'outside-only' });
    const w = dom.window;
    const fits = [], cells = [];
    const bounds = () => ({ isValid: () => true, getCenter: () => ({ lat: 21 }), extend() { return this; } });
    w.map = { removeLayer() {}, getSize: () => ({ x: 1200 }), fitBounds: (...args) => fits.push(args) };
    w.L = { latLngBounds: bounds, geoJSON(data, options) {
        const children = data.features.map(feature => {
            const layer = { listeners: {}, on(name, handler) { this.listeners[name] = handler; },
                bindPopup(content, options) { this.popup = { content, options }; }, setStyle() {}, getBounds: bounds };
            cells.push(layer); options.onEachFeature(feature, layer); return layer;
        });
        return { getBounds: bounds, getLayers: () => children, hasLayer: () => true, addTo() {}, addLayer() {}, removeLayer() {} };
    } };
    try {
        w.eval(`const $ = id => document.getElementById(id); let overlays = [], cadFiles = [], predictionFiles = [], pendingMapBounds = null;\n`
            + read('frontend/public/color_adjustments.js') + '\n' + read('frontend/src/pages/assessment/engine/layers.js'));
        const feature = properties => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [] }, properties });
        const item = (kind, properties, join = 'grid_id') => ({ kind, name: kind, source_id: kind, crs: 'EPSG:9208',
            data: { features: [feature(properties)], join_summary: { layer_join: join } } });
        w.renderManagedLayers([
            item('prediction', { result_key: 'TP01', grid_id: '1', Y: 2 }),
            item('base', { layer: 'terrain' }),
        ]);
        fits.length = 0;
        assert.equal(cells[0].popup.content.textContent, 'TP01');
        assert.equal(cells[0].popup.options.autoPan, false);
        assert.equal(cells[1].popup, undefined);
        cells[0].listeners.click();
        assert.equal(fits.length, 0);
        assert.equal(w.document.getElementById('layer-inspector').hidden, false);
        assert.match(w.document.getElementById('feature-details').textContent, /TP01/);
        w.closeLayerInspector();
        cells[1].listeners.click();
        assert.equal(fits.length, 1);
        fits.length = 0;
        w.document.querySelector('[data-layer-id="prediction"] .cad-action').click();
        assert.equal(fits.length, 1); // Explicit "Den layer" remains available.
        const overlay = { item: item('prediction', {}, 'parcel_name') };
        for (const [properties, expected] of [
            [{ tenlodat: 'Lô 02', result_key: 'TP02' }, 'Lô 02'],
            [{ grid_id: 0 }, '0'], [{ parcel_name: 'A3' }, 'A3'], [{}, 'Lô đất chưa có tên'],
        ]) assert.equal(w.parcelPopupName(overlay, feature(properties)), expected);
        const unsafe = '<img src=x onerror=alert(1)>';
        w.renderManagedLayers([item('prediction', { result_key: unsafe })]);
        const popup = cells.at(-1).popup.content;
        assert.equal(popup.textContent, unsafe);
        assert.equal(popup.querySelector('img'), null);
    } finally { w.close(); }
});

test('result fills survive loading an unscored grid, old saved zero defaults, reset and explicit opacity edits', () => {
    const dom = new JSDOM(readAssessmentSource('quality/fixtures/assessment.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ''),
        { url: 'http://localhost/legacy/', runScripts: 'outside-only' });
    const w = dom.window;
    const bounds = () => ({ isValid: () => true, getCenter: () => ({ lat: 21 }), extend() { return this; } });
    const paths = [];
    w.map = { removeLayer() {}, getSize: () => ({ x: 1200 }), fitBounds() {} };
    w.L = { latLngBounds: bounds, geoJSON(data, options) {
        const children = data.features.map(feature => {
            const layer = { on() {}, bindPopup() {}, getBounds: bounds, setStyle(value) { this.style = value; } };
            paths.push(layer); options.onEachFeature(feature, layer); return layer;
        });
        return { getBounds: bounds, getLayers: () => children, hasLayer: () => true, addTo() {}, addLayer() {}, removeLayer() {} };
    } };
    try {
        w.eval(`const $ = id => document.getElementById(id); let overlays = [], cadFiles = [], predictionFiles = [], pendingMapBounds = null;\n`
            + readAssessmentSource('frontend/public/color_adjustments.js') + '\n' + readAssessmentSource('frontend/src/pages/assessment/engine/layers.js'));
        const grid = scored => ({ kind: 'prediction', name: 'grid.dxf', source_id: 'grid', crs: 'EPSG:9208', data: { features:
            [0, 1, 2, null].map(Y => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [] }, properties:
                { Y: scored ? Y : null, grid_id: String(Y), fillColor: ({ 0: '#ff0000', 1: '#ffa500', 2: '#008000' })[Y] || '#cccccc',
                    fillOpacity: scored && Y != null ? 0.6 : 0 } })) } });
        w.renderManagedLayers([grid(false)]);
        assert.deepEqual(paths.slice(-4).map(path => path.style.fillOpacity), [0, 0, 0, 0]);
        w.renderManagedLayers([grid(true)]);
        assert.deepEqual(paths.slice(-4).map(path => path.style.fillOpacity), [0.6, 0.6, 0.6, 0]);
        assert.deepEqual(paths.slice(-4).map(path => path.style.fillColor), ['#ff0000', '#ffa500', '#008000', '#cccccc']);
        const legacy = { id: 'grid', opacity: 1, style: { weight: 1, radius: 1, fillOpacity: 0 }, groups: new Map() };
        w.renderManagedLayers([grid(true)], [legacy]);
        assert.equal(paths.at(-4).style.fillOpacity, 0.6);
        assert.equal(legacy.style.fillOpacity, 0); // Migration does not mutate the saved snapshot.
        w.selectManagedLayer('grid', null, false);
        w.changeStyle({ fillOpacity: 0 });
        assert.equal(paths.at(-4).style.fillOpacity, 0);
        w.renderManagedLayers([grid(true)]);
        assert.equal(paths.at(-4).style.fillOpacity, 0); // A new intentional zero is retained.
        w.selectManagedLayer('grid', null, false);
        w.document.getElementById('style-reset').click();
        assert.equal(paths.at(-4).style.fillOpacity, 0.6);
        w.changeStyle({ fillOpacity: 0.9 });
        assert.equal(paths.at(-4).style.fillOpacity, 0.9);
        assert.equal(paths.at(-1).style.fillOpacity, 0); // No-data cells are always outlines.
    } finally { w.close(); }
});

test('chat sends the full displayed prediction result and restores it after workspace travel', async () => {
    const path = require('node:path');
    const read = readAssessmentSource;
    const html = read('quality/fixtures/assessment.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '').replace(/{%[^%]*%}/g, '');
    const dom = new JSDOM(html, { url: 'http://localhost/legacy/', runScripts: 'outside-only' });
    const w = dom.window;
    try {
        w.structuredClone = function clone(value) {
            if (!value || typeof value !== 'object' || value instanceof w.Blob) return value;
            if (value instanceof w.Map) return new w.Map([...value].map(([key, item]) => [key, clone(item)]));
            if (Array.isArray(value)) return value.map(clone);
            return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
        };
        const files = new WeakMap();
        Object.defineProperty(w.HTMLInputElement.prototype, 'files', {
            get() { return files.get(this) || []; }, set(value) { files.set(this, value); } });
        w.DataTransfer = class { constructor() { this.files = []; this.items = { add: file => this.files.push(file) }; } };
        const text = file => new Promise(resolve => {
            const reader = new w.FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(file);
        });
        w.File.prototype.arrayBuffer = function () {
            return new Promise(resolve => { const reader = new w.FileReader(); reader.onload = () => resolve(reader.result); reader.readAsArrayBuffer(this); });
        };
        w.HTMLElement.prototype.scrollTo = () => {};
        w.URL.createObjectURL = () => 'blob:test'; w.URL.revokeObjectURL = () => {};
        let output = Array.from({ length: 205 }, (_, i) => ({ id: 'A' + (i + 1), x1: 6, Y: 2 }));
        const sent = [];
        w.fetch = async (url, options) => {
            if (url === '/api/predict') return { ok: true, json: async () => ({ rows: output }) };
            if (url === '/api/v1/assistant/status') return { ok: true, json: async () => ({ data: {
                enabled: true, modes: [{ id: 'fast', efforts: ['auto', 'low'] }] } }) };
            if (url === '/api/v1/assistant/preview') {
                sent.push(options.body.get('csv'));
                return { ok: true, json: async () => ({ data: { answer: 'Read current table',
                    edits: [], scores: [], table_edits: [], rejected: [], sources: [], scope: 'prediction' } }) };
            }
            throw new Error('Unexpected request: ' + url);
        };
        w.eval([read('frontend/public/workspace_store.js'),
            `window.WorkspaceStore = class { async read() { return null; } async write() {} };`,
            read('frontend/public/join_preview.js'), read('frontend/public/color_adjustments.js'), read('frontend/src/pages/assessment/engine/core.js'),
            read('frontend/src/pages/assessment/engine/layers.js'), read('frontend/src/pages/assessment/engine/persistence.js'),
            `window.showInputPreview = () => renderPredictionTable([{id:'OLD',x1:1}], false, 205);`].join('\n'));
        for (let i = 0; i < 40 && !w.workspacePersistence.ready; i++) await tick();
        assert.equal(w.workspacePersistence.ready, true);
        w.document.getElementById('predict-tab').click();
        const original = new w.File(['id,x1\r\nOLD,1'], 'Original.csv');
        w.document.getElementById('csv-file').files = [original];
        w.document.getElementById('result-file').files = [new w.File(['id,Y\r\nSTALE,0'], 'OldResults.csv')];
        const predict = async () => {
            w.document.getElementById('predict-form').dispatchEvent(new w.Event('submit', { cancelable: true }));
            for (let i = 0; i < 40 && w.document.getElementById('predict-button').disabled; i++) await tick();
        };
        await predict();
        assert.equal(w.document.querySelectorAll('#prediction-table tbody tr').length, 200);
        w.document.getElementById('prediction-page-next').click();
        assert.equal(w.document.querySelectorAll('#prediction-table tbody tr').length, 5);
        assert.match(w.document.querySelector('#prediction-table tbody tr:last-child').textContent, /205.*A205/);
        w.document.getElementById('prediction-page-prev').click();
        assert.equal(w.document.querySelectorAll('#prediction-table tbody tr').length, 200);
        const current = w.assistantWorkspace.context();
        assert.notEqual(current.csv, original);
        assert.equal(current.csv, w.assistantWorkspace.context().csv); // Preview/apply source identity stays stable.
        const snapshot = w.workspacePersistence.checkpoint();
        w.eval(script);
        await tick();
        w.document.querySelector('.assistant-form textarea').value = 'Read the prediction results';
        w.document.querySelector('.assistant-form').dispatchEvent(new w.Event('submit', { cancelable: true }));
        for (let i = 0; i < 40 && !sent.length; i++) await tick();
        assert.equal(sent.length, 1);
        const csv = await text(sent[0]);
        assert.match(csv, /"id","x1","Y"/);
        assert.match(csv, /"A205","6","2"/); // All rows, not just the 200 rendered in the DOM.
        assert.doesNotMatch(csv, /OLD|STALE/);
        assert.equal(w.document.getElementById('csv-file').files[0], original);
        output = [{ id: 'NEW', x1: 9, Y: 1 }];
        await predict();
        const next = w.assistantWorkspace.context().csv;
        assert.notEqual(next, current.csv);
        assert.match(await text(next), /"NEW","9","1"/);
        w.showInputPreview();
        assert.equal(w.assistantWorkspace.context().csv, original);
        await w.workspacePersistence.restoreCheckpoint(snapshot);
        const restored = await text(w.assistantWorkspace.context().csv);
        assert.match(restored, /"A205","6","2"/);
        assert.doesNotMatch(restored, /OLD|STALE|NEW/);
    } finally { w.close(); }
});

test('real workspace restores DXF, empty CSV input and table across confirm undo redo', async () => {
    const path = require('node:path');
    const read = readAssessmentSource;
    const html = read('quality/fixtures/assessment.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
        .replace(/{%[^%]*%}/g, '');
    const dom = new JSDOM(html, { url: 'http://localhost/legacy/', runScripts: 'outside-only' });
    const w = dom.window;
    try {
        w.structuredClone = function clone(value) {
            if (!value || typeof value !== 'object' || value instanceof w.Blob) return value;
            if (value instanceof w.Map) return new w.Map([...value].map(([key, item]) => [key, clone(item)]));
            if (Array.isArray(value)) return value.map(clone);
            return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
        };
        const files = new WeakMap();
        Object.defineProperty(w.HTMLInputElement.prototype, 'files', {
            get() { return files.get(this) || []; }, set(value) { files.set(this, value); } });
        w.DataTransfer = class { constructor() { this.files = []; this.items = { add: file => this.files.push(file) }; } };
        w.File.prototype.arrayBuffer = function () {
            return new Promise(resolve => { const reader = new w.FileReader(); reader.onload = () => resolve(reader.result); reader.readAsArrayBuffer(this); });
        };
        w.HTMLElement.prototype.scrollTo = () => {};
        w.URL.createObjectURL = () => 'blob:test'; w.URL.revokeObjectURL = () => {};
        w.fetch = async () => { throw new Error('Unexpected network request'); };
        const code = [read('frontend/public/workspace_store.js'),
            `window.WorkspaceStore = class { async read() { return null; } async write(state, assets) { window.savedWorkspace = structuredClone({state, assets}); } };`,
            read('frontend/public/join_preview.js'), read('frontend/public/color_adjustments.js'), read('frontend/src/pages/assessment/engine/core.js'),
            read('frontend/src/pages/assessment/engine/layers.js'), read('frontend/src/pages/assessment/engine/persistence.js'),
            `window.seedResources = () => { cadFiles = [{id:'cad-1',key:'original',file:new File(['old DXF'],'base.dxf')}]; updateCadOptions(); };
             window.inspectResources = () => ({name:cadFiles[0].file.name, table:predictionView, csv:$('csv-file').files[0]});`].join('\n');
        w.eval(code);
        for (let i = 0; i < 40 && !w.workspacePersistence.ready; i++) await tick();
        assert.equal(w.workspacePersistence.ready, true);
        assert.equal(await w.workspacePersistence.flush(), true);
        assert.equal(await w.workspacePersistence.flush(), true);
        w.eval(script);
        const historySlot = w.document.querySelector('.assistant-actions .assistant-history-slot');
        assert.ok(historySlot.nextElementSibling.classList.contains('assistant-model-picker'));
        assert.equal(historySlot.nextElementSibling.nextElementSibling.type, 'submit');
        for (const action of ['undo', 'redo']) {
            const control = historySlot.querySelector(`[data-action="${action}"]`);
            assert.ok(control.querySelector('svg[aria-hidden="true"]'));
            assert.ok(control.getAttribute('aria-label'));
            assert.equal(control.textContent, '');
        }
        w.seedResources();
        const originalCheckpoint = w.workspacePersistence.checkpoint();
        await w.assistantWorkspace.stage({ sourceId: 'cad-1', original: w.assistantWorkspace.sources()[0].file,
            dxf: new w.File(['new DXF'], 'base_edited.dxf'), rows: [{ id: '1', x1: 5 }] });
        assert.equal(w.inspectResources().table.rows[0].x1, 5);
        assert.equal(w.inspectResources().name, 'base_edited.dxf');
        assert.equal(w.savedWorkspace.state.inputs['csv-file'].name, 'TieuChi.csv');
        assert.ok(w.savedWorkspace.assets.get('history:assistant').pending);
        assert.equal(w.document.querySelector('.map-sidebar').inert, true);
        await w.assistantWorkspace.confirm();
        await w.workspacePersistence.flush();
        assert.equal(w.savedWorkspace.assets.get('table:view').rows[0].x1, 5);
        const savedHistory = w.savedWorkspace.assets.get('history:assistant');
        assert.equal(savedHistory.past.length, 1);
        assert.equal(savedHistory.past[0].before.assets.has('history:assistant'), false);
        w.assistantWorkspace.restoreHistory(w.structuredClone(savedHistory));
        w.document.querySelector('[data-action="undo"] svg').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        await tick();
        assert.equal(w.inspectResources().name, 'base.dxf');
        assert.equal(w.inspectResources().csv, undefined);
        assert.equal(w.inspectResources().table.rows.length, 0);
        const undoCheckpoint = w.workspacePersistence.checkpoint();
        for (const key of Object.keys(originalCheckpoint.state)) {
            if (['view', 'tab', 'details', 'inspector', 'basemap', 'labels'].includes(key)) continue;
            assert.equal(JSON.stringify(undoCheckpoint.state[key]), JSON.stringify(originalCheckpoint.state[key]), key);
        }
        w.document.querySelector('[data-action="redo"]').click();
        await tick();
        assert.equal(w.inspectResources().name, 'base_edited.dxf', w.document.querySelector('.assistant-history-bar').textContent);
        assert.equal(w.inspectResources().table.rows[0].x1, 5);
        assert.equal(w.document.querySelector('.map-sidebar').inert, false);
        await w.assistantWorkspace.stage({ rows: [], columns: ['id', 'x1'] });
        assert.equal(w.inspectResources().table.rows.length, 0);
        assert.equal(w.document.querySelectorAll('#prediction-table thead th').length, 3);
        assert.equal(w.document.querySelector('#prediction-export').hidden, false);
        const emptyCsv = await w.inspectResources().csv.arrayBuffer();
        assert.match(new TextDecoder().decode(emptyCsv), /"id","x1"/);
        await w.assistantWorkspace.confirm();
        await w.workspacePersistence.flush();
        const emptyHistory = w.structuredClone(w.savedWorkspace.assets.get('history:assistant'));
        await w.assistantWorkspace.travel('undo');
        assert.equal(w.inspectResources().table.rows[0].x1, 5);
        await w.assistantWorkspace.travel('redo');
        assert.equal(w.inspectResources().table.rows.length, 0);
        assert.deepEqual([...w.inspectResources().table.columns], ['id', 'x1']);
        w.assistantWorkspace.restoreHistory(emptyHistory);
        await w.assistantWorkspace.travel('undo');
        assert.equal(w.inspectResources().table.rows[0].x1, 5);
    } finally { w.close(); }
});

function historyFixture() {
    let value = { state: { crs: 'EPSG:9208', layers: [{ color: 'black' }], view: { zoom: 10 } },
        assets: new Map([['dxf', new Blob(['original'])], ['rows', [{ x1: 0 }]]]) };
    let saved = structuredClone(value), paused = false;
    const history = new WorkspaceHistory({ capture: () => structuredClone(value),
        restore: snapshot => { value = structuredClone(snapshot); },
        pause: async () => { paused = true; },
        resume: () => { paused = false; saved = structuredClone(value); } });
    const edit = () => { value.state.layers[0].color = 'red'; value.assets.set('dxf', new Blob(['edited DXF'])); value.assets.get('rows')[0].x1 = 5; };
    return { history, edit, get value() { return value; }, get saved() { return saved; }, get paused() { return paused; } };
}

test('confirm remains busy until durable saving completes and retains the draft on failure', async () => {
    const f = historyFixture();
    await f.history.stage(f.edit);
    let finish;
    f.history.resume = () => new Promise(resolve => { finish = resolve; });
    const saving = f.history.confirm();
    assert.equal(f.history.busy, true);
    await f.history.travel('undo');
    assert.equal(f.history.past.length, 1);
    finish(); await saving;
    assert.equal(f.history.busy, false);

    const failed = historyFixture();
    await failed.history.stage(failed.edit);
    failed.history.resume = async () => { throw new Error('quota'); };
    await assert.rejects(failed.history.confirm(), /quota/);
    assert.ok(failed.history.pending);
    assert.equal(failed.history.past.length, 0);
    assert.equal(failed.history.busy, false);
});

test('DXF and CSV draft confirm, undo and redo as one transaction without regenerating', async () => {
    const f = historyFixture();
    await f.history.stage(f.edit);
    assert.equal(f.value.assets.get('rows')[0].x1, 5);
    assert.equal(f.saved.assets.get('rows')[0].x1, 5);
    assert.equal(f.paused, false);
    assert.ok(f.history.export().pending);
    await f.history.confirm();
    assert.equal(f.saved.assets.get('rows')[0].x1, 5);
    // Panning and zooming must not prevent undo.
    f.value.state.view.zoom = 17;
    await f.history.travel('undo');
    assert.equal(f.value.state.layers[0].color, 'black');
    assert.equal(await f.value.assets.get('dxf').text(), 'original');
    assert.equal(f.value.assets.get('rows')[0].x1, 0);
    await f.history.travel('redo');
    assert.equal(await f.value.assets.get('dxf').text(), 'edited DXF');
    assert.equal(f.value.assets.get('rows')[0].x1, 5);
});

test('discard and a failed map render restore both resources and resume autosave', async () => {
    const f = historyFixture();
    await f.history.stage(f.edit);
    await f.history.travel('discard');
    assert.equal(f.value.assets.get('rows')[0].x1, 0);
    assert.equal(f.history.past.length, 0);
    await assert.rejects(f.history.stage(async () => { f.edit(); throw new Error('map failed'); }), /map failed/);
    assert.equal(await f.value.assets.get('dxf').text(), 'original');
    assert.equal(f.value.assets.get('rows')[0].x1, 0);
    assert.equal(f.paused, false);
    assert.equal(f.history.pending, null);
});

test('history refuses to overwrite newer CSV edits and drops redo after a new confirmation', async () => {
    const f = historyFixture();
    await f.history.stage(f.edit); await f.history.confirm();
    f.value.assets.get('rows')[0].x1 = 9;
    await assert.rejects(f.history.travel('undo'), /đã thay đổi/);
    f.value.assets.get('rows')[0].x1 = 5;
    await f.history.travel('undo');
    await f.history.stage(f.edit); await f.history.confirm();
    assert.equal(f.history.future.length, 0);
});

test('a new page can import before and after history with DXF bytes and redo position', async () => {
    const first = historyFixture();
    await first.history.stage(first.edit); await first.history.confirm();
    await first.history.travel('undo');
    const stored = structuredClone(first.history.export());
    const reloaded = historyFixture();
    reloaded.history.import(stored);
    assert.equal(reloaded.history.future.length, 1);
    await reloaded.history.travel('redo');
    assert.equal(await reloaded.value.assets.get('dxf').text(), 'edited DXF');
    assert.equal(reloaded.value.assets.get('rows')[0].x1, 5);
    await reloaded.history.travel('undo');
    assert.equal(await reloaded.value.assets.get('dxf').text(), 'original');
});

test('IndexedDB stores the complete timeline and DXF bytes across a database reopen', async () => {
    const { IDBFactory } = require('../../frontend/node_modules/fake-indexeddb');
    const factory = new IDBFactory();
    const first = new historyContext.WorkspaceStore(factory, 'timeline-test');
    const second = new historyContext.WorkspaceStore(factory, 'timeline-test');
    try {
        await first.read();
        const f = historyFixture();
        await f.history.stage(f.edit); await f.history.confirm();
        const assets = new Map(f.value.assets);
        assets.set('history:assistant', f.history.export());
        await first.write(f.value.state, assets);
        first.db.close();
        const stored = await second.read();
        assert.equal(await stored.assets.get('dxf').text(), 'edited DXF');
        const restored = historyFixture(); restored.edit();
        restored.history.import(stored.assets.get('history:assistant'));
        await restored.history.travel('undo');
        assert.equal(await restored.value.assets.get('dxf').text(), 'original');
        await restored.history.travel('redo');
        assert.equal(restored.value.assets.get('rows')[0].x1, 5);
    } finally { first.db?.close(); second.db?.close(); }
});

function fixture(status = { enabled: true }) {
    const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/legacy/', runScripts: 'outside-only' });
    const window = dom.window;
    let sourceFile = new window.File(['DXF'], 'test.dxf');
    const csvFile = new window.File(['id,x1\n1,0'], 'input.csv');
    let draft = false;
    let scope = 'map', active = true, currentCsv = csvFile;
    const calls = [], commits = [];
    let proposal = { answer: '<img src=x onerror=alert(1)>', sources: [],
        edits: [{ handle: 'AB', operation: 'color', before: 7, value: 1 }], scores: [],
        token: 'signed-preview', rejected: [], scope: '1/1 đối tượng' };
    let tableResult = { dxfs: [], rows: [{ id: 'A1', x1: '' }] };
    window.assistantWorkspace = { sources: () => [{ id: 'dxf-1', file: sourceFile }],
        tables: () => [{ id: 'csv-file', file: csvFile }],
        csv: () => csvFile, version: () => 1, crs: () => 'EPSG:9208',
        context: () => ({ scope, resources: scope === 'map' && active ? [{ id: 'dxf-1', file: sourceFile }] : [],
            csv: scope === 'prediction' ? currentCsv : null, csvId: 'csv-file', version: 1 }),
        hasDraft: () => draft,
        stage: async value => { commits.push(value); draft = true; },
        confirm: () => { draft = false; window.dispatchEvent(new window.Event('assistant-workspace-change')); },
        discard: async () => { draft = false; window.dispatchEvent(new window.Event('assistant-workspace-change')); } };
    window.URL.createObjectURL = () => 'blob:test'; window.URL.revokeObjectURL = () => {};
    window.fetch = async (url, options) => {
        calls.push({ url, options });
        return { ok: true, blob: async () => new window.Blob(['DXF edited']), json: async () => ({ data: url.endsWith('/status') ? status
            : url.endsWith('/authorize') ? { authorized: true }
            : url.endsWith('/apply') ? scope === 'map' ? { dxfs: [{ source_id: 'dxf-1', dxf: window.btoa('DXF edited') }], rows: null }
                : tableResult : scope === 'map' && !active
                    ? { ...proposal, token: null, edits: [], scores: [] } : proposal }) };
    };
    window.HTMLAnchorElement.prototype.click = function () {};
    window.eval(script);
    const get = name => window.document.querySelector('.assistant-' + name);
    const submit = async () => {
        get('launcher').click();
        get('form').querySelector('textarea').value = 'Đổi màu nét';
        get('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
        await tick();
    };
    return { window, get, calls, commits, submit, close: () => window.close(),
        setScope: value => { scope = value; }, setActive: value => { active = value; }, clearCsv: () => { currentCsv = null; },
        setTableProposal: (value, result) => { proposal = { ...proposal, ...value }; tableResult = result; },
        setFile: file => { sourceFile = file; },
        changeFile: () => { sourceFile = new window.File(['CHANGED'], 'test.dxf'); } };
}

test('selected inspector sends bounded metadata without files and stages only layer settings', async () => {
    const f = fixture();
    try {
        f.window.assistantWorkspace.context = () => ({ scope: 'map', resources: [], csv: null,
            inspector: true, layerContext: { id: 'layer-1', component: 'net', count: 1 }, version: 'selected' });
        f.setTableProposal({ token: null, edits: [], layer_patch: { style: { color: '#ff0000' } } });
        await f.submit();
        const form = f.calls.find(call => call.url.endsWith('/preview')).options.body;
        assert.equal(form.get('dxf'), null);
        assert.equal(form.get('inspector'), 'true');
        assert.equal(JSON.parse(form.get('layer_context')).component, 'net');
        assert.equal(f.calls.filter(call => call.url.endsWith('/apply')).length, 0);
        assert.equal(f.commits[0].layerChange.id, 'layer-1');
        assert.equal(f.commits[0].layerChange.component, 'net');
        assert.equal(f.commits[0].layerChange.patch.style.color, '#ff0000');
        assert.ok(f.get('header').textContent.includes('net'));
    } finally { f.close(); }
});

test('long previews poll without repeating uploads or applying unfinished work', async () => {
    const f = fixture();
    try {
        await tick();
        let submitted = 0, polled = 0;
        const identifier = 'a'.repeat(43);
        const timer = f.window.setTimeout.bind(f.window);
        f.window.setTimeout = (fn, delay, ...args) => timer(fn, delay === 1500 ? 1 : delay, ...args);
        f.window.fetch = async (url, options) => {
            if (url.endsWith('/preview')) {
                submitted++;
                assert.equal(options.headers.Prefer, 'respond-async');
                return { ok: true, status: 202, json: async () => ({ data: { job_id: identifier, state: 'pending' } }) };
            }
            assert.equal(url, '/api/v1/assistant/jobs/' + identifier);
            assert.equal(options.body, undefined);
            assert.equal(f.commits.length, 0);
            polled++;
            return polled < 2
                ? { ok: true, status: 202, json: async () => ({ data: { job_id: identifier, state: 'pending' } }) }
                : { ok: true, status: 200, json: async () => ({ data: { answer: 'complete', edits: [], scores: [], rejected: [], sources: [], scope: 'chat', token: null } }) };
        };
        await f.submit();
        for (let count = 0; count < 20 && polled < 2; count++) await tick();
        assert.equal(submitted, 1);
        assert.equal(polled, 2);
        assert.match(f.get('messages').textContent, /complete/);
        assert.equal(f.commits.length, 0);
    } finally { f.close(); }
});

test('HTML proxy errors are displayed as a service timeout without changing resources', async () => {
    const f = fixture();
    try {
        await tick();
        f.window.fetch = async () => ({ ok: false, status: 524, json: async () => { throw new SyntaxError('Unexpected token <'); } });
        await f.submit();
        assert.match(f.get('notice').textContent, /HTTP 524/);
        assert.doesNotMatch(f.get('notice').textContent, /Unexpected token|DOCTYPE/);
        assert.equal(f.commits.length, 0);
    } finally { f.close(); }
});

test('context button compacts chat without attachments or workspace mutations', async () => {
    const f = fixture();
    try {
        f.setActive(false);
        await f.submit();
        f.get('context').click();
        await tick();
        const forms = f.calls.filter(call => call.url.endsWith('/preview')).map(call => call.options.body);
        assert.equal(forms.length, 2);
        assert.equal(forms[1].get('compact'), 'true');
        assert.equal(forms[1].get('dxf'), null);
        assert.equal(forms[1].get('csv'), null);
        assert.equal(f.commits.length, 0);
        assert.equal(JSON.parse(f.window.localStorage.getItem('mapPredict.assistant.history.v1')).length, 1);
        assert.match(f.get('context').title, /30.000/);
    } finally { f.close(); }
});

test('single model hides mode and effort controls and normalizes the request', async () => {
    const f = fixture({ enabled: true, single_model: true, modes: [
        { id: 'fast', efforts: ['auto'], model_revision: 'opencode-route', requires_passcode: false }
    ] });
    try {
        f.setTableProposal({ token: null, edits: [], scores: [] });
        await f.submit();
        assert.equal(f.get('model-picker').hidden, true);
        assert.equal(f.get('passcode-label').hidden, true);
        const form = f.calls.find(call => call.url.endsWith('/preview')).options.body;
        assert.equal(form.get('mode'), 'fast');
        assert.equal(form.get('effort'), 'auto');
    } finally { f.close(); }
});

test('switching models A to B to A rotates sessions and preserves visible history', async () => {
    const status = { enabled: true, modes: [
        { id: 'fast', efforts: ['low', 'high'], model_revision: 'route-a' },
        { id: 'smart', efforts: ['auto', 'low'], model_revision: 'route-b' }
    ] };
    const f = fixture(status);
    try {
        f.setTableProposal({ token: null, edits: [], scores: [] });
        await f.submit();
        f.get('mode').value = 'smart';
        f.get('mode').dispatchEvent(new f.window.Event('change'));
        await f.submit();
        f.get('mode').value = 'fast';
        f.get('mode').dispatchEvent(new f.window.Event('change'));
        await f.submit();
        const forms = f.calls.filter(call => call.url.endsWith('/preview')).map(call => call.options.body);
        assert.equal(forms.length, 3);
        assert.equal(new Set(forms.map(form => form.get('conversation'))).size, 3);
        assert.deepEqual(forms.map(form => form.get('model_revision')), ['route-a', 'route-b', 'route-a']);
        assert.equal(JSON.parse(forms[2].get('history')).length, 4);
        assert.equal(f.commits.length, 0);
    } finally { f.close(); }
});

test('admin model change refreshes effort and upstream session before sending again', async () => {
    const status = { enabled: true, modes: [{ id: 'fast', efforts: ['low', 'high'], model_revision: 'route-a' }] };
    const f = fixture(status);
    try {
        f.setTableProposal({ token: null, edits: [], scores: [] });
        await f.submit();
        f.get('effort-slider').value = '1';
        f.get('effort-slider').dispatchEvent(new f.window.Event('input'));
        status.modes[0] = { id: 'fast', efforts: ['auto', 'low'], model_revision: 'route-new' };
        await f.submit();
        const forms = f.calls.filter(call => call.url.endsWith('/preview')).map(call => call.options.body);
        assert.notEqual(forms[0].get('conversation'), forms[1].get('conversation'));
        assert.equal(forms[1].get('model_revision'), 'route-new');
        assert.equal(forms[1].get('effort'), 'auto');
        assert.equal(JSON.parse(forms[1].get('history')).length, 2);
    } finally { f.close(); }
});

test('model and effort stay locked until an in-flight request finishes', async () => {
    const f = fixture();
    let finish;
    try {
        await tick();
        const original = f.window.fetch;
        f.window.fetch = (url, options) => url.endsWith('/preview')
            ? new Promise(resolve => { finish = () => resolve({ ok: true, json: async () => ({ data: { answer: 'done', token: null, sources: [], edits: [], scores: [], rejected: [] } }) }); })
            : original(url, options);
        await f.submit();
        assert.equal(f.get('mode').disabled, true);
        assert.equal(f.get('model-trigger').disabled, true);
        assert.equal(f.get('effort-slider').disabled, true);
        f.get('mode').value = 'smart';
        f.get('mode').dispatchEvent(new f.window.Event('change'));
        assert.equal(f.get('mode').value, 'fast');
        finish();
        await tick();
        assert.equal(f.get('mode').disabled, false);
    } finally { if (finish) finish(); f.close(); }
});

test('two-level Pro defaults to Low when Auto is unsupported and can select High', async () => {
    const f = fixture({ enabled: true, modes: [
        { id: 'fast', efforts: ['low', 'high'] },
        { id: 'smart', efforts: ['auto', 'low'] }
    ] });
    try {
        await tick();
        assert.equal(f.get('effort').value, 'low');
        assert.equal(f.get('effort-slider').max, '1');
        assert.equal([...f.get('effort').options].find(option => option.value === 'auto').disabled, true);
        f.get('effort-slider').value = '1';
        f.get('effort-slider').dispatchEvent(new f.window.Event('input'));
        assert.equal(f.get('effort').value, 'high');
    } finally { f.close(); }
});

test('effort popup follows supported levels and sits beside Send without decorative buttons', async () => {
    const f = fixture({ enabled: true, modes: [
        { id: 'fast', efforts: ['auto', 'low'] },
        { id: 'smart', efforts: ['auto', 'low', 'medium', 'high'] }
    ] });
    try {
        await tick();
        assert.equal(f.get('effort-slider').max, '1');
        f.get('effort-slider').value = '1';
        f.get('effort-slider').dispatchEvent(new f.window.Event('input'));
        assert.equal(f.get('effort').value, 'low');
        assert.equal(f.get('effort-heading').textContent, 'Thấp');
        f.get('mode').value = 'smart';
        f.get('mode').dispatchEvent(new f.window.Event('change'));
        assert.equal(f.get('effort-slider').max, '3');
        f.get('effort-slider').value = '3';
        f.get('effort-slider').dispatchEvent(new f.window.Event('input'));
        assert.equal(f.get('effort').value, 'high');
        assert.equal(f.get('effort-slider').getAttribute('aria-valuetext'), 'Cao');
        assert.match(f.get('picker-summary').textContent, /Thông minh · Cao/);
        assert.equal(f.get('effort-reset'), null);
        assert.equal(f.get('model-bolt'), null);
        assert.equal(f.get('model-picker').nextElementSibling.type, 'submit');
        f.get('effort-slider').value = '0';
        f.get('effort-slider').dispatchEvent(new f.window.Event('input'));
        assert.equal(f.get('effort').value, 'auto');
        assert.equal(f.get('effort-slider').value, '0');
        assert.equal(f.window.localStorage.getItem('mapPredict.assistant.effort.v1'), 'auto');
    } finally { f.close(); }
});

test('assistant launcher moves horizontally, remembers its position and distinguishes dragging from clicking', () => {
    const f = fixture();
    try {
        const button = f.get('launcher'), root = button.parentElement, panel = f.get('window');
        Object.defineProperty(button, 'offsetWidth', { value: 60 });
        button.setPointerCapture = () => {};
        root.getBoundingClientRect = () => ({ left: parseFloat(root.style.left) });
        f.window.dispatchEvent(new f.window.Event('resize'));
        const pointer = (type, x) => {
            const event = new f.window.Event(type, { bubbles: true });
            Object.defineProperties(event, { button: { value: 0 }, pointerId: { value: 1 }, clientX: { value: x } });
            button.dispatchEvent(event);
        };
        pointer('pointerdown', 900); pointer('pointermove', 100); pointer('pointerup', 100);
        const position = Number(f.window.localStorage.getItem('mapPredict.assistant.position.v1'));
        assert.ok(position >= 0 && position < 1);
        button.click();
        assert.equal(panel.hidden, true);
        button.click();
        assert.equal(panel.hidden, false);
        f.window.innerWidth = 320;
        f.window.dispatchEvent(new f.window.Event('resize'));
        assert.ok(parseFloat(root.style.left) >= 12 && parseFloat(root.style.left) <= 248);
    } finally { f.close(); }
});

test('compression locks submission and preserves the selected model and newly typed draft', async () => {
    const f = fixture({ enabled: true, features: ['dxf_gzip'] });
    try {
        let finish;
        f.window.CompressionStream = class {};
        f.window.Response = class { blob() { return new Promise(resolve => { finish = resolve; }); } };
        const file = new f.window.File(['x'.repeat(600000)], 'large.dxf');
        file.stream = () => ({ pipeThrough: () => ({}) });
        f.setFile(file);
        f.setTableProposal({ edits: [] }, {});
        await tick();
        await f.submit();
        assert.equal(f.get('form').querySelector('[type="submit"]').disabled, true);
        f.get('mode').value = 'smart';
        f.get('form').querySelector('textarea').value = 'Next draft';
        f.get('form').dispatchEvent(new f.window.Event('submit', { cancelable: true }));
        finish(new f.window.Blob(['compressed']));
        await tick();
        const previews = f.calls.filter(call => call.url.endsWith('/preview'));
        assert.equal(previews.length, 1);
        assert.equal(previews[0].options.body.get('mode'), 'fast');
        assert.equal(previews[0].options.body.get('passcode'), null);
        assert.deepEqual(JSON.parse(previews[0].options.body.get('resource_encodings')), ['gzip']);
        assert.equal(f.get('form').querySelector('textarea').value, 'Next draft');
    } finally { f.close(); }
});

test('cached DXF is reused for apply and a changed File is uploaded again', async () => {
    const f = fixture();
    try {
        f.setTableProposal({ resource_cache: [{ source_id: 'dxf-1', token: 'cached-resource', expires_in: 900 }] }, {});
        await f.submit();
        const preview = f.calls.find(call => call.url.endsWith('/preview')).options.body;
        const apply = f.calls.find(call => call.url.endsWith('/apply')).options.body;
        assert.equal(preview.getAll('dxf').length, 1);
        assert.equal(apply.getAll('dxf').length, 0);
        assert.deepEqual(JSON.parse(apply.get('resource_tokens')), ['cached-resource']);
        assert.equal(apply.get('token'), 'signed-preview');
        f.get('preview').querySelector('button').click();
        await tick();
        f.changeFile();
        await f.submit();
        const next = f.calls.filter(call => call.url.endsWith('/preview')).at(-1).options.body;
        assert.equal(next.getAll('dxf').length, 1);
        assert.deepEqual(JSON.parse(next.get('resource_tokens')), [null]);
        for (let i = 0; i < f.window.localStorage.length; i++) {
            assert.doesNotMatch(f.window.localStorage.getItem(f.window.localStorage.key(i)), /cached-resource/);
        }
    } finally { f.close(); }
});

test('a failed model response retains its upload reference for the next user message', async () => {
    const f = fixture();
    try {
        f.setTableProposal({ edits: [] }, {});
        const original = f.window.fetch;
        let previews = 0;
        f.window.fetch = async (url, options) => {
            if (url.endsWith('/preview') && ++previews === 1) {
                f.calls.push({ url, options });
                return { ok: false, status: 503, json: async () => ({ error: {
                    code: 'ASSISTANT_UNAVAILABLE', message: 'Model unavailable' },
                    resource_cache: [{ source_id: 'dxf-1', token: 'received-upload', expires_in: 900 }] }) };
            }
            return original(url, options);
        };
        await f.submit();
        assert.equal(f.calls.filter(call => call.url.endsWith('/preview')).length, 1);
        assert.match(f.get('notice').textContent, /Model unavailable/);
        await f.submit();
        const next = f.calls.filter(call => call.url.endsWith('/preview')).at(-1).options.body;
        assert.equal(next.getAll('dxf').length, 0);
        assert.deepEqual(JSON.parse(next.get('resource_tokens')), ['received-upload']);
    } finally { f.close(); }
});

test('evicted DXF is uploaded once for apply without requesting the model twice', async () => {
    const f = fixture();
    try {
        f.setTableProposal({ resource_cache: [{ source_id: 'dxf-1', token: 'evicted-resource', expires_in: 900 }] }, {});
        const original = f.window.fetch;
        let applies = 0;
        f.window.fetch = async (url, options) => {
            if (url.endsWith('/apply') && ++applies === 1) {
                f.calls.push({ url, options });
                return { ok: false, status: 410, json: async () => ({ error: { code: 'ASSISTANT_RESOURCE_EXPIRED', message: 'Expired' } }) };
            }
            return original(url, options);
        };
        await f.submit();
        assert.equal(f.calls.filter(call => call.url.endsWith('/preview')).length, 1);
        const requests = f.calls.filter(call => call.url.endsWith('/apply'));
        assert.equal(requests.length, 2);
        assert.equal(requests[0].options.body.getAll('dxf').length, 0);
        assert.equal(requests[1].options.body.getAll('dxf').length, 1);
        assert.equal(requests[1].options.body.get('token'), 'signed-preview');
        assert.equal(f.commits.length, 1);
    } finally { f.close(); }
});

test('expired-resource retries stop after one fresh upload', async () => {
    const f = fixture();
    try {
        f.setTableProposal({ resource_cache: [{ source_id: 'dxf-1', token: 'expired', expires_in: 900 }] }, {});
        const original = f.window.fetch;
        f.window.fetch = async (url, options) => {
            if (url.endsWith('/apply')) {
                f.calls.push({ url, options });
                return { ok: false, status: 410, json: async () => ({ error: { code: 'ASSISTANT_RESOURCE_EXPIRED', message: 'Expired' } }) };
            }
            return original(url, options);
        };
        await f.submit();
        assert.equal(f.calls.filter(call => call.url.endsWith('/apply')).length, 2);
        assert.equal(f.commits.length, 0);
    } finally { f.close(); }
});

test('table operation previews describe deletions and stage an empty table with its headers', async () => {
    const f = fixture();
    try {
        f.setScope('prediction');
        f.setTableProposal({ edits: [], scores: [], table_edits: [
            { operation: 'delete_row', row_index: 0, before: { id: 'A1' } },
            { operation: 'delete_column', column: 'custom', affected_rows: 1 },
        ] }, { dxfs: [], rows: [], columns: ['id', 'x1'] });
        await f.submit();
        assert.match(f.get('preview').textContent, /Xóa dòng 1/);
        assert.match(f.get('preview').textContent, /Xóa cột custom/);
        assert.match(f.get('preview').textContent, /Xác nhận 2 thay đổi/);
        assert.equal(f.commits[0].rows.length, 0);
        assert.deepEqual([...f.commits[0].columns], ['id', 'x1']);
        assert.equal(f.window.assistantWorkspace.hasDraft(), true);
        f.get('preview').querySelector('button').click();
        assert.equal(f.window.assistantWorkspace.hasDraft(), false);
    } finally { f.close(); }
});

test('retrieval fallback is shown as plain status without exposing filter JSON', async () => {
    const f = fixture();
    try {
        f.setActive(false);
        f.setTableProposal({ knowledge: { mode: 'keyword_fallback', filters: { internal: 'private' } } }, {});
        await f.submit();
        assert.match(f.get('notice').textContent, /tìm theo từ khóa/);
        assert.doesNotMatch(f.get('notice').textContent, /internal|private|filters/);
    } finally { f.close(); }
});

test('chat uses project resources only when submitted and stages a signed draft', async () => {
    const f = fixture();
    try {
        await tick();
        assert.equal(f.get('window').hidden, true);
        assert.deepEqual(f.calls.map(c => c.url), ['/api/v1/assistant/status']);
        await f.submit();
        assert.equal(f.get('preview').hidden, false);
        assert.equal(f.commits.length, 1);
        assert.equal(f.calls.filter(c => c.url.endsWith('/apply')).length, 1);
        const form = f.calls.find(c => c.url.endsWith('/preview')).options.body;
        assert.equal(form.get('dxf').name, 'test.dxf');
        assert.equal(form.get('csv'), null);
        assert.equal(form.get('scope'), 'map');
        assert.equal(form.get('resource_ids'), '["dxf-1"]');
        assert.ok(f.get('context'));
        assert.equal(f.get('source'), null);
        assert.equal(f.window.document.querySelector('input[type="file"]'), null);
        assert.equal(f.get('messages').querySelector('img'), null);
    } finally { f.close(); }
});

test('Enter sends once and prevents a newline or repeated submission while busy', async () => {
    const f = fixture();
    try {
        const input = f.get('form').querySelector('textarea');
        input.value = 'Đổi màu nét';
        const enter = new f.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
        input.dispatchEvent(enter);
        input.dispatchEvent(new f.window.KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }));
        await tick();
        assert.equal(enter.defaultPrevented, true);
        assert.equal(f.calls.filter(call => call.url.endsWith('/preview')).length, 1);
    } finally { f.close(); }
});

test('Shift Enter and IME confirmation do not submit and retain native text entry', async () => {
    const f = fixture();
    try {
        const input = f.get('form').querySelector('textarea');
        input.value = 'Nội dung nhiều dòng';
        for (const options of [{ shiftKey: true }, { isComposing: true }, { keyCode: 229 }]) {
            const event = new f.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...options });
            input.dispatchEvent(event);
            assert.equal(event.defaultPrevented, false);
        }
        await tick();
        assert.equal(f.calls.filter(call => call.url.endsWith('/preview')).length, 0);
        assert.equal(input.value, 'Nội dung nhiều dòng');
    } finally { f.close(); }
});

test('confirmation accepts the already rendered draft without generating it twice', async () => {
    const f = fixture();
    try {
        await f.submit();
        assert.equal(f.window.assistantWorkspace.hasDraft(), true);
        f.get('preview').querySelector('button').click();
        await tick();
        assert.equal(f.calls.filter(c => c.url.endsWith('/apply')).length, 1);
        assert.equal(f.calls.find(c => c.url.endsWith('/apply')).options.body.get('token'), 'signed-preview');
        assert.equal(f.commits.length, 1);
        assert.equal(f.commits[0].dxfs[0].file.name, 'test.dxf');
        assert.equal(f.get('preview').hidden, true);
        assert.equal(f.window.assistantWorkspace.hasDraft(), false);
        assert.equal(f.get('exports'), null);
    } finally { f.close(); }
});

test('draft review buttons follow workspace busy state and unlock when ready', async () => {
    const f = fixture();
    try {
        await f.submit();
        let busy = true;
        f.window.assistantWorkspace.historyState = () => ({ busy });
        f.window.dispatchEvent(new f.window.Event('assistant-workspace-change'));
        assert.equal(f.get('preview').querySelector('button').disabled, true);
        busy = false;
        f.window.dispatchEvent(new f.window.Event('assistant-workspace-change'));
        assert.equal(f.get('preview').querySelector('button').disabled, false);
        f.get('preview').querySelector('button').click();
        await tick();
        assert.equal(f.window.assistantWorkspace.hasDraft(), false);
    } finally { f.close(); }
});

test('prediction sends only the current CSV and can request creation without a CSV', async () => {
    const f = fixture();
    try {
        f.setScope('prediction');
        await f.submit();
        const form = f.calls.find(call => call.url.endsWith('/preview')).options.body;
        assert.equal(form.get('csv').name, 'input.csv');
        assert.equal(form.get('dxf'), null);
        assert.equal(form.get('scope'), 'prediction');
        f.window.assistantWorkspace.confirm();
        f.clearCsv();
        await f.submit();
        const empty = f.calls.filter(call => call.url.endsWith('/preview')).at(-1).options.body;
        assert.equal(empty.get('csv'), null);
        assert.equal(empty.get('dxf'), null);
        assert.equal(f.commits.at(-1).rows[0].id, 'A1');
    } finally { f.close(); }
});

test('map without displayed files still chats without sending or modifying resources', async () => {
    const f = fixture();
    try {
        f.setActive(false);
        await f.submit();
        const request = f.calls.find(call => call.url.endsWith('/preview'));
        assert.equal(request.options.body.get('dxf'), null);
        assert.equal(request.options.body.get('csv'), null);
        assert.equal(f.commits.length, 0);
        assert.equal(f.get('preview').hidden, true);
    } finally { f.close(); }
});

test('switching tabs while waiting does not apply edits to another tab', async () => {
    const f = fixture();
    try {
        const fetcher = f.window.fetch;
        f.window.fetch = async (url, options) => {
            const response = await fetcher(url, options);
            if (url.endsWith('/preview')) f.setScope('prediction');
            return response;
        };
        await f.submit();
        assert.equal(f.commits.length, 0);
        assert.match(f.get('notice').textContent, /đã thay đổi/);
    } finally { f.close(); }
});

test('chat sends the chosen model mode without an arbitrary model or endpoint', async () => {
    const f = fixture();
    try {
        f.get('mode').value = 'smart';
        f.get('effort').value = 'high';
        f.get('passcode').value = 'temporary-smart-code';
        f.get('passcode-label').dispatchEvent(new f.window.Event('submit', { cancelable: true }));
        await tick();
        await f.submit();
        const request = f.calls.find(call => call.url.endsWith('/preview'));
        assert.equal(request.options.body.get('mode'), 'smart');
        assert.equal(request.options.body.get('effort'), 'high');
        assert.equal(request.options.body.get('model'), null);
        assert.equal(request.options.body.get('url'), null);
    } finally { f.close(); }
});

test('supported Fast effort persists and is sent without replacing the model', async () => {
    const f = fixture();
    try {
        assert.equal(f.get('effort').value, 'auto');
        assert.equal([...f.get('effort').options].find(option => option.value === 'medium').disabled, true);
        f.get('effort').value = 'low';
        f.get('effort').dispatchEvent(new f.window.Event('change'));
        assert.equal(f.window.localStorage.getItem('mapPredict.assistant.effort.v1'), 'low');
        // Reinitialize as a page reload would, retaining browser storage.
        f.window.document.querySelector('.assistant-root').remove();
        f.window.eval(script);
        assert.equal(f.get('effort').value, 'low');
        await f.submit();
        const form = f.calls.find(call => call.url.endsWith('/preview')).options.body;
        assert.equal(form.get('effort'), 'low');
        assert.equal(form.get('mode'), 'fast');
    } finally { f.close(); }
});

test('Smart keeps High while switching to Fast only permits verified Low effort', async () => {
    const f = fixture();
    try {
        f.get('mode').value = 'smart';
        f.get('mode').dispatchEvent(new f.window.Event('change'));
        const high = [...f.get('effort').options].find(option => option.value === 'high');
        assert.equal(high.disabled, false);
        f.get('effort').value = 'high';
        f.get('effort').dispatchEvent(new f.window.Event('change'));
        f.get('mode').value = 'fast';
        f.get('mode').dispatchEvent(new f.window.Event('change'));
        assert.equal(high.disabled, true);
        assert.equal(f.get('effort').value, 'auto');
        f.get('mode').value = 'smart';
        f.get('mode').dispatchEvent(new f.window.Event('change'));
        assert.equal(high.disabled, false);
        assert.equal(f.get('effort').value, 'high');
    } finally { f.close(); }
});

test('Smart asks for a passcode and never stores it in localStorage', async () => {
    const f = fixture();
    try {
        f.get('mode').value = 'smart';
        f.get('mode').dispatchEvent(new f.window.Event('change'));
        assert.equal(f.get('passcode-label').hidden, false);
        await f.submit();
        assert.equal(f.calls.filter(call => call.url.endsWith('/preview')).length, 0);
        f.get('passcode').value = 'temporary-pro-code';
        const enter = new f.window.KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true });
        f.get('passcode').dispatchEvent(enter);
        f.get('passcode').dispatchEvent(new f.window.KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true, bubbles: true }));
        await tick();
        assert.equal(enter.defaultPrevented, true);
        assert.equal(f.calls.filter(call => call.url.endsWith('/authorize')).length, 1);
        assert.equal(f.get('passcode-label').hidden, true);
        assert.equal(f.get('passcode').value, '');
        assert.equal(f.calls.filter(call => call.url.endsWith('/preview')).length, 0);
        await f.submit();
        const form = f.calls.find(call => call.url.endsWith('/preview')).options.body;
        assert.equal(form.get('mode'), 'smart');
        assert.equal(form.get('passcode'), 'temporary-pro-code');
        assert.equal(JSON.stringify(f.window.localStorage).includes('temporary-pro-code'), false);
    } finally { f.close(); }
});

test('incorrect passcode stays visible and can be retried with the confirm button', async () => {
    const f = fixture();
    try {
        await tick();
        f.get('mode').value = 'smart';
        f.get('mode').dispatchEvent(new f.window.Event('change'));
        const originalFetch = f.window.fetch;
        f.window.fetch = async () => ({ ok: false, json: async () => ({ error: {
            code: 'ARGON_PASSCODE_REQUIRED', message: 'Passcode không đúng' } }) });
        f.get('passcode').value = 'incorrect-passcode';
        f.get('passcode-submit').click();
        await tick();
        assert.equal(f.get('passcode-label').hidden, false);
        assert.match(f.get('notice').textContent, /không đúng/);
        assert.equal(f.get('passcode-submit').disabled, false);
        f.window.fetch = originalFetch;
        f.get('passcode').value = 'correct-passcode';
        f.get('passcode-submit').click();
        await tick();
        assert.equal(f.get('passcode-label').hidden, true);
        f.get('mode').value = 'fast';
        f.get('mode').dispatchEvent(new f.window.Event('change'));
        f.get('mode').value = 'smart';
        f.get('mode').dispatchEvent(new f.window.Event('change'));
        assert.equal(f.get('passcode-label').hidden, true);
        f.window.fetch = async () => ({ ok: false, json: async () => ({ error: {
            code: 'ARGON_PASSCODE_REQUIRED', message: 'Passcode đã thay đổi' } }) });
        await f.submit();
        assert.equal(f.get('passcode-label').hidden, false);
        assert.match(f.get('notice').textContent, /đã thay đổi/);
        assert.equal(JSON.stringify(f.window.localStorage).includes('correct-passcode'), false);
    } finally { f.close(); }
});

test('only Fast and Smart exist and missing cookies never route Smart to Fast', async () => {
    const f = fixture({ enabled: true, modes: [
        { id: 'fast', requires_passcode: false, availability: 'ready' },
        { id: 'smart', requires_passcode: true, availability: 'cookie_required', message: 'Thông minh chưa có cookie hợp lệ' },
    ] });
    try {
        await tick();
        assert.deepEqual([...f.get('mode').options].map(option => option.value), ['fast', 'smart']);
        f.get('mode').value = 'smart';
        f.get('mode').dispatchEvent(new f.window.Event('change'));
        await f.submit();
        assert.match(f.get('notice').textContent, /chưa có cookie/);
        assert.equal(f.get('mode').value, 'smart');
        assert.equal(f.calls.filter(call => call.url.endsWith('/preview')).length, 0);
    } finally { f.close(); }
});

test('resource changes during model analysis prevent staging stale edits', async () => {
    const f = fixture();
    try {
        const fetch = f.window.fetch;
        f.window.fetch = async (url, options) => {
            const result = await fetch(url, options);
            if (url.endsWith('/preview')) f.changeFile();
            return result;
        };
        await f.submit();
        await tick();
        assert.equal(f.calls.filter(c => c.url.endsWith('/apply')).length, 0);
        assert.match(f.get('notice').textContent, /đã thay đổi/);
        assert.equal(f.commits.length, 0);
    } finally { f.close(); }
});

test('discard restores the project and allows a new request', async () => {
    const f = fixture();
    try {
        await f.submit();
        [...f.get('preview').querySelectorAll('button')].find(button => button.textContent.includes('Bỏ bản nháp')).click();
        await tick();
        assert.equal(f.window.assistantWorkspace.hasDraft(), false);
        assert.equal(f.get('preview').hidden, true);
        assert.equal(f.get('form').querySelector('[type="submit"]').disabled, false);
    } finally { f.close(); }
});
