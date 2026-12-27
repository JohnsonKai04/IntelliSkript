//cmd and sh set environment variables differently, so do it here
process.env.UPDATE_SNAPSHOTS = '1';
await import('./snapshots.test.mjs');
