import { WFCD_FEED_DOC_PREFIX, WFCD_FEED_INFLIGHT_KEY, WFCD_FEED_MANIFEST_KEY, WFCD_FEED_STATE_KEY } from '../constants';
import { getWorkerConfig } from '../config';
import { logEvent } from './logging';
import type { Env } from '../types';
import { byteLength, getJsonFromKv, isRecord, parseJsonRecord } from '../utils';
import { toFiniteNumber } from '../../../../config/shared/numeric';
import { isWfcdVersion } from '../../../../config/shared/wfcdRelicRules';
import {
	isWfcdFeedCategory,
	trimWfcdCategory,
	WFCD_FEED_CATEGORIES,
	WFCD_FEED_CATEGORY_MAX_BYTES,
	WFCD_FEED_MAJOR,
	type WfcdFeedCategory,
	type WfcdFeedCategoryEntry,
	type WfcdFeedManifest,
} from '../../../../config/shared/wfcdCategories';
import {
	CHECK_INTERVAL_MS,
	DATA_TIMEOUT_MS,
	fetchNewestRelease,
	fetchText,
	MAX_DATA_BYTES,
	parseJson,
	sha256Hex,
	STATE_TTL_SEC,
} from './wfcdRelics';

// The invocation shares one 1000 ms CPU budget across every cron stage, so a tick does one of:
// record a build, build categories up to this much raw JSON, check the release and publish, or nothing.
const TICK_RAW_BUDGET_BYTES = 6 * 1024 * 1024;
const RETIRE_AFTER_MS = 48 * 60 * 60 * 1000;
const PURGES_PER_TICK = 20;
const MAX_SWEEP_PAGES = 10;
const ROUTE = 'wfcd-feed:refresh';

type Category = WfcdFeedCategory;
type Entry = WfcdFeedCategoryEntry;
type Entries = Partial<Record<Category, Entry>>;
type Failure = 'wfcd_unavailable' | 'wfcd_invalid';
type Result = 'built' | 'building' | 'unchanged' | 'skipped' | 'failed';

interface Build {
	version: string;
	publishedAt: string;
	startedAt: number;
	pending: Category[];
	done: Entries;
	failed: Category[];
	/** Upstream rows refused while trimming the categories in `done`. */
	dropped: number;
}

interface State {
	checkedAt: number;
	build?: Build;
	/**
	 * Superseded doc keys, deleted once clients have had RETIRE_AFTER_MS to move to the new hash. A
	 * provisional record is saved before the manifest that supersedes the doc is written, so its
	 * `at` is not a deadline: the clock starts when the publish commits it.
	 */
	retired: Array<{ key: string; at: number; provisional?: true }>;
}

const docKey = (category: Category, hash: string) => `${WFCD_FEED_DOC_PREFIX}${category}:${hash}`;

function parseEntries(value: unknown): Entries {
	const entries: Entries = {};
	if (!isRecord(value)) return entries;
	for (const category of WFCD_FEED_CATEGORIES) {
		const entry = value[category];
		if (!isRecord(entry)) continue;
		const { hash, count, bytes, version } = entry;
		if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash) || !isWfcdVersion(version)) continue;
		if (typeof count === 'number' && typeof bytes === 'number') entries[category] = { hash, count, bytes, version };
	}
	return entries;
}

function parseState(raw: Record<string, unknown> | null): State {
	const state: State = { checkedAt: toFiniteNumber(raw?.checkedAt) ?? 0, retired: [] };
	const retired: unknown[] = Array.isArray(raw?.retired) ? raw.retired : [];
	for (const item of retired) {
		if (isRecord(item) && typeof item.key === 'string' && typeof item.at === 'number') {
			state.retired.push(item.provisional === true ? { key: item.key, at: item.at, provisional: true } : { key: item.key, at: item.at });
		}
	}
	const build = raw?.build;
	if (isRecord(build) && isWfcdVersion(build.version) && typeof build.publishedAt === 'string' && typeof build.startedAt === 'number') {
		const categories = (value: unknown) => (Array.isArray(value) ? (value as unknown[]).filter(isWfcdFeedCategory) : []);
		state.build = {
			version: build.version,
			publishedAt: build.publishedAt,
			startedAt: build.startedAt,
			pending: categories(build.pending),
			done: parseEntries(build.done),
			failed: categories(build.failed),
			dropped: toFiniteNumber(build.dropped) ?? 0,
		};
	}
	return state;
}

