// Deluxe Main on Cloudflare Workers: serves public/ and passes /api/* to the Deluxe
// data server (the deluxe-drive Worker, at /main/api), which holds the real accounts,
// exactly as vercel.json's rewrite did. No database lives here.
const DEFAULT_DRIVE_URL = 'https://deluxe-drive.deluxelordd.workers.dev';

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const base = String(env.DRIVE_URL || DEFAULT_DRIVE_URL).replace(/\/+$/, '');
    return fetch(new Request(`${base}/main${url.pathname}${url.search}`, request));
  },
};
