import process from 'node:process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'ava';
import esmock from 'esmock';

const generateSettings = (options = {}) => ({
	pkg: {
		name: options.name ?? 'update-notifier-tester',
		version: options.version ?? '0.0.2',
	},
	distTag: options.distTag,
	updateCheckInterval: options.updateCheckInterval,
});

let argv;
let configstorePath;

test.beforeEach(() => {
	// Prevents NODE_ENV 'test' default behavior which disables `update-notifier`
	process.env.NODE_ENV = 'ava-test';

	argv = [...process.argv];
});

test.afterEach(() => {
	delete process.env.NO_UPDATE_NOTIFIER;
	process.argv = argv;

	setTimeout(() => {
		try {
			fs.unlinkSync(configstorePath);
		} catch {}
	}, 10_000);
});

test('fetch info', async t => {
	const updateNotifier = await esmock('../index.js', undefined, {'is-in-ci': false});
	configstorePath = updateNotifier(generateSettings()).config.path;
	const update = await updateNotifier(generateSettings()).fetchInfo();
	t.is(update.latest, '0.0.2');
});

test('fetch info with dist-tag', async t => {
	const updateNotifier = await esmock('../index.js', undefined, {'is-in-ci': false});
	configstorePath = updateNotifier(generateSettings()).config.path;
	const update = await updateNotifier(generateSettings({distTag: '0.0.3-rc1'})).fetchInfo();
	t.is(update.latest, '0.0.3-rc1');
});

test('don\'t initialize configStore when NO_UPDATE_NOTIFIER is set', async t => {
	const updateNotifier = await esmock('../index.js', undefined, {'is-in-ci': false});
	configstorePath = updateNotifier(generateSettings()).config.path;
	process.env.NO_UPDATE_NOTIFIER = '1';
	const notifier = updateNotifier(generateSettings());
	t.is(notifier.config, undefined);
});

test('don\'t initialize configStore when --no-update-notifier is set', async t => {
	const updateNotifier = await esmock('../index.js', undefined, {'is-in-ci': false});
	configstorePath = updateNotifier(generateSettings()).config.path;
	process.argv.push('--no-update-notifier');
	const notifier = updateNotifier(generateSettings());
	t.is(notifier.config, undefined);
});

test('don\'t initialize configStore when NODE_ENV === "test"', async t => {
	process.env.NODE_ENV = 'test';
	const updateNotifier = await esmock('../index.js', undefined, {'is-in-ci': false});
	const notifier = updateNotifier(generateSettings());
	t.is(notifier.config, undefined);
});

test('check reads cached update, refreshes current version, and clears cache', async t => {
	const {default: UpdateNotifier} = await esmock('../update-notifier.js', {
		'is-in-ci': false,
	});
	const notifier = new UpdateNotifier(generateSettings({name: 'update-notifier-check-cache'}));
	configstorePath = notifier.config.path;
	notifier.config.set('update', {
		latest: '1.0.0',
		current: '0.0.1',
		type: 'major',
		name: 'update-notifier-check-cache',
	});

	notifier.check();

	t.deepEqual(notifier.update, {
		latest: '1.0.0',
		current: '0.0.2',
		type: 'major',
		name: 'update-notifier-check-cache',
	});
	t.is(notifier.config.get('update'), undefined);
});

test('check skips background update when user opted out', async t => {
	let spawnCallCount = 0;
	const {default: UpdateNotifier} = await esmock('../update-notifier.js', {
		'node:child_process': {
			spawn() {
				spawnCallCount++;
				return {
					unref() {},
				};
			},
		},
		'is-in-ci': false,
	});
	const notifier = new UpdateNotifier(generateSettings({
		name: 'update-notifier-check-opt-out',
		updateCheckInterval: 0,
	}));
	configstorePath = notifier.config.path;
	notifier.config.set('optOut', true);
	notifier.config.set('lastUpdateCheck', 0);

	notifier.check();

	t.is(spawnCallCount, 0);
});

test('check skips background update before interval expires', async t => {
	let spawnCallCount = 0;
	const {default: UpdateNotifier} = await esmock('../update-notifier.js', {
		'node:child_process': {
			spawn() {
				spawnCallCount++;
				return {
					unref() {},
				};
			},
		},
		'is-in-ci': false,
	});
	const notifier = new UpdateNotifier(generateSettings({name: 'update-notifier-check-interval'}));
	configstorePath = notifier.config.path;
	notifier.config.set('lastUpdateCheck', Date.now());

	notifier.check();

	t.is(spawnCallCount, 0);
});

test('check spawns detached update process after interval expires', async t => {
	let unrefCalled = false;
	const spawnCalls = [];
	const {default: UpdateNotifier} = await esmock('../update-notifier.js', {
		'node:child_process': {
			spawn(...arguments_) {
				spawnCalls.push(arguments_);
				return {
					unref() {
						unrefCalled = true;
					},
				};
			},
		},
		'is-in-ci': false,
	});
	const notifier = new UpdateNotifier(generateSettings({
		name: 'update-notifier-check-spawn',
		distTag: 'next',
		updateCheckInterval: 0,
	}));
	configstorePath = notifier.config.path;
	notifier.config.set('lastUpdateCheck', 0);

	notifier.check();

	t.is(spawnCalls.length, 1);
	const [command, arguments_, options] = spawnCalls[0];
	t.is(command, process.execPath);
	t.is(path.basename(arguments_[0]), 'check.js');
	t.deepEqual(JSON.parse(arguments_[1]), {
		pkg: {
			name: 'update-notifier-check-spawn',
			version: '0.0.2',
		},
		distTag: 'next',
		updateCheckInterval: 0,
	});
	t.true(options.detached);
	t.is(options.stdio, 'ignore');
	t.true(unrefCalled);
});