/** The stored manifest with `"ok":true` spliced in as the served body, or null when missing or corrupt. */
export async function readWfcdFeedManifest(env: Env): Promise<{ etag: string; body: string; manifest: WfcdFeedManifest } | null> {
	const { value, metadata } = await env.ITEM_META.getWithMetadata<{ etag?: string }>(WFCD_FEED_MANIFEST_KEY, 'text');
	const parsed = parseJsonRecord(value);
	if (!value || !parsed || !metadata?.etag) return null;
	const { version, publishedAt, generatedAt } = parsed;
	if (!isWfcdVersion(version) || typeof publishedAt !== 'string' || typeof generatedAt !== 'string') return null;
	const manifest = { version, publishedAt, generatedAt, categories: parseEntries(parsed.categories) };
	return { etag: metadata.etag, body: `{"ok":true,${value.slice(1)}`, manifest };
}

/** One category doc as the exact response body, or null when it is not stored. */
export function readWfcdFeedDoc(env: Env, category: Category, hash: string): Promise<string | null> {
	return env.ITEM_META.get(docKey(category, hash), 'text');
}

// Own scope per category: the raw text and parsed table are garbage once the rows are stringified.
async function fetchRows(
	category: Category,
	version: string,
): Promise<{ raw: number; json?: string; count?: number; dropped?: number; error?: Failure }> {
	const text = await fetchText(
		`https://cdn.jsdelivr.net/npm/@wfcd/items@${version}/data/json/${category}.json`,
		DATA_TIMEOUT_MS,
		MAX_DATA_BYTES,
	);
	if (text == null) return { raw: 0, error: 'wfcd_unavailable' };
	const trimmed = trimWfcdCategory(category, parseJson(text));
	return trimmed
		? { raw: text.length, json: JSON.stringify(trimmed.rows), count: trimmed.rows.length, dropped: trimmed.dropped }
		: { raw: text.length, error: 'wfcd_invalid' };
}

/**
 * Stores the category doc unless the current manifest already has its hash; only the small entry
 * escapes. The raw bytes read are added to `meter.raw` as soon as they are known, so work that
 * fails later still counts against the tick.
 */
async function buildCategory(
	env: Env,
	category: Category,
	version: string,
	meter: { raw: number },
	current?: Entry,
): Promise<{ entry?: Entry; dropped?: number; error?: Failure }> {
	const { raw, json, count, dropped, error } = await fetchRows(category, version);
	meter.raw += raw;
	if (json === undefined || count === undefined) return { error };
	const hash = await sha256Hex(json);
	const body = `{"ok":true,"category":${JSON.stringify(category)},"hash":"${hash}","count":${count},"rows":${json}}`;
	const bytes = byteLength(body);
	if (bytes > WFCD_FEED_CATEGORY_MAX_BYTES) return { error: 'wfcd_invalid' };
	if (current?.hash !== hash) await env.ITEM_META.put(docKey(category, hash), body);
	return { entry: { hash, count, bytes, version }, dropped };
}

function fail(build: Build, category: Category, error: string, source: string): void {
	build.failed.push(category);
	logEvent({
		type: error === 'wfcd_crashed' ? 'error' : 'cron',
		route: ROUTE,
		status: error === 'wfcd_crashed' ? 500 : 204,
		error,
		source,
	});
}

