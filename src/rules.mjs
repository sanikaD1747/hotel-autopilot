// Turns plain English (comments, messages, notices) into facts the program can act on.
// Everything here is deterministic, so the hotel keeps working with no AI service.

export const RANK = { single: 1, double: 2, family: 3 };

/** "13:50", "12:35pm", "8 pm", "2026-01-01T09:30:00" -> minutes since midnight */
export function toMin(v) {
  if (v == null) return null;
  const s = String(v).toLowerCase().trim();
  if (/\bnoon\b/.test(s)) return 720;
  if (/\bmidnight\b/.test(s)) return 1440;
  let m = s.match(/(\d{1,2})[:.](\d{2})(?::\d{2})?\s*([ap])?\.?m?/);
  if (!m) { m = s.match(/\b(\d{1,2})\s*([ap])\.?m\b/); if (m) m = [m[0], m[1], '00', m[2]]; }
  if (!m) return null;
  let h = +m[1];
  if (m[3] === 'p' && h < 12) h += 12;
  if (m[3] === 'a' && h === 12) h = 0;
  return h * 60 + +m[2];
}
export const hhmm = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.round(t) % 60).padStart(2, '0')}`;

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, first: 1, second: 2, third: 3, fourth: 4 };
const num = (w) => WORDS[w] ?? parseInt(w, 10);

/** What a booking comment (or message) says about the room the guest needs. */
export function roomNeeds(text = '', people = []) {
  const t = ` ${text.toLowerCase().replace(/[’`]/g, "'")} `;
  const n = { minType: null, floors: null, avoidFloors: [], rooms: [], avoidRooms: [], near: [], farFrom: [], reasons: [] };
  const why = (r) => n.reasons.push(r);
  const allow = (list, r) => { n.floors = n.floors ? n.floors.filter((f) => list.includes(f)) : list; why(r); };

  // Access needs: ground floor only.
  const healed = /(no longer|don't|do not|doesn't|does not) (need|use|require)s? (a |the |my )?(wheelchair|step.?free|walker|ground)|stairs (are|is) (fine|ok|no problem)|(don't|do not) mind (the )?stairs/.test(t);
  if (!healed && /wheel ?chair|step.?free|crutch|walking (stick|frame)|walker\b|zimmer|mobility|(can't|cannot|can not|unable to|hard to|difficult|struggle|trouble|avoid|no|without|not) [^.]{0,30}(stairs|steps|climb)|stairs [^.]{0,25}(hard|difficult|problem|painful|not possible|impossible)|(bad|broken|sore|injured|sprained|new) (knee|leg|hip|ankle|foot|back)|(knee|hip|leg|ankle|foot) (surgery|operation|replacement|injury)|broke (my|his|her) (leg|ankle|foot|hip)|on foot badly/.test(t)) allow([1], 'cannot use stairs');

  // Floor wishes. "nothing above the second floor" is a limit, not a dislike of floor 2.
  let ft = t;
  const cap = t.match(/(?:not|nothing|no|never|n't)\b[^.,]{0,25}?\b(above|higher than|below|lower than|under) (?:the )?(?:floor (\d|one|two|three|four)|(ground|first|second|third|fourth|1st|2nd|3rd|4th)(?: floor)?)/);
  if (cap) { const w = cap[2] || cap[3], f = w === 'ground' ? 1 : num(w), low = /above|higher/.test(cap[1]); allow([1, 2, 3, 4].filter((x) => (low ? x <= f : x >= f)), `${low ? 'at most' : 'at least'} floor ${f}`); ft = t.replace(cap[0], ' ').replace(/(scared|afraid|fear) of heights/, ' '); }
  const notFloor = [...ft.matchAll(/(?:\bnot|avoid|don't want|\bno|except|anything but|rather not|hate|away from)[^.,]{0,25}?(?:(ground|top|first|second|third|fourth|1st|2nd|3rd|4th)[ -]floor|floor (\d|one|two|three|four))/g)];
  for (const m of notFloor) { const w = m[1] || m[2]; n.avoidFloors.push(w === 'ground' ? 1 : w === 'top' ? 4 : num(w)); why(`not ${w} floor`); }
  if (/(don't|do not) mind (?:where|which|what)|any (?:room|floor) (?:is|will be) (?:fine|ok)/.test(t)) ft = ' ';
  if (/(?:top|upper) (?:half|part)/.test(ft)) { allow([3, 4], 'top half'); ft = ' '; }
  else if (/(?:two|2) (?:lowest|bottom) (?:floors|levels)|(?:lower|bottom) half/.test(ft)) { allow([1, 2], 'two lowest floors'); ft = ' '; }
  let pos = ft; for (const m of notFloor) pos = pos.replace(m[0], ' ');
  const past = /last (time|year|visit|stay)|previous(ly)?|loved it|used to/.test(t);
  if (!past || /same (room|floor)|again|please|would like|want|need/.test(t)) {
    const up = pos.match(/floor (\d|two|three|four)(?: or| and)? ?(?:higher|above|up|upwards)|(?:above|higher than) (?:the )?(?:floor )?(\d|first|second|third|ground)(?: floor)?/), down = pos.match(/floor (\d|two|three) or (?:lower|below|down)/);
    if (up) { const f = up[1] ? num(up[1]) : (up[2] === 'ground' ? 1 : num(up[2])) + 1; allow([1, 2, 3, 4].filter((x) => x >= f), `floor ${f} or higher`); }
    else if (down) allow([1, 2, 3, 4].filter((x) => x <= num(down[1])), `floor ${down[1]} or lower`);
    else if (/ground[ -]floor|lowest floor|first floor|1st floor|floor (1|one)\b/.test(pos)) allow([1], 'ground floor');
    else if (/top[ -]floor|highest floor|fourth floor|4th floor|floor (4|four)\b|as high (up )?as/.test(pos)) allow([4], 'top floor');
    else if (/second floor|2nd floor|floor (2|two)\b/.test(pos)) allow([2], 'floor 2');
    else if (/third floor|3rd floor|floor (3|three)\b/.test(pos)) allow([3], 'floor 3');
    else if (/low(er)?[ -]floor|low down|(scared|afraid|fear) of heights|don't like heights|vertigo|close to the ground/.test(pos)) allow([1, 2], 'low floor');
    else if (/high(er)?[ -]floor|high up|upper floor|(nice|good|great|city|with a) view/.test(pos)) allow([3, 4], 'high floor');
  }

  // Named rooms.
  for (const m of t.matchAll(/(.{0,40})\b([1-4]0[1-5])\b/g)) {
    const r = +m[2], b = m[1];
    if (/not |avoid|except|anything but|don't|rather not|away from/.test(b)) { n.avoidRooms.push(r); why(`not room ${r}`); }
    else if (/near|next (door )?to|close to|beside|by |opposite|same floor/.test(b)) { n.near.push({ room: r }); why(`near room ${r}`); }
    else if (!past || /same room|again|please|would like|want|need/.test(t)) { n.rooms.push(r); why(`asked for room ${r}`); }
  }

  // Party size.
  let size = 0;
  const c = t.match(/\b(\d|one|two|three|four|five|six) (?:of us|people|persons|guests|adults|in total)/) || t.match(/(?:party|group|family) of (\d|two|three|four|five|six)/) || t.match(/(?:we are|we're|we'll be|there (?:are|will be)) (?:now |actually |going to be )?(\d|two|three|four|five|six)\b(?! ?(?:pm|am|:|nights?|days?|hours?|minutes?))/);
  if (c) size = num(c[1]);
  const kids = t.match(/(?:bring|with|plus|and|have|my|our|are)[^.]{0,20}?\b(\d|two|three|four) (?:kids|children|sons|daughters|grandchildren)/);
  if (kids) size = Math.max(size, 1 + num(kids[1]));
  const joins = /(joining|join|coming with|come with|bringing|travel(?:l)?ing with|staying with|sharing with|along with|with my|with our)/.test(t) && /(wife|husband|partner|girlfriend|boyfriend|sister|brother|mother|mum|mom|father|dad|friend|son|daughter|colleague|baby|child|cousin|fianc)/.test(t);
  if (joins && !/(another|other|own|separate|different) (room|booking|hotel)/.test(t)) size = Math.max(size, 2);
  const bigger = /(bigger|larger) (room|bed)|double bed|need a double|more space|extra (bed|space)|room for two/.test(t);
  if (/booked for one but|(?:partner|wife|husband|friend|sister|brother|girlfriend|boyfriend)[^.]{0,25}(?:days? off too|(?:is |will be )?coming|will be there|as well)/.test(t)) size = Math.max(size, 2);
  if (size >= 3 || /family room|cot\b|crib|(bring|with)[^.]{0,20}(kids|children)|extra bed/.test(t)) { n.minType = 'family'; why('needs a family room'); }
  else if (size === 2 || bigger) { n.minType = 'double'; why('needs a double or bigger'); n.bigger = bigger; }

  // Near or away from other guests.
  for (const p of people) {
    const parts = p.guest.toLowerCase().split(/\s+/), full = p.guest.toLowerCase(), id = String(p.booking_id).toLowerCase();
    const i = t.includes(id) ? t.indexOf(id) : t.indexOf(full);
    if (i < 0) continue;
    const ctx = t.slice(Math.max(0, i - 70), i + full.length + 50);
    if (/away from|far from|not (?:near|next|on the same|be near|close)|different floor|as far/.test(ctx)) { n.farFrom.push({ booking: p.booking_id }); why(`away from ${p.guest}`); }
    else if (/near|next|close|same floor|beside|together|opposite/.test(ctx)) { n.near.push({ booking: p.booking_id }); why(`near ${p.guest}`); }
    void parts;
  }
  return n;
}

const HAZARD = /\b(fire|smoke|smoking (?:socket|plug|outlet)|burn(?:t|ing|ed)?|spark(?:s|ing|ed)?|electric(?:al)? shock|(?:got|gave|get|getting) (?:me |us )?an? (?:\w+ )?shock|shocked me|shock from|wasps?|bees?|hornets?|allergic|poison\w*|choking|knife|fight(?:ing)?|handrail|banister|sharp|gas|exposed wir|bare wir|wires? (?:hanging|sticking|showing)|broken glass|glass (?:on|all over|everywhere)|shattered|smashed|cut (?:my|his|her|myself)|bleed|blood|slip(?:ped|pery|ping)?|fell|fallen|falling|collapsed?|faint|unconscious|chest pain|can't breathe|ambulance|doctor|hurt|injur|danger(?:ous)?|unsafe|not safe|trip(?:ped)? (?:over|on)|stuck in the lift|trapped|intruder|following me|threaten|scared for|loose (?:railing|balcony|rail)|railing|might fall|about to fall|come down on|come loose|coming off the wall|allergic reaction)\b/;
const OBJECT = /\b(tap|faucet|shower|toilet|sink|bath(?:room)?|drain|pipe|heater|heating|radiator|boiler|air ?con(?:ditioning|ditioner)?|a\/?c|fan|light(?:s|bulb)?|lamp|bulb|tv|television|remote|door|lock|key ?card|handle|window|blind|curtain|socket|plug|outlet|power|electric\w*|fridge|minibar|kettle|safe|phone|wi-?fi|bed|chair|desk|table|wardrobe|ceiling|wall|floor|mirror|hot water|water|glass|balcony|railing|handrail|shelf|toilet seat|wire|wires|cable|hairdryer|iron)\b/;
const BROKEN = /\b(broke(?:n)?|not working|isn't working|aren't working|won't|wont|will not|doesn't (?:work|close|open|lock|flush|turn|drain|stop|start|shut)|does not|stopped|stuck|leak\w*|drip\w*|block\w*|clog\w*|overflow\w*|flood\w*|crack\w*|smash\w*|shatter\w*|loose|jammed|no (?:hot )?water|no power|no electricity|no light|no heating|dead|faulty|fault|flicker\w*|spark\w*|smok\w*|burn\w*|hanging|came off|come off|coming off|fell off|fallen|stone cold|freezing|only cold|cold water|water (?:is )?(?:coming|everywhere|pouring|dripping|running)|out of order|gone out|went out|exposed|puddle|soaked|wet|covered in water|water (?:on|all over)|not (?:been )?working|stopped working|never worked|(?:shower|water) (?:was|is) (?:\w+ )?cold|failed|doesn't seem to work|do(?:es)? nothing|not (?:heat|cool|turn|clos|open|lock|flush|drain)\w*|won't \w+)\b/;

/** Topics, escalation and any repair needed for one guest message. */
export function readMessage(text) {
  const r = readTopics(text);
  // Nothing recognised: answer politely, but tell the operator.
  r.unsure = r.unsure && !/\?|thank|lovely|wondering/.test(text.toLowerCase());
  return r;
}
function readTopics(text) {
  const t = ` ${text.toLowerCase().replace(/[’`]/g, "'")} `;
  const topics = [];
  const add = (x) => { if (!topics.includes(x)) topics.push(x); };
  const safety = HAZARD.test(t) && !/no one (?:is|was) hurt and it's fine|would it hurt/.test(t);
  const hot = /(?:oven|sauna|freezing|boiling) in here|(?:unit|machine)[^.]{0,30}(?:blows?|blowing) (?:only |just )?(?:warm|hot|cold)|blows? (?:warm|hot|cold) air/.test(t);
  const broken = hot || OBJECT.test(t) && BROKEN.test(t) && !/(phone|wallet|passport)[^.]{0,15}(left|lost)/.test(t);
  const otherHotel = /refund from (?:my|our|the|another) (?:last|other|previous|old|another)/.test(t);
  if (!otherHotel && /refund|free of charge|amount will be returned|(?:don't|do not|shouldn't|should not)[^.]{0,30}have to pay|money back|compensat|reimburse|discount|charged (?:me |us |my card )?(?:twice|too much|wrong|double|extra)|money (?:returned|refunded|given back)|return (?:my|the|our) (?:money|payment|extra)|reduc\w+ (?:the|my|our) (?:bill|price)|take [^.]{0,20}off (?:the|my|our)|overcharged|want my money|give me back|back to my card|pay (?:less|for this)|not paying|partial(?:ly)? back|some(?:thing)? off (?:the|my) bill|credit (?:back|my card)/.test(t)) add('refund');
  if (safety) add('safety');
  if (broken || /\b(dirty|smell\w*|stain\w*|mould|mold|cockroach|bugs?|ants|mouse|not (?:been )?cleaned|skipped (?:our|my) room|missing|no towels|slow|too (?:hot|cold)|something (?:is )?wrong with (?:the|my) room)\b/.test(t)) add('room_problem');
  if (/\b(nois[ey]\w*|loud\w*|shouting|keep it down|quieter|party|music|barking|banging|can't sleep|cannot sleep|keeping (?:me|us) (?:up|awake)|snoring|drilling|racket)\b/.test(t)) add('noise');
  if (/\b(lost|left (?:my|our|a|the|his|her) (?!hand)|left behind|forgot(?:ten)?|can't find my|cannot find my|(?:find|found|seen) (?:a|an|my) \w+ (?:ring|watch|bag|scarf|coat|jacket|phone|book|necklace|earring)|took it off|missing my|misplaced|still in the (?:room|safe|wardrobe|drawer|bathroom)|find my|found my|hand(?:ed)? in|lost property)\b/.test(t)) add('lost_property');
  if (/(arriv\w*|be there|get there|check(?:ing)?.?in|come|coming|reach)[^.!?]{0,40}\b(late|later|delayed|after (?:\d|midnight)|not (?:until|before))\b|running (?:late|behind)|(?:bit|little|much|be|arrive) later|stuck (?:behind|in|on)|(?:don't|do not) give (?:our|my) room away|will be (?:very |quite |really |a bit )?late\b(?! check)|expect (?:me|us) (?:about|around|at|after|later|closer)|\b(?:flight|train|bus|plane)[^.]{0,25}(?:delay\w*|late|cancel\w*)|delayed|be late|late arrival|stuck in traffic|\blate\b[^.]{0,20}(?:arriv|check.?in|tonight)|missed (?:my|our) (?:flight|train|connection|bus)/.test(t)) add('late_arrival');
  if (/early check.?in|check.?in (?:a bit |a little )?(?:early|earlier|before)|arriv\w* (?:a bit |a little |much )?(?:early|earlier|before)|(?:earlier|early)[^.?]{0,25}(?:check.?in|arriv|room)|(?:room|get in|come|check in)[^.?]{0,40}\b(?:early|earlier|before \d|sooner)\b\b|before (?:the )?(?:normal |usual |official )?check.?in|landing early|be there early/.test(t)) add('early_checkin');
  if (/\?|can you tell|could you tell|what time|do you (?:have|know)|is there|where (?:is|can)|how (?:do|much|far)|wondering/.test(t)) {
    if (!topics.length) add('question');
    else if (/(what time|when|how much|is there|do you have|where is|where can)[^.?]{0,50}(breakfast|parking|park|wi-?fi|pool|gym|taxi|airport|restaurant|luggage|check.?out)|wi-?fi password/.test(t) && !topics.includes('safety')) add('question');
  }
  const unsure = !topics.length;
  if (unsure) add('question');
  return { unsure, topics, escalate: topics.includes('refund') || topics.includes('safety'), repair: broken || (safety && OBJECT.test(t) && !/lift|stairs|corridor|pool/.test(t)), safety, eta: topics.includes('late_arrival') || topics.includes('early_checkin') ? toMin(t) : null };
}

/** Honest replies: no invented facts, no promise of money back. */
export function writeReply(r, guest = '', room = null) {
  const p = [`Hello${guest ? ' ' + guest.split(' ')[0] : ''}, thank you for telling us.`];
  const has = (x) => r.topics.includes(x);
  if (has('safety')) p.push('Your safety comes first. Please keep well away from the problem and stay somewhere safe. I have alerted the manager now. If anyone is hurt or in danger, call the emergency services straight away.');
  if (r.repair) p.push(`I am sorry about this. I am arranging for our repair person to come to ${room ? 'room ' + room : 'your room'} as soon as possible.`);
  else if (has('room_problem')) p.push('I am sorry about the problem with your room. Our team will look into it.');
  if (has('refund')) p.push('I cannot decide on payments myself, so I have passed your request to the manager, who will review it and answer you.');
  if (has('noise')) p.push('I am sorry you are being disturbed. We will look into the noise and ask for quiet.');
  if (has('late_arrival')) p.push('Thank you for letting us know you will arrive later. We have noted it on your booking and will look after your room.');
  if (has('early_checkin')) p.push('We have noted that you would like to arrive early. We cannot guarantee it, but we will give you a room as soon as a suitable one is clean and free.');
  if (has('lost_property')) p.push('I am sorry to hear about your lost item. We have noted the details, our team will look for it and we will contact you if it is found.');
  if (has('question')) p.push('I have noted your question and our front desk team will confirm the details with you.');
  return p.join(' ');
}

/** What a manager's notice asks for. Anything unclear is left to the operator. */
export function readNotice(text) {
  const t = text.toLowerCase().replace(/[’`]/g, "'");
  const out = { rooms: [], floors: [], types: [], deadline: null, times: [], block: false, unclear: true };
  for (const m of t.matchAll(/\b([1-4]0[1-5])\b(?!\s*(?:pm|am))/g)) if (!out.rooms.includes(+m[1])) out.rooms.push(+m[1]);
  for (const m of t.matchAll(/\bfloors? (\d|one|two|three|four)\b|\b(ground|first|second|third|fourth|top|1st|2nd|3rd|4th) floor/g)) { const w = m[1] || m[2]; const f = w === 'ground' ? 1 : w === 'top' ? 4 : num(w); if (f >= 1 && f <= 4 && !out.floors.includes(f)) out.floors.push(f); }
  // "The rooms above and below 203" means the same room position on other floors.
  if (out.rooms.length && /(?:directly |right )?(?:above|below|under|over) (?:and|or) (?:above|below|under|over)|(?:rooms?|floors?)[^.]{0,20}(?:above|below) (?:it|them)|(?:same|whole|entire) (?:column|stack)/.test(t)) {
    const every = /every floor|all (?:the )?floors|column|stack/.test(t);
    for (const r of [...out.rooms]) for (const f of [1, 2, 3, 4]) { const x = f * 100 + (r % 100), up = /above/.test(t) && f > Math.floor(r / 100), down = /below/.test(t) && f < Math.floor(r / 100); if ((every || up || down) && !out.rooms.includes(x)) out.rooms.push(x); }
  }
  if (/next door|either side|adjacent|neighbou?ring/.test(t)) out.partial = true; // a person has to pick the rooms
  out.times = [...t.matchAll(/\b\d{1,2}[:.]\d{2}\s*(?:[ap]\.?m)?|\b\d{1,2}\s*[ap]m\b|\bnoon\b/g)].map((m) => toMin(m[0]));
  const by = t.match(/(?:by|before|until|from|at) (\d{1,2}[:.]\d{2}\s*(?:[ap]m)?|\d{1,2}\s*[ap]m|noon)/);
  out.deadline = by ? toMin(by[1]) : out.times[0] ?? null;
  out.block = /(can't|cannot|can not|not) be used|out of (?:use|order|service)|close[ds]?|closing|no (?:water|power|electricity|heating)|leak|flood|burst|unsafe|empty|evacuat|move (?:the |any |all |every)?(?:guests?|everyone|them|people)|unusable|don't use|do not use|keep (?:guests )?out|pest|bed ?bugs|damage/.test(t);
  const len = t.match(/\bfor (?:about |at least |the next )?(\d+|an?|one|two|three|four|five|six) (hour|minute)s?/);
  if (len && out.deadline != null) out.until = out.deadline + (/^an?$/.test(len[1]) ? 1 : num(len[1])) * (len[2] === 'hour' ? 60 : 1);
  else if (/stay (?:empty|closed) (?:today|all day|for the rest)/.test(t)) out.until = 1440;
  else if (out.times.length > 1 && Math.max(...out.times) > out.deadline) out.until = Math.max(...out.times);
  if (/(?:only|just) one cleaner|(?:a|one) (?:of (?:the|our|your) )?cleaners? (?:is|has|went|called|will|cannot|can't)/.test(t)) out.cleaners = 1;
  if (/(?:both|no) cleaners/.test(t)) out.cleaners = 0;
  out.unclear = !!out.partial || !(out.block && (out.rooms.length || out.floors.length));
  return out;
}
