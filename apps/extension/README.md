# ApplyPilot Chrome Companion Extension (MV3)

Lightweight unpacked browser extension that removes repetitive manual setup:

1. **1-Click Sync Active Tab Cookies** — copies cookies from the active logged-in portal tab directly into ApplyPilot (`POST /api/agent/:platform/import-session`) without manual DevTools cookie export.
2. **Send Post / Selection to ApplyPilot** — highlights a LinkedIn/web hiring post (or scans the visible page) and pushes it to ApplyPilot (`POST /api/outreach/items/import-text`) to automatically extract emails & phone numbers and draft outreach replies.

## Load Unpacked (Chrome / Edge / Brave)

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select `apps/extension/`
4. Open the ApplyPilot Companion popup, set:
   - **ApplyPilot API URL** (e.g. `http://localhost:4000` or your deployed URL)
   - **Bearer Token** (your ApplyPilot `accessToken` from browser DevTools -> Local Storage)
   - **Portal Platform** (auto-detected from the active tab URL when possible)
5. Navigate to any logged-in job portal or hiring post and click a button.

## Notes

- Only acts when you explicitly click a button in the popup.
- Credentials stay in local `chrome.storage.local` on your device.
- ApplyPilot's API CORS policy allows `chrome-extension://` origins directly.
