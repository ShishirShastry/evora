// Content filler: believable made-up content for text layers, and tables of
// it. Email addresses are at example.com and phone numbers in the ranges kept
// for fiction, so none of them is anybody's.

const table = evora.command === 'table';
evora.showUI({ width: 320, height: table ? 316 : 268, title: 'Content filler' });

const FIRST = 'Amara Ben Carla Dmitri Elena Farid Grace Hiro Ines Jonas Kavya Liam Mei Noah Olivia Pedro Quinn Rosa Samir Tara Uma Viktor Wanda Yusuf Zoe'.split(' ');
const LAST = 'Adeyemi Becker Costa Dubois Eriksen Fischer Garcia Haddad Ivanova Jensen Kapoor Lindqvist Moreau Nakamura Okafor Park Rossi Silva Tanaka Usman Vargas Weber Yilmaz Zhang'.split(' ');
const COMPANY = [['Northwind', 'Bluebird', 'Cedar', 'Juniper', 'Harbour', 'Lantern', 'Maple', 'Orbit', 'Pebble', 'Summit', 'Willow', 'Zephyr'], ['Labs', 'Studio', 'Foods', 'Logistics', 'Health', 'Robotics', 'Press', 'Energy', 'Works', 'Travel']];
const JOB = ['Product designer', 'Software engineer', 'Account manager', 'Data analyst', 'Head of marketing', 'Support lead', 'Project manager', 'Researcher', 'Copywriter', 'Finance partner'];
const CITY = ['Lisbon', 'Nairobi', 'Osaka', 'Toronto', 'Bogotá', 'Mumbai', 'Oslo', 'Cairo', 'Melbourne', 'Seoul', 'Prague', 'Austin', 'Accra', 'Dublin'];
const COUNTRY = ['Portugal', 'Kenya', 'Japan', 'Canada', 'Colombia', 'India', 'Norway', 'Egypt', 'Australia', 'South Korea', 'Czechia', 'Ghana', 'Ireland'];
const PRODUCT = ['Canvas backpack', 'Desk lamp', 'Ceramic mug', 'Wool blanket', 'Wireless speaker', 'Travel bottle', 'Linen shirt', 'Notebook set', 'Garden shears', 'Running shoes', 'Oak shelf', 'Tea sampler'];
const STATUS = ['Active', 'Pending', 'Completed', 'Cancelled', 'On hold'];
const SENTENCE = ['Everything you need, in one place.', 'We answer most questions within a day.', 'Change your plan whenever you like.', 'The new version is ready to try.', 'Invite your team and start together.', 'Your order is on its way.', 'Pick up where you left off.', 'Small changes add up over time.'];
const MONTH = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

const any = (list) => list[Math.floor(Math.random() * list.length)];
const between = (low, high) => low + Math.floor(Math.random() * (high - low + 1));

/** One row's worth of a person, so that a name and an email beside each other belong together. */
const person = () => ({ first: any(FIRST), last: any(LAST) });

const KINDS = {
  name: { title: 'Name', make: (who) => `${who.first} ${who.last}` },
  first: { title: 'First name', make: (who) => who.first },
  email: { title: 'Email', make: (who) => `${who.first}.${who.last}@example.com`.toLowerCase() },
  phone: { title: 'Phone', make: () => `(${any(['212', '312', '415', '617', '206'])}) 555-01${between(10, 99)}` },
  company: { title: 'Company', make: () => `${any(COMPANY[0])} ${any(COMPANY[1])}` },
  job: { title: 'Job title', make: () => any(JOB) },
  city: { title: 'City', make: () => any(CITY) },
  country: { title: 'Country', make: () => any(COUNTRY) },
  product: { title: 'Product', make: () => any(PRODUCT) },
  price: { title: 'Price', right: true, make: () => `$${between(4, 240)}.${any(['00', '50', '95', '99'])}` },
  number: { title: 'Number', right: true, make: () => between(12, 9800).toLocaleString('en-US') },
  percent: { title: 'Percentage', right: true, make: () => `${between(1, 99)}%` },
  date: { title: 'Date', make: () => `${between(1, 28)} ${any(MONTH)} ${between(2025, 2027)}` },
  time: { title: 'Time', make: () => `${String(between(8, 19)).padStart(2, '0')}:${any(['00', '15', '30', '45'])}` },
  status: { title: 'Status', make: () => any(STATUS) },
  sentence: { title: 'Sentence', make: () => any(SENTENCE) },
};