// A category that kills the invocation leaves no state behind, so the marker written before the
// work tells the next tick: first retry that category alone, then give up on it. Giving up ends the
// tick without starting another category, so the shortened list is saved before a new marker exists.
async function guardCrash(env: Env, build: Build): Promise<'single' | 'gave_up' | 'normal'> {
	const marker = await getJsonFromKv(env.ITEM_META, WFCD_FEED_INFLIGHT_KEY);
	const first = build.pending[0];
	let single = false;
	if (first && marker?.version === build.version && marker.since === build.startedAt && marker.category === first) {
		if (marker.single === true) {
			build.pending.shift();
			fail(build, first, 'wfcd_crashed', first);
			return 'gave_up';
		}
		single = true;
	}
	if (first) {
		const inflight = { version: build.version, since: build.startedAt, category: first, single };
		await env.ITEM_META.put(WFCD_FEED_INFLIGHT_KEY, JSON.stringify(inflight), { expirationTtl: STATE_TTL_SEC });
	}
	return single ? 'single' : 'normal';
}

/** The entries a publish would serve: this build's categories, else the manifest's last good ones. */
function composeEntries(build: Build, manifest: WfcdFeedManifest | null): Entries {
	const entries: Entries = {};
	for (const category of WFCD_FEED_CATEGORIES) {
		const entry = build.done[category] ?? manifest?.categories[category];
		if (entry) entries[category] = entry;
	}
	return entries;
}

// Run before the manifest is replaced, and saved with the state of an earlier tick, so a failed later
// write cannot lose the hashes to delete. Purging skips any doc the manifest still names. The records
// are provisional until the publish: the last build tick can come long before it, and the 48 hours
// must not start before the manifest that replaces the doc is written.
function retireSuperseded(state: State, entries: Entries, manifest: WfcdFeedManifest | null, now: number, provisional: boolean): void {
	const live = new Set(WFCD_FEED_CATEGORIES.flatMap((category) => (entries[category] ? [docKey(category, entries[category].hash)] : [])));
	for (const category of WFCD_FEED_CATEGORIES) {
		const old = manifest?.categories[category];
		const key = old && docKey(category, old.hash);
		if (!key || live.has(key)) continue;
		const record = provisional ? { key, at: now, provisional: true as const } : { key, at: now };
		const index = state.retired.findIndex((item) => item.key === key);
		if (index >= 0) state.retired[index] = record;
		else state.retired.push(record);
	}
	state.retired = state.retired.filter((item) => !live.has(item.key));
}

/** Starts the 48 hours of every provisional record: the manifest that replaces its doc is written now or already was. */
function commitRetired(state: State, now: number): void {
	state.retired = state.retired.map((item) => (item.provisional ? { key: item.key, at: now } : item));
}

// A doc is stored before any state records it, so an invocation that dies between the two leaves a doc that
// nothing names, and a retry that fails or hashes differently never refers to it again. With no build in
// progress every doc is the manifest's or already retired, so any other key under the prefix is such a leftover
// that no client was ever pointed at. It is retired like a superseded doc. A missing manifest skips the sweep,
// because it may be unreadable rather than absent.
async function retireOrphans(env: Env, state: State, manifest: WfcdFeedManifest | null, now: number): Promise<void> {
	if (!manifest) return;
	const named = new Set(state.retired.map((item) => item.key));
	for (const category of WFCD_FEED_CATEGORIES) {
		const entry = manifest.categories[category];
		if (entry) named.add(docKey(category, entry.hash));
	}
	try {
		let cursor: string | undefined;
		for (let page = 0; page < MAX_SWEEP_PAGES; page += 1) {
			const listed = await env.ITEM_META.list({ prefix: WFCD_FEED_DOC_PREFIX, cursor });
			for (const { name } of listed.keys) {
				if (named.has(name)) continue;
				named.add(name);
				state.retired.push({ key: name, at: now });
			}
			if (listed.list_complete) return;
			cursor = listed.cursor;
		}
	} catch (err) {
		logEvent({ type: 'error', route: ROUTE, status: 500, error: err instanceof Error ? err.message : 'unknown_error', source: 'sweep' });
	}
}

