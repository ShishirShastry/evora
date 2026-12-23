import { COMMENT_REACTIONS } from './protocol.ts';

/**
 * The emoji a comment can be reacted with beyond the ten with a shortcode
 * (COMMENT_REACTIONS), drawn by the system's own font: groups of
 * "emoji name;more words to find it by". Our own list, with
 * nothing loaded for it. The server takes only what is in it, so what is
 * stored is never arbitrary text.
 *
 * A reaction from here is kept as the emoji itself, which an app made before
 * the list shows as it is; an older server refuses it.
 */
const LIST: readonly (readonly [group: string, emoji: string])[] = [
  ['Smileys', '😀 grinning face;happy|😁 grinning face with smiling eyes|😂 face with tears of joy|😃 smiling face with open mouth|😄 smiling face with open mouth and smiling eyes;happy laugh' +
    '|😅 smiling face with open mouth and cold sweat;phew|😆 smiling face with open mouth and tightly-closed eyes|😇 smiling face with halo|😈 smiling face with horns|😉 winking face' +
    '|😊 smiling face with smiling eyes|😋 face savouring delicious food|😌 relieved face|😍 smiling face with heart-shaped eyes;love|😎 smiling face with sunglasses;cool|😏 smirking face' +
    '|😐 neutral face|😑 expressionless face|😒 unamused face|😓 face with cold sweat|😔 pensive face|😕 confused face|😖 confounded face|😗 kissing face|😘 face throwing a kiss;kiss' +
    '|😙 kissing face with smiling eyes|😚 kissing face with closed eyes|😛 face with stuck-out tongue|😜 face with stuck-out tongue and winking eye' +
    '|😝 face with stuck-out tongue and tightly-closed eyes|😞 disappointed face|😟 worried face|😠 angry face|😡 pouting face;angry mad|😢 crying face;sad|😣 persevering face' +
    '|😤 face with look of triumph|😥 disappointed but relieved face|😦 frowning face with open mouth|😧 anguished face|😨 fearful face|😩 weary face|😪 sleepy face|😫 tired face' +
    '|😬 grimacing face|😭 loudly crying face;sob sad|😮 face with open mouth;wow surprised|😯 hushed face|😰 face with open mouth and cold sweat|😱 face screaming in fear;shocked' +
    '|😲 astonished face|😳 flushed face|😴 sleeping face|😵 dizzy face|😶 face without mouth|😷 face with medical mask|😸 grinning cat face with smiling eyes|😹 cat face with tears of joy' +
    '|😺 smiling cat face with open mouth|😻 smiling cat face with heart-shaped eyes|😼 cat face with wry smile|😽 kissing cat face with closed eyes|😾 pouting cat face|😿 crying cat face' +
    '|🙀 weary cat face|🙁 slightly frowning face|🙂 slightly smiling face;happy|🙃 upside-down face|🙄 face with rolling eyes|🙅 face with no good gesture|🙆 face with ok gesture' +
    '|🙇 person bowing deeply|🙈 see-no-evil monkey;oops|🙉 hear-no-evil monkey|🙊 speak-no-evil monkey|🙋 happy person raising one hand' +
    '|🙌 person raising both hands in celebration;hooray praise|🙍 person frowning|🙎 person with pouting face|🙏 person with folded hands;please thanks pray|🤐 zipper-mouth face' +
    '|🤑 money-mouth face|🤒 face with thermometer|🤓 nerd face;geek|🤔 thinking face|🤕 face with head-bandage|🤖 robot face;bot|🤗 hugging face|🤠 face with cowboy hat|🤡 clown face' +
    '|🤢 nauseated face|🤣 rolling on the floor laughing;rofl lol|🤤 drooling face|🤥 lying face|🤦 face palm;facepalm|🤧 sneezing face|🤨 face with one eyebrow raised' +
    '|🤩 grinning face with star eyes;wow|🤪 grinning face with one large and one small eye|🤫 face with finger covering closed lips|🤬 serious face with symbols covering mouth' +
    '|🤭 smiling face with smiling eyes and hand covering mouth|🤮 face with open mouth vomiting|🤯 shocked face with exploding head;mind blown' +
    '|🥰 smiling face with smiling eyes and three hearts;love|🥱 yawning face|🥲 smiling face with tear|🥳 face with party horn and party hat;celebrate birthday' +
    '|🥴 face with uneven eyes and wavy mouth|🥵 overheated face|🥶 freezing face|🥷 ninja|🥸 disguised face|🥹 face holding back tears;touched|🥺 face with pleading eyes|🧐 face with monocle' +
    '|👻 ghost|👼 baby angel|👽 extraterrestrial alien|👾 alien monster|👿 imp|💀 skull;dead|💩 pile of poo;poop'],
  ['People', '👂 ear|👃 nose|👄 mouth|👅 tongue|👆 white up pointing backhand index|👇 white down pointing backhand index|👈 white left pointing backhand index|👉 white right pointing backhand index' +
    '|👊 fisted hand sign|👋 waving hand sign;hello bye wave|👌 ok hand sign;perfect|👍 thumbs up sign|👎 thumbs down sign;no dislike|👏 clapping hands sign;applause bravo|👐 open hands sign' +
    '|👑 crown;king queen|👒 womans hat|👓 eyeglasses|👔 necktie|👕 t-shirt|👖 jeans|👗 dress|👘 kimono|👙 bikini|👚 womans clothes|👛 purse|👜 handbag|👝 pouch|👞 mans shoe|👟 athletic shoe' +
    '|👠 high-heeled shoe|👡 womans sandal|👢 womans boots|👣 footprints|👤 bust in silhouette|👥 busts in silhouette|👦 boy|👧 girl|👨 man|👩 woman|👪 family|👫 man and woman holding hands' +
    '|👬 two men holding hands|👭 two women holding hands|👮 police officer|👯 woman with bunny ears|👰 bride with veil|👱 person with blond hair|👲 man with gua pi mao|👳 man with turban' +
    '|👴 older man|👵 older woman|👶 baby|👷 construction worker|👸 princess|💁 information desk person|💂 guardsman|💃 dancer|💄 lipstick|💅 nail polish|💆 face massage|💇 haircut|💈 barber pole' +
    '|💉 syringe|💊 pill|💋 kiss mark|💌 love letter|💍 ring|💎 gem stone|💏 kiss|💐 bouquet|💑 couple with heart|💪 flexed biceps;strong muscle|🖕 reversed hand with middle finger extended' +
    '|🖖 raised hand with part between middle and ring fingers|🤌 pinched fingers|🤍 white heart|🤎 brown heart|🤏 pinching hand|🤘 sign of the horns|🤙 call me hand|🤚 raised back of hand' +
    '|🤛 left-facing fist|🤜 right-facing fist|🤝 handshake;deal agree|🤞 hand with index and middle fingers crossed;luck hope|🤟 i love you hand sign|🤰 pregnant woman|🤱 breast-feeding' +
    '|🤲 palms up together|🤳 selfie|🤴 prince|🤵 man in tuxedo|🤶 mother christmas|🤷 shrug;whatever dunno|🤸 person doing cartwheel|🤹 juggling|🤺 fencer|🤼 wrestlers|🤽 water polo|🤾 handball' +
    '|🦴 bone|🦵 leg|🦶 foot|🦷 tooth|🦸 superhero|🦹 supervillain|🦺 safety vest|🦻 ear with hearing aid|🧍 standing person|🧎 kneeling person|🧏 deaf person|🧑 adult|🧒 child|🧓 older adult' +
    '|🧔 bearded person|🧕 person with headscarf|🧖 person in steamy room|🧗 person climbing|🧘 person in lotus position|🧙 mage|🧚 fairy|🧛 vampire|🧜 merperson|🧝 elf|🧞 genie|🧟 zombie' +
    '|✊ raised fist|✋ raised hand'],
  ['Animals and nature', '🐀 rat|🐁 mouse|🐂 ox|🐃 water buffalo|🐄 cow|🐅 tiger|🐆 leopard|🐇 rabbit|🐈 cat|🐉 dragon|🐊 crocodile|🐋 whale|🐌 snail|🐍 snake|🐎 horse|🐏 ram|🐐 goat|🐑 sheep|🐒 monkey|🐓 rooster|🐔 chicken' +
    '|🐕 dog|🐖 pig|🐗 boar|🐘 elephant|🐙 octopus|🐚 spiral shell|🐛 bug;insect|🐜 ant|🐝 honeybee|🐞 lady beetle;bug|🐟 fish|🐠 tropical fish|🐡 blowfish|🐢 turtle|🐣 hatching chick|🐤 baby chick' +
    '|🐥 front-facing baby chick|🐦 bird|🐧 penguin|🐨 koala|🐩 poodle|🐪 dromedary camel|🐫 bactrian camel|🐬 dolphin|🐭 mouse face|🐮 cow face|🐯 tiger face|🐰 rabbit face|🐱 cat face|🐲 dragon face' +
    '|🐳 spouting whale|🐴 horse face|🐵 monkey face|🐶 dog face|🐷 pig face|🐸 frog face|🐹 hamster face|🐺 wolf face|🐻 bear face|🐼 panda face|🐽 pig nose|🐾 paw prints|🦀 crab|🦁 lion face' +
    '|🦂 scorpion|🦃 turkey|🦄 unicorn face;magic|🦅 eagle|🦆 duck|🦇 bat|🦈 shark|🦉 owl|🦊 fox face|🦋 butterfly|🦌 deer|🦍 gorilla|🦎 lizard|🦏 rhinoceros|🦐 shrimp|🦑 squid|🦒 giraffe face' +
    '|🦓 zebra face|🦔 hedgehog|🦕 sauropod|🦖 t-rex|🦗 cricket|🦘 kangaroo|🦙 llama|🦚 peacock|🦛 hippopotamus|🦜 parrot|🦝 raccoon|🦞 lobster|🦟 mosquito|🦠 microbe|🦡 badger|🦢 swan|🦣 mammoth|🦤 dodo' +
    '|🦥 sloth|🦦 otter|🦧 orangutan|🦨 skunk|🦩 flamingo|🦪 oyster|🦫 beaver|🦬 bison|🦭 seal|🦮 guide dog|🌰 chestnut|🌱 seedling|🌲 evergreen tree|🌳 deciduous tree|🌴 palm tree|🌵 cactus|🌷 tulip' +
    '|🌸 cherry blossom|🌹 rose|🌺 hibiscus|🌻 sunflower|🌼 blossom|🌽 ear of maize|🌾 ear of rice|🌿 herb|🍀 four leaf clover|🍁 maple leaf|🍂 fallen leaf|🍃 leaf fluttering in wind|🍄 mushroom' +
    '|🌊 water wave|🌋 volcano|🌌 milky way|🌍 earth globe europe-africa|🌎 earth globe americas|🌏 earth globe asia-australia|🌐 globe with meridians|🌑 new moon symbol' +
    '|🌒 waxing crescent moon symbol|🌓 first quarter moon symbol|🌔 waxing gibbous moon symbol|🌕 full moon symbol|🌖 waning gibbous moon symbol|🌗 last quarter moon symbol' +
    '|🌘 waning crescent moon symbol|🌙 crescent moon|🌚 new moon with face|🌛 first quarter moon with face|🌜 last quarter moon with face|🌝 full moon with face|🌞 sun with face' +
    '|🌟 glowing star;favourite|🌠 shooting star|🔥 fire|💥 collision symbol|💦 splashing sweat symbol|💧 droplet|⚡ high voltage sign|⭐ white medium star;favourite|⛄ snowman without snow' +
    '|⛅ sun behind cloud|🥀 wilted flower'],
  ['Food and drink', '🌭 hot dog|🌮 taco|🌯 burrito|🍅 tomato|🍆 aubergine|🍇 grapes|🍈 melon|🍉 watermelon|🍊 tangerine|🍋 lemon|🍌 banana|🍍 pineapple|🍎 red apple|🍏 green apple|🍐 pear|🍑 peach|🍒 cherries' +
    '|🍓 strawberry|🍔 hamburger|🍕 slice of pizza|🍖 meat on bone|🍗 poultry leg|🍘 rice cracker|🍙 rice ball|🍚 cooked rice|🍛 curry and rice|🍜 steaming bowl|🍝 spaghetti|🍞 bread|🍟 french fries' +
    '|🍠 roasted sweet potato|🍡 dango|🍢 oden|🍣 sushi|🍤 fried shrimp|🍥 fish cake with swirl design|🍦 soft ice cream|🍧 shaved ice|🍨 ice cream|🍩 doughnut|🍪 cookie|🍫 chocolate bar|🍬 candy' +
    '|🍭 lollipop|🍮 custard|🍯 honey pot|🍰 shortcake|🍱 bento box|🍲 pot of food|🍳 cooking|🍴 fork and knife|🍵 teacup without handle|🍶 sake bottle and cup|🍷 wine glass|🍸 cocktail glass' +
    '|🍹 tropical drink|🍺 beer mug;cheers|🍻 clinking beer mugs;cheers|🍼 baby bottle|🍾 bottle with popping cork|🍿 popcorn|🥂 clinking glasses;cheers toast|🥃 tumbler glass|🥐 croissant' +
    '|🥑 avocado|🥒 cucumber|🥓 bacon|🥔 potato|🥕 carrot|🥖 baguette bread|🥗 green salad|🥘 shallow pan of food|🥙 stuffed flatbread|🥚 egg|🥛 glass of milk|🥜 peanuts|🥝 kiwifruit|🥞 pancakes' +
    '|🥟 dumpling|🥠 fortune cookie|🥡 takeout box|🥢 chopsticks|🥣 bowl with spoon|🥤 cup with straw|🥥 coconut|🥦 broccoli|🥧 pie|🥨 pretzel|🥩 cut of meat|🥪 sandwich|🥫 canned food|🥬 leafy green' +
    '|🥭 mango|🥮 moon cake|🥯 bagel|🧀 cheese wedge|🧁 cupcake|🧂 salt shaker|🧃 beverage box|🧄 garlic|🧅 onion|🧆 falafel|🧇 waffle|🧈 butter|🧉 mate drink|🧊 ice cube|🧋 bubble tea' +
    '|☕ hot beverage;coffee tea|🎂 birthday cake'],
  ['Activities', '🎀 ribbon|🎁 wrapped present|🎃 jack-o-lantern|🎄 christmas tree|🎅 father christmas|🎆 fireworks|🎇 firework sparkler|🎈 balloon|🎉 party popper|🎊 confetti ball|🎋 tanabata tree' +
    '|🎌 crossed flags|🎍 pine decoration|🎏 carp streamer|🎐 wind chime|🎑 moon viewing ceremony|🎒 school satchel|🎓 graduation cap|🎠 carousel horse|🎡 ferris wheel|🎢 roller coaster' +
    '|🎣 fishing pole and fish|🎤 microphone|🎥 movie camera|🎦 cinema|🎧 headphone|🎨 artist palette;design paint|🎩 top hat|🎪 circus tent|🎫 ticket|🎬 clapper board|🎭 performing arts' +
    '|🎮 video game|🎯 direct hit;goal target bullseye|🎰 slot machine|🎱 billiards|🎲 game die|🎳 bowling|🎴 flower playing cards|🎵 musical note|🎶 multiple musical notes|🎷 saxophone|🎸 guitar' +
    '|🎹 musical keyboard|🎺 trumpet|🎻 violin|🎼 musical score|🎽 running shirt with sash|🎾 tennis racquet and ball|🎿 ski and ski boot|🏀 basketball and hoop|🏁 chequered flag|🏂 snowboarder' +
    '|🏃 runner|🏄 surfer|🏅 sports medal|🏆 trophy;win award|🏇 horse racing|🏈 american football|🏉 rugby football|🏊 swimmer|🏏 cricket bat and ball|🏐 volleyball|🏑 field hockey stick and ball' +
    '|🏒 ice hockey stick and puck|🏓 table tennis paddle and ball|🏸 badminton racquet and shuttlecock|🏹 bow and arrow|🏺 amphora|🥅 goal net|🥇 first place medal|🥈 second place medal' +
    '|🥉 third place medal|🥊 boxing glove|🥋 martial arts uniform|🥌 curling stone|🥍 lacrosse stick and ball|🥎 softball|🥏 flying disc|🧩 jigsaw puzzle piece|⚽ soccer ball|⚾ baseball'],
  ['Travel and places', '🏠 house building|🏡 house with garden|🏢 office building|🏤 european post office|🏥 hospital|🏦 bank|🏧 automated teller machine|🏨 hotel|🏩 love hotel|🏪 convenience store|🏫 school' +
    '|🏬 department store|🏭 factory|🏮 izakaya lantern|🏰 european castle|🚀 rocket;ship launch|🚁 helicopter|🚂 steam locomotive|🚃 railway car|🚄 high-speed train' +
    '|🚅 high-speed train with bullet nose|🚆 train|🚇 metro|🚈 light rail|🚉 station|🚊 tram|🚋 tram car|🚌 bus|🚍 oncoming bus|🚎 trolleybus|🚏 bus stop|🚐 minibus|🚑 ambulance|🚒 fire engine' +
    '|🚓 police car|🚔 oncoming police car|🚕 taxi|🚖 oncoming taxi|🚗 automobile|🚘 oncoming automobile|🚙 recreational vehicle|🚚 delivery truck|🚛 articulated lorry|🚜 tractor|🚝 monorail' +
    '|🚞 mountain railway|🚟 suspension railway|🚠 mountain cableway|🚡 aerial tramway|🚢 ship|🚣 rowboat|🚤 speedboat|🚥 horizontal traffic light|🚦 vertical traffic light' +
    '|🚧 construction sign;work in progress|🚨 police cars revolving light;alert urgent|🚲 bicycle|🛴 scooter|🛵 motor scooter|🛶 canoe|🛷 sled|🛸 flying saucer|🛹 skateboard|🛺 auto rickshaw' +
    '|⛲ fountain|⛳ flag in hole|⛵ sailboat|⌛ hourglass|⏰ alarm clock;time|⏳ hourglass with flowing sand'],
  ['Objects', '💡 electric light bulb;idea|💢 anger symbol|💣 bomb|💰 money bag|💱 currency exchange|💲 heavy dollar sign|💳 credit card|💴 banknote with yen sign|💵 banknote with dollar sign' +
    '|💶 banknote with euro sign|💷 banknote with pound sign|💸 money with wings|💹 chart with upwards trend and yen sign|💺 seat|💻 personal computer|💼 briefcase|💽 minidisc|💾 floppy disk' +
    '|💿 optical disc|📀 dvd|📁 file folder|📂 open file folder|📃 page with curl|📄 page facing up|📅 calendar;date|📆 tear-off calendar|📇 card index|📈 chart with upwards trend' +
    '|📉 chart with downwards trend|📊 bar chart|📋 clipboard|📌 pushpin;pin|📍 round pushpin|📎 paperclip|📏 straight ruler|📐 triangular ruler|📑 bookmark tabs|📒 ledger|📓 notebook' +
    '|📔 notebook with decorative cover|📕 closed book|📖 open book|📗 green book|📘 blue book|📙 orange book|📚 books|📛 name badge|📜 scroll|📝 memo;note write|📞 telephone receiver|📟 pager' +
    '|📠 fax machine|📡 satellite antenna|📢 public address loudspeaker|📣 cheering megaphone|📤 outbox tray|📥 inbox tray|📦 package|📧 e-mail symbol|📨 incoming envelope' +
    '|📩 envelope with downwards arrow above|📪 closed mailbox with lowered flag|📫 closed mailbox with raised flag|📬 open mailbox with raised flag|📭 open mailbox with lowered flag' +
    '|📮 postbox|📯 postal horn|📰 newspaper|📱 mobile phone|📲 mobile phone with rightwards arrow at left|📳 vibration mode|📴 mobile phone off|📵 no mobile phones|📶 antenna with bars|📷 camera' +
    '|📸 camera with flash|📹 video camera|📺 television|📻 radio|📼 videocassette|📿 prayer beads|🔊 speaker with three sound waves|🔋 battery|🔌 electric plug|🔍 left-pointing magnifying glass' +
    '|🔎 right-pointing magnifying glass|🔏 lock with ink pen|🔐 closed lock with key|🔑 key|🔒 lock;secure|🔓 open lock|🔔 bell|🔕 bell with cancellation stroke|🔖 bookmark|🔗 link symbol' +
    '|🔦 electric torch|🔧 wrench|🔨 hammer|🔩 nut and bolt|🔪 hocho|🔫 pistol|🔬 microscope|🔭 telescope|🔮 crystal ball|🧰 toolbox|🧱 brick|🧲 magnet|🧳 luggage|🧴 lotion bottle|🧵 spool of thread' +
    '|🧶 ball of yarn|🧷 safety pin|🧸 teddy bear|🧹 broom|🧺 basket|🧻 roll of paper|🧼 bar of soap|🧽 sponge|🧾 receipt|🧿 nazar amulet|🥻 sari|🥼 lab coat|🥽 goggles|🥾 hiking boot|🥿 flat shoe'],
  ['Symbols', '💓 beating heart|💔 broken heart;sad love|💕 two hearts|💖 sparkling heart|💗 growing heart|💘 heart with arrow|💙 blue heart|💚 green heart|💛 yellow heart|💜 purple heart' +
    '|💝 heart with ribbon|💞 revolving hearts|💟 heart decoration|💠 diamond shape with a dot inside|💤 sleeping symbol|💫 dizzy symbol|💬 speech balloon;comment chat|💭 thought balloon' +
    '|💮 white flower|💯 hundred points symbol;100 perfect|🔀 twisted rightwards arrows|🔁 clockwise rightwards and leftwards open circle arrows' +
    '|🔂 clockwise rightwards and leftwards open circle arrows with circled one overlay|🔃 clockwise downwards and upwards open circle arrows' +
    '|🔄 anticlockwise downwards and upwards open circle arrows|🔅 low brightness symbol|🔆 high brightness symbol|🔇 speaker with cancellation stroke|🔈 speaker|🔉 speaker with one sound wave' +
    '|🔘 radio button|🔙 back with leftwards arrow above|🔚 end with leftwards arrow above|🔛 on with exclamation mark with left right arrow above|🔜 soon with rightwards arrow above' +
    '|🔝 top with upwards arrow above|🔞 no one under eighteen symbol|🔟 keycap ten|🔠 input symbol for latin capital letters|🔡 input symbol for latin small letters' +
    '|🔢 input symbol for numbers|🔣 input symbol for symbols|🔤 input symbol for latin letters|🔴 large red circle|🔵 large blue circle|🔶 large orange diamond|🔷 large blue diamond' +
    '|🔸 small orange diamond|🔹 small blue diamond|🔺 up-pointing red triangle|🔻 down-pointing red triangle|🔼 up-pointing small red triangle|🔽 down-pointing small red triangle' +
    '|🖤 black heart|🧡 orange heart|✅ white heavy check mark|✨ sparkles;new shiny|❌ cross mark;no wrong cross|❓ black question mark ornament;question|❔ white question mark ornament' +
    '|❕ white exclamation mark ornament|❗ heavy exclamation mark symbol;exclamation important|➕ heavy plus sign|➖ heavy minus sign|➗ heavy division sign|🆕 squared new|🆖 squared ng' +
    '|🆗 squared ok;okay|🆘 squared sos|🆙 squared up with exclamation mark|🚫 no entry sign|⭕ heavy large circle'],
];

