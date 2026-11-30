# 🗃 Graphify — yt-stream

> แผนที่โครงสร้างโค้ด (source of truth ของ architecture) — อัปเดตล่าสุด: 2026-11-30 (v3: ภาพหน้าปก 2 ทีมผ่าน thumbnails.set)

## ภาพใหญ่

```
Browser (PWA, mobile-first)
   │ fetch /api/* (httpOnly cookie = session AES-GCM)
   ▼
Next.js 16 App Router (Vercel)
   ├─ Server Components: /, /dashboard (session guard → redirect)
   ├─ Route Handlers /api ─── src/lib/api.ts (withSession guard)
   │       │                     │ ensureFreshSession → refresh token
   │       │                     ▼
   │       │              src/lib/oauth.ts ──► oauth2.googleapis.com
   │       ▼
   │              src/lib/youtube.ts ───────► www.googleapis.com/youtube/v3
   └─ Client Components: dashboard-app / create-panel / manage-panel / ui
```

## Call Graph (สำคัญ)

| Entry | Chain |
|---|---|
| ปุ่ม Gmail | `/api/auth/login` → Google → `/api/auth/callback` → exchangeCode → getChannel(validate) → set cookie → `/dashboard` |
| สร้างคีย์ | CreatePanel → `POST /api/streams` → `createStreamKey`: liveStreams.insert → liveBroadcasts.insert(enableAutoStart) → liveBroadcasts.bind → (ถ้ามีโลโก้) `trySetBroadcastThumbnail` |
| ตั้ง/แก้หน้าปก | CoverModal → `POST /api/streams/[id]/thumbnail` → `decodeCoverPayload` → `setBroadcastThumbnail` → `POST https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=<broadcastId>&uploadType=media` (400 เท่านั้น → retry เป็น `uploadType=multipart`) |
| List จัดการ | ManagePanel → `GET /api/streams` → liveBroadcasts.list(mine) |
| แก้ชื่อ | `PATCH /api/streams/[id]` → fetch full broadcast → liveBroadcasts.update |
| หยุดไลฟ์ | `POST /api/streams/[id]/stop` → liveBroadcasts.transition(complete) |
| ลบคีย์ | `DELETE /api/streams/[id]` → liveBroadcasts.delete + liveStreams.delete(best-effort) |
| ดูคีย์ | `GET /api/streams/[id]/key` → findBroadcast → liveStreams.list(cdn) → ingestUrl |
| สถิติไลฟ์ | StatsModal (poll 30s) → `GET /api/streams/[id]/stats` → getBroadcastStats: liveBroadcasts.list(status) → videoId = broadcastId → videos.list(statistics,liveStreamingDetails). หมายเหตุ: 2026-11-08 YouTube ถอด `player` part ออกจาก liveBroadcasts และหยุดส่ง `status.broadcastStatus` (เหลือ `lifeCycleStatus`) — normalizeBroadcastStatus() แปลง created→upcoming, complete→completed |
| กวาด stream ค้าง | OrphanCleanupModal → `GET /api/streams/orphans` → listOrphanStreams (listAll broadcasts+streams, ข้าม active) → `DELETE /api/streams/orphans` → deleteStreams ทีละตัว |

## File Map

```
src/lib/env.ts        ENV + OAUTH_SCOPES + REDIRECT_URI (APP_URL driven)
src/lib/session.ts    AES-256-GCM cookie codec, SESSION_COOKIE/STATE_COOKIE
src/lib/oauth.ts      buildAuthUrl / exchangeCode / refresh / ensureFreshSession / decodeIdToken
src/lib/youtube.ts    YT client + REASON_MESSAGES (error → ภาษาไทย) + YouTubeError + yt upload path (thumbnails.set)
src/lib/cover.ts      PURE layout 1280×720 + drawCover/fitText/fitContain/pickPlateColor (ไม่มี DOM ตอน import)
src/lib/cover-client.ts  เฉพาะ browser: readLogoFile → PNG dataURL ≤512px, composeCover → JPEG base64, pending-cover store
src/lib/cover-payload.ts server gate: base64 → Uint8Array, sniff JPEG/PNG magic, cap 2 MB / 1280×720
src/lib/api.ts        withSession() — guard 401/refresh/rotate cookie ทุก route
src/lib/types.ts      shared types (server+client)
src/lib/client-api.ts apiFetch<T> — unwrap ApiResult
src/components/cover-picker.tsx  เลือกโลโก้ 2 ทีม + ชื่อทีม + พรีวิว canvas (debounce 250ms)
src/app/manifest.ts   PWA manifest   | public/sw.js — network-first pages
scripts/gen-icons.mjs sharp: app-icon.svg → PNG (npm run icons)
```