async function runBuild(env: Env, state: State, build: Build, manifest: WfcdFeedManifest | null, now: number): Promise<Result> {
	const guard = await guardCrash(env, build);
	const meter = { raw: 0 };
	let ended = guard === 'gave_up';
	while (!ended && build.pending.length && meter.raw < TICK_RAW_BUDGET_BYTES) {
		const category = build.pending.shift() as Category;
		try {
			const built = await buildCategory(env, category, build.version, meter, manifest?.categories[category]);
			if (built.entry) {
				build.done[category] = built.entry;
				build.dropped += built.dropped ?? 0;
			} else {
				fail(build, category, built.error ?? 'wfcd_invalid', `jsdelivr:${category}`);
				// A body that failed to read may have cost a lot of CPU before it failed, and the meter cannot see it.
				if (built.error === 'wfcd_unavailable') ended = true;
			}
		} catch (err) {
			// A rejected write usually means KV is refusing writes, so the rest waits for another tick.
			ended = true;
			build.failed.push(category);
			logEvent({ type: 'error', route: ROUTE, status: 500, error: err instanceof Error ? err.message : 'unknown_error', source: category });
		}
		if (guard === 'single') break;
	}
	// The publish waits for its own tick, which checks the release again; the superseded docs are recorded now.
	if (!build.pending.length && Object.keys(build.done).length)
		retireSuperseded(state, composeEntries(build, manifest), manifest, now, true);
	return 'building';
}

// Docs are stored before the manifest names them. A failed category keeps its last good entry, and
// the manifest version still advances so the app sees the categories that did change.
async function publish(env: Env, state: State, build: Build, manifest: WfcdFeedManifest | null, now: number): Promise<Result> {
	delete state.build;
	const doneCount = Object.keys(build.done).length;
	if (!doneCount) return 'failed';
	const categories = composeEntries(build, manifest);
	const value = JSON.stringify({
		version: build.version,
		publishedAt: build.publishedAt,
		generatedAt: new Date(now).toISOString(),
		categories,
	});
	const etag = `"m-${await sha256Hex(value)}"`;
	retireSuperseded(state, categories, manifest, now, false);
	commitRetired(state, now);
	await env.ITEM_META.put(WFCD_FEED_MANIFEST_KEY, value, { metadata: { etag } });
	logEvent({ type: 'cron', route: ROUTE, status: 200, count: doneCount, dropped: build.dropped, failed: build.failed.length });
	return 'built';
}

function startBuild(
	state: State,
	release: { version: string; publishedAt: string },
	manifest: WfcdFeedManifest | null,
	now: number,
): Result {
	// Same release: only categories an earlier build missed or failed. Another release: all of them.
	const pending = WFCD_FEED_CATEGORIES.filter(
		(category) => !manifest || release.version !== manifest.version || manifest.categories[category]?.version !== manifest.version,
	);
	if (!pending.length) return 'unchanged';
	state.build = { ...release, startedAt: now, pending, done: {}, failed: [], dropped: 0 };
	return 'building';
}

async function checkRelease(env: Env, state: State, manifest: WfcdFeedManifest | null, now: number): Promise<Result> {
	state.checkedAt = now;
	const minAgeMs = getWorkerConfig(env).wfcdReleaseAgeHours * 60 * 60 * 1000;
	const newest = await fetchNewestRelease(now, minAgeMs, WFCD_FEED_MAJOR);
	if (!newest) {
		logEvent({ type: 'cron', route: ROUTE, status: 204, error: 'wfcd_unavailable', source: 'registry' });
		return 'failed';
	}
	return newest.release ? startBuild(state, newest.release, manifest, now) : 'unchanged';
}

