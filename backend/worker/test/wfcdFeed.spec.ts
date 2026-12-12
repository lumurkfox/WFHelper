import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { readWfcdFeedDoc, readWfcdFeedManifest, refreshWfcdFeed } from '../src/services/wfcdFeed';
import type { Env } from '../src/types';
import { WFCD_FEED_CATEGORIES, WFCD_FEED_ROW_LIMITS, type WfcdFeedCategory } from '../../../config/shared/wfcdCategories';

const STATE_KEY = 'wfcd-feed:state:v1';
const INFLIGHT_KEY = 'wfcd-feed:inflight:v1';
const DOC_PREFIX = 'wfcd-feed:doc:v1:';
const NOW = Date.parse('2026-09-26T12:00:00.000Z');
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const REGISTRY_URL = 'https://registry.npmjs.org/@wfcd%2Fitems';
const DATA_URL = /^https:\/\/cdn\.jsdelivr\.net\/npm\/@wfcd\/items@([^/]+)\/data\/json\/(.+)\.json$/;

const originalFetch = globalThis.fetch;
const testEnv = env as unknown as Env;

// Every ITEM_META write lands here, so a test can tell which docs a tick rewrote.
let puts: string[] = [];
const kvEnv: Env = {
	...testEnv,
	ITEM_META: new Proxy(testEnv.ITEM_META, {
		get(target, prop) {
			const value = Reflect.get(target, prop) as unknown;
			if (prop === 'put') {
				return (key: string, ...rest: unknown[]) => {
					puts.push(key);
					return (target.put as (...args: unknown[]) => Promise<void>)(key, ...rest);
				};
			}
			return typeof value === 'function' ? value.bind(target) : value;
		},
	}),
};

/** The same KV with every call of `method` on a matching key rejected, as a quota or rate-limit error would. */
function rejectingCalls(base: Env, method: 'put' | 'delete', rejects: (key: string) => boolean): Env {
	return {
		...base,
		ITEM_META: new Proxy(base.ITEM_META, {
			get(target, prop) {
				const value = Reflect.get(target, prop) as unknown;
				if (prop === method) {
					return (key: string, ...rest: unknown[]) =>
						rejects(key)
							? Promise.reject(new Error(`kv_${method}_failed`))
							: (value as (...args: unknown[]) => Promise<void>).call(target, key, ...rest);
				}
				return typeof value === 'function' ? value.bind(target) : value;
			},
		}),
	};
}

const rejectingPuts = (base: Env, rejects: (key: string) => boolean): Env => rejectingCalls(base, 'put', rejects);

function hoursAgo(hours: number): string {
	return new Date(NOW - hours * HOUR).toISOString();
}

function packument(entries: Array<{ version: string; hours: number }>, latest: string): Record<string, unknown> {
	return {
		name: '@wfcd/items',
		'dist-tags': { latest },
		versions: Object.fromEntries(entries.map(({ version }) => [version, { name: '@wfcd/items', version }])),
		time: { created: hoursAgo(10_000), ...Object.fromEntries(entries.map(({ version, hours }) => [version, hoursAgo(hours)])) },
	};
}

const REGISTRY_1_0_1 = packument([{ version: '1.0.1', hours: 30 }], '1.0.1');
const REGISTRY_1_0_2 = packument(
	[
		{ version: '1.0.1', hours: 30 },
		{ version: '1.0.2', hours: 26 },
	],
	'1.0.2',
);

/** Exactly the row floor of the category, so the trim accepts it; `variant` changes the kept content. */
function rowsText(category: WfcdFeedCategory, variant: string): string {
	const rows = Array.from({ length: WFCD_FEED_ROW_LIMITS[category].min }, (_, index) => ({
		uniqueName: `/Lotus/${category}/Item${index}`,
		name: `${category} ${index}`,
		description: variant,
		codexSecret: false,
		// Not in the field allowlist: counts as raw bytes but never reaches the doc.
		...(variant === 'big' ? { padding: 'x'.repeat(5000) } : {}),
	}));
	return JSON.stringify(rows);
}

let registry: Record<string, unknown> = REGISTRY_1_0_1;
let variants: Partial<Record<WfcdFeedCategory, string>> = {};
let overrides: Partial<Record<WfcdFeedCategory, () => Response>> = {};
let fetchMock: ReturnType<typeof vi.fn>;

function mockUpstream(): void {
	fetchMock = vi.fn(async (input: RequestInfo | URL) => {
		const url = String(input instanceof Request ? input.url : input);
		if (url === REGISTRY_URL) return new Response(JSON.stringify(registry));
		const match = DATA_URL.exec(url);
		if (!match) throw new Error(`Unexpected url: ${url}`);
		const category = match[2] as WfcdFeedCategory;
		return overrides[category]?.() ?? new Response(rowsText(category, variants[category] ?? 'a'));
	});
	globalThis.fetch = fetchMock as unknown as typeof fetch;
}

function requestedUrls(): string[] {
	return fetchMock.mock.calls.map(([input]) => String(input instanceof Request ? input.url : input));
}

