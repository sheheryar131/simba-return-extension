# Simba Return Manager — Extension Logic

This repo hosts the live logic for the Simba Return Manager Chrome extension.

## Files
- `content.main.js` — content script (runs on RCM daily activity page)
- `background.main.js` — background service worker logic

## How to update
1. Edit `content.main.js` or `background.main.js` directly on GitHub
2. Commit — changes go live within **5 minutes** via jsDelivr CDN
3. No need to reinstall the extension anywhere

## To force immediate CDN refresh
jsDelivr caches for 24h by default. To purge:
https://purge.jsdelivr.net/gh/YOUR_GITHUB_USERNAME/simba-return-extension@main/content.main.js
https://purge.jsdelivr.net/gh/YOUR_GITHUB_USERNAME/simba-return-extension@main/background.main.js
