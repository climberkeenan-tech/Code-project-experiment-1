/**
 * "Starfall": twelve missions. Each is a list of steps; a step is a function
 * that is given the story engine (see Story.js) when its turn comes and
 * returns what to do. `keep: true` marks a place to start again from.
 */

export const CAST = {
  mara: { name: 'Mara Quill', model: 'people/scout', female: true, color: '#ffc56b' },
  juno: { name: 'Juno Reyes', model: 'people/settler', color: '#ff8fc0' },
  sun: { name: 'Dr. Sun Okafor', model: 'people/scientist', female: true, color: '#8fe1ff' },
  vane: { name: 'Captain Vane', model: 'people/officer', color: '#8fb0ff' },
  rook: { name: 'Rook', model: 'people/raider', color: '#ff7a5c' },
  you: { name: 'You', color: '#ffffff' },
};

export const MISSIONS = [
  {
    id: 'arrival', title: 'New in Town', giver: 'mara', reward: 300,
    brief: 'Someone in Meridian City has work for a pilot.',
    steps: [
      (s) => s.meet('mara', [
        ['mara', 'You made it down in one piece. That already puts you ahead of the last pilot I hired.'],
        ['mara', 'Mara Quill. I find things, I move things, and I don\'t ask who owned them.'],
        ['you', 'And what do you need moved?'],
        ['mara', 'Me, for a start. That car behind you is mine. Drive me to the Skyline, and try not to scratch it.'],
      ], { car: 'vesta', paint: 0x8f1f24 }),
      (s) => s.ride('Get in Mara\'s car', 'mara', 'vesta'),
      (s) => s.drive({ far: [230, 420] }, 'Drive Mara to the Skyline', 'Follow the yellow line on your map', { says: [
        ['mara', 'Right turn on a green light is a rule here. Everything else is a suggestion.', 4],
        ['mara', 'See those towers? Ten years ago this was grass. Then the ore came, and everyone who wanted it.', 7],
        ['mara', 'Hit too many things and the Wardens take an interest. You don\'t want the Wardens interested.', 8],
      ] }),
      (s) => s.say([['mara', 'Not bad. Keep the car close. I\'ll call you when it gets interesting.']]),
    ],
  },
  {
    id: 'hot', title: 'Hot Property', giver: 'mara', reward: 450,
    brief: 'Mara wants a particular car. Its owner doesn\'t know that yet.',
    steps: [
      (s) => s.call([['mara', 'I need a Falcon. Not any Falcon. A black one, parked outside the Exchange.'], ['mara', 'The owner owes me a great deal of money. Think of it as paperwork.']]),
      (s) => s.take('falcon', { far: [90, 220], paint: 0x0a0b0d }, 'Take the black Falcon', 'Walk up to it and press E'),
      (s) => s.lose(2, [['mara', 'And there are the sirens. Get out of their sight and stay out of it. Or go up. They hate going up.']]),
      (s) => s.drive({ far: [180, 360] }, 'Bring the Falcon to the garage', 'In one piece, if you can', { kind: 'falcon' }),
      (s) => s.say([['mara', 'Look at that. Not a mark on it. Well. Hardly a mark.']]),
    ],
  },
  {
    id: 'sky', title: 'High Places', giver: 'mara', reward: 550,
    brief: 'A courier drone came down on a roof. Everything here flies, so fly.',
    steps: [
      (s) => s.call([['mara', 'One of my drones came down on a rooftop with something valuable in it.'], ['mara', 'Every vehicle in this city can fly. Hold Space and it lifts. Shift brings you down. Don\'t look at the street.']]),
      (s) => s.grab({ roof: [30, 90] }, 'Get the data core from the roof', 'Fly up in any vehicle (H calls your bike), land, and press E', 'Take the data core'),
      (s) => s.say([['you', 'Got it. It\'s humming.'], ['mara', 'It shouldn\'t be humming. Bring it to me. Quickly.']]),
      (s) => s.meet('mara', [
        ['mara', 'Listen to that. That\'s not data. It\'s a signal, and it\'s repeating.'],
        ['mara', 'I know someone who could read it. But first I need to know who else is listening.'],
      ]),
    ],
  },
  {
    id: 'sprint', title: 'Street Credit', giver: 'juno', reward: 600,
    brief: 'Juno knows everyone. Juno only talks to people who can drive.',
    steps: [
      (s) => s.meet('juno', [
        ['juno', 'Mara sent you? Mara drives like my grandmother. No offence to my grandmother.'],
        ['juno', 'You want to know who\'s been sniffing round that signal? Race me. Finish in the top three and I\'ll talk.'],
      ], { car: 'falcon', paint: 0xff3f8f }),
      (s) => s.race(3),
      (s) => s.say([['juno', 'Okay. OKAY. You can drive.'], ['juno', 'It\'s the raiders. A man called Rook. He\'s got a camp out past the edge of town, and he\'s paying for anything that hums.']]),
    ],
  },
  {
    id: 'camp', title: 'Out of Bounds', giver: 'mara', reward: 750,
    brief: 'Rook\'s people hit one of Mara\'s couriers. They took the second core.',
    steps: [
      (s) => s.call([['mara', 'There was a second core. Rook\'s people took it off my courier an hour ago.'], ['mara', 'You\'ll want your blaster. Left button fires, right button aims. Keep moving, and shoot from behind things.']]),
      (s) => s.goCamp(0, 'Ride out to the raider camp', 'H calls your hoverbike'),
      (s) => Object.assign(s.clear({ camp: 0, n: 5 }, 'Clear the camp', 'Hold the right button to aim. Crates stop bolts'), { keep: true }),
      (s) => s.grab({ camp: 0 }, 'Take the second core', 'It\'s in their strongbox', 'Take the second core'),
      (s) => s.say([['mara', 'Two of them. Same signal, different halves. Somebody broke this thing apart on purpose.']]),
    ],
  },
  {
    id: 'chase', title: 'Runner', giver: 'mara', reward: 800,
    brief: 'One of Rook\'s lieutenants is in the city, and he knows you\'re coming.',
    steps: [
      (s) => s.call([['mara', 'Rook\'s right hand is in town, buying parts. He has a list of everyone who ever touched a core. I\'d like that list.']]),
      (s) => s.ride('Get a fast car', null, null),
      (s) => Object.assign(s.wreck({ kind: 'falcon', paint: 0xb3541e, name: 'Rook\'s lieutenant' }, 'Stop the lieutenant', 'Ram his car, or shoot it. Don\'t let him get away'), { keep: true }),
      (s) => s.say([['mara', 'Got the list. There are four names on it. Mine, yours, Rook\'s, and a doctor on another world.'], ['mara', 'Get to your ship. It\'s time you met Sun.']]),
    ],
  },
  {
    id: 'doctor', title: 'The Other Half', giver: 'sun', reward: 900, world: 1,
    brief: 'Dr. Sun Okafor studies signals. She has been waiting for this one.',
    steps: [
      (s) => s.meet('sun', [
        ['sun', 'Put it on the table. Gently. Do you have any idea what this is?'],
        ['you', 'It hums.'],
        ['sun', 'It calls. It\'s a homing beacon, and it was cut in two so that it would stop.'],
        ['sun', 'There is a fortress out in the dark. The Leviathan. Somebody wants to ring its doorbell.'],
      ]),
      (s) => s.waves({ counts: [3, 4, 5], where: [0, 30] }, 'Protect Dr. Okafor', 'Raiders are coming down the street', { says: [['sun', 'Those are not my students.', 1]] }),
      (s) => s.say([['sun', 'They followed the signal. So will others. I can shield it, but I need time and a very quiet room.'], ['sun', 'Take me to orbit. Nobody sneaks up on you in orbit.']]),
    ],
  },
  {
    id: 'orbit', title: 'Quiet Room', giver: 'sun', reward: 1100, anywhere: true,
    brief: 'Keep the raiders off your ship while Dr. Okafor works.',
    steps: [
      (s) => s.launch('Board your ship and climb to orbit', 'Above 900 metres'),
      (s) => Object.assign(s.dogfight(['scout', 'scout', 'fighter'], 'Hold off the raiders', 'Keep them busy while Sun works', { says: [['sun', 'Almost. Please stop rolling the ship.', 9], ['sun', 'I said almost. I lied about almost.', 16]] }), { keep: true }),
      (s) => s.say([['sun', 'There. Shielded. It can\'t call anyone now.'], ['mara', 'Then why is half the Warden fleet asking me where you are?']]),
    ],
  },
  {
    id: 'cross', title: 'The Double Cross', giver: 'vane', reward: 1200,
    brief: 'Captain Vane of the Wardens wants to talk. Alone.',
    steps: [
      (s) => s.meet('vane', [
        ['vane', 'Pilot. You\'ve been busy. I\'d like to take those cores off your hands. For safety.'],
        ['you', 'Whose safety?'],
        ['vane', 'Rook pays me more in a month than this city does in a year. So: mine.'],
        ['vane', 'All units. The suspect is armed. Close it all down.'],
      ]),
      (s) => Object.assign(s.lose(4, [['mara', 'Vane\'s dirty. Of course he is. Get out of there! Roofs, alleys, sky, I don\'t care, just MOVE!']]), { keep: true }),
      (s) => s.meet('mara', [
        ['mara', 'You\'re alive. Good. I had already picked out a nice stone for you.'],
        ['mara', 'Vane took Sun while you were running. He\'s handing her to Rook tonight. We know where.'],
      ]),
    ],
  },
  {
    id: 'rook', title: 'Rook\'s Nest', giver: 'mara', reward: 1600,
    brief: 'Rook has Dr. Okafor. Go and get her.',
    steps: [
      (s) => s.call([['mara', 'His nest is a second camp, further out. He\'ll be there himself. He has armour. You have a bad attitude. I like our chances.']]),
      (s) => s.goCamp(1, 'Get to Rook\'s nest', 'H calls your hoverbike'),
      (s) => Object.assign(s.clear({ camp: 1, n: 7, chief: 'Rook' }, 'Take down Rook', 'His armour is thinnest at the head', { says: [['rook', 'You\'re the one with my cores! Bring them HERE!', 1]] }), { keep: true }),
      (s) => s.meet('sun', [
        ['sun', 'He made me finish it. I\'m sorry. It\'s whole again, and it\'s calling.'],
        ['sun', 'Something is already on its way. Not the fortress. Its fleet.'],
        ['you', 'How long?'],
        ['sun', 'Look up.'],
      ], { camp: 1 }),
    ],
  },
  {
    id: 'skyfall', title: 'Skyfall', giver: 'mara', reward: 2200,
    brief: 'The Leviathan\'s fleet is over Meridian City. Get in the air.',
    steps: [
      (s) => s.launch('Get to your ship and take off', 'The city is under attack', 60),
      (s) => Object.assign(s.dogfight(['scout', 'scout', 'scout', 'fighter'], 'Defend Meridian City', 'Shoot them down over the rooftops', { city: true, allies: 2, says: [['mara', 'They\'re coming in over the towers! The whole street is watching you, no pressure!', 2]] }), { keep: true }),
      (s) => Object.assign(s.dogfight(['fighter', 'fighter', 'heavy'], 'Break the second wave', 'Heavier ships this time', { city: true, allies: 2, says: [['juno', 'I\'ve got the east side! Sort of! Mostly!', 4]] }), { keep: true }),
      (s) => s.say([['sun', 'I can turn the beacon round. Make it call from somewhere else. But someone has to carry it out there.'], ['you', 'Give it to me.']]),
    ],
  },
  {
    id: 'starfall', title: 'Starfall', giver: 'sun', reward: 5000, anywhere: true,
    brief: 'Carry the beacon away from the city, and end this.',
    steps: [
      (s) => s.launch('Carry the beacon to orbit', 'Away from the city', 1500),
      (s) => Object.assign(s.dogfight(['cruiser', 'fighter', 'fighter'], 'Destroy the gunship', 'It\'s following the beacon', { allies: 2, says: [['sun', 'It\'s following you. It\'s actually following you!', 2], ['juno', 'We\'re right behind you. Everyone who can fly is right behind you.', 8]] }), { keep: true }),
      (s) => s.call([['sun', 'Something is coming out of the dark. It\'s big. It\'s very big.'], ['mara', 'That\'s the one that sent the others. Finish it, and they all go home.']]),
      (s) => Object.assign(s.dogfight(['redcarrier', 'fighter', 'scout'], 'Bring down the flagship', 'Keep moving. Its missiles can\'t turn with you', { boss: 'The Harrower', ease: 0.75, allies: 6, says: [['juno', 'All wings: everything you\'ve got, on that thing, NOW!', 3], ['mara', 'Half the city is up here with you. Don\'t you dare lose.', 16]] }), { keep: true }),
      (s) => s.say([['sun', 'The signal\'s gone. They\'re turning back.'], ['mara', 'Look down, pilot. The whole city\'s got its lights on.'], ['mara', 'Come home. Drinks are on me. Once. Don\'t get used to it.']]),
    ],
  },
];
