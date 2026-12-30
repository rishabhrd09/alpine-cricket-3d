// Four sides of invented players. Skills run 0..1; everything a player looks like and plays like follows from this file.
// The Test nations live in nations.ts and are found by the same lookups.
import { hashString } from '../core/math.ts';
import type { Hand } from '../physics/cricket-rules.ts';
import { paceBowler, spinBowler } from '../physics/cricket-bowling.ts';
import type { BowlerProfile } from '../physics/cricket-bowling.ts';
import { NATIONS } from './nations.ts';

export interface Player {
  id: number;
  name: string;
  /** surname, for the scorebug */ short: string;
  number: number;
  hand: Hand;
  /** whose way of batting, bowling and thinking he has: the key to the tables of styles (also on `bowl`) */ signature?: string; /** that way of playing in a line */ note?: string;
  /** timing and judgement; hitting power; how often he goes after the ball */ bat: number; power: number; attack: number;
  bowl: BowlerProfile | null;
  /** catching and ground fielding; running speed; throwing arm */ field: number; pace: number; arm: number;
  keeper: boolean;
  /** appearance */ look: { seed: number; skin: number; build: number; waist?: number; beard: number; moustache?: number; hair: string; hairColor: string; height: number; female: boolean; shades: boolean; /** a face of the cast by name (figure-people.ts), if not whoever the seed picks */ person?: string; /** 0-99, for sleeves, jumper and cap; the name decides if it is not given */ dress?: number };
}

export interface Colours { shirt: string; trim: string; trousers: string; cap: string; helmet: string; pads: string; gloves: string; accent: string }
export interface Team {
  id: string; name: string; short: string; colours: Colours; players: Player[];
  /** who sets the field and changes the bowling, and how bold he is about it, 0..1 */ captain?: { id: number; bold: number };
  /** one of the Test nations: no crest on its caps */ nation?: boolean;
}

type Row = [name: string, number: number, bat: number, power: number, attack: number, field: number, bowl: string | null, look: string];
/** bowl: "pace 142 r .8 glider" | "finger 88 l .7 flat" | "wrist 83 r .75 rocker", the last word his way of bowling (bowling-style.ts); look: "skin build beard hair colour face", the face only where it matters */
function parse(team: string, rows: readonly Row[]): Player[] {
  return rows.map(([raw, number, bat, power, attack, field, bowl, look], id) => {
    const left = raw.includes('*'), keeper = raw.includes('+'), name = raw.replace(/[*+]/g, ''), parts = name.split(' '), seed = hashString(team + name) % 100000, r = (k: number): number => (((seed * (k * 2 + 3)) % 997) / 997);
    let profile: BowlerProfile | null = null, tall = 1.78 + r(1) * 0.12;
    if (bowl) {
      const [style, speed, arm, acc, signature] = bowl.split(' '), o = { signature, arm: arm === 'l' ? 'left' as const : 'right' as const, pace: Number(speed), accuracy: Number(acc), movement: 0.6 + r(2) * 0.35, stamina: 0.55 + r(3) * 0.4 };
      if (style === 'pace') tall += 0.05;
      profile = style === 'pace' ? paceBowler({ ...o, releaseZ: 1.03 + tall * 0.62 }) : spinBowler(style as 'finger' | 'wrist', { ...o, releaseZ: 0.92 + tall * 0.62 });
    }
    const [skin, build, beard, hair, hairColor, person] = look.split(' ');
    return {
      id, name, short: parts[parts.length - 1], number, hand: left ? 'left' : 'right', bat, power, attack, bowl: profile, field, pace: 0.35 + field * 0.4 + r(4) * 0.25, arm: 0.4 + r(5) * 0.35 + (profile?.style === 'pace' ? 0.2 : 0.05), keeper,
      look: { seed, skin: Number(skin), build: Number(build), beard: Number(beard), hair, hairColor, height: tall / 1.79, female: false, shades: r(6) > 0.72, person },
    };
  });
}

