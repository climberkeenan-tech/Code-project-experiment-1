/**
 * The peoples of the colonies: who founded each town, its colours, and what
 * its residents talk about.
 */

export const FACTIONS = {
  'Haven Reach': {
    name: 'Hearth Compact', color: 0xd4581f, motto: 'HEARTH COMPACT  ·  ALL WELCOME',
    lines: [
      'The Compact came out here with six ships and a bag of seed. Look at it now.',
      'We vote on everything. Last month it was what colour to paint the doors. Took nine days.',
      'You always have a bed in Haven Reach. That is the whole idea of the place.',
      'My grandmother was born on a colony ship. She cried the first time she saw rain.',
    ],
  },
  'Port Meridian': {
    name: 'Meridian Combine', color: 0x1d66a8, motto: 'MERIDIAN COMBINE  ·  FREE TRADE PORT',
    lines: [
      'The Combine has one law: a deal is a deal. Everything else is negotiable.',
      'Half the hulls in this system were bought or sold on that plaza.',
      'People call us greedy. Then their water pump breaks, and guess who has the part.',
      'We keep the lanes open. Raiders hate that more than they hate being shot at.',
    ],
  },
  'New Solace': {
    name: 'Order of Solace', color: 0x1f8068, motto: 'ORDER OF SOLACE  ·  LEARN  ·  MEND',
    lines: [
      'The Order patches up anyone who lands here. Even raiders. Especially raiders.',
      'We log every plant and animal on this world. Please don’t step on the fourth one.',
      'The old station wrecks still whisper on the long-range bands. We listen in shifts.',
      'There is more life out here than anyone promised us. That is why I stayed.',
    ],
  },
};

export const ROLES = {
  trader: {
    title: 'Quartermaster', models: ['trader'], shop: true,
    lines: ['Ore, upgrades, hulls. Let’s see what you’ve got.', 'You dig it up, I’ll pay for it. Best rates on the planet.'],
  },
  vendor: {
    title: 'Outfitter', models: ['settler'], shop: true,
    lines: ['Everything on the shelf is for sale. Most of it even works.', 'Engines, shields, guns. What are we fixing today?'],
  },
  settler: {
    title: 'Settler', models: ['settler', 'scout', 'trader'],
    lines: [
      'Watch the herds at sunrise. They come right down past the landing pad.',
      'If you run at the animals they bolt. Walk slow and they’ll let you close.',
      'The domes feed the whole town. I’ve never been so happy to see a tomato.',
    ],
  },
  scout: {
    title: 'Scout', models: ['scout'],
    lines: [
      'See a rock with glowing veins? That’s ore. Brighter veins, better price.',
      'Deep water will take your ore if you run out of air. It floats, though. Go back for it.',
      'I’ve walked most of this valley. The view from the high ridge is worth the climb.',
    ],
  },
  engineer: {
    title: 'Engineer', models: ['engineer'],
    lines: [
      'Two tanks, one generator, zero spare parts. Living the dream.',
      'That beacon on the mast can be seen from orbit. Took me four climbs to wire it.',
      'The panels do the days and the generator does the nights. Mostly.',
    ],
  },
  guard: {
    title: 'Warden', models: ['guard'],
    lines: [
      'Keep your weapons cold inside the lamps and we’ll get along fine.',
      'The Obsidian Leviathan is out there somewhere. Its garrison never runs dry, so don’t stay for the whole fight.',
      'Shoot down one raider and friends come looking. Break the whole pack and they stay gone.',
    ],
  },
  officer: {
    title: 'Flight Controller', models: ['officer'],
    lines: [
      'Nice landing. I’ve seen worse. I’ve seen much, much worse.',
      'Bigger hulls open up as you make a name for yourself. Every ten levels, they say.',
      'Pad’s clear whenever you need it. Try not to park on the lights.',
    ],
  },
  medic: {
    title: 'Medic', models: ['medic'],
    lines: ['You look pale. When did you last take that helmet off?', 'Scrapes, burns and one goose bite. Quiet week.'],
  },
  scientist: {
    title: 'Xenobiologist', models: ['scientist'],
    lines: [
      'The grazers here move in the same gaits as animals from Earth. I have theories.',
      'Notice how the birds always fly in a V? Same wind, same answer. Beautiful.',
      'Every world with air so far has had something living on it. Every single one.',
    ],
  },
};

const FEMALE_MODELS = new Set(['scientist', 'scout', 'trader']);
const FIRST = {
  f: ['Mara', 'Ines', 'Yuki', 'Sable', 'Noor', 'Thea', 'Imani', 'Petra', 'Lien', 'Odessa'],
  m: ['Ilya', 'Tomas', 'Kofi', 'Ansel', 'Ravi', 'Jonah', 'Emeka', 'Lars', 'Mateo', 'Idris'],
};
const LAST = ['Voss', 'Okafor', 'Lindqvist', 'Reyes', 'Tanaka', 'Brandt', 'Achebe', 'Moreau', 'Solberg', 'Khan', 'Duarte', 'Novak'];

/** Cast someone for a job. */
export function castPerson(role, rng) {
  const model = rng.pick(ROLES[role].models);
  const female = FEMALE_MODELS.has(model);
  return { role, model, female, name: `${rng.pick(FIRST[female ? 'f' : 'm'])} ${rng.pick(LAST)}`, title: ROLES[role].title };
}
