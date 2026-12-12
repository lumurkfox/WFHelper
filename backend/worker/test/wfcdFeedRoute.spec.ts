import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { WFCD_FEED_DOC_PREFIX, WFCD_FEED_MANIFEST_KEY } from '../src/constants';
import { sha256Hex } from '../src/services/wfcdRelics';
import type { Env } from '../src/types';

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

const testEnv = env as unknown as Env;
const ORIGIN = 'https://wfhelper.com';
const RELICS_KEY = 'wfcd-relics:doc:v1';
const IMMUTABLE = 'public, max-age=31536000, immutable';
const SHORT = 'public, max-age=300';
const VERSION = '1.0.1';
const PUBLISHED = '2026-09-25T06:00:00.000Z';
const GENERATED = '2026-09-26T12:00:00.000Z';
const CATEGORIES = ['Warframes', 'Arch-Gun'] as const;

type Seeded = { hash: string; body: string; rows: unknown[] };
const seeded = {} as Record<(typeof CATEGORIES)[number], Seeded>;
let manifestEtag = '';
let manifestBody = '';

function docKey(category: string, hash: string): string {
	return `${WFCD_FEED_DOC_PREFIX}${category}:${hash}`;
}

function edgeKey(category: string, hash: string): Request {
	return new Request(`http://example.com/v1/wfcd/${category}?h=${hash}&v=1`);
}

// Stored exactly as the refresh service writes them: the doc is the served body, the manifest has no "ok".
async function seedFeed(): Promise<void> {
	const entries: Record<string, unknown> = {};
	for (const category of CATEGORIES) {
		const rows = [{ uniqueName: `/Lotus/Test/${category}A`, name: `${category} A` }, { uniqueName: `/Lotus/Test/${category}B` }];
		const json = JSON.stringify(rows);
		const hash = await sha256Hex(json);
		const body = `{"ok":true,"category":"${category}","hash":"${hash}","count":2,"rows":${json}}`;
		await env.ITEM_META.put(docKey(category, hash), body);
		seeded[category] = { hash, body, rows };
		entries[category] = { hash, count: 2, bytes: body.length, version: VERSION };
	}
	const value = JSON.stringify({ version: VERSION, publishedAt: PUBLISHED, generatedAt: GENERATED, categories: entries });
	manifestEtag = `"m-${await sha256Hex(value)}"`;
	manifestBody = `{"ok":true,${value.slice(1)}`;
	await env.ITEM_META.put(WFCD_FEED_MANIFEST_KEY, value, { metadata: { etag: manifestEtag } });
}

async function seedRelics(): Promise<void> {
	const value = JSON.stringify({ version: VERSION, publishedAt: PUBLISHED, generatedAt: GENERATED, relics: [] });
	const metadata = { version: VERSION, publishedAt: PUBLISHED, generatedAt: GENERATED, count: 2_500 };
	await env.ITEM_META.put(RELICS_KEY, value, { metadata });
}

async function get(path: string, headers: Record<string, string> = {}, targetEnv: Env = testEnv): Promise<Response> {
	const ctx = createExecutionContext();
	const response = await worker.fetch(new IncomingRequest(`http://example.com${path}`, { headers }), targetEnv, ctx);
	await waitOnExecutionContext(ctx);
	return response;
}

// Counts every ITEM_META read so a test can prove a request never reached KV.
function countingEnv(): { env: Env; reads: () => string[] } {
	const kv = testEnv.ITEM_META;
	const keys: string[] = [];
	const itemMeta = {
		get: (key: string, ...rest: unknown[]) => {
			keys.push(key);
			return (kv.get as (...args: unknown[]) => unknown)(key, ...rest);
		},
		getWithMetadata: (key: string, ...rest: unknown[]) => {
			keys.push(key);
			return (kv.getWithMetadata as (...args: unknown[]) => unknown)(key, ...rest);
		},
		put: kv.put.bind(kv),
		delete: kv.delete.bind(kv),
	};
	return { env: { ...testEnv, ITEM_META: itemMeta as unknown as KVNamespace }, reads: () => keys };
}

async function clearFeed(): Promise<void> {
	await env.ITEM_META.delete(WFCD_FEED_MANIFEST_KEY);
	await env.ITEM_META.delete(RELICS_KEY);
	for (const category of CATEGORIES) {
		const entry = seeded[category];
		if (!entry) continue;
		await env.ITEM_META.delete(docKey(category, entry.hash));
		await caches.default.delete(edgeKey(category, entry.hash));
	}
}

beforeEach(async () => {
	(env as unknown as Record<string, string>).PUBLIC_BOOTSTRAP_REQUIRED = '0';
	(env as unknown as Record<string, string>).DAILY_BUDGET_ENABLED = '0';
	(env as unknown as Record<string, string>).PUBLIC_RATE_LIMIT_ENABLED = '0';
	delete (env as unknown as Record<string, string>).WFCD_FEED_ENABLED;
	await clearFeed();
});

