import { NextRequest } from 'next/server';
import { jsonError, withSession } from '@/lib/api';
import { decodeCoverPayload } from '@/lib/cover-payload';
import { trySetBroadcastThumbnail } from '@/lib/youtube';
import type { ThumbnailOutcome } from '@/lib/types';

type Context = { params: Promise<{ id: string }> };

/**
 * Sets or re-sets the cover for one broadcast (the "หน้าปก" button).
 * Always resolves to a ThumbnailOutcome for Google-side failures so the modal can
 * show the retry copy instead of killing the session; only a malformed body or a
 * session problem becomes a real error.
 */
export async function POST(req: NextRequest, { params }: Context) {
  const { id } = await params;
  const payload = (await req.json().catch(() => null)) as { cover?: unknown } | null;
  const decoded = decodeCoverPayload(payload?.cover);
  if (!decoded.ok) return jsonError(decoded.error);

  return withSession(req, (session): Promise<ThumbnailOutcome> =>
    trySetBroadcastThumbnail(session.access, { videoId: id, image: decoded.image }),
  );
}