export interface EmojiEntry {
  emoji: string;
  /** What it is called, read by a screen reader. */
  name: string;
  /** More words it is found by. */
  words: string;
  /** What is sent and stored: the shortcode of the first ten, else the emoji itself. */
  code: string;
}

const CODES = new Map(Object.entries(COMMENT_REACTIONS).map(([code, emoji]) => [emoji, code]));
const entryOf = (emoji: string, code: string, text: string): EmojiEntry => {
  const [name = '', words = ''] = text.split(';');
  return { emoji, name, words, code };
};
const QUICK_NAMES: Readonly<Record<string, string>> = { '+1': 'thumbs up;yes like agree', '-1': 'thumbs down;no dislike', heart: 'red heart;love', tada: 'party popper;celebrate', eyes: 'eyes;looking', fire: 'fire;hot', joy: 'face with tears of joy;laugh lol', thinking: 'thinking face;hmm', check: 'check mark;done yes', rocket: 'rocket;ship launch' };

/** The groups in the picker's order, the ten with a shortcode first. */
export const EMOJI_GROUPS: readonly { name: string; entries: readonly EmojiEntry[] }[] = [
  { name: 'Often used', entries: Object.entries(COMMENT_REACTIONS).map(([code, emoji]) => entryOf(emoji, code, QUICK_NAMES[code] ?? code)) },
  ...LIST.map(([name, emoji]) => ({
    name,
    entries: emoji
      .split('|')
      .map((entry) => {
        const space = entry.indexOf(' ');
        return entryOf(entry.slice(0, space), entry.slice(0, space), entry.slice(space + 1));
      })
      .filter((entry) => !CODES.has(entry.emoji)),
  })),
];

const KNOWN: ReadonlySet<string> = new Set(EMOJI_GROUPS.flatMap((group) => group.entries.map((entry) => entry.code)));

/** Whether a comment can be reacted with this: a shortcode or an emoji of the list. */
export function isReaction(code: string): boolean {
  return KNOWN.has(code);
}

/** The groups narrowed to the emoji whose name has every word looked for (each from the start of a word); groups left empty are left out. */
export function searchEmoji(query: string): { name: string; entries: readonly EmojiEntry[] }[] {
  const words = query.toLowerCase().split(/[\s:_]+/).filter(Boolean);
  if (words.length === 0) return [...EMOJI_GROUPS];
  return EMOJI_GROUPS.map((group) => ({
    name: group.name,
    entries: group.entries.filter((entry) => entry.emoji === query.trim() || words.every((word) => ` ${entry.name.replace(/-/g, ' ')} ${entry.name} ${entry.words} ${entry.code}`.includes(` ${word}`))),
  })).filter((group) => group.entries.length > 0);
}