function requestedCategories(): string[] {
	return requestedUrls().flatMap((url) => DATA_URL.exec(url)?.[2] ?? []);
}

const tick = (at: number) => refreshWfcdFeed(kvEnv, { now: at });

/** Ticks every quarter hour until the build publishes: the hourly check records it, build ticks follow, and the last tick publishes. */
async function buildRelease(at: number): Promise<string[]> {
	const results: string[] = [];
	for (let step = 0; step < 10; step += 1) {
		results.push(await tick(at + step * 15 * MIN));
		if (results[step] === 'built') return results;
	}
	throw new Error(`build did not publish: ${results.join(',')}`);
}

interface StoredJson {
	version?: string;
	publishedAt?: string;
	categories?: Record<string, { hash: string; count: number; bytes: number; version: string }>;
	build?: { version: string; startedAt: number; pending: string[]; done: Record<string, unknown>; failed: string[]; dropped: number };
	retired?: Array<{ key: string; at: number }>;
	single?: boolean;
}

async function readJson(key: string): Promise<StoredJson | null> {
	const raw = await env.ITEM_META.get(key);
	return raw ? (JSON.parse(raw) as StoredJson) : null;
}

async function manifestCategories(): Promise<Record<string, { hash: string; count: number; bytes: number; version: string }>> {
	return ((await readJson('wfcd-feed:manifest:v1'))?.categories ?? {}) as Record<
		string,
		{ hash: string; count: number; bytes: number; version: string }
	>;
}

function spyLogs(): () => unknown[] {
	const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
	return () => logSpy.mock.calls.map(([entry]) => entry);
}

beforeEach(async () => {
	(env as unknown as Record<string, string>).PUBLIC_BOOTSTRAP_REQUIRED = '0';
	(env as unknown as Record<string, string>).DAILY_BUDGET_ENABLED = '0';
	(env as unknown as Record<string, string>).PUBLIC_RATE_LIMIT_ENABLED = '0';
	delete (env as unknown as Record<string, string>).WFCD_RELEASE_AGE_HOURS;
	for (const { name } of (await env.ITEM_META.list({ prefix: 'wfcd-' })).keys) await env.ITEM_META.delete(name);
	registry = REGISTRY_1_0_1;
	variants = {};
	overrides = {};
	puts = [];
	mockUpstream();
});

afterEach(() => {
	vi.restoreAllMocks();
	globalThis.fetch = originalFetch;
});

