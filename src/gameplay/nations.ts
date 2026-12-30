// Five Test elevens and one from different times and places. Every player is a character of the game's own. His name
// and his way of playing may be a nod to a famous cricketer, but nobody here has a real man's name, number or face.
// Hands, arm, speeds and skills are set here on the scale of teams.ts.
// Colours are national ones, and nobody wears a board's crest.
//
// The order is the batting order, and a player's id is his place in it, as everywhere else.
import { paceBowler, spinBowler } from '../physics/cricket-bowling.ts';
import type { BowlerProfile, DeliveryKind } from '../physics/cricket-bowling.ts';
import type { Player, Team } from './teams.ts';

export const DISCLAIMER = 'Fictional players. Some names and ways of playing are a nod to famous cricketers; none of them, and no cricket board, is connected with this game or endorses it.';

/** name (* bats left, + keeps wicket), signature, shirt number; bat, power, attack (how often he goes after the ball), field; bowling; height in metres; look; how he plays */
type Row = [name: string, signature: string, number: number, bat: number, power: number, attack: number, field: number, bowl: string | null, height: number, look: string, note: string];

/** What the spinners have up their sleeve; everybody who bowls seam has the whole of the book. */
const OFFSPIN: readonly DeliveryKind[] = ['offbreak', 'armball', 'topspinner', 'slider'];
const SPIN: Record<string, readonly DeliveryKind[]> = { iyengar: ['offbreak', 'armball', 'carrom', 'topspinner', 'slider'], fenn: ['legbreak', 'googly', 'topspinner'], weir: ['legbreak', 'googly', 'topspinner'], gokhale: ['legbreak', 'googly', 'topspinner'], kandasamy: ['offbreak', 'doosra', 'topspinner', 'armball'] };

/** bowl: "pace|finger|wrist speed r|l accuracy movement stamina"; look: "skin build beard hair colour face seed dress", the build with his waist after a ~ (-1 narrow hips under broad shoulders, 1 thick about the middle), the beard with an m where there is a moustache worth the name, the face as in figure-people.ts, the seed for freckles and other small things, the dress (0-99) for sleeves, jumper and cap */
function eleven(rows: readonly Row[]): Player[] {
  return rows.map(([raw, signature, number, bat, power, attack, field, bowl, height, look, note], id) => {
    const name = raw.replace(/[*+]/g, ''), [skin, build, beard, hair, hairColor, person, grain, dress] = look.split(' '), seed = +grain, [bulk, waist = '0'] = build.split('~'), r = (k: number): number => ((seed * (k * 2 + 3)) % 997) / 997;
    let profile: BowlerProfile | null = null;
    if (bowl) {
      const [style, speed, arm, accuracy, movement, stamina] = bowl.split(' '), o = { signature, arm: arm === 'l' ? 'left' as const : 'right' as const, pace: +speed, accuracy: +accuracy, movement: +movement, stamina: +stamina };
      profile = style === 'pace' ? paceBowler({ ...o, releaseZ: 1.03 + height * 0.62 }) : spinBowler(style as 'finger' | 'wrist', { ...o, repertoire: SPIN[signature] ?? OFFSPIN, releaseZ: 0.92 + height * 0.62 });
    }
    return {
      id, signature, note, name, short: name.slice(name.indexOf(' ') + 1), number, hand: raw.includes('*') ? 'left' : 'right', bat, power, attack, bowl: profile, field,
      pace: 0.35 + field * 0.4 + r(4) * 0.2, arm: 0.45 + r(5) * 0.3 + (profile?.style === 'pace' ? 0.2 : 0.05), keeper: raw.includes('+'),
      look: { seed, skin: +skin, build: +bulk, waist: +waist, beard: +beard.replace('m', ''), moustache: beard.endsWith('m') ? 1 : 0, hair, hairColor, height: height / 1.79, female: false, shades: r(6) > 0.75, person, dress: +dress },
    };
  });
}

