// Start: node run.mjs   (Node 18 or newer, nothing to install)
import { readFileSync, appendFileSync, mkdirSync, existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createApi } from './src/api.mjs';
import { createEngine } from './src/engine.mjs';
import { toMin } from './src/rules.mjs';

if (existsSync('.env')) for (const l of readFileSync('.env', 'utf8').split(/\r?\n/)) { const m = l.match(/^(\w+)\s*=\s*(.*)$/); if (m) process.env[m[1]] ??= m[2].trim(); }
const base = process.env.HOTEL_API_URL || 'https://ai-interview.azzurrohotels.com/api/hotel/v1', key = process.env.HOTEL_API_KEY;
if (!key) { console.error('Copy .env.example to .env and put your key in it first.'); process.exit(1); }
mkdirSync('logs', { recursive: true });
const file = `logs/${new Date().toISOString().replace(/[:.]/g, '-')}.log`;
const log = (x) => { console.log(x); appendFileSync(file, x + '\n'); };
const api = createApi({ base, key, onError: (e) => appendFileSync(file, `retry: ${e}\n`) });
const E = createEngine({ ...api, log });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Commands for the problem in the middle of the day.
const HELP = `Commands while it runs:
  close 204 305 by 15:00   stop using rooms and move their guests
  open 204                 use the room again
  move B1234 304           put a guest in a room now
  repair 304 | clean 304   send someone
  cleaners 1               only one cleaner is working
  state | help`;
createInterface({ input: process.stdin }).on('line', async (line) => {
  const [cmd, ...a] = line.trim().split(/\s+/), nums = a.filter((x) => /^[1-4]0[1-5]$/.test(x)).map(Number);
  try {
    if (cmd === 'close') { const i = a.indexOf('by'); E.closeRooms(nums, i >= 0 ? toMin(a.slice(i + 1).join(' ')) : null); }
    else if (cmd === 'open') nums.forEach((r) => E.S.blocked.delete(r));
    else if (cmd === 'move') await E.assign(a[0], +a[1], 'by hand');
    else if (cmd === 'repair' || cmd === 'clean') await E.act(cmd, { room: nums[0] });
    else if (cmd === 'cleaners') E.S.cleaners = +a[0];
    else if (cmd === 'state') console.table([...E.S.rooms.values()].map(({ room, type, occupied_by, clean, cleaner_inside }) => ({ room, type, occupied_by, clean, cleaner_inside, closed: E.S.blocked.has(room) })));
    else if (cmd) console.log(HELP);
  } catch (e) { console.log(e.message); }
});

console.log(HELP + '\nWaiting for the hotel day to start...');
let started = false;
while (!E.S.finished) {
  try { await E.tick(); started = true; }
  catch (e) { if (e.status === 409) { if (started) break; await wait(800); } else if (e.status === 401 || e.status === 403) { log(e.message); break; } else log(`problem: ${e.message}`); }
  await wait(250);
}
log('The hotel day is over.'); process.exit(0);
