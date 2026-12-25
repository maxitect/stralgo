// SPEC §8.3: what the Tastes page asks about besides people. A title is of a concept when it has one of its TMDB
// genres or keywords. Genres are TMDB's ids, whose names follow the language. Keywords are English alone.
// TMDB gives series no horror, thriller or romance genre, and one genre for science fiction and fantasy, so those
// concepts name keywords as well.

import { universes } from './universes.js';

const concept = (slug: string, name: string, genres: readonly number[], keywords: readonly string[] = []) => ({
  slug,
  name,
  genres,
  keywords,
  keywordIds: [] as readonly number[],
  collections: [] as readonly number[],
});

export const concepts = [
  concept('action', 'Action', [28, 10759]),
  concept('adventure', 'Adventure', [12], ['adventure', 'quest', 'treasure hunt', 'expedition']),
  concept('animation', 'Animation', [16]),
  concept('comedy', 'Comedy', [35]),
  concept('crime', 'Crime', [80]),
  concept('documentary', 'Documentaries', [99]),
  concept('drama', 'Drama', [18]),
  concept('family', 'Family', [10751]),
  concept('childrens', "Children's", [10762]),
  concept('fantasy', 'Fantasy', [14], [
    'fantasy', 'high fantasy', 'dark fantasy', 'urban fantasy', 'fantasy world', 'sword and sorcery', 'isekai',
    'fairy tale', 'dragon', 'mythology',
  ]),
  concept('science-fiction', 'Science fiction', [878], [
    'science fiction', 'space opera', 'space travel', 'spacecraft', 'spaceship', 'alien', 'alien invasion', 'alien planet',
    'time travel', 'dystopia', 'cyberpunk', 'artificial intelligence (a.i.)', 'android', 'post-apocalyptic future', 'mecha',
  ]),
  concept('history', 'History and period drama', [36], ['historical drama', 'period drama', 'costume drama', 'historical fiction', 'jidaigeki']),
  concept('horror', 'Horror', [27], [
    'horror', 'supernatural horror', 'psychological horror', 'body horror', 'folk horror', 'gothic horror',
    'survival horror', 'cosmic horror', 'religious horror', 'teen horror', 'sci-fi horror', 'horror anthology', 'slasher',
    'zombie', 'zombie apocalypse', 'haunted house', 'demonic possession', 'vampire hunter (slayer)', 'terror',
  ]),
  concept('mystery', 'Mystery', [9648]),
  concept('romance', 'Romance', [10749], [
    'romance', 'romantic', 'romantic drama', 'romcom', 'love triangle', 'love at first sight', 'historical romance', 'gay romance',
  ]),
  concept('thriller', 'Thrillers', [53], ['thriller', 'psychological thriller', 'political thriller', 'erotic thriller', 'suspense', 'suspenseful']),
  concept('war', 'War', [10752], ['war', 'world war i', 'world war ii', 'vietnam war', 'civil war', 'war veteran', 'soldier']),
  concept('western', 'Westerns', [37], ['wild west', 'cowboy']),
  concept('music', 'Films and series about music', [10402], ['musician', 'rock band', 'concert', 'singer', 'hip-hop']),
  concept('reality', 'Reality television', [10764], ['reality competition']),
  concept('talk-shows', 'Talk shows', [10767], ['talk show']),
  concept('soaps', 'Soaps and telenovelas', [10766], ['soap opera', 'telenovela']),
  concept('news', 'News and current affairs', [10763]),
  concept('politics', 'Politics', [10768], ['politics', 'political thriller', 'political satire', 'political drama', 'usa president']),

  concept('heist', 'Heists', [], ['heist', 'bank robbery']),
  concept('time-travel', 'Time travel', [], ['time travel', 'time loop']),
  concept('whodunnit', 'Whodunnits', [], ['whodunit', 'murder mystery']),
  concept('mockumentary', 'Mockumentaries', [], ['mockumentary']),
  concept('true-crime', 'True crime', [], ['true crime']),
  concept('zombies', 'Zombies', [], ['zombie', 'zombie apocalypse']),
  concept('superheroes', 'Superheroes', [], ['superhero', 'superhero team', 'teen superhero', 'super power']),
  concept('stand-up', 'Stand-up comedy', [], ['stand-up comedy', 'stand-up comedian', 'stand-up special']),
  concept('anime', 'Anime', [], ['anime']),
  concept('musicals', 'Musicals', [], ['musical']),
  concept('vampires', 'Vampires and werewolves', [], ['vampire', 'werewolf']),
  concept('supernatural', 'Ghosts and the supernatural', [], ['supernatural', 'ghost', 'paranormal', 'paranormal phenomena', 'exorcism']),
  concept('magic', 'Magic and witches', [], ['magic', 'witch', 'wizard']),
  concept('monsters', 'Monsters and creatures', [], ['monster', 'giant monster', 'kaiju', 'creature', 'dinosaur']),
  concept('serial-killers', 'Serial killers', [], ['serial killer']),
  concept('gore', 'Gore and torture', [], ['gore', 'torture', 'body horror', 'slasher']),
  concept('spies', 'Spies', [], ['spy', 'espionage', 'secret agent', 'central intelligence agency (cia)']),
  concept('gangsters', 'Gangsters', [], ['gangster', 'mafia', 'organized crime', 'mobster', 'yakuza', 'street gang']),
  concept('police', 'Police and detectives', [], ['police', 'police procedural', 'detective', 'police detective']),
  concept('courtroom', 'Lawyers and courtrooms', [], ['courtroom', 'courtroom drama', 'lawyer', 'legal drama', 'trial']),
  concept('medical', 'Doctors and hospitals', [], ['medical drama', 'doctor', 'hospital']),
  concept('prison', 'Prison', [], ['prison', 'prison escape']),
  concept('revenge', 'Revenge', [], ['revenge']),
  concept('survival', 'Survival and disaster', [], ['survival', 'disaster']),
  concept('apocalypse', 'Apocalypse and dystopia', [], ['post-apocalyptic future', 'dystopia', 'apocalypse', 'end of the world']),
  concept('space', 'Space', [], ['space', 'space travel', 'space opera', 'astronaut', 'spacecraft']),
  concept('aliens', 'Aliens', [], ['alien', 'alien invasion', 'alien life-form', 'alien planet']),
  concept('robots', 'Robots and AI', [], ['robot', 'android', 'artificial intelligence (a.i.)', 'cyborg', 'giant robot', 'mecha']),
  concept('martial-arts', 'Martial arts', [], ['martial arts', 'kung fu', 'wuxia']),
  concept('samurai', 'Samurai and ninjas', [], ['samurai', 'ninja', 'jidaigeki']),
  concept('sport', 'Sport', [], ['sport', 'sports', 'football (soccer)', 'american football', 'basketball', 'boxing', 'wrestling']),
  concept('food', 'Food and cooking', [], ['food', 'cooking', 'cooking competition', 'chef']),
  concept('nature', 'Nature documentaries', [], ['nature documentary', 'wildlife']),
  concept('game-shows', 'Game shows', [], ['game show']),
  concept('school', 'School and teenagers', [], ['high school', 'school life', 'teen drama', 'teen comedy', 'teen movie']),
  concept('coming-of-age', 'Coming of age', [], ['coming of age']),
  concept('lgbtq', 'LGBTQ stories', [], [
    'lgbt', 'gay theme', 'lesbian relationship', "boys' love (bl)", "girls' love (gl)", 'gay romance', 'queer', 'transgender',
    'lgbt teen', 'coming out',
  ]),
  concept('christmas', 'Christmas', [], ['christmas', 'santa claus']),
  concept('biography', 'Life stories', [], ['biography', 'biographical drama']),
  concept('true-story', 'Based on a true story', [], ['based on true story']),
  concept('video-games', 'From video games', [], ['based on video game']),
  concept('romcom', 'Romantic comedies', [], ['romcom']),
  concept('dark-comedy', 'Dark comedy', [], ['dark comedy']),
  concept('satire', 'Satire and spoofs', [], ['satire', 'social satire', 'political satire', 'parody', 'spoof']),
  concept('slapstick', 'Slapstick', [], ['slapstick comedy']),
  concept('sitcom', 'Sitcoms', [], ['sitcom']),
  concept('sketch', 'Sketch comedy', [], ['sketch comedy']),
  concept('adult-animation', 'Adult animation', [], ['adult animation']),
  concept('black-and-white', 'Silent and black and white', [], ['black and white', 'silent film']),
  concept('road-trip', 'Road trips', [], ['road trip', 'road movie']),
];

/** Every code-listed set of titles an answer can name. Their slugs are one namespace. */
export const listed = [...concepts, ...universes];

export const conceptNames = new Map(listed.map(({ slug, name }) => [slug, name]));

const themes = new Set(concepts.map(({ slug }) => slug));

/** How an answer under the slug is grouped where answers are told in words. */
export const tasteAbout = (slug: string) =>
  themes.has(slug) ? ('genres and themes' as const) : ('universes, studios and channels' as const);

// A studio is a production company and a channel a network. Both are asked about from the data, so their keys carry
// TMDB's id
const ENTITY_KEY = /^(studio|channel)-(\d{1,9})$/;

export const entityKey = (kind: 'studio' | 'channel', id: number) => `${kind}-${id}`;

export function parseEntityKey(key: string) {
  const [, kind, id] = ENTITY_KEY.exec(key) ?? [];
  return kind ? { kind: kind as 'studio' | 'channel', id: Number(id) } : undefined;
}