export const NATIONS: readonly Team[] = [
  {
    id: 'ind', name: 'India', short: 'IND', nation: true, captain: { id: 1, bold: 0.6 },
    colours: { shirt: '#1f5fb0', trim: '#e8842c', trousers: '#1b4f94', cap: '#17285c', helmet: '#15244f', pads: '#1c4e96', gloves: '#2360b4', accent: '#e58a34' },
    players: eleven([
      ['Yashvir Jaiswar*', 'tandon', 27, 0.9, 0.82, 0.64, 0.82, null, 1.8, '1.3 .42~-.3 .3 textured #14100e a02 63839 94', 'Drives hard through cover, then goes after spin over long-on.'],
      ['Rohan Sharda', 'deshmukh', 36, 0.87, 0.82, 0.56, 0.78, null, 1.73, '1.45 .66~.5 .66 textured #14100e d04+a06*0.35 3493 79', 'All the time in the world: late hands, and the smoothest pull there is.'],
      ['Shubham Ghill', 'mehra', 31, 0.88, 0.7, 0.5, 0.83, null, 1.78, '1.2 .4~-.3 .68 quiff #14100e a09 60217 65', 'Upright and still: straight drives on the up and a short-arm jab of a pull.'],
      ['Viraj Kohri', 'khurana', 52, 0.93, 0.7, 0.5, 0.88, null, 1.75, '1.15 .5~-.6 .75 quiff #14100e a01 73011 10', 'Long stride into the cover drive, wrists through mid-wicket, twos run hard.'],
      ['KR Raghul', 'nambiar', 24, 0.87, 0.66, 0.42, 0.88, null, 1.8, '1.25 .46~-.5 .76 quiff #14100e a04 4844 24', 'Side-on and compact: leaves well, plays late, cuts square.'],
      ['Rishav Panth*+', 'thakkar', 29, 0.87, 0.9, 0.84, 0.89, null, 1.7, '1.25 .6~.3 .4 textured #120e0d a07+d03*0.35 22320 33', 'Counter-attacks from anywhere: tumbling scoops, one hand off the bat, charges at spin.'],
      ['Ravinder Jareja*', 'vora', 47, 0.81, 0.72, 0.5, 0.97, 'finger 92 l .93 .78 .95', 1.73, '1.5 .44~-.4 .76m parted #14100e d04+a04*0.4 56516 45', 'Patient left-hander; quick left-arm spin at the stumps, over after over.'],
      ['Ravi Ashvin', 'iyengar', 83, 0.67, 0.56, 0.46, 0.7, 'finger 86 r .93 .97 .92', 1.88, '1.55 .54~.15 .5 parted #100c0b a06+a02*0.45 51756 78', 'Drift, dip and a carrom ball; round the wicket to left-handers.'],
      ['Mohsin Shammi', 'ansari', 58, 0.3, 0.72, 0.74, 0.62, 'pace 140 r .9 .93 .78', 1.78, '1.5 .56~.15 .7 textured #100c0b a09+d03*0.45 78911 45', 'Seam bolt upright, top of off, and it nips either way.'],
      ['Mahmood Siraz', 'qureshi', 68, 0.17, 0.42, 0.5, 0.66, 'pace 140 r .85 .82 .88', 1.78, '1.5 .44~-.3 .66 textured #100c0b d03+a06*0.3 17047 88', 'Wobble seam that skids on at the pads and the stumps.'],
      ['Jasmeet Bhumra', 'kapadia', 41, 0.2, 0.5, 0.56, 0.68, 'pace 143 r .96 .96 .8', 1.78, '1.55 .44~-.2 .64 crop #100c0b a06+a04*0.3 68598 65', 'A few short steps and a stiff arm: in-duckers, yorkers, an off-cutter that stops.'],
    ]),
  },
  {
    id: 'aus', name: 'Australia', short: 'AUS', nation: true, captain: { id: 7, bold: 0.62 },
    colours: { shirt: '#d9a92e', trim: '#1f4a35', trousers: '#c4982a', cap: '#1f4a35', helmet: '#1b4230', pads: '#cf9f2a', gloves: '#d8a930', accent: '#d9a92e' },
    players: eleven([
      ['Osman Khawar*', 'kazmi', 15, 0.87, 0.62, 0.42, 0.72, null, 1.77, '1.9 .44~-.1 .6 crop #14100e a06+a07*0.4 72227 20', 'Unhurried: deep in the crease, clips, cuts and a reverse sweep.'],
      ['Travers Heard*', 'tanner', 9, 0.87, 0.85, 0.82, 0.8, 'finger 84 r .66 .62 .8', 1.79, '.7 .58~.3 .5m textured #6b4a30 b03+b05*0.35 47792 10', 'Cuts and slaps any width square of the wicket, from ball one.'],
      ['Marius Labuscagne', 'fenn', 28, 0.88, 0.6, 0.46, 0.88, 'wrist 84 r .6 .7 .75', 1.8, '.6 .48 .25 parted #8a6540 b08+b01*0.3 97033 30', 'Busy at the crease: big leaves, late hands, nudges into gaps.'],
      ['Stephen Smythe', 'weir', 26, 0.94, 0.66, 0.5, 0.95, 'wrist 82 r .54 .72 .7', 1.76, '.4 .48 .35 crop #b08a58 b08+b05*0.4 14232 95', 'Shuffles right across the stumps and works the straight ball to leg.'],
      ['Camden Greene', 'marlow', 61, 0.81, 0.78, 0.5, 0.94, 'pace 138 r .8 .72 .62', 1.98, '.45 .62~-.3 .2 quiff #a57f4c b05+b08*0.45 76898 21', 'Very tall: stands up and drives; steep bounce as the extra seamer.'],
      ['Mitchel Marsden', 'brannigan', 35, 0.8, 0.95, 0.74, 0.78, 'pace 134 r .74 .72 .55', 1.93, '.7 .82~-.2 .5 crop #7a5a3a b05+b07*0.35 13511 70', 'Hits long and straight, and is not shy about it.'],
      ['Aidan Gilcrest*+', 'fairley', 12, 0.88, 0.94, 0.8, 0.94, null, 1.86, '.7 .5~-.3 .2 parted #4a3626 b01+b08*0.35 93055 9', 'Holds the end of the handle and swings right through the line, whatever the score is.'],
      ['Patrick Cummings', 'hargrave', 54, 0.5, 0.66, 0.54, 0.74, 'pace 142 r .94 .8 .92', 1.92, '.6 .6~-.4 .4 parted #6b4a30 b01+b03*0.35 14632 96', 'Hard length, top of off, all day, with a bouncer that follows you.'],
      ['Mitch Starke*', 'keogh', 47, 0.46, 0.74, 0.7, 0.68, 'pace 146 l .83 .96 .82', 1.97, '.5 .56~-.3 .5 quiff #3f2f24 b07+b03*0.3 19483 12', 'Left-arm, fast and full: late swing into the pads and the base of middle.'],
      ['Nate Lyons', 'cutler', 19, 0.26, 0.44, 0.5, 0.66, 'finger 88 r .93 .92 .97', 1.81, '.7 .5 .45 bald #7a5a3a b03+b07*0.4 9137 83', 'Over-spun off breaks that climb from outside off.'],
      ['Joss Hazelwood*', 'lockhart', 73, 0.2, 0.4, 0.4, 0.62, 'pace 138 r .96 .74 .86', 1.96, '.5 .58~-.2 .5 parted #5a4230 b07+b01*0.4 83299 40', 'Six balls an over on the same spot, just outside off.'],
    ]),
  },
  {
    id: 'eng', name: 'England', short: 'ENG', nation: true, captain: { id: 5, bold: 0.95 },
    colours: { shirt: '#22407a', trim: '#b9383a', trousers: '#1d3768', cap: '#16233f', helmet: '#142038', pads: '#1f3a6e', gloves: '#27498a', accent: '#b9444a' },
    players: eleven([
      ['Alasdair Cookson*', 'wyndham', 14, 0.93, 0.56, 0.32, 0.86, null, 1.88, '.6 .54~-.2 .25 parted #7a5a3a b01+b05*0.4 66489 96', 'Leaves all day long, then cuts, pulls and clips whatever comes to him.'],
      ['Benji Duckitt*', 'dunmore', 29, 0.87, 0.74, 0.8, 0.8, null, 1.7, '.55 .56~.4 .6 crop #6b4a30 b05+b03*0.4 80156 58', 'Leaves next to nothing: cuts, sweeps and scores fast.'],
      ['Olly Popham', 'ashdown', 51, 0.83, 0.64, 0.62, 0.87, null, 1.75, '.35 .42 .2 textured #9a7040 b08 30928 94', 'Quick feet and busy hands: punches square off the back foot.'],
      ['Joel Roote', 'prescott', 34, 0.95, 0.64, 0.54, 0.9, 'finger 84 r .68 .7 .8', 1.83, '.5 .42~-.2 .2 parted #a5793f b08+b03*0.35 45703 23', 'Plays it late and fine: dabs, sweeps, and never the same end twice.'],
      ['Harvey Brooke', 'radley', 71, 0.92, 0.88, 0.8, 0.9, null, 1.8, '.6 .6~.1 .45 crop #8a5a34 b05 2253 98', 'Still head, fast hands: hits good balls on the up and over the top.'],
      ['Benn Stoakes*', 'garrick', 43, 0.84, 0.92, 0.62, 0.92, 'pace 137 r .83 .8 .74', 1.85, '.5 .7~-.4 .76 crop #a0622f b07+b05*0.35 66162 79', 'Digs in, then goes big; long hostile spells with the ball.'],
      ['Jamey Smithson+', 'fenwick', 63, 0.83, 0.86, 0.72, 0.88, null, 1.8, '.7 .54 .35 textured #5a4230 b03 46377 70', 'Takes on the short ball and hits spin a long way straight.'],
      ['Kris Woakley', 'copley', 27, 0.65, 0.62, 0.5, 0.76, 'pace 134 r .9 .9 .74', 1.87, '.5 .52~-.2 .64 crop #7d5233 b07 93268 26', 'Nags outside off and swings the new ball away late.'],
      ['Guy Atkins', 'tarrant', 58, 0.52, 0.72, 0.62, 0.7, 'pace 140 r .86 .78 .74', 1.88, '.6 .56~-.1 .35 parted #6b4a30 b03+b08*0.4 7802 13', 'An easy run-up, skiddy pace and a full length.'],
      ['Joffre Archard', 'winter', 46, 0.3, 0.66, 0.66, 0.76, 'pace 146 r .87 .8 .7', 1.91, '4.4 .5~-.4 .5 coils #0f0c0b c03+c02*0.35 91743 76', 'Strolls in and bowls fast: a late bouncer and a sharp cutter.'],
      ['Shoeb Basheer', 'mirza', 91, 0.12, 0.34, 0.4, 0.58, 'finger 84 r .8 .84 .85', 1.95, '1.6 .42~-.2 .68 textured #14100e a09+a02*0.4 44965 66', 'A very high release: off breaks that drop and bounce.'],
    ]),
  },
  {
    id: 'rsa', name: 'South Africa', short: 'RSA', nation: true, captain: { id: 3, bold: 0.5 },
    colours: { shirt: '#1f7a4c', trim: '#e2c04a', trousers: '#1b6a42', cap: '#14503a', helmet: '#124632', pads: '#1c6d44', gloves: '#237f50', accent: '#2f9a63' },
    players: eleven([
      ['Ayden Markham', 'lategan', 13, 0.86, 0.76, 0.6, 0.9, 'finger 84 r .62 .6 .7', 1.86, '.8 .52~-.3 .4 parted #5a4230 b01+b07*0.3 32066 85', 'High elbow, textbook drives, punishing when it is full.'],
      ['Rian Rickleton*', 'holloway', 36, 0.84, 0.76, 0.58, 0.8, null, 1.8, '.7 .6~.4 .45 crop #7a5a3a b05+b01*0.3 20085 28', 'Strong off the back foot: cuts and pulls anything short.'],
      ['Jaco Kallas', 'steenkamp', 51, 0.94, 0.74, 0.42, 0.93, 'pace 133 r .82 .78 .7', 1.85, '.7 .68~.3 .3 parted #8d6436 b08+b07*0.35 50689 32', 'Upright, high elbow, the straightest of bats; and wobble seam on a nagging length.'],
      ['Themba Bavula', 'mabena', 28, 0.87, 0.52, 0.4, 0.86, null, 1.64, '4.3 .5~.2 .45 coils #0f0c0b c03 7032 6', 'Low and compact: leaves, cuts, pulls, and is very hard to shift.'],
      ['AJ De Villers', 'cilliers', 59, 0.94, 0.97, 0.7, 0.96, null, 1.83, '.8 .58~-.4 .2 textured #8a6540 b08+b05*0.25 93974 13', 'Moves as the bowler jumps and hits the same ball to any part of the ground.'],
      ['Davey Beddingham', 'croft', 42, 0.82, 0.68, 0.56, 0.86, null, 1.83, '.8 .5~-.1 .3 parted #4a3626 b03+b01*0.35 58709 84', 'An open stance and quick hands square of the wicket.'],
      ['Kyler Verrayne+', 'marais', 19, 0.79, 0.64, 0.54, 0.91, null, 1.75, '.8 .46~-.1 .5 crop #6b4a30 b07+b08*0.3 5296 72', 'Nimble keeper: sweeps well and likes a scrap.'],
      ['Marko Janssen', 'botma', 83, 0.63, 0.78, 0.64, 0.76, 'pace 140 l .85 .88 .72', 2.04, '.7 .5~-.4 .15 parted #9a7040 b05+b08*0.3 28587 58', 'Over two metres of left-arm swing and awkward bounce.'],
      ['Keshan Maharajh', 'naidoo', 47, 0.46, 0.7, 0.68, 0.72, 'finger 85 l .9 .85 .95', 1.79, '1.65 .58~.3 .5 parted #110d0c d03+a07*0.35 51175 75', 'Slow left-arm with a smooth action: loops it and holds an end.'],
      ['Kagisho Rabata', 'molefe', 34, 0.32, 0.6, 0.6, 0.72, 'pace 143 r .91 .88 .84', 1.91, '3.9 .56~-.4 .4 crop #0f0c0b c02 44851 74', 'Smooth and fast: away swing at off stump and a nasty bouncer.'],
      ['Lunga Ngindi', 'zondi', 56, 0.13, 0.42, 0.5, 0.6, 'pace 137 r .84 .8 .7', 1.93, '4.2 .72~.4 .6 crop #0f0c0b c02+c03*0.45 8068 9', 'A heavy ball on a hard length, and a slower one that dips.'],
    ]),
  },
  {
    id: 'nzl', name: 'New Zealand', short: 'NZL', nation: true, captain: { id: 0, bold: 0.52 },
    colours: { shirt: '#22272b', trim: '#c8ced3', trousers: '#1d2226', cap: '#15181b', helmet: '#15181b', pads: '#1f2428', gloves: '#2a3035', accent: '#8d959c' },
    players: eleven([
      ['Tommy Lathom*', 'calder', 17, 0.86, 0.6, 0.44, 0.91, null, 1.78, '.5 .48 .3 parted #7a5a3a b08+b01*0.4 15841 0', 'Leaves well, clips off the legs and sweeps spin.'],
      ['Devan Conaway*', 'loxley', 42, 0.87, 0.66, 0.46, 0.84, null, 1.82, '.7 .52 .55 crop #6b4a30 b03+b07*0.3 24135 44', 'Quiet hands, straight drives, and at home against spin.'],
      ['Kayne Williamsen', 'harrow', 36, 0.95, 0.58, 0.44, 0.9, null, 1.73, '.5 .44~-.1 .74 parted #8d6436 b07+b08*0.35 25034 27', 'Plays later than anybody: soft hands, dabs to third, back-foot punches.'],
      ['Rachit Ravindran*', 'bhandari', 53, 0.87, 0.74, 0.58, 0.85, 'finger 84 l .7 .7 .8', 1.78, '1.35 .42~-.3 .3 textured #14100e a02+a07*0.35 3154 3', 'Time to spare: cover drives on the up; tidy left-arm spin.'],
      ['Darrell Mitchelson', 'pryce', 31, 0.87, 0.82, 0.56, 0.88, 'pace 127 r .7 .62 .6', 1.9, '.6 .7~-.1 .5 crop #7d5233 b05+b07*0.3 12615 51', 'Walks at the seamers and lofts spin straight back over their heads.'],
      ['Thom Blundall+', 'tully', 14, 0.79, 0.64, 0.52, 0.9, null, 1.75, '.6 .5 .4 parted #5a4230 b01+b03*0.4 73377 63', 'Cuts and pulls, and is calmest when wickets are down.'],
      ['Glyn Philips', 'maddox', 49, 0.81, 0.9, 0.72, 1, 'finger 87 r .75 .7 .85', 1.8, '.9 .64~-.5 .35 textured #7a5a3a b03+b05*0.4 25107 68', 'A fierce cutter who flies at gully; off breaks as well.'],
      ['Mitch Santer*', 'beckwith', 68, 0.68, 0.68, 0.52, 0.86, 'finger 84 l .88 .8 .92', 1.86, '.5 .46~-.2 .2 parted #6b4a30 b08+b03*0.3 45651 38', 'Slow left-arm: changes of pace, always on a length.'],
      ['Matty Hendry', 'holt', 33, 0.48, 0.74, 0.76, 0.76, 'pace 137 r .92 .88 .84', 1.9, '.5 .56~-.2 .35 crop #6e4a2e b05+b01*0.4 24729 61', 'Close to the stumps, seam upright, just enough away movement.'],
      ['Kylan Jameson', 'drummond', 81, 0.5, 0.66, 0.56, 0.72, 'pace 135 r .89 .88 .68', 2.03, '.6 .62~-.1 .35 quiff #7a5a3a b01+b05*0.3 66554 68', 'Very tall and full: swing, and bounce where there should be none.'],
      ['Willis O’Rorke', 'mccrae', 27, 0.12, 0.34, 0.4, 0.62, 'pace 143 r .84 .78 .74', 1.95, '.5 .5~-.3 .15 textured #8a6540 b08+b05*0.35 59162 3', 'Tall and quick: hits the pitch hard and makes it rear.'],
    ]),
  },
  // no country at all: eleven from different times and places, in green, cream and gold of their own
  {
    id: 'grt', name: 'All-Time Greats', short: 'GRT', nation: true, captain: { id: 3, bold: 0.68 },
    colours: { shirt: '#14402f', trim: '#eadcb4', trousers: '#113727', cap: '#0f3325', helmet: '#0e3023', pads: '#15402f', gloves: '#1c4f3b', accent: '#cfa84c' },
    players: eleven([
      ['Virinder Sehwal', 'dhariwal', 21, 0.91, 0.88, 0.9, 0.72, 'finger 84 r .68 .66 .75', 1.7, '1.45 .64~.5 .2 crop #14100e d04+d03*0.35 25394 77', 'Still feet, still head and a free swing: anything with width goes, first ball or last.'],
      ['Sachit Tendolkar', 'gokhale', 23, 0.98, 0.74, 0.58, 0.82, 'wrist 82 r .62 .82 .7', 1.65, '1.35 .52~.2 .1 curly #110d0c a02+a07*0.4 59447 67', 'Perfect balance and a heavy bat: the straight drive that needs no follow-through.'],
      ['Rahil Dravin', 'shenoy', 35, 0.95, 0.58, 0.32, 0.92, null, 1.8, '1.3 .46~-.2 .14 parted #120e0d a07 5295 3', 'High elbow, soft hands, all the patience there is; late and wristy off the pads.'],
      ['Rikki Pontin', 'kirwan', 46, 0.94, 0.8, 0.64, 0.97, null, 1.75, '.95 .52~-.1 .12 textured #4a3018 b01 87093 4', 'A big stride forward, then rocks back and pulls the short ball in front of square.'],
      ['Kumara Sangakera*+', 'wijeratne', 28, 0.95, 0.74, 0.54, 0.9, null, 1.79, '1.8 .48 .2 parted #110d0c d03+a02*0.45 72053 39', 'The cover drive on one knee, wrists through the leg side, and never in a hurry.'],
      ['Yuvaraj Singha*', 'grewal', 56, 0.84, 0.95, 0.72, 0.92, 'finger 82 l .76 .66 .8', 1.85, '1.25 .56~.1 .35 quiff #14100e a01+a09*0.4 96720 49', 'A high, loose backlift and a full swing: picks length up over mid-wicket.'],
      ['Glen Maxfield', 'hollis', 17, 0.79, 0.95, 0.9, 0.96, 'finger 86 r .76 .62 .85', 1.8, '.7 .64~.2 .5 textured #6b4a30 b03+b07*0.35 91315 83', 'Reverse sweeps, scoops and switches: no field covers all of it.'],
      ['Kieran Pollart', 'maynard', 87, 0.75, 1, 0.86, 0.94, 'pace 127 r .74 .64 .6', 1.96, '3.9 .86~.1 .5 crop #0f0c0b c02+c03*0.35 81257 25', 'A wide, still base and a huge arc through the line; cutters into the pitch.'],
      ['Waseem Akrum*', 'sherwani', 9, 0.5, 0.78, 0.7, 0.72, 'pace 144 l .93 .98 .86', 1.91, '1.4 .54~-.4 .14 quiff #120e0d a09+a07*0.4 44350 28', 'A short brisk run and a whip of the left arm: swings the new ball, then the old one more.'],
      ['Glynn McGarth', 'hathaway', 66, 0.09, 0.3, 0.32, 0.68, 'pace 134 r .99 .86 .95', 1.95, '.45 .5~-.3 .06 parted #a5793f b08 46099 85', 'Upright, high arm, off stump: the same ball until somebody makes a mistake.'],
      ['Muthu Muralidhar', 'kandasamy', 13, 0.18, 0.5, 0.82, 0.76, 'finger 85 r .95 1 .98', 1.7, '2.3 .5~.3 .16 crop #100c0b a06+d03*0.45 99609 93', 'Open chest and a wrist like rubber: big off breaks, and one that goes the other way.'],
    ]),
  },
];
