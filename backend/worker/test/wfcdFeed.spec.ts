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

/** The hourly check records the build; the next tick builds it. */
async function buildRelease(at: number): Promise<string[]> {
	return [await tick(at), await tick(at + 15 * MIN)];
}

interface StoredJson {
	version?: string;
	publishedAt?: string;
	categories?: Record<string, { hash: string; count: number; bytes: number; version: string }>;
	build?: { version: string; startedAt: number; pending: string[]; done: Record<string, unknown> };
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

		expect(await tick(NOW + 15 * MIN)).toBe('built');
		const manifest = await readJson('wfcd-feed:manifest:v1');
		expect(manifest).toMatchObject({ version: '1.0.1', publishedAt: hoursAgo(30) });
		expect(Object.keys(manifest?.categories ?? {})).toEqual([...WFCD_FEED_CATEGORIES]);
		expect((await readJson(STATE_KEY))?.build).toBeUndefined();

		const calls = fetchMock.mock.calls.length;
		expect(await tick(NOW + 30 * MIN)).toBe('skipped');
		expect(fetchMock.mock.calls.length).toBe(calls);
	});

	it('stops starting categories past the per-tick raw budget and finishes on the next tick', async () => {
		variants.Mods = 'big';
		await tick(NOW);
		expect(await tick(NOW + 15 * MIN)).toBe('building');
		const pending = (await readJson(STATE_KEY))?.build?.pending as string[];
		expect(pending[0]).toBe('Resources');
		expect(requestedCategories()).not.toContain('Resources');

		expect(await tick(NOW + 30 * MIN)).toBe('built');
		expect(Object.keys(await manifestCategories())).toHaveLength(WFCD_FEED_CATEGORIES.length);
	});

	it('keeps an unchanged category and its doc on a new release, retires a replaced doc and purges it after 48 hours', async () => {
		await buildRelease(NOW);
		const before = await manifestCategories();

		registry = REGISTRY_1_0_2;
		variants.Mods = 'b';
		puts = [];
		const publishedAt = NOW + HOUR + 15 * MIN;
		expect(await buildRelease(NOW + HOUR)).toEqual(['building', 'built']);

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

	const failures: Array<[string, () => Response]> = [
		['a jsDelivr 500', () => new Response('down', { status: 500 })],
		['invalid JSON', () => new Response('{not json')],
		['rows below the floor', () => new Response(JSON.stringify((JSON.parse(rowsText('Mods', 'b')) as unknown[]).slice(0, 5)))],
	];
	it.each(failures)('keeps the last good category on %s and retries it at the next hourly check', async (_name, failing) => {
		await buildRelease(NOW);
		const before = await manifestCategories();

		registry = REGISTRY_1_0_2;
		variants.Mods = 'b';
		overrides.Mods = failing;
		expect(await buildRelease(NOW + HOUR)).toEqual(['building', 'built']);
		const partial = await manifestCategories();
		expect((await readJson('wfcd-feed:manifest:v1'))?.version).toBe('1.0.2');
		expect(partial.Mods).toEqual(before.Mods);
		expect(partial.Primary.version).toBe('1.0.2');
		expect(await env.ITEM_META.get(`${DOC_PREFIX}Mods:${before.Mods.hash}`)).not.toBeNull();

		delete overrides.Mods;
		fetchMock.mockClear();
		expect(await buildRelease(NOW + 2 * HOUR)).toEqual(['building', 'built']);
		expect(requestedCategories()).toEqual(['Mods']);
		const healed = await manifestCategories();
		expect(healed.Mods).toMatchObject({ version: '1.0.2' });
		expect(healed.Mods.hash).not.toBe(before.Mods.hash);
	});

	it('advertises only categories whose docs are stored', async () => {
		overrides.Relics = () => new Response('down', { status: 500 });
		const logs = spyLogs();
		expect(await buildRelease(NOW)).toEqual(['building', 'built']);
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
		expect(await tick(NOW + 30 * MIN)).toBe('built');
		expect(requestedCategories()).not.toContain(next);
		expect(Object.keys(await manifestCategories())).not.toContain(next);
		expect(logs()).toContainEqual(expect.objectContaining({ type: 'error', error: 'wfcd_crashed', source: next }));
	});
});

describe('scheduled', () => {
	it('runs the feed stage after the relic stage, which yields its tick', async () => {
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
		spyLogs();

		const run = async () => {
			const ctx = createExecutionContext();
			const tickInfo = { cron: '*/15 * * * *', scheduledTime: Date.parse('2026-09-26T12:15:00.000Z'), noRetry: () => undefined };
			await worker.scheduled(tickInfo as ScheduledController, testEnv, ctx);
			await waitOnExecutionContext(ctx);
		};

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
