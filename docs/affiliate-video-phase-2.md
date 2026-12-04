# Affiliate video management: Phase 2

The admin upload and campaign configuration described here are now connected to the affiliate portal through a separate `VIDEO_CAMPAIGN` flow. The older `VIDEO`/`CAMPAIGN` referral endpoints remain tied to `AffiliateCampaign` and package rewards; do not use them for these uploaded-video campaigns.

## Configuration and limits

Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `JWT_SECRET`, and `MONGO_URI` on the backend, using the existing Cloudinary account. The secret and JWT key must never be shipped to a browser. The browser receives the public cloud name, API key, short-lived signature and actor-bound upload ticket only. No new environment variables are required.

Uploads use the `video` resource type and generated IDs under `ayurvapro/affiliate-videos`. Signed parameters prohibit overwrite; Cloudinary enforces the signature. The admin screen uploads in 6 MiB chunks using `Content-Range` and `X-Unique-Upload-Id`. Tickets expire in one hour. Videos must be MP4, MOV or WebM, at most 500 MiB and at most 60 minutes. The backend retrieves asset details including `video_duration` via `media_metadata` through Cloudinary's authenticated Admin API and verifies them before registration; it does not trust browser metadata. Cloudinary credentials need permission for both upload and Admin API resource lookup.

File size and duration are enforced at registration, after the direct upload has reached Cloudinary; the browser checks file size before uploading, but a modified client can bypass that check. Configure provider-side account/preset limits as appropriate. Failed uploads, expired tickets, invalid assets, failed registration or an abandoned upload can leave unregistered Cloudinary assets. An authorized operator should review and remove such assets in Cloudinary; deactivation deliberately does not delete media. Cloudinary access and storage charges apply.

## Access and endpoints

All routes below require a logged-in `affiliate_manager` or `super_admin` (legacy `isAdmin` is treated as super admin) and a verified MFA session. Upload-signature and registration endpoints use the existing upload rate limiter. Errors use the existing JSON `{ "message": "..." }` format; duplicates return 409.

| Method and path | Request / result |
| --- | --- |
| `POST /api/admin/affiliate-videos/upload-signature` | No body. Returns `cloudName`, `apiKey`, `params`, `signature`, `uploadTicket`, limits and expiry. Send `params`, `api_key`, `signature`, and file chunks to Cloudinary's `/v1_1/{cloudName}/video/upload`. |
| `POST /api/admin/affiliate-videos` | `{ "title": "...", "changeReason": "...", "uploadTicket": "..." }`. Backend verifies Cloudinary and returns the registered video. Never send or trust a client-provided URL, format, size or duration. |
| `GET /api/admin/affiliate-videos` | Lists registered videos, including inactive videos. |
| `GET /api/admin/affiliate-videos/:id` | Returns a single video. |
| `PUT /api/admin/affiliate-videos/:id` | `{ "title": "...", "active": true, "changeReason": "..." }`; title and active are optional. |
| `DELETE /api/admin/affiliate-videos/:id` | `{ "changeReason": "..." }`; soft-deactivates, never deletes Cloudinary media or historical data. Active campaigns must first be deactivated. |
| `GET /api/admin/affiliate-video-campaigns` | Lists Phase 2 campaigns with video title and status. |
| `POST /api/admin/affiliate-video-campaigns` | Creates a campaign; see example below. |
| `PUT /api/admin/affiliate-video-campaigns/:id` | Updates any of the campaign fields below; `changeReason` is required on every update. |

```json
{
  "name": "Wellness introduction",
  "video": "<registered video MongoDB id>",
  "startsAt": "2027-01-01T00:00:00.000Z",
  "endsAt": "2027-02-01T00:00:00.000Z",
  "rewardAmount": "5.00",
  "minimumCompletionPercent": 90,
  "maximumEligibleViews": 1000,
  "budget": "5000.00",
  "status": "INACTIVE",
  "changeReason": "Approved campaign configuration"
}
```

`minimumCompletionPercent` defaults to 90 and must be an integer from 1 to 100. Amounts are positive INR decimals with at most two fractional digits, and the budget must cover at least one reward. Maximum views must be a positive integer. An active campaign cannot already be ended. Budget and eligible-view caps are enforced atomically when a qualifying reward is reserved. Campaign limits cannot be lowered below already reserved rewards/views.

## Data and integration

`AffiliateVideo` stores immutable, verified Cloudinary identifiers and metadata, an editable title, active flag, creator and timestamps. `AffiliateVideoCampaign` stores campaign terms and atomic committed view/budget counters. New affiliate links and events reference this model through `videoCampaign`; the legacy `campaign` reference remains unchanged. Mutations write to the existing `AffiliateAuditLog`.

## Affiliate and viewer workflow

1. In **Affiliate Videos**, upload a video, create a campaign and set it to `ACTIVE` with valid dates, reward, completion threshold, budget and view cap.
2. An active affiliate with an active reward window selects **Video campaign** in the affiliate portal and creates a shareable `/refer-and-earn?affiliate_ref=...` link.
3. The visitor checks the referral tracking consent box to start the uploaded video. If the browser blocks autoplay, the visitor can press Play.
4. Guest and unverified views can be tracked but cannot qualify for rewards. For a reward, the viewer must sign in to a phone-verified storefront account before starting the video. Server-issued sessions enforce ordered progress and minimum elapsed watch time against the configured video duration and completion threshold. The viewer can qualify only once per affiliate during the configured visitor-uniqueness window.
5. A qualified reward reserves one eligible view and its reward amount within the campaign caps, and is posted to the affiliate's pending wallet. In **Affiliate Operations → Video campaign rewards**, an affiliate manager approves or rejects it. Approval transfers the amount to available balance; rejection reverses the pending credit and releases the campaign reservation. Regular payout rules then apply.

The affiliate portal shows reward amounts in referral activity and refreshes the pending wallet while Overview, Activity, or Earnings is open. An unverified or guest completion is recorded without a reward; the activity reason identifies that phone verification is required. Existing guest completions are not retroactively rewarded.

Phone verification is used because the application currently supports phone OTP and has no verified-email field/OTP flow. Server timing and browser-reported playback progress provide eligibility checks, not cryptographic proof that a human watched the video; keep rewards pending review and investigate suspicious activity before approval.

The affiliate portal uses `GET /api/affiliate/video-campaigns` for available campaigns and `POST /api/affiliate/links` with `{ "kind": "VIDEO_CAMPAIGN", "videoCampaignId": "..." }` to create a share link. The storefront loads campaign details from `GET /api/affiliate/videos/:token`, records the consented visit through the existing `/referrals/:token/visit` endpoint, then uses `/videos/:token/start` and `/videos/progress`. Sessions started without a phone-verified storefront account remain ineligible even if the viewer signs in later; they must start a new session.

The affiliate portal lists only campaigns currently active within their date window with remaining limits, and only for affiliates whose reward window is active. Campaign/video state is rechecked when a viewer session starts and when a reward is qualified. Deactivation is soft and does not delete media or historical rewards.