export const TEAMS: readonly Team[] = [
  {
    id: 'kea', name: 'Queenstown Kea', short: 'KEA',
    colours: { shirt: '#1f5a43', trim: '#e07a2c', trousers: '#1b4d3a', cap: '#174534', helmet: '#143c2e', pads: '#1c5340', gloves: '#23664e', accent: '#e8893a' },
    players: parse('kea', [
      ['Tom Harker', 7, 0.84, 0.62, 0.42, 0.72, null, '0 .45 .2 short #6b4a30'],
      ['Isaac Te Rangi*', 11, 0.86, 0.7, 0.55, 0.78, null, '2.1 .6 .35 crop #1c1512 d03'],
      ['Will Ashcombe', 22, 0.92, 0.66, 0.46, 0.84, 'finger 84 r .6 looper', '0 .4 .6 short #8a5a34'],
      ['Dev Menon', 18, 0.9, 0.74, 0.58, 0.8, null, '1.6 .42 .4 textured #14100e a02+a06*0.3'],
      ['Josh Pemberton', 4, 0.82, 0.88, 0.76, 0.75, 'pace 129 r .68 trundler', '1 .75 .3 short #5a4230'],
      ['Ruan Fourie+*', 12, 0.8, 0.8, 0.68, 0.9, null, '1 .5 .1 short #a5793f'],
      ['Kahu Parata', 33, 0.72, 0.86, 0.74, 0.86, 'finger 89 r .82 highpivot', '2.3 .7 .5 crop #17110f d03+c04*0.35'],
      ['Mitch Lowden', 27, 0.55, 0.6, 0.6, 0.7, 'pace 141 l .82 whippy', '0 .55 .15 short #7a5a3a'],
      ['Saif Rahmani', 8, 0.34, 0.4, 0.5, 0.68, 'wrist 84 r .84 bounder', '1.5 .35 .74 quiff #120e0d a04'],
      ['Ben Corrigan', 38, 0.3, 0.55, 0.5, 0.62, 'pace 147 r .84 leaper', '0 .62 .55 short #9a5a30'],
      ['Finn Marsden', 55, 0.18, 0.35, 0.35, 0.6, 'pace 137 r .88 classic', '1 .48 .25 short #4a3626'],
    ]),
  },
  {
    id: 'falcons', name: 'Wanaka Falcons', short: 'FAL',
    colours: { shirt: '#23407c', trim: '#c9d3e4', trousers: '#1f376b', cap: '#1a2f5c', helmet: '#172a52', pads: '#213b74', gloves: '#2a4a8c', accent: '#7fb0e8' },
    players: parse('falcons', [
      ['Harry Selwyn*', 3, 0.85, 0.6, 0.4, 0.74, null, '1 .42 .1 short #5b3f2a'],
      ['Arjun Kale', 45, 0.87, 0.68, 0.52, 0.8, null, '1.5 .45 .4 textured #15100e a07+a02*0.3'],
      ['Nate Wairau', 9, 0.9, 0.76, 0.6, 0.82, 'pace 126 r .62 hopper', '2.3 .66 .3 textured #1a1311 c04+d03*0.45'],
      ['Owen Tregear', 21, 0.88, 0.64, 0.44, 0.78, null, '0 .5 .65 short #7d5233'],
      ['Sipho Dlamini', 10, 0.83, 0.9, 0.78, 0.85, 'finger 87 r .7 darter', '4.4 .68 .2 coils #0f0c0b c03+c02*0.3'],
      ['Luke Ferrier+', 16, 0.79, 0.72, 0.62, 0.9, null, '1 .44 .25 short #86643e'],
      ['Jack Ironside', 28, 0.7, 0.92, 0.82, 0.76, 'pace 134 r .74 bustler', '0 .8 .8 short #a0622f'],
      ['Tane Horomona*', 42, 0.6, 0.62, 0.55, 0.8, 'finger 86 l .86 flowing', '2.2 .55 .35 textured #181210 d03+d04*0.3'],
      ['Craig Maddern', 6, 0.36, 0.5, 0.5, 0.64, 'pace 144 r .85 charger', '0 .6 .45 short #6e4a2e'],
      ['Yusuf Qadir', 77, 0.28, 0.42, 0.45, 0.66, 'wrist 82 l .8 rocker', '1.5 .4 .76 parted #110d0c a04+a09*0.4'],
      ['Ollie Brandt', 19, 0.2, 0.4, 0.4, 0.6, 'pace 139 l .83 skidder', '1 .58 .1 short #b08a4c'],
    ]),
  },
  {
    id: 'glaciers', name: 'Aoraki Glaciers', short: 'GLA',
    colours: { shirt: '#2b7f92', trim: '#f0f4f4', trousers: '#23697a', cap: '#1d5a69', helmet: '#194f5c', pads: '#276f81', gloves: '#2f8699', accent: '#8fd6e0' },
    players: parse('glaciers', [
      ['Sam Whitlock', 14, 0.83, 0.7, 0.56, 0.75, null, '0 .5 .3 short #6a4c33'],
      ['Reza Karimi*', 5, 0.86, 0.66, 0.5, 0.78, null, '1.4 .45 .5 quiff #15100e a09+a01*0.4'],
      ['Angus Petrie', 1, 0.91, 0.62, 0.42, 0.82, 'finger 82 r .55 tidy', '0 .52 .7 short #9c5c32'],
      ['Manu Tauila', 30, 0.84, 0.94, 0.8, 0.8, 'pace 130 r .66 scurrier', '2.9 .85 .3 curly #120d0c c04'],
      ['Callum Dyer', 25, 0.86, 0.72, 0.54, 0.84, null, '1 .4 .15 short #4e3827'],
      ['Eli Rosewarne+', 13, 0.78, 0.76, 0.64, 0.91, null, '1 .42 .1 short #75542f'],
      ['Vikram Sethi', 23, 0.68, 0.7, 0.62, 0.82, 'finger 88 r .85 winder', '1.7 .48 .6 quiff #130f0d d04+a01*0.4'],
      ['Hamish Orr', 36, 0.52, 0.68, 0.6, 0.72, 'pace 140 r .8 tower', '0 .66 .6 short #a7703a'],
      ['Leo Stanhope', 17, 0.32, 0.45, 0.45, 0.65, 'pace 145 l .82 glider', '1 .6 .2 short #58402b'],
      ['Bilal Aziz', 99, 0.26, 0.4, 0.4, 0.66, 'wrist 85 r .83 legcutter', '1.5 .38 .7 textured #100c0b a09+d04*0.35'],
      ['Max Thornley', 20, 0.16, 0.36, 0.35, 0.58, 'pace 138 r .87 metronome', '0 .56 .35 short #7a5735'],
    ]),
  },
  {
    id: 'tui', name: 'Fiordland Tui', short: 'TUI',
    colours: { shirt: '#5b2f6e', trim: '#e2c15a', trousers: '#4e285e', cap: '#43224f', helmet: '#3b1e47', pads: '#552b67', gloves: '#66377b', accent: '#e0b84e' },
    players: parse('tui', [
      ['Ethan Kirkbride', 15, 0.84, 0.64, 0.46, 0.76, null, '0 .46 .25 short #5f442f'],
      ['Rangi Mahuta', 2, 0.85, 0.78, 0.62, 0.8, null, '2.5 .7 .4 textured #17110f c04+d03*0.3'],
      ['Karthik Rao*', 24, 0.91, 0.7, 0.52, 0.8, null, '1.7 .4 .4 textured #0f0c0b a06'],
      ['Dylan Voss', 32, 0.87, 0.74, 0.56, 0.83, 'pace 128 r .64 skipper', '1 .58 .5 short #8d6436'],
      ['Patrick Quill', 40, 0.82, 0.84, 0.72, 0.77, null, '0 .74 .75 short #a35f2e'],
      ['Joel Hastings+*', 29, 0.79, 0.74, 0.64, 0.9, null, '1 .45 .15 short #6b4d32'],
      ['Aroha-James Pene', 44, 0.71, 0.88, 0.78, 0.84, 'finger 90 r .8 flat', '2.2 .65 .2 crop #1b1412 d03+c04*0.25'],
      ['Stefan Kruger', 34, 0.5, 0.7, 0.62, 0.7, 'pace 143 r .81 mast', '1 .72 .35 short #9b7340'],
      ['Imran Siddiq', 49, 0.35, 0.42, 0.45, 0.66, 'wrist 83 r .86 roller', '1.6 .4 .72 parted #110d0c d04'],
      ['Toby Ellwood', 31, 0.24, 0.44, 0.45, 0.62, 'pace 146 r .83 slinger', '0 .6 .2 short #734f30'],
      ['Gus Merrick', 26, 0.17, 0.34, 0.35, 0.6, 'pace 136 l .88 swinger', '0 .5 .55 short #87572f'],
    ]),
  },
];

export const EVERYBODY: readonly Team[] = [...TEAMS, ...NATIONS];
export const teamById = (id: string): Team => EVERYBODY.find((t) => t.id === id) ?? TEAMS[0];
export const teamOf = (p: Player): Team => EVERYBODY.find((t) => t.players.includes(p)) ?? TEAMS[0];
/** The side's bowlers, best first. */
export const attackOf = (t: Team): Player[] => t.players.filter((p) => p.bowl).sort((a, b) => (b.bowl as BowlerProfile).accuracy - (a.bowl as BowlerProfile).accuracy);
export const keeperOf = (t: Team): Player => t.players.find((p) => p.keeper) ?? t.players[5];