describe('refreshWfcdFeed', () => {
	it('records a build on the first check, builds on the next tick, then waits for the hourly gate', async () => {
		expect(await tick(NOW)).toBe('building');
		expect(requestedUrls()).toEqual([REGISTRY_URL]);
		expect(await env.ITEM_META.get('wfcd-feed:manifest:v1')).toBeNull();
		expect((await readJson(STATE_KEY))?.build?.pending).toHaveLength(WFCD_FEED_CATEGORIES.length);

		expect(await tick(NOW + 15 * MIN)).toBe('building');
		expect((await readJson(STATE_KEY))?.build?.pending).toEqual([]);
		expect(await env.ITEM_META.get('wfcd-feed:manifest:v1')).toBeNull();

		expect(await tick(NOW + 30 * MIN)).toBe('built');
		const manifest = await readJson('wfcd-feed:manifest:v1');
		expect(manifest).toMatchObject({ version: '1.0.1', publishedAt: hoursAgo(30) });
		expect(Object.keys(manifest?.categories ?? {})).toEqual([...WFCD_FEED_CATEGORIES]);
		expect((await readJson(STATE_KEY))?.build).toBeUndefined();

		const calls = fetchMock.mock.calls.length;
		expect(await tick(NOW + 45 * MIN)).toBe('skipped');
		expect(fetchMock.mock.calls.length).toBe(calls);
	});

	it('stops starting categories past the per-tick raw budget and finishes on the next tick', async () => {
		variants.Mods = 'big';
		await tick(NOW);
		expect(await tick(NOW + 15 * MIN)).toBe('building');
		const pending = (await readJson(STATE_KEY))?.build?.pending as string[];
		expect(pending[0]).toBe('Resources');
		expect(requestedCategories()).not.toContain('Resources');

		expect(await tick(NOW + 30 * MIN)).toBe('building');
		expect(await tick(NOW + 45 * MIN)).toBe('built');
		expect(Object.keys(await manifestCategories())).toHaveLength(WFCD_FEED_CATEGORIES.length);
	});

	it('keeps an unchanged category and its doc on a new release, retires a replaced doc and purges it after 48 hours', async () => {
		await buildRelease(NOW);
		const before = await manifestCategories();

		registry = REGISTRY_1_0_2;
		variants.Mods = 'b';
		puts = [];
		const publishedAt = NOW + HOUR + 30 * MIN;
		expect(await buildRelease(NOW + HOUR)).toEqual(['building', 'building', 'built']);

		const after = await manifestCategories();
		expect(after.Warframes).toEqual({ ...before.Warframes, version: '1.0.2' });
		expect(after.Mods.hash).not.toBe(before.Mods.hash);
		expect(puts.filter((key) => key.startsWith(DOC_PREFIX))).toEqual([`${DOC_PREFIX}Mods:${after.Mods.hash}`]);

		const oldKey = `${DOC_PREFIX}Mods:${before.Mods.hash}`;
		expect((await readJson(STATE_KEY))?.retired).toEqual([{ key: oldKey, at: publishedAt }]);
		expect(await env.ITEM_META.get(oldKey)).not.toBeNull();

		await tick(publishedAt + 47 * HOUR);
		expect(await env.ITEM_META.get(oldKey)).not.toBeNull();
		await tick(publishedAt + 49 * HOUR);
		expect(await env.ITEM_META.get(oldKey)).toBeNull();
		expect((await readJson(STATE_KEY))?.retired).toEqual([]);
		expect(await env.ITEM_META.get(`${DOC_PREFIX}Mods:${after.Mods.hash}`)).not.toBeNull();
	});

	it('keeps a doc that comes back in a later release when its retirement deadline passes mid-build', async () => {
		/** Ticks every quarter hour until the build publishes; returns the time of the publishing tick. */
		const publishFrom = async (from: number): Promise<number> => {
			for (let step = 0; step < 8; step += 1) {
				const at = from + step * 15 * MIN;
				if ((await tick(at)) === 'built') return at;
			}
			throw new Error('build did not publish');
		};

		// The big variant spends the raw budget on Mods, so each build spans two or more ticks.
		variants.Mods = 'big';
		await publishFrom(NOW);
		const first = (await manifestCategories()).Mods.hash;

		registry = REGISTRY_1_0_2;
		variants.Mods = 'b';
		const retiredAt = await publishFrom(NOW + HOUR);
		expect((await readJson(STATE_KEY))?.retired).toEqual([{ key: `${DOC_PREFIX}Mods:${first}`, at: retiredAt }]);

		registry = packument(
			[
				{ version: '1.0.1', hours: 30 },
				{ version: '1.0.2', hours: 26 },
				{ version: '1.0.3', hours: -20 },
			],
			'1.0.3',
		);
		variants.Mods = 'big';
		const checkAt = retiredAt + 47 * HOUR;
		expect(await tick(checkAt)).toBe('building');
		// Mods is built again before the deadline and the rest of the build lands after it.
		expect(await tick(checkAt + 15 * MIN)).toBe('building');
		expect((await readJson(STATE_KEY))?.build?.done.Mods).toMatchObject({ hash: first });
		expect(await tick(checkAt + 2 * HOUR)).toBe('building');
		expect(await tick(checkAt + 2 * HOUR + 15 * MIN)).toBe('built');

		const published = (await manifestCategories()).Mods;
		expect(published.hash).toBe(first);
		const doc = await readWfcdFeedDoc(kvEnv, 'Mods', published.hash);
		expect(doc?.startsWith(`{"ok":true,"category":"Mods","hash":"${first}"`)).toBe(true);
		// The release in between is the one retired now.
		expect((await readJson(STATE_KEY))?.retired).toEqual([{ key: expect.not.stringContaining(first), at: checkAt + 2 * HOUR + 15 * MIN }]);
	});

	const failures: Array<[string, () => Response, string[]]> = [
		['a jsDelivr 500', () => new Response('down', { status: 500 }), ['building', 'building', 'building', 'built']],
		['invalid JSON', () => new Response('{not json'), ['building', 'building', 'built']],
		[
			'rows below the floor',
			() => new Response(JSON.stringify((JSON.parse(rowsText('Mods', 'b')) as unknown[]).slice(0, 5))),
			['building', 'building', 'built'],
		],
	];
	it.each(failures)('keeps the last good category on %s and retries it at the next hourly check', async (_name, failing, expected) => {
		await buildRelease(NOW);
		const before = await manifestCategories();

		registry = REGISTRY_1_0_2;
		variants.Mods = 'b';
		overrides.Mods = failing;
		expect(await buildRelease(NOW + HOUR)).toEqual(expected);
		const partial = await manifestCategories();
		expect((await readJson('wfcd-feed:manifest:v1'))?.version).toBe('1.0.2');
		expect(partial.Mods).toEqual(before.Mods);
		expect(partial.Primary.version).toBe('1.0.2');
		expect(await env.ITEM_META.get(`${DOC_PREFIX}Mods:${before.Mods.hash}`)).not.toBeNull();

		delete overrides.Mods;
		fetchMock.mockClear();
		expect(await buildRelease(NOW + 2 * HOUR)).toEqual(['building', 'building', 'built']);
		expect(requestedCategories()).toEqual(['Mods']);
		const healed = await manifestCategories();
		expect(healed.Mods).toMatchObject({ version: '1.0.2' });
		expect(healed.Mods.hash).not.toBe(before.Mods.hash);
	});

	it('advertises only categories whose docs are stored', async () => {
		overrides.Relics = () => new Response('down', { status: 500 });
		const logs = spyLogs();
		expect(await buildRelease(NOW)).toEqual(['building', 'building', 'building', 'built']);
		expect(logs()).toContainEqual(
			expect.objectContaining({ route: 'wfcd-feed:refresh', error: 'wfcd_unavailable', source: 'jsdelivr:Relics' }),
		);

		const read = await readWfcdFeedManifest(kvEnv);
		expect(read?.etag).toMatch(/^"m-[0-9a-f]{64}"$/);
		expect(read?.body.startsWith('{"ok":true,"version":"1.0.1",')).toBe(true);
		const entries = Object.entries(read?.manifest.categories ?? {}) as Array<[WfcdFeedCategory, { hash: string; count: number }]>;
		expect(entries).toHaveLength(WFCD_FEED_CATEGORIES.length - 1);
		expect(read?.manifest.categories.Relics).toBeUndefined();
		for (const [category, entry] of entries) {
			expect(await env.ITEM_META.get(`${DOC_PREFIX}${category}:${entry.hash}`)).not.toBeNull();
			const doc = await readWfcdFeedDoc(kvEnv, category, entry.hash);
			expect(doc?.startsWith(`{"ok":true,"category":"${category}","hash":"${entry.hash}","count":${entry.count},"rows":[`)).toBe(true);
		}
		expect(await readWfcdFeedDoc(kvEnv, 'Relics', '0'.repeat(64))).toBeNull();
	});

	it('does nothing on a yielding tick and only adopts major 1 releases', async () => {
		expect(await refreshWfcdFeed(kvEnv, { now: NOW, yieldTick: true })).toBe('skipped');
		expect(fetchMock).not.toHaveBeenCalled();
		expect(await env.ITEM_META.get(STATE_KEY)).toBeNull();

		registry = packument(
			[
				{ version: '1.0.1', hours: 30 },
				{ version: '2.0.0', hours: 26 },
			],
			'2.0.0',
		);
		expect(await tick(NOW)).toBe('building');
		expect((await readJson(STATE_KEY))?.build?.version).toBe('1.0.1');
		await tick(NOW + 15 * MIN);
		await tick(NOW + 30 * MIN);
		expect((await readJson('wfcd-feed:manifest:v1'))?.version).toBe('1.0.1');
	});

	it('retries only a category whose marker shows it was in flight, then fails it if it killed the tick again', async () => {
		const logs = spyLogs();
		await tick(NOW);
		const { startedAt } = (await readJson(STATE_KEY))?.build as { startedAt: number };
		const marker = { version: '1.0.1', since: startedAt, category: 'Warframes', single: false };
		await env.ITEM_META.put(INFLIGHT_KEY, JSON.stringify(marker));

		expect(await tick(NOW + 15 * MIN)).toBe('building');
		expect(requestedCategories()).toEqual(['Warframes']);
		expect((await readJson(INFLIGHT_KEY))?.single).toBe(true);
		const build = (await readJson(STATE_KEY))?.build;
		expect(build?.pending).toHaveLength(WFCD_FEED_CATEGORIES.length - 1);
		expect(Object.keys(build?.done ?? {})).toEqual(['Warframes']);

		// A second kill leaves the single-run marker for the first pending category.
		const next = build?.pending[0];
		await env.ITEM_META.put(INFLIGHT_KEY, JSON.stringify({ ...marker, category: next, single: true }));
		fetchMock.mockClear();
		expect(await tick(NOW + 30 * MIN)).toBe('building');
		expect(await tick(NOW + 45 * MIN)).toBe('building');
		expect(await tick(NOW + 60 * MIN)).toBe('built');
		expect(requestedCategories()).not.toContain(next);
		expect(Object.keys(await manifestCategories())).not.toContain(next);
		expect(logs()).toContainEqual(expect.objectContaining({ type: 'error', error: 'wfcd_crashed', source: next }));
	});

	it('saves the shortened list and starts nothing else on the tick that gives up on a category', async () => {
		await tick(NOW);
		const { startedAt, pending } = (await readJson(STATE_KEY))?.build as { startedAt: number; pending: string[] };
		const [crashed, ...rest] = pending;
		await env.ITEM_META.put(INFLIGHT_KEY, JSON.stringify({ version: '1.0.1', since: startedAt, category: crashed, single: true }));

		fetchMock.mockClear();
		expect(await tick(NOW + 15 * MIN)).toBe('building');
		expect(requestedCategories()).toEqual([]);
		const saved = (await readJson(STATE_KEY))?.build;
		expect(saved?.failed).toEqual([crashed]);
		expect(saved?.pending).toEqual(rest);
		// The marker still names the category given up on, so the next tick cannot mistake it for a crash of the next one.
		expect((await readJson(INFLIGHT_KEY))?.category).toBe(crashed);

		expect(await tick(NOW + 30 * MIN)).toBe('building');
		expect(await tick(NOW + 45 * MIN)).toBe('built');
		expect(requestedCategories()).not.toContain(crashed);
		expect(Object.keys(await manifestCategories())).toEqual(WFCD_FEED_CATEGORIES.filter((category) => category !== crashed));
	});

	it('ends the tick when a category write is rejected and leaves the rest for the next tick', async () => {
		const logs = spyLogs();
		const first = WFCD_FEED_CATEGORIES[0];
		await tick(NOW);

		const failing = rejectingPuts(kvEnv, (key) => key.startsWith(`${DOC_PREFIX}${first}:`));
		fetchMock.mockClear();
		expect(await refreshWfcdFeed(failing, { now: NOW + 15 * MIN })).toBe('building');
		expect(requestedCategories()).toEqual([first]);
		const build = (await readJson(STATE_KEY))?.build;
		expect(build?.failed).toEqual([first]);
		expect(build?.pending).toHaveLength(WFCD_FEED_CATEGORIES.length - 1);
		expect(logs()).toContainEqual(expect.objectContaining({ type: 'error', error: 'kv_put_failed', source: first }));

		expect(await tick(NOW + 30 * MIN)).toBe('building');
		expect(await tick(NOW + 45 * MIN)).toBe('built');
		expect(Object.keys(await manifestCategories())).toEqual(WFCD_FEED_CATEGORIES.filter((category) => category !== first));
	});

	it('logs the rejected upstream rows as dropped and the failed categories separately', async () => {
		const logs = spyLogs();
		const invalidRows = [{ name: 'no unique name' }, { uniqueName: '' }, 7];
		variants.Mods = 'big';
		overrides.Mods = () => new Response(JSON.stringify([...(JSON.parse(rowsText('Mods', 'big')) as unknown[]), ...invalidRows]));
		overrides.Relics = () => new Response('down', { status: 500 });

		await tick(NOW);
		// Mods spends the tick's raw budget, so the publish happens on a later tick.
		expect(await tick(NOW + 15 * MIN)).toBe('building');
		expect((await readJson(STATE_KEY))?.build?.dropped).toBe(invalidRows.length);
		expect(await tick(NOW + 30 * MIN)).toBe('building');
		expect(await tick(NOW + 45 * MIN)).toBe('building');
		expect(await tick(NOW + 60 * MIN)).toBe('built');
		expect(logs()).toContainEqual(
			expect.objectContaining({
				route: 'wfcd-feed:refresh',
				status: 200,
				count: WFCD_FEED_CATEGORIES.length - 1,
				dropped: invalidRows.length,
				failed: 1,
			}),
		);
	});
	describe('a release change and failed writes around publication', () => {
		const MANIFEST_KEY = 'wfcd-feed:manifest:v1';
		const REGISTRY_1_0_2_DEPRECATED = {
			...REGISTRY_1_0_2,
			versions: {
				'1.0.1': { name: '@wfcd/items', version: '1.0.1' },
				'1.0.2': { name: '@wfcd/items', version: '1.0.2', deprecated: 'broken data' },
			},
		};

		/** Publishes 1.0.1, then builds every category of 1.0.2 (Mods changed) and stops before the publishing tick. */
		async function buildUntilPublishTick(): Promise<{ oldModsKey: string; publishTickAt: number }> {
			await buildRelease(NOW);
			const oldModsKey = `${DOC_PREFIX}Mods:${(await manifestCategories()).Mods.hash}`;
			registry = REGISTRY_1_0_2;
			variants.Mods = 'b';
			expect(await tick(NOW + HOUR)).toBe('building');
			expect(await tick(NOW + HOUR + 15 * MIN)).toBe('building');
			expect((await readJson(STATE_KEY))?.build).toMatchObject({ version: '1.0.2', pending: [] });
			return { oldModsKey, publishTickAt: NOW + HOUR + 30 * MIN };
		}

		it('deletes a superseded doc after the state write failed following the manifest write', async () => {
			const { oldModsKey, publishTickAt } = await buildUntilPublishTick();
			// The hashes to retire are already saved before the manifest is replaced.
			expect((await readJson(STATE_KEY))?.retired).toEqual([{ key: oldModsKey, at: NOW + HOUR + 15 * MIN, provisional: true }]);

			let manifestWritten = false;
			const failing = rejectingPuts(kvEnv, (key) => {
				if (key === MANIFEST_KEY) manifestWritten = true;
				return manifestWritten && key === STATE_KEY;
			});
			await expect(refreshWfcdFeed(failing, { now: publishTickAt })).rejects.toThrow('kv_put_failed');
			expect((await readJson(MANIFEST_KEY))?.version).toBe('1.0.2');
			expect((await readJson(STATE_KEY))?.retired).toEqual([{ key: oldModsKey, at: NOW + HOUR + 15 * MIN, provisional: true }]);

			const recoveredAt = publishTickAt + 15 * MIN;
			expect(await tick(recoveredAt)).toBe('built');
			expect(await env.ITEM_META.get(oldModsKey)).not.toBeNull();
			await tick(recoveredAt + 47 * HOUR);
			expect(await env.ITEM_META.get(oldModsKey)).not.toBeNull();
			await tick(recoveredAt + 49 * HOUR);
			expect(await env.ITEM_META.get(oldModsKey)).toBeNull();
			expect((await readJson(STATE_KEY))?.retired).toEqual([]);
		});

		it('starts the 48 hours of a superseded doc at the publish, not at the last build tick, when the publish was delayed', async () => {
			const { oldModsKey, publishTickAt } = await buildUntilPublishTick();

			// The registry stays unreadable for more than 48 hours after the build finished.
			globalThis.fetch = vi.fn(async () => new Response('down', { status: 503 })) as unknown as typeof fetch;
			const lateAt = publishTickAt + 50 * HOUR;
			expect(await tick(lateAt)).toBe('failed');
			expect(await env.ITEM_META.get(oldModsKey)).not.toBeNull();

			// The registry is back; the manifest is written, then the state write is rejected.
			globalThis.fetch = fetchMock as unknown as typeof fetch;
			let manifestWritten = false;
			const failing = rejectingPuts(kvEnv, (key) => {
				if (key === MANIFEST_KEY) manifestWritten = true;
				return manifestWritten && key === STATE_KEY;
			});
			const publishAt = lateAt + 15 * MIN;
			await expect(refreshWfcdFeed(failing, { now: publishAt })).rejects.toThrow('kv_put_failed');
			expect((await readJson(MANIFEST_KEY))?.version).toBe('1.0.2');

			// Clients fetched that manifest minutes ago, so the doc it replaced stays for 48 hours from here.
			const recoveredAt = publishAt + 15 * MIN;
			expect(await tick(recoveredAt)).toBe('built');
			expect(await env.ITEM_META.get(oldModsKey)).not.toBeNull();
			await tick(recoveredAt + 47 * HOUR);
			expect(await env.ITEM_META.get(oldModsKey)).not.toBeNull();
			await tick(recoveredAt + 49 * HOUR);
			expect(await env.ITEM_META.get(oldModsKey)).toBeNull();
		});

		it('keeps a doc the manifest still names when its retirement is due and the manifest write failed', async () => {
			const { oldModsKey, publishTickAt } = await buildUntilPublishTick();

			const failing = rejectingPuts(kvEnv, (key) => key === MANIFEST_KEY);
			await expect(refreshWfcdFeed(failing, { now: publishTickAt })).rejects.toThrow('kv_put_failed');
			expect((await readJson(MANIFEST_KEY))?.version).toBe('1.0.1');

			// Past the 48 hour mark of the saved retirement, the old manifest still serves the doc.
			const laterAt = publishTickAt + 49 * HOUR;
			expect(await tick(laterAt)).toBe('built');
			expect((await readJson(MANIFEST_KEY))?.version).toBe('1.0.2');
			expect(await env.ITEM_META.get(oldModsKey)).not.toBeNull();
			expect((await readJson(STATE_KEY))?.retired).toEqual([{ key: oldModsKey, at: laterAt }]);

			await tick(laterAt + 49 * HOUR);
			expect(await env.ITEM_META.get(oldModsKey)).toBeNull();
		});

		it('does the feed work of a tick when a purge delete fails, and retries the delete on a later tick', async () => {
			const logs = spyLogs();
			await buildRelease(NOW);
			const staleKey = `${DOC_PREFIX}Mods:${'0'.repeat(64)}`;
			await env.ITEM_META.put(staleKey, '{}');
			const saved = (await readJson(STATE_KEY)) as StoredJson;
			await env.ITEM_META.put(STATE_KEY, JSON.stringify({ ...saved, retired: [{ key: staleKey, at: NOW - 49 * HOUR }] }));

			registry = REGISTRY_1_0_2;
			variants.Mods = 'b';
			const failing = rejectingCalls(kvEnv, 'delete', (key) => key === staleKey);
			expect(await refreshWfcdFeed(failing, { now: NOW + HOUR })).toBe('building');
			expect((await readJson(STATE_KEY))?.build?.version).toBe('1.0.2');
			expect(await refreshWfcdFeed(failing, { now: NOW + HOUR + 15 * MIN })).toBe('building');
			expect((await readJson(STATE_KEY))?.build?.pending).toEqual([]);
			expect(await refreshWfcdFeed(failing, { now: NOW + HOUR + 30 * MIN })).toBe('built');
			expect((await readJson(MANIFEST_KEY))?.version).toBe('1.0.2');
			expect(logs()).toContainEqual(expect.objectContaining({ type: 'error', error: 'kv_delete_failed', source: staleKey }));
			expect((await readJson(STATE_KEY))?.retired.map((item) => item.key)).toContain(staleKey);
			expect(await env.ITEM_META.get(staleKey)).not.toBeNull();

			expect(await tick(NOW + HOUR + 45 * MIN)).toBe('skipped');
			expect(await env.ITEM_META.get(staleKey)).toBeNull();
			expect((await readJson(STATE_KEY))?.retired.map((item) => item.key)).not.toContain(staleKey);
		});

		it('deletes a doc stored by a tick whose state was lost, once nothing names it', async () => {
			await tick(NOW);
			// Mods is stored, then the state write fails, so the build never records its hash.
			variants.Mods = 'lost';
			await expect(
				refreshWfcdFeed(
					rejectingPuts(kvEnv, (key) => key === STATE_KEY),
					{ now: NOW + 15 * MIN },
				),
			).rejects.toThrow('kv_put_failed');
			const lost = (await env.ITEM_META.list({ prefix: `${DOC_PREFIX}Mods:` })).keys.map((key) => key.name);
			expect(lost).toHaveLength(1);

			// The retry builds different Mods rows.
			variants.Mods = 'kept';
			const results: string[] = [];
			for (let step = 2; step < 12 && results.at(-1) !== 'built'; step += 1) results.push(await tick(NOW + step * 15 * MIN));
			expect(results.at(-1)).toBe('built');
			const live = Object.entries(await manifestCategories()).map(([category, entry]) => `${DOC_PREFIX}${category}:${entry.hash}`);
			expect(live).not.toContain(lost[0]);
			expect(await env.ITEM_META.get(lost[0])).not.toBeNull();

			// The next hourly check finds it unnamed and starts its 48 hours.
			const checkedAt = NOW + 4 * HOUR;
			expect(await tick(checkedAt)).toBe('unchanged');
			expect((await readJson(STATE_KEY))?.retired).toEqual([{ key: lost[0], at: checkedAt }]);
			await tick(checkedAt + 47 * HOUR);
			expect(await env.ITEM_META.get(lost[0])).not.toBeNull();
			await tick(checkedAt + 49 * HOUR);
			expect(await env.ITEM_META.get(lost[0])).toBeNull();
			for (const key of live) expect(await env.ITEM_META.get(key)).not.toBeNull();
			expect((await readJson(STATE_KEY))?.retired).toEqual([]);
		});

		it('ends the tick after a category body is cut off and carries on with the next category on the next tick', async () => {
			const logs = spyLogs();
			const cut = WFCD_FEED_CATEGORIES[3];
			const after = WFCD_FEED_CATEGORIES[4];
			overrides[cut] = () =>
				new Response(
					new ReadableStream({
						start(controller) {
							controller.enqueue(new TextEncoder().encode('[{"uniqueName":'));
							controller.error(new Error('connection reset'));
						},
					}),
				);
			await tick(NOW);

			fetchMock.mockClear();
			expect(await tick(NOW + 15 * MIN)).toBe('building');
			expect(requestedCategories()).toEqual(WFCD_FEED_CATEGORIES.slice(0, 4));
			const build = (await readJson(STATE_KEY))?.build;
			expect(build?.failed).toEqual([cut]);
			expect(build?.pending[0]).toBe(after);
			expect(logs()).toContainEqual(expect.objectContaining({ error: 'wfcd_unavailable', source: `jsdelivr:${cut}` }));

			fetchMock.mockClear();
			expect(await tick(NOW + 30 * MIN)).toBe('building');
			expect(requestedCategories()).toEqual(WFCD_FEED_CATEGORIES.slice(4));
			expect(await tick(NOW + 45 * MIN)).toBe('built');
			expect(Object.keys(await manifestCategories())).toEqual(WFCD_FEED_CATEGORIES.filter((category) => category !== cut));
		});

		it('checks the release on its own tick before publishing and does nothing when the tick yields', async () => {
			await buildUntilPublishTick();
			fetchMock.mockClear();
			expect(await refreshWfcdFeed(kvEnv, { now: NOW + HOUR + 30 * MIN, yieldTick: true })).toBe('skipped');
			expect(fetchMock).not.toHaveBeenCalled();
			expect((await readJson(MANIFEST_KEY))?.version).toBe('1.0.1');

			expect(await tick(NOW + HOUR + 30 * MIN)).toBe('built');
			expect(requestedUrls()).toEqual([REGISTRY_URL]);
			expect((await readJson(MANIFEST_KEY))?.version).toBe('1.0.2');
		});

		it('keeps the finished build and the current manifest while the registry cannot be read', async () => {
			await buildUntilPublishTick();
			globalThis.fetch = vi.fn(async () => new Response('down', { status: 503 })) as unknown as typeof fetch;
			expect(await tick(NOW + HOUR + 30 * MIN)).toBe('failed');
			expect((await readJson(MANIFEST_KEY))?.version).toBe('1.0.1');
			expect((await readJson(STATE_KEY))?.build).toMatchObject({ version: '1.0.2', pending: [] });
		});

		it('does not publish a release npm deprecated mid-build and builds the release it now offers', async () => {
			const { oldModsKey, publishTickAt } = await buildUntilPublishTick();
			const abandonedKey = `${DOC_PREFIX}Mods:${((await readJson(STATE_KEY))?.build?.done.Mods as { hash: string }).hash}`;
			const before = await readJson(MANIFEST_KEY);

			registry = {
				...REGISTRY_1_0_2_DEPRECATED,
				versions: { ...REGISTRY_1_0_2_DEPRECATED.versions, '1.0.3': { name: '@wfcd/items', version: '1.0.3' } },
				'dist-tags': { latest: '1.0.3' },
				time: { ...(REGISTRY_1_0_2.time as Record<string, string>), '1.0.3': hoursAgo(25) },
			};
			variants.Mods = 'c';
			expect(await tick(publishTickAt)).toBe('building');
			expect(await readJson(MANIFEST_KEY)).toEqual(before);
			expect((await readJson(STATE_KEY))?.build).toMatchObject({ version: '1.0.3', startedAt: publishTickAt });
			expect((await readJson(STATE_KEY))?.build?.pending).toHaveLength(WFCD_FEED_CATEGORIES.length);
			// The abandoned build's own doc is queued for deletion; the doc the manifest names is not.
			expect((await readJson(STATE_KEY))?.retired).toEqual([{ key: abandonedKey, at: publishTickAt }]);
			expect((await readJson(STATE_KEY))?.retired.map((item) => item.key)).not.toContain(oldModsKey);

			expect((await buildRelease(publishTickAt + 15 * MIN)).at(-1)).toBe('built');
			expect((await readJson(MANIFEST_KEY))?.version).toBe('1.0.3');
		});

		it('returns to the current manifest when the offered release is the one already published', async () => {
			const { oldModsKey, publishTickAt } = await buildUntilPublishTick();
			const before = await readJson(MANIFEST_KEY);

			registry = REGISTRY_1_0_2_DEPRECATED;
			expect(await tick(publishTickAt)).toBe('unchanged');
			expect(await readJson(MANIFEST_KEY)).toEqual(before);
			expect((await readJson(STATE_KEY))?.build).toBeUndefined();
			expect(await env.ITEM_META.get(oldModsKey)).not.toBeNull();
			expect((await readJson(STATE_KEY))?.retired.map((item) => item.key)).not.toContain(oldModsKey);
		});

		it('starts over from a newer release that appeared mid-build instead of publishing the older one', async () => {
			const { publishTickAt } = await buildUntilPublishTick();
			registry = packument(
				[
					{ version: '1.0.1', hours: 30 },
					{ version: '1.0.2', hours: 26 },
					{ version: '1.0.3', hours: 25 },
				],
				'1.0.3',
			);
			expect(await tick(publishTickAt)).toBe('building');
			expect((await readJson(MANIFEST_KEY))?.version).toBe('1.0.1');
			expect((await readJson(STATE_KEY))?.build?.version).toBe('1.0.3');
		});
	});
});

