// Five Test elevens and one of all-time greats. The names are of real cricketers and describe a way of playing: hands, arm,
// speeds and skills are set from Test records and reputation on the scale of teams.ts, as judged by the makers of this game.
// Faces are the game's own, colours are national ones, and nobody wears a board's crest. An unofficial simulation.
//
// The order is the batting order, and a player's id is his place in it, as everywhere else.
import { hashString } from '../core/math.ts';
import { paceBowler, spinBowler } from '../physics/cricket-bowling.ts';
import type { BowlerProfile, DeliveryKind } from '../physics/cricket-bowling.ts';
import type { Player, Team } from './teams.ts';

export const DISCLAIMER = 'Unofficial simulation. Players’ names are used to describe playing styles; not connected with or endorsed by any player or cricket board.';

/** name (* bats left, + keeps wicket), signature, shirt number; bat, power, attack (how often he goes after the ball), field; bowling; height in metres; look; how he plays */
type Row = [name: string, signature: string, number: number, bat: number, power: number, attack: number, field: number, bowl: string | null, height: number, look: string, note: string];

/** What the spinners have up their sleeve; everybody who bowls seam has the whole of the book. */
const OFFSPIN: readonly DeliveryKind[] = ['offbreak', 'armball', 'topspinner', 'slider'];
const SPIN: Record<string, readonly DeliveryKind[]> = { ashwin: ['offbreak', 'armball', 'carrom', 'topspinner', 'slider'], labuschagne: ['legbreak', 'googly', 'topspinner'], smith: ['legbreak', 'googly', 'topspinner'], tendulkar: ['legbreak', 'googly', 'topspinner'], muralitharan: ['offbreak', 'doosra', 'topspinner', 'armball'] };

/** bowl: "pace|finger|wrist speed r|l accuracy movement stamina"; look: "skin build beard hair colour face", the face only where it matters (figure-people.ts) */
function eleven(rows: readonly Row[]): Player[] {
  return rows.map(([raw, signature, number, bat, power, attack, field, bowl, height, look, note], id) => {
    const name = raw.replace(/[*+]/g, ''), seed = hashString(signature + name) % 100000, r = (k: number): number => ((seed * (k * 2 + 3)) % 997) / 997;
    const [skin, build, beard, hair, hairColor, person] = look.split(' ');
    let profile: BowlerProfile | null = null;
    if (bowl) {
      const [style, speed, arm, accuracy, movement, stamina] = bowl.split(' '), o = { signature, arm: arm === 'l' ? 'left' as const : 'right' as const, pace: +speed, accuracy: +accuracy, movement: +movement, stamina: +stamina };
      profile = style === 'pace' ? paceBowler({ ...o, releaseZ: 1.03 + height * 0.62 }) : spinBowler(style as 'finger' | 'wrist', { ...o, repertoire: SPIN[signature] ?? OFFSPIN, releaseZ: 0.92 + height * 0.62 });
    }
    return {
      id, signature, note, name, short: name.slice(name.indexOf(' ') + 1), number, hand: raw.includes('*') ? 'left' : 'right', bat, power, attack, bowl: profile, field,
      pace: 0.35 + field * 0.4 + r(4) * 0.2, arm: 0.45 + r(5) * 0.3 + (profile?.style === 'pace' ? 0.2 : 0.05), keeper: raw.includes('+'),
      look: { seed, skin: +skin, build: +build, beard: +beard, hair, hairColor, height: height / 1.79, female: false, shades: r(6) > 0.75, person },
    };
  });
}