afterEach(async () => {
	vi.restoreAllMocks();
	delete (env as unknown as Record<string, string>).WFCD_FEED_ENABLED;
	await clearFeed();
});

describe('GET /v1/wfcd/manifest', () => {
	it('answers an uncached 404 before any manifest exists', async () => {
		const response = await get('/v1/wfcd/manifest');
		expect(response.status).toBe(404);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(await response.json()).toEqual({ ok: false, error: 'wfcd_not_ready' });
	});

	it('answers the same 404 while WFCD_FEED_ENABLED is 0', async () => {
		await seedFeed();
		(env as unknown as Record<string, string>).WFCD_FEED_ENABLED = '0';
		for (const path of ['/v1/wfcd/manifest', `/v1/wfcd/Warframes?h=${seeded.Warframes.hash}`, '/v1/wfcd/Warframes']) {
			const response = await get(path);
			expect(response.status).toBe(404);
			expect(response.headers.get('cache-control')).toBe('no-store');
			expect(await response.json()).toEqual({ ok: false, error: 'wfcd_not_ready' });
		}
	});

	it('serves the manifest with its stored ETag and revalidates to 304', async () => {
		await seedFeed();
		const response = await get('/v1/wfcd/manifest');
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('application/json');
		expect(response.headers.get('cache-control')).toBe(SHORT);
		expect(response.headers.get('etag')).toBe(manifestEtag);
		const text = await response.text();
		expect(text).toBe(manifestBody);
		const body = JSON.parse(text) as Record<string, unknown>;
		expect(Object.keys(body)).toEqual(['ok', 'version', 'publishedAt', 'generatedAt', 'categories']);
		expect(body).toMatchObject({ ok: true, version: VERSION, publishedAt: PUBLISHED, generatedAt: GENERATED });
		expect(body.categories).toEqual({
			Warframes: { hash: seeded.Warframes.hash, count: 2, bytes: seeded.Warframes.body.length, version: VERSION },
			'Arch-Gun': { hash: seeded['Arch-Gun'].hash, count: 2, bytes: seeded['Arch-Gun'].body.length, version: VERSION },
		});

		const matching = await get('/v1/wfcd/manifest', { 'if-none-match': manifestEtag });
		expect(matching.status).toBe(304);
		expect(matching.headers.get('etag')).toBe(manifestEtag);
		expect(matching.headers.get('cache-control')).toBe(SHORT);
		expect(await matching.text()).toBe('');
	});

	it('reflects a replaced manifest at once, because it has no edge cache', async () => {
		await seedFeed();
		await get('/v1/wfcd/manifest');
		const value = JSON.stringify({ version: '1.0.2', publishedAt: PUBLISHED, generatedAt: GENERATED, categories: {} });
		await env.ITEM_META.put(WFCD_FEED_MANIFEST_KEY, value, { metadata: { etag: '"m-next"' } });
		const response = await get('/v1/wfcd/manifest', { 'if-none-match': manifestEtag });
		expect(response.status).toBe(200);
		expect(response.headers.get('etag')).toBe('"m-next"');
		expect(((await response.json()) as { version: string }).version).toBe('1.0.2');
	});
});

