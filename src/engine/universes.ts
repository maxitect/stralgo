import { listedSet, type Marks } from './listed.js';

// SPEC §8.3: fictional universes the Tastes page asks about, each found by TMDB's collections, keywords or both,
// since one can span several film series and television. Ids are TMDB's, checked against it on 25 December 2026.
// Film series alone have collections, so a universe's series are found by keyword. A keyword is left out where TMDB
// gives it to titles of other universes and it finds nothing the collections miss.

const universe = (slug: string, name: string, parts: Pick<Marks, 'collections' | 'keywordIds' | 'without'>) =>
  listedSet(slug, name, parts);

export const universes = [
  universe('marvel', 'Marvel Cinematic Universe', { keywordIds: [180547], collections: [86311, 131292, 131295, 131296, 284433] }),
  universe('dc', 'DC', {
    keywordIds: [229266, 312528, 329136, 359527],
    collections: [263, 948485, 120794, 8537, 1540907],
  }),
  universe('spider-man', 'Spider-Man', { collections: [556, 125574, 531241, 573436] }),
  universe('x-men', 'X-Men', { collections: [748, 453993, 448150] }),
  universe('star-wars', 'Star Wars', { keywordIds: [391469], collections: [10] }),
  universe('star-trek', 'Star Trek', {
    keywordIds: [327763, 313498, 12388],
    collections: [115575, 151, 115570],
    // A film about an admirer of it carries its keyword
    without: { keywords: ['autism'] },
  }),
  universe('middle-earth', 'Middle-earth', { keywordIds: [361757, 380963], collections: [119, 121938] }),
  universe('wizarding-world', 'The Wizarding World of Harry Potter', { collections: [1241, 435259] }),
  universe('james-bond', 'James Bond', { keywordIds: [389820], collections: [645] }),
  universe('mission-impossible', 'Mission: Impossible', { collections: [87359] }),
  universe('fast-and-furious', 'Fast & Furious', { collections: [9485] }),
  universe('john-wick', 'John Wick', { collections: [404609] }),
  universe('indiana-jones', 'Indiana Jones', { collections: [84] }),
  universe('pirates-of-the-caribbean', 'Pirates of the Caribbean', { collections: [295] }),
  universe('jurassic-park', 'Jurassic Park', { collections: [328] }),
  universe('godzilla-and-kong', 'Godzilla and King Kong', {
    keywordIds: [380322, 257384, 293178],
    collections: [535313],
    // Another giant ape carries King Kong's keyword
    without: { keywords: ['primatologist'] },
  }),
  universe('planet-of-the-apes', 'Planet of the Apes', { collections: [1709, 173710] }),
  universe('alien-and-predator', 'Alien and Predator', { collections: [8091, 399, 115762] }),
  universe('terminator', 'Terminator', { collections: [528] }),
  universe('the-matrix', 'The Matrix', { collections: [2344] }),
  universe('mad-max', 'Mad Max', { collections: [8945] }),
  universe('dune', 'Dune', { collections: [726871] }),
  universe('transformers', 'Transformers', { keywordIds: [339148], collections: [8650] }),
  universe('gundam', 'Gundam', { keywordIds: [288168] }),
  universe('the-hunger-games', 'The Hunger Games', { collections: [131635, 1701563] }),
  universe('twilight', 'Twilight', { collections: [33514] }),
  universe('rocky-and-creed', 'Rocky and Creed', { collections: [1575, 553717] }),
  universe('ghostbusters', 'Ghostbusters', { collections: [2980] }),
  universe('the-conjuring', 'The Conjuring', { collections: [313086] }),
  universe('evil-dead', 'Evil Dead', { keywordIds: [157459], collections: [1960, 1826734] }),
  universe('halloween', 'Halloween', { collections: [91361] }),
  universe('scream', 'Scream', { collections: [2602] }),
  universe('saw', 'Saw', { collections: [656] }),
  universe('toy-story', 'Toy Story', { collections: [10194] }),
  universe('shrek', 'Shrek', { collections: [2150] }),
  universe('despicable-me', 'Despicable Me and Minions', { collections: [86066, 544669] }),
  universe('ice-age', 'Ice Age', { collections: [8354] }),
  universe('how-to-train-your-dragon', 'How to Train Your Dragon', { collections: [89137] }),
  universe('kung-fu-panda', 'Kung Fu Panda', { collections: [77816] }),
];
