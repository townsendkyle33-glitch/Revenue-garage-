// Runs both mocks for local development: node tests/mocks/run.mjs. Use with `node scripts/local-env.mjs --mocks`.
import { startOneSignalMock } from "./onesignal.mjs";
import { startPlaidMock } from "./plaid.mjs";
console.log("MOCK Plaid on", (await startPlaidMock(8555)).url, "\nMOCK OneSignal on", (await startOneSignalMock(8556)).url);