## Constraint / Known Limitations

- ต้อง `APP_URL` ตรงกับ Authorized redirect URI ใน GCP พอดี (สร้าง URI = APP_URL + /api/auth/callback)
- แอปสถานะ Testing → ใช้ได้เฉพาะ test users ≤ 100 (ผ่าน); จะ publish ให้คนอื่น = ต้อง OAuth verification
- สร้างคีย์ 1 ครั้ง ≈ quota 102 units/วัน
- ช่องต้องมี live eligibility ก่อน — API จะ return `liveStreamingNotEnabled` (map เป็นไทยแล้ว)
- **verify live แล้ว (30/10/26):** liveStreams.insert ต้องใช้ `ingestionType:'rtmp'` ('YOUTUBE' โดน enum ปฏิเสธ) และ key ไม่ได้อยู่ที่ `cdn.ingestUrl` แต่อยู่ใน `cdn.ingestionInfo.{streamName=key, ingestionAddress=server}` — resolver: `findIngestUrl()`
- Rename ไม่ได้ตอนสถานะ live (broadcastUpdateLiveBroadcastNotAllowed)
- Stream key ถูก YouTube rotate หลังจบไลฟ์แต่ละครั้ง — UI เตือนอยู่แล้ว (ปุ่ม ดูคีย์ ดึงค่าสดๆ)
- **หน้าปก (2026-11-30):** `liveBroadcasts.setThumb` **ถูกถอดจาก API แล้ว** (discovery v3 ไม่มี method นี้) → ใช้ `thumbnails.set` โดย `videoId` = broadcastId, scope `youtube` เดิมครอบคลุม (ไม่ต้อง lock-in ใหม่), quota 50 units, รับ jpeg/png ≤50MB
- ก่อนสตรีมเริ่ม YouTube อาจยังไม่มีวิดีโอ → ได้ `videoNotFound` = ผล `pending` ไม่ใช่ความล้มเหลว; กดปุ่ม “หน้าปก” ซ้ำหลังขึ้น “กำลังสด” (draft+cover จำไว้ใน memory ผ่าน `rememberCover`)
- canvas **ห้ามวาดรูป remote** — tainted canvas แล้ว `toDataURL()` โยน; โลโก้มาจากไฟล์ที่ user เลือกเท่านั้น (object URL ใช้ชั่วคราวใน `readLogoFile` แล้ว revoke ทันที เพราะ Next 16 Activity จะ cleanup effect ตอน route ถูกซ่อน)
- composite ทำฝั่ง browser เสมอ: Vercel Hobby จำกัด body 4.5MB (base64 โต 4/3 → cap 2MB), และ `sharp` เป็น devDependency by design (`scripts/gen-icons.mjs` ระบุให้ commit PNG) — ห้ามย้ายเข้า dependencies
- quota ต่อการสร้างคีย์ยังบันทึกไว้ 102 (วัดจริง 30/10/26) แต่ตาราง quota ปัจจุบันของ Google ระบุ `liveBroadcasts.*`/`liveStreams.*` = 1 หน่วย/call — **ยังไม่ re-measure**; +50 เมื่อตั้งหน้าปก

## Pattern ที่โปรเจกต์นี้ใช้ (ต้องรักษาความสม่ำเสมอ)

- API ทุกตัวตอบ `ApiResult<T>` = {ok,data}|{ok,error(ภาษาไทย)} → client `apiFetch` throw error.message
- Error ฝั่ง Google ห้าม raw pass — ต้องผ่าน `explain()` ใน youtube.ts ก่อน
- Modal ที่ต้อง reset form → remount ด้วย `key={open?'x-open':'x-closed'}` (ห้าม sync setState ใน effect — react-hooks/set-state-in-effect)
- `export const instant = false` ใช้กับ **page/layout** ที่อ่าน cookie เท่านั้น (src/app/page.tsx, src/app/dashboard/page.tsx) — route handler **ไม่ต้องมี** (non-GET ไม่ถูก cache และ `instant` validate เฉพาะ Page/Default segment; ยืนยันด้วย `npm run build` แล้วทุก /api route ขึ้น ƒ dynamic). ห้ามเพิ่ม `runtime`/`dynamic`/`revalidate` เพราะ Cache Components ตัดออกแล้ว
