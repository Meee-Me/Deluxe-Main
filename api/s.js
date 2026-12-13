import { serverFromEnv } from '../host/server/vercel.js';

// Deluxe Main's own server (sign-in, accounts, connect), run here so deluxemain.com needs no hop to Drive.
// host/ is a copy of deluxe-drive's server/ and worker/; a change to those must be copied here too.
export default {
  async fetch(request) {
    return (await serverFromEnv())(request);
  },
};