export const NATIONS: readonly Team[] = [
  {
    id: 'ind', name: 'India', short: 'IND', nation: true, captain: { id: 1, bold: 0.6 },
    colours: { shirt: '#1f5fb0', trim: '#e8842c', trousers: '#1b4f94', cap: '#17285c', helmet: '#15244f', pads: '#eef0f3', gloves: '#eceef1', accent: '#e58a34' },
    players: eleven([
      ['Yashasvi Jaiswal*', 'jaiswal', 64, 0.9, 0.82, 0.64, 0.82, null, 1.77, '1.6 .42 .3 textured #14100e a02', 'Drives hard through cover, then goes after spin over long-on.'],
      ['Rohit Sharma', 'rohit', 45, 0.87, 0.82, 0.56, 0.78, null, 1.73, '1.9 .66 .66 textured #14100e d04+a06*0.35', 'All the time in the world: late hands, and the smoothest pull there is.'],
      ['Shubman Gill', 'gill', 77, 0.88, 0.7, 0.5, 0.83, null, 1.78, '1.45 .4 .68 quiff #14100e a09', 'Upright and still: straight drives on the up and a short-arm jab of a pull.'],
      ['Virat Kohli', 'kohli', 18, 0.93, 0.7, 0.5, 0.88, null, 1.75, '1.2 .5 .34 quiff #14100e a01', 'Long stride into the cover drive, wrists through mid-wicket, twos run hard.'],
      ['KL Rahul', 'rahul', 1, 0.87, 0.66, 0.42, 0.88, null, 1.8, '1.55 .46 .76 quiff #14100e a04', 'Side-on and compact: leaves well, plays late, cuts square.'],
      ['Rishabh Pant*+', 'pant', 17, 0.87, 0.9, 0.84, 0.89, null, 1.7, '1.4 .55 .4 textured #120e0d a07+d03*0.35', 'Counter-attacks from anywhere: tumbling scoops, one hand off the bat, charges at spin.'],
      ['Ravindra Jadeja*', 'jadeja', 8, 0.81, 0.72, 0.5, 0.97, 'finger 92 l .93 .78 .95', 1.73, '2 .44 .72 parted #14100e d04+a04*0.4', 'Patient left-hander; quick left-arm spin at the stumps, over after over.'],
      ['Ravichandran Ashwin', 'ashwin', 99, 0.67, 0.56, 0.46, 0.7, 'finger 86 r .93 .97 .92', 1.88, '2 .54 .5 parted #100c0b a06+a02*0.45', 'Drift, dip and a carrom ball; round the wicket to left-handers.'],
      ['Mohammed Shami', 'shami', 11, 0.3, 0.72, 0.74, 0.62, 'pace 140 r .9 .93 .78', 1.78, '1.9 .56 .7 textured #100c0b a09+d03*0.45', 'Seam bolt upright, top of off, and it nips either way.'],
      ['Mohammed Siraj', 'siraj', 73, 0.17, 0.42, 0.5, 0.66, 'pace 140 r .85 .82 .88', 1.78, '1.9 .44 .66 textured #100c0b d03+a06*0.3', 'Wobble seam that skids on at the pads and the stumps.'],
      ['Jasprit Bumrah', 'bumrah', 93, 0.2, 0.5, 0.56, 0.68, 'pace 143 r .96 .96 .8', 1.78, '1.85 .44 .6 crop #100c0b a06+a04*0.3', 'A few short steps and a stiff arm: in-duckers, yorkers, an off-cutter that stops.'],
    ]),
  },
  {
    id: 'aus', name: 'Australia', short: 'AUS', nation: true, captain: { id: 7, bold: 0.62 },
    colours: { shirt: '#d9a92e', trim: '#1f4a35', trousers: '#c4982a', cap: '#1f4a35', helmet: '#1b4230', pads: '#f0efe8', gloves: '#eeede6', accent: '#d9a92e' },
    players: eleven([
      ['Usman Khawaja*', 'khawaja', 1, 0.87, 0.62, 0.42, 0.72, null, 1.77, '1.9 .44 .6 crop #14100e a06+a07*0.4', 'Unhurried: deep in the crease, clips, cuts and a reverse sweep.'],
      ['Travis Head*', 'head', 62, 0.87, 0.85, 0.82, 0.8, 'finger 84 r .66 .62 .8', 1.79, '.7 .58 .66 textured #6b4a30 b03+b05*0.35', 'Cuts and slaps any width square of the wicket, from ball one.'],
      ['Marnus Labuschagne', 'labuschagne', 33, 0.88, 0.6, 0.46, 0.88, 'wrist 84 r .6 .7 .75', 1.8, '.6 .48 .25 parted #8a6540 b08+b01*0.3', 'Busy at the crease: big leaves, late hands, nudges into gaps.'],
      ['Steve Smith', 'smith', 49, 0.94, 0.66, 0.5, 0.95, 'wrist 82 r .54 .72 .7', 1.76, '.4 .48 .35 crop #b08a58 b08+b05*0.4', 'Shuffles right across the stumps and works the straight ball to leg.'],
      ['Cameron Green', 'green', 42, 0.81, 0.78, 0.5, 0.94, 'pace 138 r .8 .72 .62', 1.98, '.45 .62 .2 quiff #a57f4c b05+b08*0.45', 'Very tall: stands up and drives; steep bounce as the extra seamer.'],
      ['Mitchell Marsh', 'marsh', 8, 0.8, 0.95, 0.74, 0.78, 'pace 134 r .74 .72 .55', 1.93, '.7 .82 .5 crop #7a5a3a b05+b07*0.35', 'Hits long and straight, and is not shy about it.'],
      ['Alex Carey*+', 'carey', 4, 0.79, 0.7, 0.6, 0.92, null, 1.82, '.7 .44 .2 parted #4a3626 b01+b08*0.35', 'Neat behind the stumps; sweeps both ways and keeps the score moving.'],
      ['Pat Cummins', 'cummins', 30, 0.5, 0.66, 0.54, 0.74, 'pace 142 r .94 .8 .92', 1.92, '.6 .6 .4 parted #6b4a30 b01+b03*0.35', 'Hard length, top of off, all day, with a bouncer that follows you.'],
      ['Mitchell Starc*', 'starc', 56, 0.46, 0.74, 0.7, 0.68, 'pace 146 l .83 .96 .82', 1.97, '.5 .56 .5 quiff #3f2f24 b07+b03*0.3', 'Left-arm, fast and full: late swing into the pads and the base of middle.'],
      ['Nathan Lyon', 'lyon', 67, 0.26, 0.44, 0.5, 0.66, 'finger 88 r .93 .92 .97', 1.81, '.7 .5 .45 bald #7a5a3a b03+b07*0.4', 'Over-spun off breaks that climb from outside off.'],
      ['Josh Hazlewood*', 'hazlewood', 38, 0.2, 0.4, 0.4, 0.62, 'pace 138 r .96 .74 .86', 1.96, '.5 .58 .5 parted #5a4230 b07+b01*0.4', 'Six balls an over on the same spot, just outside off.'],
    ]),
  },
  {
    id: 'eng', name: 'England', short: 'ENG', nation: true, captain: { id: 5, bold: 0.95 },
    colours: { shirt: '#22407a', trim: '#b9383a', trousers: '#1d3768', cap: '#16233f', helmet: '#142038', pads: '#eef0f2', gloves: '#eceef0', accent: '#b9444a' },
    players: eleven([
      ['Zak Crawley', 'crawley', 6, 0.81, 0.76, 0.64, 0.82, null, 1.96, '.6 .54 .25 parted #7a5a3a b01+b05*0.4', 'Tall, with a big stride: drives on the up through cover.'],
      ['Ben Duckett*', 'duckett', 17, 0.87, 0.74, 0.8, 0.8, null, 1.7, '.55 .56 .6 crop #6b4a30 b05+b03*0.4', 'Leaves next to nothing: cuts, sweeps and scores fast.'],
      ['Ollie Pope', 'pope', 80, 0.83, 0.64, 0.62, 0.87, null, 1.75, '.35 .42 .2 textured #9a7040 b08', 'Quick feet and busy hands: punches square off the back foot.'],
      ['Joe Root', 'root', 66, 0.95, 0.64, 0.54, 0.9, 'finger 84 r .68 .7 .8', 1.83, '.5 .42 .2 parted #a5793f b08+b03*0.35', 'Plays it late and fine: dabs, sweeps, and never the same end twice.'],
      ['Harry Brook', 'brook', 88, 0.92, 0.88, 0.8, 0.9, null, 1.8, '.6 .6 .45 crop #8a5a34 b05', 'Still head, fast hands: hits good balls on the up and over the top.'],
      ['Ben Stokes*', 'stokes', 55, 0.84, 0.92, 0.62, 0.92, 'pace 137 r .83 .8 .74', 1.85, '.5 .7 .76 crop #a0622f b07+b05*0.35', 'Digs in, then goes big; long hostile spells with the ball.'],
      ['Jamie Smith+', 'jsmith', 39, 0.83, 0.86, 0.72, 0.88, null, 1.8, '.7 .54 .35 textured #5a4230 b03', 'Takes on the short ball and hits spin a long way straight.'],
      ['Chris Woakes', 'woakes', 19, 0.65, 0.62, 0.5, 0.76, 'pace 134 r .9 .9 .74', 1.87, '.5 .52 .64 crop #7d5233 b07', 'Nags outside off and swings the new ball away late.'],
      ['Gus Atkinson', 'atkinson', 37, 0.52, 0.72, 0.62, 0.7, 'pace 140 r .86 .78 .74', 1.88, '.6 .56 .35 parted #6b4a30 b03+b08*0.4', 'An easy run-up, skiddy pace and a full length.'],
      ['Jofra Archer', 'archer', 22, 0.3, 0.66, 0.66, 0.76, 'pace 146 r .87 .8 .7', 1.91, '4.4 .5 .5 coils #0f0c0b c03+c02*0.35', 'Strolls in and bowls fast: a late bouncer and a sharp cutter.'],
      ['Shoaib Bashir', 'bashir', 67, 0.12, 0.34, 0.4, 0.58, 'finger 84 r .8 .84 .85', 1.95, '1.6 .42 .68 textured #14100e a09+a02*0.4', 'A very high release: off breaks that drop and bounce.'],
    ]),
  },
  {
    id: 'rsa', name: 'South Africa', short: 'RSA', nation: true, captain: { id: 3, bold: 0.5 },
    colours: { shirt: '#1f7a4c', trim: '#e2c04a', trousers: '#1b6a42', cap: '#14503a', helmet: '#124632', pads: '#eef0ec', gloves: '#ecefea', accent: '#2f9a63' },
    players: eleven([
      ['Aiden Markram', 'markram', 4, 0.86, 0.76, 0.6, 0.9, 'finger 84 r .62 .6 .7', 1.86, '.8 .52 .4 parted #5a4230 b01+b07*0.3', 'High elbow, textbook drives, punishing when it is full.'],
      ['Ryan Rickelton*', 'rickelton', 44, 0.84, 0.76, 0.58, 0.8, null, 1.8, '.7 .6 .45 crop #7a5a3a b05+b01*0.3', 'Strong off the back foot: cuts and pulls anything short.'],
      ['Wiaan Mulder', 'mulder', 24, 0.78, 0.66, 0.5, 0.84, 'pace 133 r .82 .78 .7', 1.85, '.7 .56 .3 parted #8d6436 b08+b07*0.35', 'Patient at the crease; wobble seam on a nagging length.'],
      ['Temba Bavuma', 'bavuma', 11, 0.87, 0.52, 0.4, 0.86, null, 1.64, '4.3 .5 .45 coils #0f0c0b c03', 'Low and compact: leaves, cuts, pulls, and is very hard to shift.'],
      ['Tristan Stubbs', 'stubbs', 30, 0.81, 0.86, 0.54, 0.9, null, 1.83, '.8 .58 .2 textured #8a6540 b08+b05*0.25', 'Stands tall and hits straight; patient when it is asked for.'],
      ['David Bedingham', 'bedingham', 5, 0.82, 0.68, 0.56, 0.86, null, 1.83, '.8 .5 .3 parted #4a3626 b03+b01*0.35', 'An open stance and quick hands square of the wicket.'],
      ['Kyle Verreynne+', 'verreynne', 97, 0.79, 0.64, 0.54, 0.91, null, 1.75, '.8 .46 .5 crop #6b4a30 b07+b08*0.3', 'Nimble keeper: sweeps well and likes a scrap.'],
      ['Marco Jansen', 'jansen', 70, 0.63, 0.78, 0.64, 0.76, 'pace 140 l .85 .88 .72', 2.04, '.7 .5 .15 parted #9a7040 b05+b08*0.3', 'Over two metres of left-arm swing and awkward bounce.'],
      ['Keshav Maharaj', 'maharaj', 16, 0.46, 0.7, 0.68, 0.72, 'finger 85 l .9 .85 .95', 1.79, '1.9 .58 .5 parted #110d0c d03+a07*0.35', 'Slow left-arm with a smooth action: loops it and holds an end.'],
      ['Kagiso Rabada', 'rabada', 25, 0.32, 0.6, 0.6, 0.72, 'pace 143 r .91 .88 .84', 1.91, '3.9 .56 .4 crop #0f0c0b c02', 'Smooth and fast: away swing at off stump and a nasty bouncer.'],
      ['Lungi Ngidi', 'ngidi', 22, 0.13, 0.42, 0.5, 0.6, 'pace 137 r .84 .8 .7', 1.93, '4.2 .72 .6 crop #0f0c0b c02+c03*0.45', 'A heavy ball on a hard length, and a slower one that dips.'],
    ]),
  },
  {
    id: 'nzl', name: 'New Zealand', short: 'NZL', nation: true, captain: { id: 0, bold: 0.52 },
    colours: { shirt: '#22272b', trim: '#c8ced3', trousers: '#1d2226', cap: '#15181b', helmet: '#15181b', pads: '#eef0f1', gloves: '#eceeef', accent: '#8d959c' },
    players: eleven([
      ['Tom Latham*', 'latham', 48, 0.86, 0.6, 0.44, 0.91, null, 1.78, '.5 .48 .3 parted #7a5a3a b08+b01*0.4', 'Leaves well, clips off the legs and sweeps spin.'],
      ['Devon Conway*', 'conway', 88, 0.87, 0.66, 0.46, 0.84, null, 1.82, '.7 .52 .55 crop #6b4a30 b03+b07*0.3', 'Quiet hands, straight drives, and at home against spin.'],
      ['Kane Williamson', 'williamson', 22, 0.95, 0.58, 0.44, 0.9, null, 1.73, '.5 .44 .74 parted #8d6436 b07+b08*0.35', 'Plays later than anybody: soft hands, dabs to third, back-foot punches.'],
      ['Rachin Ravindra*', 'ravindra', 8, 0.87, 0.74, 0.58, 0.85, 'finger 84 l .7 .7 .8', 1.78, '1.5 .42 .3 textured #14100e a02+a07*0.35', 'Time to spare: cover drives on the up; tidy left-arm spin.'],
      ['Daryl Mitchell', 'mitchell', 75, 0.87, 0.82, 0.56, 0.88, 'pace 127 r .7 .62 .6', 1.9, '.6 .7 .5 crop #7d5233 b05+b07*0.3', 'Walks at the seamers and lofts spin straight back over their heads.'],
      ['Tom Blundell+', 'blundell', 66, 0.79, 0.64, 0.52, 0.9, null, 1.75, '.6 .5 .4 parted #5a4230 b01+b03*0.4', 'Cuts and pulls, and is calmest when wickets are down.'],
      ['Glenn Phillips', 'phillips', 23, 0.81, 0.9, 0.72, 1, 'finger 87 r .75 .7 .85', 1.8, '.9 .64 .35 textured #7a5a3a b03+b05*0.4', 'A fierce cutter who flies at gully; off breaks as well.'],
      ['Mitchell Santner*', 'santner', 74, 0.68, 0.68, 0.52, 0.86, 'finger 84 l .88 .8 .92', 1.86, '.5 .46 .2 parted #6b4a30 b08+b03*0.3', 'Slow left-arm: changes of pace, always on a length.'],
      ['Matt Henry', 'henry', 21, 0.48, 0.74, 0.76, 0.76, 'pace 137 r .92 .88 .84', 1.9, '.5 .56 .35 crop #6e4a2e b05+b01*0.4', 'Close to the stumps, seam upright, just enough away movement.'],
      ['Kyle Jamieson', 'jamieson', 12, 0.5, 0.66, 0.56, 0.72, 'pace 135 r .89 .88 .68', 2.03, '.6 .62 .35 quiff #7a5a3a b01+b05*0.3', 'Very tall and full: swing, and bounce where there should be none.'],
      ['Will O’Rourke', 'orourke', 2, 0.12, 0.34, 0.4, 0.62, 'pace 143 r .84 .78 .74', 1.95, '.5 .5 .15 textured #8a6540 b08+b05*0.35', 'Tall and quick: hits the pitch hard and makes it rear.'],
    ]),
  },
  // no country at all: eleven from different times and places, in green, cream and gold of their own
  {
    id: 'grt', name: 'All-Time Greats', short: 'GRT', nation: true, captain: { id: 3, bold: 0.68 },
    colours: { shirt: '#14402f', trim: '#eadcb4', trousers: '#113727', cap: '#0f3325', helmet: '#0e3023', pads: '#f3eddc', gloves: '#f1ebd9', accent: '#cfa84c' },
    players: eleven([
      ['Virender Sehwag', 'sehwag', 44, 0.91, 0.88, 0.9, 0.72, 'finger 84 r .68 .66 .75', 1.7, '1.9 .64 .2 crop #14100e d04+d03*0.35', 'Still feet, still head and a free swing: anything with width goes, first ball or last.'],
      ['Sachin Tendulkar', 'tendulkar', 10, 0.98, 0.74, 0.58, 0.82, 'wrist 82 r .62 .82 .7', 1.65, '1.5 .52 .1 curly #110d0c a02+a07*0.4', 'Perfect balance and a heavy bat: the straight drive that needs no follow-through.'],
      ['Rahul Dravid', 'dravid', 19, 0.95, 0.58, 0.32, 0.92, null, 1.8, '1.4 .46 .14 parted #120e0d a07', 'High elbow, soft hands, all the patience there is; late and wristy off the pads.'],
      ['Ricky Ponting', 'ponting', 14, 0.94, 0.8, 0.64, 0.97, null, 1.75, '.95 .52 .12 textured #4a3018 b01', 'A big stride forward, then rocks back and pulls the short ball in front of square.'],
      ['Kumar Sangakkara*+', 'sangakkara', 11, 0.95, 0.74, 0.54, 0.9, null, 1.79, '1.8 .48 .2 parted #110d0c d03+a02*0.45', 'The cover drive on one knee, wrists through the leg side, and never in a hurry.'],
      ['Yuvraj Singh*', 'yuvraj', 12, 0.84, 0.95, 0.72, 0.92, 'finger 82 l .76 .66 .8', 1.85, '1.4 .5 .35 quiff #14100e a01+a09*0.4', 'A high, loose backlift and a full swing: picks length up over mid-wicket.'],
      ['Glenn Maxwell', 'maxwell', 32, 0.79, 0.95, 0.9, 0.96, 'finger 86 r .76 .62 .85', 1.8, '.7 .64 .5 textured #6b4a30 b03+b07*0.35', 'Reverse sweeps, scoops and switches: no field covers all of it.'],
      ['Kieron Pollard', 'pollard', 55, 0.75, 1, 0.86, 0.94, 'pace 127 r .74 .64 .6', 1.96, '3.9 .86 .5 crop #0f0c0b c02+c03*0.35', 'A wide, still base and a huge arc through the line; cutters into the pitch.'],
      ['Wasim Akram*', 'akram', 3, 0.5, 0.78, 0.7, 0.72, 'pace 144 l .93 .98 .86', 1.91, '1.4 .54 .14 quiff #120e0d a09+a07*0.4', 'A short brisk run and a whip of the left arm: swings the new ball, then the old one more.'],
      ['Glenn McGrath', 'mcgrath', 70, 0.09, 0.3, 0.32, 0.68, 'pace 134 r .99 .86 .95', 1.95, '.45 .5 .06 parted #a5793f b08', 'Upright, high arm, off stump: the same ball until somebody makes a mistake.'],
      ['Muttiah Muralitharan', 'muralitharan', 8, 0.18, 0.5, 0.82, 0.76, 'finger 85 r .95 1 .98', 1.7, '2.3 .5 .16 crop #100c0b a06+d03*0.45', 'Open chest and a wrist like rubber: big off breaks, and one that goes the other way.'],
    ]),
  },
];