describe('GET /v1/wfcd/<Category>?h=', () => {
	it('serves the doc with the hash ETag and immutable caching', async () => {
		await seedFeed();
		const { hash, body } = seeded.Warframes;
		const response = await get(`/v1/wfcd/Warframes?h=${hash}`, { origin: ORIGIN });
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
		expect(response.headers.get('cache-control')).toBe(IMMUTABLE);
		expect(response.headers.get('etag')).toBe(`"${hash}"`);
		expect(response.headers.get('access-control-allow-origin')).toBe(ORIGIN);
		expect(await response.text()).toBe(body);
		expect(JSON.parse(body)).toMatchObject({ ok: true, category: 'Warframes', hash, count: 2 });
	});

	it('answers a matching If-None-Match with 304 before any KV read', async () => {
		await seedFeed();
		const { hash } = seeded.Warframes;
		await env.ITEM_META.delete(docKey('Warframes', hash));
		const counting = countingEnv();
		const matchSpy = vi.spyOn(caches.default, 'match');

		const response = await get(`/v1/wfcd/Warframes?h=${hash}`, { 'if-none-match': `"other", "${hash}"` }, counting.env);
		expect(response.status).toBe(304);
		expect(response.headers.get('etag')).toBe(`"${hash}"`);
		expect(response.headers.get('cache-control')).toBe(IMMUTABLE);
		expect(await response.text()).toBe('');
		expect(counting.reads()).toEqual([]);
		expect(matchSpy).not.toHaveBeenCalled();
	});

	it('serves a second request from the edge cache without reading the doc', async () => {
		await seedFeed();
		const { hash, body } = seeded.Warframes;
		const first = await get(`/v1/wfcd/Warframes?h=${hash}`);
		expect(first.status).toBe(200);
		expect(await caches.default.match(edgeKey('Warframes', hash))).toBeDefined();

		await env.ITEM_META.delete(docKey('Warframes', hash));
		const counting = countingEnv();
		const second = await get(`/v1/wfcd/Warframes?h=${hash}`, {}, counting.env);
		expect(second.status).toBe(200);
		expect(second.headers.get('etag')).toBe(`"${hash}"`);
		expect(second.headers.get('cache-control')).toBe(IMMUTABLE);
		expect(await second.text()).toBe(body);
		expect(counting.reads()).toEqual([]);
	});

	it('answers 404 wfcd_not_found for a well-formed hash that is not stored, uncached', async () => {
		await seedFeed();
		const response = await get(`/v1/wfcd/Warframes?h=${'a'.repeat(64)}`);
		expect(response.status).toBe(404);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(await response.json()).toEqual({ ok: false, error: 'wfcd_not_found' });
	});

	it('answers 400 wfcd_bad_hash for a malformed hash', async () => {
		await seedFeed();
		for (const h of ['', 'abc', 'A'.repeat(64), 'g'.repeat(64), 'a'.repeat(65)]) {
			const response = await get(`/v1/wfcd/Warframes?h=${h}`);
			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({ ok: false, error: 'wfcd_bad_hash' });
		}
	});

	it('answers 404 wfcd_unknown_category for a category outside the feed', async () => {
		await seedFeed();
		for (const path of ['/v1/wfcd/Nope', '/v1/wfcd/warframes', '/v1/wfcd/', '/v1/wfcd/%E0%A4%A', '/v1/wfcd/Warframes/extra']) {
			const response = await get(`${path}?h=${seeded.Warframes.hash}`);
			expect(response.status).toBe(404);
			expect(response.headers.get('cache-control')).toBe('no-store');
			expect(await response.json()).toEqual({ ok: false, error: 'wfcd_unknown_category' });
		}
	});

	it('serves hyphenated categories, also percent-encoded', async () => {
		await seedFeed();
		const { hash, body } = seeded['Arch-Gun'];
		for (const name of ['Arch-Gun', 'Arch%2DGun']) {
			const response = await get(`/v1/wfcd/${name}?h=${hash}`);
			expect(response.status).toBe(200);
			expect(await response.text()).toBe(body);
		}
	});
});

describe('GET /v1/wfcd/<Category> without a hash', () => {
	it('resolves the hash through the manifest and serves it with the short cache', async () => {
		await seedFeed();
		const { hash, body } = seeded.Warframes;
		const response = await get('/v1/wfcd/Warframes');
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe(SHORT);
		expect(response.headers.get('etag')).toBe(`"${hash}"`);
		expect(await response.text()).toBe(body);

		const cached = await get('/v1/wfcd/Warframes');
		expect(cached.status).toBe(200);
		expect(cached.headers.get('cache-control')).toBe(SHORT);
		expect(await cached.text()).toBe(body);
	});

	it('answers 304 from the manifest alone, without reading the doc', async () => {
		await seedFeed();
		const { hash } = seeded.Warframes;
		await env.ITEM_META.delete(docKey('Warframes', hash));
		const counting = countingEnv();
		const matchSpy = vi.spyOn(caches.default, 'match');

		const response = await get('/v1/wfcd/Warframes', { 'if-none-match': `"${hash}"` }, counting.env);
		expect(response.status).toBe(304);
		expect(response.headers.get('cache-control')).toBe(SHORT);
		expect(response.headers.get('etag')).toBe(`"${hash}"`);
		expect(counting.reads()).toEqual([WFCD_FEED_MANIFEST_KEY]);
		expect(matchSpy).not.toHaveBeenCalled();
	});

	it('answers 404 wfcd_not_ready when the manifest lacks the category or does not exist', async () => {
		const missing = await get('/v1/wfcd/Warframes');
		expect(missing.status).toBe(404);
		expect(await missing.json()).toEqual({ ok: false, error: 'wfcd_not_ready' });

		await seedFeed();
		const absent = await get('/v1/wfcd/Mods');
		expect(absent.status).toBe(404);
		expect(await absent.json()).toEqual({ ok: false, error: 'wfcd_not_ready' });
	});
});

describe('GET /v1/wfcd-relics beside the feed', () => {
	it('answers the same body, status and headers whether or not the feed manifest exists', async () => {
		await seedRelics();
		const snapshot = async () => {
			const response = await get('/v1/wfcd-relics');
			return {
				status: response.status,
				etag: response.headers.get('etag'),
				cacheControl: response.headers.get('cache-control'),
				contentType: response.headers.get('content-type'),
				body: await response.text(),
			};
		};

		await caches.default.delete(new Request('http://example.com/v1/wfcd-relics?v=1'));
		const without = await snapshot();
		expect(without.status).toBe(200);
		await caches.default.delete(new Request('http://example.com/v1/wfcd-relics?v=1'));
		await seedFeed();
		const withFeed = await snapshot();
		await caches.default.delete(new Request('http://example.com/v1/wfcd-relics?v=1'));

		expect(withFeed).toEqual(without);
		expect(without.etag).toBe('"wfcd-1.0.1-1"');
		expect(without.cacheControl).toBe('public, max-age=3600');
	});
});
