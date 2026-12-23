import type { ThemeManifest } from '../types';

/**
 * Classic: a night-garden palette. Snake, food and walls differ in shape and
 * brightness as well as colour, so they stay easy to tell apart for
 * colour-blind players: the snake is a bright banded tube with eyes, food is a
 * small round shape with a white glint, walls are dark grey bricks.
 */
export const classic: ThemeManifest = {
  id: 'classic',
  name: 'Classic',
  palette: {
    // snake
    o: '#0b3d2c', // outline
    g: '#3ec46d', // body
    l: '#a6f27a', // highlight
    w: '#ffffff', // eye white
    k: '#0a0d14', // pupil
    t: '#ff4d6d', // tongue
    m: '#5a1020', // inside of the mouth
    // food
    r: '#e8364f',
    R: '#9c1b33',
    y: '#ffd23f',
    Y: '#c98a0b',
    p: '#9b5de5',
    P: '#5b2a99',
    n: '#ff8c42',
    N: '#b8521a',
    f: '#55a630', // leaf
    F: '#2b6a1b',
    s: '#ffe9ec', // glint
    b: '#6b3e1f', // stem
    // wall
    a: '#3a4157',
    A: '#262b3b',
    c: '#4b5470',
  },
  colors: {
    page: '#0d111c',
    floorA: '#161c2c',
    floorB: '#1a2134',
    snakeOutline: '#0b3d2c',
    snakeBody: '#3ec46d',
    snakeHighlight: '#a6f27a',
    accent: '#9be564',
    accentDark: '#3e7a1f',
    text: '#eef5e2',
    textDim: '#8e98ad',
    panel: '#121829',
    danger: '#ff4d6d',
    flash: '#ffffff',
  },
  sprites: {
    // Heads are 12x12: the middle 8x8 is the cell, so the eyes and jaws can reach past it.
    // The bottom rows are left empty so the body's tube shows through at the neck.
    head: [
      '............',
      '.ooo....ooo.',
      'owkkooookkwo',
      'owkkgllgkkwo',
      'owwwggggwwwo',
      '.oooggggooo.',
      '..oggggggo..',
      '..oggggggo..',
      '............',
      '............',
      '............',
      '............',
    ],
    // Crossed-out eyes after a crash: dark X marks on the whites, as easy to see as the open eyes.
    headDead: [
      '............',
      '.ooo....ooo.',
      'okwkooookwko',
      'owkwgllgwkwo',
      'okwkggggkwko',
      '.oooggggooo.',
      '..oggggggo..',
      '..oggggggo..',
      '............',
      '............',
      '............',
      '............',
    ],
    // Jaws spread wide with fangs and a tongue, shown when food is straight ahead.
    headOpen: [
      '.oo......oo.',
      'ogwo....owgo',
      'oggwmmmmwggo',
      'owkkmttmkkwo',
      'owkkmttmkkwo',
      'owwwommowwwo',
      '.oooggggooo.',
      '..oggggggo..',
      '............',
      '............',
      '............',
      '............',
    ],
    // Eyes shut: the whites turn to lids with a dark lash line.
    headBlink: [
      '............',
      '.ooo....ooo.',
      'ogggoooogggo',
      'okkkgllgkkko',
      'oggggggggggo',
      '.oooggggooo.',
      '..oggggggo..',
      '..oggggggo..',
      '............',
      '............',
      '............',
      '............',
    ],
    wall: [
      'aaacaaaa',
      'aaacaaaa',
      'AAAAAAAA',
      'caaaaaca',
      'caaaaaca',
      'AAAAAAAA',
      'aacaaaaa',
      'AAAAAAAA',
    ],
    food: [
      // apple
      [
        '....bf..',
        '...bff..',
        '.rrbrrr.',
        'rsrrrrrR',
        'rsrrrrrR',
        'rrrrrrRR',
        '.rrrrRR.',
        '..rRRR..',
      ],
      // cherries
      [
        '.....fb.',
        '....b.b.',
        '...b..b.',
        '..b...b.',
        '.rr..rr.',
        'rsrRrsrR',
        'rrRRrrRR',
        '.RR..RR.',
      ],
      // grapes
      [
        '...fb...',
        '..pppp..',
        '.pspppP.',
        '.ppppPP.',
        '..pspP..',
        '..pppP..',
        '...pP...',
        '........',
      ],
      // orange
      [
        '...fF...',
        '..nnnn..',
        '.nsnnnN.',
        'nsnnnnNN',
        'nnnnnnNN',
        'nnnnnNNN',
        '.nnnNNN.',
        '..NNNN..',
      ],
      // lemon
      [
        '........',
        '...yyy..',
        '.yyyyyY.',
        'ysyyyyYY',
        'yyyyyyYY',
        '.yyyyYY.',
        '..YYYY..',
        '........',
      ],
    ],
  },
  particles: ['#a6f27a', '#ffd23f', '#ff8c42', '#ffffff'],
  sounds: { pitch: 1, wave: 'square' },
};