// A build spans several ticks, so npm may have withdrawn its release since it started. The registry is
// checked again on a tick of its own before anything is published. The finished build is published only
// when its release is still the one npm offers: a withdrawn release is dropped, and so is a build that
// a newer release has overtaken, because the packument cannot say which of those two it is without
// reading more of it. Either way the manifest stays and the build restarts from the offered release.
async function finishBuild(env: Env, state: State, build: Build, manifest: WfcdFeedManifest | null, now: number): Promise<Result> {
	if (!Object.keys(build.done).length) return publish(env, state, build, manifest, now);
	const minAgeMs = getWorkerConfig(env).wfcdReleaseAgeHours * 60 * 60 * 1000;
	const newest = await fetchNewestRelease(now, minAgeMs, WFCD_FEED_MAJOR);
	if (!newest) {
		logEvent({ type: 'cron', route: ROUTE, status: 204, error: 'wfcd_unavailable', source: 'registry' });
		return 'failed';
	}
	if (newest.release?.version === build.version) return publish(env, state, build, manifest, now);

	logEvent({ type: 'cron', route: ROUTE, status: 204, error: 'wfcd_release_changed', source: build.version });
	delete state.build;
	// The manifest stays, so its docs are not superseded after all; the abandoned build's other docs are.
	const held = new Set(
		WFCD_FEED_CATEGORIES.flatMap((category) =>
			manifest?.categories[category] ? [docKey(category, manifest.categories[category].hash)] : [],
		),
	);
	state.retired = state.retired.filter((item) => !held.has(item.key));
	commitRetired(state, now);
	for (const category of WFCD_FEED_CATEGORIES) {
		const entry = build.done[category];
		const key = entry && docKey(category, entry.hash);
		if (key && !held.has(key) && !state.retired.some((item) => item.key === key)) state.retired.push({ key, at: now });
	}
	return newest.release ? startBuild(state, newest.release, manifest, now) : 'unchanged';
}

/**
 * Refreshes the per-category feed in small steps across ticks. `yieldTick` is set when the relic
 * refresh already did npm or jsDelivr work this tick, which leaves the tick untouched.
 */
export async function refreshWfcdFeed(env: Env, options: { now?: number; force?: boolean; yieldTick?: boolean } = {}): Promise<Result> {
	if (options.yieldTick) return 'skipped';
	const now = options.now ?? Date.now();
	const state = parseState(await getJsonFromKv(env.ITEM_META, WFCD_FEED_STATE_KEY));
	const manifest = (await readWfcdFeedManifest(env))?.manifest ?? null;

	// A doc the manifest or the build in progress names can come back after being retired, so it is never purged.
	const referenced = new Set<string>();
	for (const entries of [manifest?.categories, state.build?.done]) {
		for (const category of WFCD_FEED_CATEGORIES) {
			const entry = entries?.[category];
			if (entry) referenced.add(docKey(category, entry.hash));
		}
	}
	// A provisional record has no deadline while a build is in progress, since the publish may be ahead. Without
	// one, the manifest that replaced the doc is the stored one or older, so its time is the earliest the doc retired.
	const manifestAt = manifest ? Date.parse(manifest.generatedAt) : Number.NaN;
	const retiredAt = (item: State['retired'][number]) => (item.provisional ? (state.build ? Number.NaN : manifestAt) : item.at);
	const expired = state.retired
		.filter((item) => retiredAt(item) < now - RETIRE_AFTER_MS && !referenced.has(item.key))
		.slice(0, PURGES_PER_TICK);
	const deleted = new Set<string>();
	// Best effort, like the archive cleanup: a delete that fails stays recorded for a later tick and does not stop the feed work.
	await Promise.all(
		expired.map(async (item) => {
			try {
				await env.ITEM_META.delete(item.key);
				deleted.add(item.key);
			} catch (err) {
				logEvent({
					type: 'error',
					route: ROUTE,
					status: 500,
					error: err instanceof Error ? err.message : 'unknown_error',
					source: item.key,
				});
			}
		}),
	);
	// Failed records go behind the rest so a persistent failure cannot take every purge slot of every tick.
	const remaining = state.retired.filter((item) => !deleted.has(item.key));
	state.retired = [...remaining.filter((item) => !expired.includes(item)), ...remaining.filter((item) => expired.includes(item))];

	let result: Result = 'skipped';
	let dirty = expired.length > 0;
	if (state.build) {
		result = state.build.pending.length
			? await runBuild(env, state, state.build, manifest, now)
			: await finishBuild(env, state, state.build, manifest, now);
		dirty = true;
	} else if (options.force || state.checkedAt > now || now - state.checkedAt >= CHECK_INTERVAL_MS) {
		await retireOrphans(env, state, manifest, now);
		result = await checkRelease(env, state, manifest, now);
		dirty = true;
	}
	// Written once, as the tick ends, because KV answers 429 to a second write of one key within a second.
	if (dirty) await env.ITEM_META.put(WFCD_FEED_STATE_KEY, JSON.stringify(state), { expirationTtl: STATE_TTL_SEC });
	return result;
}
