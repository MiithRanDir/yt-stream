// YouTube Data API v3 client (server side only).
// Every function takes a fresh OAuth access token and throws YouTubeError
// with a Thai user-facing message for known failure reasons.

import type {
  BroadcastStats,
  BroadcastSummary,
  OrphanStream,
  PrivacyStatus,
  StreamKeyInfo,
  ThumbnailOutcome,
} from './types';
import type { CoverImage } from './cover-payload';

export type {
  BroadcastSummary,
  PrivacyStatus,
  StreamKeyInfo,
  OrphanStream,
  BroadcastStats,
  ThumbnailOutcome,
};

const YT_BASE = 'https://www.googleapis.com/youtube/v3';

export class YouTubeError extends Error {
  readonly status: number;
  readonly reason: string;

  constructor(status: number, reason: string, message: string) {
    super(message);
    this.name = 'YouTubeError';
    this.status = status;
    this.reason = reason;
  }
}

type YtFetchOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  query?: Record<string, string | number | undefined>;
  body?: unknown;
};

async function ytFetch<T>(
  accessToken: string,
  path: string,
  { method = 'GET', query = {}, body }: YtFetchOptions = {},
): Promise<T> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const url = `${YT_BASE}${path}?${params.toString()}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new YouTubeError(res.status, ...parseGoogleError(await safeJson(res)));
  }
  return (await res.json()) as T;
}

async function safeJson(res: Response): Promise<Record<string, unknown>> {
  return ((await res.json().catch(() => ({}))) as Record<string, unknown>) ?? {};
}

function parseGoogleError(payload: Record<string, unknown>): [string, string] {
  const err = (payload.error ?? {}) as Record<string, unknown>;
  const first = Array.isArray(err.errors)
    ? (err.errors[0] as Record<string, unknown>)
    : undefined;
  const reason = typeof first?.reason === 'string' ? first.reason : String(err.status ?? '');
  const rawMessage = typeof err.message === 'string' ? err.message : 'YouTube API error';
  return [reason, explain(reason, rawMessage)];
}

// ponytail: keep the reason→Thai mapping in one table so API routes stay thin
// and the UI never sees raw Google error strings.
const REASON_MESSAGES: Record<string, string> = {
  liveStreamingNotEnabled:
    'ช่องนี้ยังไม่ได้เปิดสิทธิ์ไลฟ์สด — ต้องยืนยันเบอร์โทรและเปิดใช้การไลฟ์ก่อน (youtube.com/enable/livestream)',
  insufficientLivePermissions:
    'สิทธิ์ OAuth ไม่ครอบคลุมการจัดการไลฟ์ — กรุณาออกจากระบบแล้วล็อกอินใหม่',
  authError: 'เซสชันหมดอายุหรือถูกเพิกถอน — กรุณาล็อกอินใหม่',
  forbidden: ' YouTube ปฏิเสธคำขอ (forbidden): ',
  quotaExceeded: 'ใช้ quota ของ YouTube API ประจำวันหมดแล้ว — ลองใหม่อีกทีพรุ่งนี้',
  liveBroadcastDeletionNotAllowed:
    'สถานะของไลฟ์นี้ถูกลบไม่ได้ตามกฎ YouTube (เช่นไลฟ์จบไปแล้วและมีการบันทึกไว้)',
  broadcastUpdateLiveBroadcastNotAllowed:
    'แก้ชื่อไม่ได้ระหว่างไลฟ์กำลังสด — หยุดไลฟ์ก่อนแล้วค่อยแก้',
  invalid: 'ข้อมูลส่งไม่ถูกต้องตามกฎ YouTube API: ',
  requiredParamMissing: 'YouTube API ต้องการฟิลด์บังคับเพิ่มเติม',
  keyInvalid: 'Google OAuth credential ไม่ถูกต้อง — เช็ก .env.local',
  videoNotFound:
    'ไลฟ์นี้ยังไม่มีวิดีโอบน YouTube (ยังไม่เริ่มสตรีม) — ตั้งหน้าปกได้หลังไลฟ์เริ่มแล้ว กดปุ่ม “หน้าปก” อีกครั้งตอนขึ้นสถานะกำลังสด',
  invalidImage: 'YouTube ปฏิเสธไฟล์ภาพหน้าปก — ลองใหม่อีกครั้ง หรือใช้โลโก้ที่เล็กลง',
  uploadRateLimitExceeded:
    'อัปโหลดหน้าปกถี่เกินไป — รอสักครู่แล้วกดปุ่ม “หน้าปก” ใหม่',
  mediaBodyRequired: 'YouTube ไม่ได้รับไฟล์ภาพในคำขอ — กดปุ่ม “หน้าปก” ลองใหม่อีกครั้ง',
};

function explain(reason: string, rawMessage: string): string {
  const mapped = REASON_MESSAGES[reason];
  if (mapped) {
    return mapped.endsWith(': ') ? `${mapped}${rawMessage}` : mapped;
  }
  return rawMessage;
}

function extractStreamKey(ingestUrl: string): string {
  const segments = ingestUrl.split('/');
  return segments[segments.length - 1] ?? '';
}

/** Verifies the channel can live-stream and returns its display info. */
export async function getChannel(accessToken: string) {
  const data = await ytFetch<{
    items?: Array<{
      id: string;
      snippet?: { title?: string; thumbnails?: Record<string, { url: string }> };
      contentDetails?: Record<string, unknown>;
    }>;
  }>(accessToken, '/channels', { query: { part: 'snippet,contentDetails', mine: 'true' } });
  const channel = data.items?.[0];
  if (!channel) {
    throw new YouTubeError(403, 'noChannel', 'ไม่พบ YouTube channel สำหรับบัญชีนี้');
  }
  return {
    channelId: channel.id,
    title: channel.snippet?.title ?? 'Unknown channel',
    thumbnail:
      channel.snippet?.thumbnails?.medium?.url ??
      channel.snippet?.thumbnails?.default?.url ??
      '',
  };
}

/**
 * Creates a reusable stream + scheduled broadcast bound to it and returns the
 * stream key. enableAutoStart means YouTube flips the broadcast to "live"
 * automatically as soon as RTMP input arrives — no extra button needed.
 */
type YtCdn = {
  ingestUrl?: string;
  ingestionInfo?: {
    ingestionUrl?: string;
    ingestionAddress?: string;
    backupIngestionAddress?: string;
    streamName?: string;
    streamId?: string;
    channelId?: string;
  };
};

/**
 * Ingest URL shapes seen from the live API:
 *  - cdn.ingestUrl (classic, key as last path segment)
 *  - cdn.ingestionInfo.ingestionUrl
 *  - cdn.ingestionInfo.{ingestionAddress, streamName} — current YouTube Studio
 *    style where streamName IS the key and the address has no key appended.
 */
function findIngestUrl(cdn?: YtCdn): string | null {
  if (cdn?.ingestUrl) return cdn.ingestUrl;
  const info = cdn?.ingestionInfo;
  if (!info) return null;
  if (info.ingestionUrl) return info.ingestionUrl;
  if (info.ingestionAddress && info.streamName) {
    return `${info.ingestionAddress}/${info.streamName}`;
  }
  return null;
}

export async function createStreamKey(
  accessToken: string,
  input: { title: string; privacy: PrivacyStatus },
): Promise<StreamKeyInfo> {
  const stream = await ytFetch<{ id: string; cdn?: YtCdn }>(
    accessToken,
    '/liveStreams',
    {
      method: 'POST',
      query: { part: 'snippet,cdn' },
      body: {
        snippet: { title: input.title },
        cdn: {
          ingestionType: 'rtmp', // enum in CdnSettings — "YOUTUBE" is rejected as invalid
          format: '1080p',
          resolution: '1080p',
          frameRate: '30fps',
        },
      },
    },
  );

  let ingestUrl = findIngestUrl(stream.cdn);
  if (!ingestUrl) {
    // Some insert responses omit cdn fields — re-read the created stream.
    const refetch = await ytFetch<{ items?: Array<{ cdn?: YtCdn }> }>(
      accessToken,
      '/liveStreams',
      { query: { part: 'cdn', id: stream.id } },
    );
    ingestUrl = findIngestUrl(refetch.items?.[0]?.cdn);
  }
  if (!ingestUrl) {
    throw new YouTubeError(
      502,
      'missingIngestUrl',
      `YouTube ไม่ส่ง stream URL กลับมา — cdn ที่ได้: ${JSON.stringify(stream.cdn ?? {}).slice(0, 200)}`,
    );
  }

  const broadcast = await ytFetch<{ id: string }>(accessToken, '/liveBroadcasts', {
    method: 'POST',
    query: { part: 'snippet,status,contentDetails' },
    body: {
      snippet: {
        title: input.title,
        description: 'สร้างผ่าน YT Stream Key',
        scheduledStartTime: new Date().toISOString(),
      },
      status: { privacyStatus: input.privacy },
      contentDetails: {
        enableAutoStart: true,
        enableAutoStop: false,
        enableDvr: true,
        monitorStream: { enableMonitorStream: false },
      },
    },
  });

  await ytFetch(accessToken, '/liveBroadcasts/bind', {
    method: 'POST',
    query: { id: broadcast.id, part: 'snippet', streamId: stream.id },
  });

  return {
    broadcastId: broadcast.id,
    streamId: stream.id,
    title: input.title,
    ingestUrl,
    streamKey: extractStreamKey(ingestUrl),
  };
}

export async function listBroadcasts(accessToken: string): Promise<BroadcastSummary[]> {
  const data = await ytFetch<{
    items?: Array<{
      id: string;
      snippet?: {
        title?: string;
        scheduledStartTime?: string;
        publishedAt?: string;
      };
      status?: { privacyStatus?: string; broadcastStatus?: string };
      contentDetails?: {
        boundStreamId?: string;
        stream?: { id?: string };
        monitorStream?: { streamId?: string };
      };
    }>;
  }>(accessToken, '/liveBroadcasts', {
    query: {
      part: 'snippet,status,contentDetails',
      mine: 'true',
      maxResults: 25,
    },
  });
  return (data.items ?? []).map((item) => ({
    broadcastId: item.id,
    streamId:
      item.contentDetails?.stream?.id ??
      item.contentDetails?.boundStreamId ??
      null,
    title: item.snippet?.title ?? '(ไม่มีชื่อ)',
    privacy: item.status?.privacyStatus ?? 'unknown',
    broadcastStatus: normalizeBroadcastStatus(item.status),
    scheduledStartTime: item.snippet?.scheduledStartTime ?? null,
    createdAt: item.snippet?.publishedAt ?? null,
  }));
}

/**
 * YouTube stopped returning status.broadcastStatus; lifeCycleStatus carries the
 * same states (created/live/complete/…). Map to the UI's vocabulary, keeping
 * broadcastStatus as a fallback for old data.
 */
function normalizeBroadcastStatus(
  status?: { lifeCycleStatus?: string; broadcastStatus?: string } | undefined,
): string {
  const raw = status?.lifeCycleStatus ?? status?.broadcastStatus ?? 'unknown';
  if (raw === 'created') return 'upcoming';
  if (raw === 'complete') return 'completed';
  if (raw === 'testStarting') return 'testing';
  return raw;
}

export async function getBroadcastStreamKey(
  accessToken: string,
  streamId: string,
): Promise<{ ingestUrl: string; streamKey: string }> {
  const data = await ytFetch<{
    items?: Array<{ cdn?: YtCdn }>;
  }>(accessToken, '/liveStreams', { query: { part: 'cdn', id: streamId } });
  const ingestUrl = findIngestUrl(data.items?.[0]?.cdn);
  if (!ingestUrl) {
    throw new YouTubeError(404, 'streamNotFound', 'ไม่พบสตรีมของไลฟ์นี้ (ถูกลบไปแล้ว?)');
  }
  return { ingestUrl, streamKey: extractStreamKey(ingestUrl) };
}

/** Rename fetches the full resource first because liveBroadcasts.update replaces parts. */
export async function renameBroadcast(
  accessToken: string,
  broadcastId: string,
  title: string,
): Promise<void> {
  const current = await ytFetch<{
    items?: Array<{
      id: string;
      snippet?: Record<string, unknown>;
      status?: Record<string, unknown>;
    }>;
  }>(accessToken, '/liveBroadcasts', {
    query: { part: 'snippet,status', id: broadcastId },
  });
  const broadcast = current.items?.[0];
  if (!broadcast?.snippet) {
    throw new YouTubeError(404, 'notFound', 'ไม่พบไลฟ์นี้บนแชนแนลของคุณ');
  }
  await ytFetch(accessToken, '/liveBroadcasts', {
    method: 'PUT',
    query: { part: 'snippet,status' },
    body: {
      id: broadcast.id,
      snippet: { ...broadcast.snippet, title },
      status: broadcast.status ?? {},
    },
  });
}

/** Ends the broadcast permanently (broadcastStatus → complete). */
export async function stopBroadcast(
  accessToken: string,
  broadcastId: string,
): Promise<void> {
  await ytFetch(accessToken, '/liveBroadcasts/transition', {
    method: 'POST',
    query: { id: broadcastId, part: 'snippet,status', broadcastStatus: 'complete' },
  });
}

/** Deletes the broadcast, then best-effort deletes its bound stream (the key). */
export async function deleteBroadcast(
  accessToken: string,
  target: { broadcastId: string; streamId: string | null },
): Promise<{ streamDeleted: boolean }> {
  await ytFetch(accessToken, '/liveBroadcasts', {
    method: 'DELETE',
    query: { id: target.broadcastId },
  });
  if (target.streamId) {
    try {
      await ytFetch(accessToken, '/liveStreams', {
        method: 'DELETE',
        query: { id: target.streamId },
      });
      return { streamDeleted: true };
    } catch {
      return { streamDeleted: false };
    }
  }
  return { streamDeleted: false };
}

/** Looks up one broadcast so the delete flow can know its bound stream id. */
export async function findBroadcast(
  accessToken: string,
  broadcastId: string,
): Promise<BroadcastSummary | null> {
  const items = await listBroadcasts(accessToken);
  return items.find((item) => item.broadcastId === broadcastId) ?? null;
}

/**
 * Streams that no broadcast references (leftovers from failed create attempts
 * or deleted broadcasts). Streams whose ingest is currently active are never
 * listed — something is live on them.
 */
type PagedItems<T> = { items?: T[]; nextPageToken?: string };

/** Fetches every page of a list endpoint (maxResults=50) into one array. */
async function listAll<T>(
  accessToken: string,
  path: string,
  query: Record<string, string | number | undefined>,
): Promise<T[]> {
  const all: T[] = [];
  let pageToken: string | undefined;
  do {
    const page = await ytFetch<PagedItems<T>>(accessToken, path, {
      query: { ...query, maxResults: 50, pageToken },
    });
    all.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return all;
}

export async function listOrphanStreams(accessToken: string): Promise<OrphanStream[]> {
  const broadcasts = await listAll<{
    contentDetails?: { boundStreamId?: string; stream?: { id?: string } };
  }>(accessToken, '/liveBroadcasts', { part: 'contentDetails', mine: 'true' });
  const boundStreamIds = new Set<string>();
  for (const broadcast of broadcasts) {
    const id = broadcast.contentDetails?.stream?.id ?? broadcast.contentDetails?.boundStreamId;
    if (id) boundStreamIds.add(id);
  }

  const streams = await listAll<{
    id: string;
    snippet?: { title?: string; publishedAt?: string };
    status?: { streamStatus?: string };
  }>(accessToken, '/liveStreams', { part: 'snippet,status', mine: 'true' });

  const orphans: OrphanStream[] = [];
  for (const stream of streams) {
    if (boundStreamIds.has(stream.id)) continue;
    if (stream.status?.streamStatus === 'active') continue;
    orphans.push({
      streamId: stream.id,
      title: stream.snippet?.title ?? '(ไม่มีชื่อ)',
      createdAt: stream.snippet?.publishedAt ?? null,
      streamStatus: stream.status?.streamStatus ?? 'unknown',
    });
  }
  return orphans;
}

/** Deletes the given streams, skipping (not failing on) individual errors. */
export async function deleteStreams(
  accessToken: string,
  ids: string[],
): Promise<{ deleted: number; failed: number }> {
  let deleted = 0;
  let failed = 0;
  for (const id of ids) {
    try {
      await ytFetch(accessToken, '/liveStreams', { method: 'DELETE', query: { id } });
      deleted += 1;
    } catch {
      failed += 1;
    }
  }
  return { deleted, failed };
}

/**
 * Viewer totals + start time for one broadcast. A broadcast's id IS its video
 * id (the old player-embedHtml trick died when YouTube dropped the `player`
 * part); before the stream actually starts there is no video yet (nulls
 * returned).
 */
export async function getBroadcastStats(
  accessToken: string,
  broadcastId: string,
): Promise<BroadcastStats> {
  const data = await ytFetch<{
    items?: Array<{ status?: { lifeCycleStatus?: string; broadcastStatus?: string } }>;
  }>(accessToken, '/liveBroadcasts', { query: { part: 'status', id: broadcastId } });
  const broadcast = data.items?.[0];
  if (!broadcast) {
    throw new YouTubeError(404, 'notFound', 'ไม่พบไลฟ์นี้บนแชนแนลของคุณ');
  }
  const status = normalizeBroadcastStatus(broadcast.status);
  const videoId = broadcastId; // a liveBroadcast's id is also its video id
  const videos = await ytFetch<{
    items?: Array<{
      statistics?: { viewCount?: string };
      liveStreamingDetails?: { startDateTime?: string };
    }>;
  }>(accessToken, '/videos', {
    query: { part: 'statistics,liveStreamingDetails', id: videoId },
  });
  const video = videos.items?.[0];
  return {
    videoId,
    viewers: video?.statistics?.viewCount ? Number(video.statistics.viewCount) : null,
    startedAt: video?.liveStreamingDetails?.startDateTime ?? null,
    broadcastStatus: status,
  };
}

// ── Cover thumbnail ──────────────────────────────────────────────────────────
// liveBroadcasts.setThumb no longer exists in the API (the v3 discovery document
// lists only insert/transition/insertCuepoint/update/delete/list/bind), so the
// cover goes through thumbnails.set. A liveBroadcast's id IS its video id, which
// is what makes this possible without an extra lookup (and its 50-unit quota).

const YT_UPLOAD_BASE = 'https://www.googleapis.com/upload/youtube/v3';
const UPLOAD_TIMEOUT_MS = 20_000;

/** Reasons that mean "the video is not there yet" — retrying after go-live works. */
const PENDING_THUMBNAIL_REASONS = new Set([
  'videoNotFound',
  'notFound',
  'liveBroadcastNotFound',
]);

type ThumbnailUpload = {
  url: string;
  headers: Record<string, string>;
  body: Uint8Array<ArrayBuffer>;
};

const textEncoder = new TextEncoder();

/**
 * Builds both accepted shapes for thumbnails.set. Attempt 1 is Google's simple
 * media upload (what the client libraries send when the request has no metadata
 * body, which is the case here); attempt 2 is multipart/related and is only used
 * if Google answers 400 on the first. The protocol choice is not verified against
 * a live token yet, which is why the fallback exists.
 *
 * Pure + exported so the outbound bytes are assertable without credentials.
 */
export function buildThumbnailUploads(
  accessToken: string,
  videoId: string,
  image: CoverImage,
  boundary = `ytstream${Math.random().toString(16).slice(2, 12)}`,
): [ThumbnailUpload, ThumbnailUpload] {
  const query = new URLSearchParams({ videoId });
  return [
    {
      url: `${YT_UPLOAD_BASE}/thumbnails/set?${query.toString()}&uploadType=media`,
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': image.mime },
      body: image.bytes,
    },
    {
      url: `${YT_UPLOAD_BASE}/thumbnails/set?${query.toString()}&uploadType=multipart`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: encodeMultipartRelated(boundary, image),
    },
  ];
}

function encodeMultipartRelated(
  boundary: string,
  image: CoverImage,
): Uint8Array<ArrayBuffer> {
  const head = textEncoder.encode(
    `--${boundary}\r\n` +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n{}\r\n' +
      `--${boundary}\r\n` +
      `Content-Type: ${image.mime}\r\n` +
      'Content-Transfer-Encoding: binary\r\n\r\n',
  );
  const tail = textEncoder.encode(`\r\n--${boundary}--\r\n`);
  const out = new Uint8Array(head.length + image.bytes.length + tail.length);
  out.set(head, 0);
  out.set(image.bytes, head.length);
  out.set(tail, head.length + image.bytes.length);
  return out;
}

type UploadResult = { ok: true } | { ok: false; status: number; error: YouTubeError };

async function attemptUpload(attempt: ThumbnailUpload): Promise<UploadResult> {
  const res = await fetch(attempt.url, {
    method: 'POST',
    headers: attempt.headers,
    // The Uint8Array itself — never .buffer, which can be a larger pooled slab.
    body: attempt.body,
    // Without this, a stalled Google could outlive the Vercel function and the
    // response (with the stream key inside it) would never reach the phone.
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    cache: 'no-store',
  });
  if (res.ok) return { ok: true };

  const [reason, message] = parseGoogleError(await safeJson(res));
  // A platform-level rejection (413, 502) comes back as HTML, which would
  // otherwise surface the literal string "YouTube API error".
  const friendly =
    message === 'YouTube API error' ? `YouTube ตอบกลับผิดพลาด (HTTP ${res.status})` : message;
  return { ok: false, status: res.status, error: new YouTubeError(res.status, reason, friendly) };
}

/** Sends the cover to YouTube; throws YouTubeError with a Thai message on failure. */
async function setBroadcastThumbnail(
  accessToken: string,
  target: { videoId: string; image: CoverImage },
): Promise<void> {
  const [primary, fallback] = buildThumbnailUploads(accessToken, target.videoId, target.image);
  const first = await attemptUpload(primary);
  if (first.ok) return;
  if (first.status !== 400) throw first.error;

  const second = await attemptUpload(fallback);
  if (second.ok) return;
  // The fallback is the attempt we actually believe; attempt 1's 400 is usually
  // just "this upload type is not accepted here" and would hide the real reason.
  throw second.error;
}

/**
 * Never throws: the cover is an extra step, so a failure must not cost the user
 * the stream key that was just created (and a 401 here must not reach
 * withSession's catch, which would clear the session cookie mid-flow).
 */
export async function trySetBroadcastThumbnail(
  accessToken: string,
  target: { videoId: string; image: CoverImage },
): Promise<ThumbnailOutcome> {
  try {
    await setBroadcastThumbnail(accessToken, target);
    return { set: true };
  } catch (error) {
    if (error instanceof YouTubeError) {
      if (PENDING_THUMBNAIL_REASONS.has(error.reason)) {
        return { set: false, pending: true, message: REASON_MESSAGES.videoNotFound };
      }
      return { set: false, pending: false, message: error.message };
    }
    console.error('[youtube] thumbnails.set unexpected failure', error);
    return {
      set: false,
      pending: false,
      message: 'ส่งภาพหน้าปกไม่สำเร็จ — ลองอีกครั้งจากปุ่ม “หน้าปก” ในหน้าจัดการ',
    };
  }
}
