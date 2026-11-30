import { NextRequest } from 'next/server';
import { jsonError, withSession } from '@/lib/api';
import { decodeCoverPayload } from '@/lib/cover-payload';
import {
  createStreamKey,
  listBroadcasts,
  trySetBroadcastThumbnail,
  type PrivacyStatus,
} from '@/lib/youtube';
import type { CreateStreamRequest, CreateStreamResponse } from '@/lib/types';

const PRIVACY_VALUES: PrivacyStatus[] = ['private', 'unlisted', 'public'];
const MAX_TITLE_LENGTH = 90; // YouTube hard-limits broadcast titles

/** Lists the channel's broadcasts for the manage screen. */
export async function GET(req: NextRequest) {
  return withSession(req, (session) => listBroadcasts(session.access));
}

/**
 * Creates a stream + auto-start broadcast and returns the stream key.
 * When a cover image is supplied it is pushed afterwards and its failure is
 * reported, never thrown — the key must survive a rejected thumbnail.
 */
export async function POST(req: NextRequest) {
  const payload = (await req.json().catch(() => null)) as CreateStreamRequest | null;

  const title = payload?.title?.trim() ?? '';
  if (title.length === 0 || title.length > MAX_TITLE_LENGTH) {
    return jsonError(`ชื่อไลฟ์ต้องยาว 1–${MAX_TITLE_LENGTH} ตัวอักษร`);
  }
  const privacy = payload?.privacy as PrivacyStatus | undefined;
  if (privacy !== undefined && !PRIVACY_VALUES.includes(privacy)) {
    return jsonError('โหมดการมองเห็นไม่ถูกต้อง');
  }

  // Decode before touching YouTube: a bad image must not leave an orphan broadcast.
  const cover = payload?.cover === undefined || payload?.cover === null
    ? { ok: true as const, image: null }
    : decodeCoverPayload(payload.cover);
  if (!cover.ok) return jsonError(cover.error);

  return withSession(req, async (session): Promise<CreateStreamResponse> => {
    const created = await createStreamKey(session.access, {
      title,
      privacy: privacy ?? 'private',
    });
    const thumbnail = cover.image
      ? await trySetBroadcastThumbnail(session.access, {
          videoId: created.broadcastId,
          image: cover.image,
        })
      : null;
    return { ...created, thumbnail };
  });
}