describe('scheduled', () => {
	/** Serves the registry with a release old enough to adopt and 404s every other upstream; returns the requested urls. */
	function mockRegistryOnly(): string[] {
		const published = packument([{ version: '1.0.1', hours: 30 }], '1.0.1');
		const calls: string[] = [];
		globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
			const url = String(input instanceof Request ? input.url : input);
			calls.push(url);
			const time = published.time as Record<string, string>;
			time['1.0.1'] = new Date(Date.now() - 30 * HOUR).toISOString();
			if (url === REGISTRY_URL) return new Response(JSON.stringify(published));
			return new Response('{}', { status: 404 });
		}) as unknown as typeof fetch;
		return calls;
	}

	async function runScheduled(scheduledEnv: Env = testEnv): Promise<void> {
		const ctx = createExecutionContext();
		const tickInfo = { cron: '*/15 * * * *', scheduledTime: Date.parse('2026-09-26T12:15:00.000Z'), noRetry: () => undefined };
		await worker.scheduled(tickInfo as ScheduledController, scheduledEnv, ctx);
		await waitOnExecutionContext(ctx);
	}

	it('leaves the tick to the relic stage when it threw after its upstream work', async () => {
		const calls = mockRegistryOnly();
		spyLogs();

		// The relic refresh reaches npm and jsDelivr, then its state write is rejected.
		await runScheduled(rejectingPuts(testEnv, (key) => key === 'wfcd-relics:state:v1'));
		expect(calls.filter((url) => url === REGISTRY_URL)).toHaveLength(1);
		expect(await env.ITEM_META.get(STATE_KEY)).toBeNull();
	});

	it('runs the feed stage after the relic stage, which yields its tick', async () => {
		const calls = mockRegistryOnly();
		spyLogs();
		const run = () => runScheduled();

		// The relic refresh checks npm first and fails on its table, so the feed leaves the tick alone.
		await run();
		expect(calls.filter((url) => url === REGISTRY_URL)).toHaveLength(1);
		expect(await env.ITEM_META.get(STATE_KEY)).toBeNull();

		// The relic check is now gated for an hour, so the feed stage gets the tick.
		await run();
		expect(calls.filter((url) => url === REGISTRY_URL)).toHaveLength(2);
		expect((await readJson(STATE_KEY))?.build?.version).toBe('1.0.1');
	});
});