const WORDS = [
  ['email', /e-?mail/i], ['phone', /phone|mobile|\btel\b/i], ['company', /company|organi[sz]ation|client|brand/i], ['product', /product|item/i], ['first', /first.?name/i], ['job', /\bjob|role|position|occupation/i],
  ['city', /city|town|location/i], ['country', /country/i], ['price', /price|amount|cost|total|balance/i], ['percent', /percent|%|rate/i], ['number', /number|count|quantity|\bqty/i],
  ['date', /date|\bday\b|created|updated|due/i], ['time', /time/i], ['status', /status|state/i], ['name', /name|user|author|customer|person|member/i], ['sentence', /description|message|body|text|note|caption|subtitle/i],
];

/** What a layer called this probably holds, or null. */
const kindFor = (name) => (WORDS.find(([, pattern]) => pattern.test(name)) ?? [null])[0];

async function chosenTexts() {
  const out = new Map();
  for (const layer of await evora.getSelection()) {
    if (layer.type === 'TEXT') out.set(layer.id, layer);
    else for (const text of await evora.findAll({ within: layer.id, type: 'TEXT' })) out.set(text.id, text);
  }
  return [...out.values()];
}

async function count() {
  if (!table) evora.ui.postMessage({ type: 'count', count: (await chosenTexts()).length });
}

async function fill(kind) {
  const texts = await chosenTexts();
  const people = new Map();
  let filled = 0;
  await evora.batch(async () => {
    for (const text of texts) {
      const found = kind === 'auto' ? kindFor(text.name) : kind;
      if (!KINDS[found]) continue;
      // Texts of one card or one row of a table (each alone in its cell) are about the same person.
      const parent = await evora.getNode(text.parentId);
      const place = parent.children.length === 1 && parent.parentId ? parent.parentId : parent.id;
      if (!people.has(place) || kind !== 'auto') people.set(place, person());
      await evora.setProperties(text.id, { characters: KINDS[found].make(people.get(place)) });
      filled++;
    }
  });
  if (filled) evora.notify(`Filled ${filled} text${filled === 1 ? '' : 's'}.`);
  else evora.notify(texts.length ? 'No layer is named after its content, like “Email” or “Price”. Choose what to fill them with.' : 'Select the texts to fill, or a frame with texts in it.', { error: true });
}

const solid = (hex) => ({ type: 'SOLID', color: { r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255 }, opacity: 1, visible: true });
const WIDTHS = { name: 160, email: 240, company: 170, job: 170, product: 160, phone: 140, sentence: 280 };

async function makeTable(rows, columns) {
  const kinds = columns.filter((kind) => KINDS[kind]);
  if (kinds.length === 0) return;
  await evora.batch(async () => {
    const width = kinds.reduce((sum, kind) => sum + (WIDTHS[kind] ?? 120), 0);
    const frame = await evora.createFrame({ name: 'Table', width, fills: [solid('#ffffff')], strokes: [solid('#e2e2e7')], strokeWeight: 1, cornerRadius: 12, clipsContent: true, layoutMode: 'VERTICAL', layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' });
    for (let i = 0; i <= rows; i++) {
      const who = person();
      if (i > 0) await evora.createRectangle({ parentId: frame.id, name: 'Divider', width, height: 1, fills: [solid('#e2e2e7')] });
      const row = await evora.createFrame({ parentId: frame.id, name: i === 0 ? 'Header' : `Row ${i}`, fills: i === 0 ? [solid('#f6f6f8')] : [], layoutMode: 'HORIZONTAL', layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' });
      for (const kind of kinds) {
        const cell = await evora.createFrame({ parentId: row.id, name: 'Cell', width: WIDTHS[kind] ?? 120, height: i === 0 ? 36 : 44, fills: [], layoutMode: 'HORIZONTAL', counterAxisAlignItems: 'CENTER', primaryAxisAlignItems: KINDS[kind].right ? 'MAX' : 'MIN', paddingLeft: 16, paddingRight: 16, layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FIXED' });
        await evora.createText({ parentId: cell.id, name: i === 0 ? 'Heading' : KINDS[kind].title, characters: i === 0 ? KINDS[kind].title : KINDS[kind].make(who), fontSize: i === 0 ? 12 : 14, fontWeight: i === 0 ? 600 : 400, fills: [solid(i === 0 ? '#66666f' : '#18181c')] });
      }
    }
  });
  evora.notify(`Made a table of ${rows} row${rows === 1 ? '' : 's'}.`);
}

evora.ui.postMessage({ type: 'start', table, kinds: Object.entries(KINDS).map(([id, kind]) => ({ id, title: kind.title })) });
if (!table) evora.on('selectionchange', count);
await count();
evora.on('message', async (message) => {
  if (message.type === 'fill') await fill(message.kind);
  if (message.type === 'table') await makeTable(Math.min(50, Math.max(1, Math.round(message.rows) || 1)), message.columns);
});
