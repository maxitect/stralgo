// SPEC §8.3: what the Tastes page asks about besides people, and what a title must carry to be about each of them.
// TMDB gives series no horror, thriller or romance genre, and one genre for science fiction and fantasy, so those
// concepts name keywords and IMDb's genres as well.

import { listedSet as concept } from './listed.js';
import { placed } from './placed.js';
import { universes } from './universes.js';

// A superhero works as a doctor, a detective or a lawyer without the title being about the work
const notSuperhero = { keywords: ['superhero'] };
const horrorGenres = { genres: [27], imdb: ['Horror'] };

export const concepts = [
  concept('action', 'Action', { genres: [28, 10759] }),
  concept('adventure', 'Adventure', {
    genres: [12],
    keywords: ['treasure hunt'],
    loose: ['adventure', 'quest', 'expedition', 'pirate'],
    looseImdb: ['Adventure'],
    // "The adventures of" opens the overview of many a cartoon
    about: /\b(adventure\b|adventurers?\b|quest|expedition|treasure|voyage|pirate|explorers?\b|lost (city|world)|uncharted)/i,
  }),
  concept('animation', 'Animation', { genres: [16] }),
  concept('comedy', 'Comedy', { genres: [35] }),
  concept('crime', 'Crime', { genres: [80] }),
  concept('documentary', 'Documentaries', { genres: [99] }),
  concept('drama', 'Drama', { genres: [18] }),
  concept('family', 'Family', { genres: [10751] }),
  concept('childrens', "Children's", { genres: [10762] }),
  concept('fantasy', 'Fantasy', {
    genres: [14],
    keywords: [
      'fantasy', 'high fantasy', 'dark fantasy', 'urban fantasy', 'fantasy world', 'sword and sorcery', 'isekai',
      'fairy tale',
    ],
    loose: ['dragon', 'mythology', 'magic', 'witch', 'wizard', 'witchcraft', 'black magic', 'sorcery', 'sorcerer', 'magic school'],
    looseImdb: ['Fantasy'],
    about: /\b(magic|dragon|kingdom|wizard|witch|myth|realm|fantas|sorcer|enchant|spell|coven)/i,
  }),
  concept('science-fiction', 'Science fiction', {
    genres: [878],
    keywords: [
      'science fiction', 'space opera', 'spaceship', 'alien invasion', 'alien planet', 'time travel', 'dystopia',
      'cyberpunk', 'artificial intelligence (a.i.)', 'android', 'mecha',
    ],
    loose: ['alien', 'space travel', 'spacecraft', 'post-apocalyptic future', 'time loop'],
    looseImdb: ['Sci-Fi'],
    about: /\b(alien|spaceship|futur|robot|scientist|planet|space|experiment|dimension|technolog)/i,
  }),
  concept('history', 'History and period drama', {
    genres: [36],
    imdb: ['History'],
    keywords: ['historical drama', 'period drama', 'costume drama', 'historical fiction', 'jidaigeki'],
    loose: ['historical', 'historical figure', '19th century', '18th century', '17th century', '16th century'],
    about: /\b(century|king\b|queen\b|reign|empire|dynasty|monarch|regency|victorian|medieval|18\d\d|19[0-5]\d)/i,
  }),
  concept('horror', 'Horror', {
    genres: [27],
    imdb: ['Horror'],
    keywords: [
      'horror', 'supernatural horror', 'psychological horror', 'body horror', 'folk horror', 'gothic horror',
      'survival horror', 'cosmic horror', 'religious horror', 'teen horror', 'sci-fi horror', 'horror anthology',
      'splatter horror',
    ],
    loose: ['slasher', 'zombie', 'zombie apocalypse', 'haunted house', 'demonic possession', 'terror'],
    about: /\b(horror|terrif|terror|demon|haunt|evil|gruesome|nightmar|undead|zombie|killer)/i,
  }),
  concept('mystery', 'Mystery', { genres: [9648] }),
  concept('romance', 'Romance', {
    genres: [10749],
    keywords: ['romantic drama', 'romcom', 'historical romance', 'gay romance'],
    loose: ['romance', 'romantic', 'love triangle', 'love at first sight', 'first love', 'forbidden love'],
    looseImdb: ['Romance'],
    about: /\b(love|loves|romance|romantic|affair|falls? for|lovers?)\b/i,
  }),
  concept('thriller', 'Thrillers', {
    genres: [53],
    keywords: ['thriller', 'psychological thriller', 'political thriller', 'erotic thriller', 'spy thriller'],
    loose: ['suspense', 'suspenseful', 'serial killer', 'conspiracy'],
    looseImdb: ['Thriller'],
    about: /\b(murder|killer|conspiracy|danger|deadly|stalk|missing|threat|obsess)/i,
  }),
  concept('war', 'War', {
    genres: [10752],
    imdb: ['War'],
    loose: ['war', 'world war i', 'world war ii', 'vietnam war', 'civil war', 'soldier', 'war veteran'],
    about: /\b(war\b|wartime|soldiers?|army|troops|battalion|battlefield|military|nazi|marines?|platoon|u-boat)/i,
    without: notSuperhero,
  }),
  concept('western', 'Westerns', { genres: [37], imdb: ['Western'], keywords: ['wild west'] }),
  concept('music', 'Films and series about music', {
    genres: [10402],
    imdb: ['Music'],
    loose: ['musician', 'rock band', 'concert', 'singer', 'hip-hop', 'rapper', 'composer', 'music', 'jazz'],
    // IMDb gives the genre to talk shows with a band
    without: { genres: [10767] },
    about: /\b(music|band\b|singer|song|rapper|rap\b|composer|drummer|jazz|concert|rock star|pop star)/i,
  }),
  concept('reality', 'Reality television', { genres: [10764], imdb: ['Reality-TV'], keywords: ['reality competition'] }),
  concept('talk-shows', 'Talk shows', { genres: [10767], imdb: ['Talk-Show'] }),
  concept('soaps', 'Soaps and telenovelas', { genres: [10766], keywords: ['soap opera', 'telenovela'] }),
  concept('news', 'News and current affairs', { genres: [10763] }),
  // TMDB's genre 10768 is war and politics together
  concept('politics', 'Politics', {
    keywords: ['political satire', 'political drama', 'british politics'],
    loose: ['politics', 'usa president', 'political thriller', 'politician', 'election', 'presidential election'],
    about:
      /\b(politic|president|prime minister|minister|election|government|congress|parliament|white house|senator)/i,
  }),

  concept('heist', 'Heists', {
    loose: ['heist', 'bank robbery', 'robbery', 'bank heist', 'thief'],
    about: /\b(heist|rob\b|robs|robber|steal|thief|thieves|theft|vault|casino|loot)/i,
  }),
  concept('time-travel', 'Time travel', {
    loose: ['time travel', 'time loop', 'time machine', 'time travel paradox'],
    about: /\b(time[- ]travel|time machine|back in time|through time|in time|time loop|same day|the past|future|reliv)/i,
  }),
  concept('whodunnit', 'Whodunnits', {
    keywords: ['whodunit', 'murder mystery', 'whodunnit', 'cosy crime'],
    loose: ['amateur sleuth', 'amateur detective', 'murder investigation'],
    about: /\b(murder|suspects?\b|homicide|who (killed|did)|crimes?\b)/i,
    within: { genres: [9648] },
    without: { keywords: ['serial killer'] },
  }),
  concept('mockumentary', 'Mockumentaries', { keywords: ['mockumentary'] }),
  concept('true-crime', 'True crime', {
    keywords: ['true crime'],
    // A crime in a life story, and a documentary on a crime
    together: [
      { genres: [80], imdb: ['Biography', 'Crime'] },
      { genres: [99], imdb: ['Crime'] },
    ],
    loose: ['based on true story', 'based on real person', 'miscarriage of justice'],
    within: { genres: [99, 80], imdb: ['Documentary', 'Crime'] },
    about: /\b(murder|killer|killings?\b|robber|kidnap|fraud|convict|crimes?\b|criminal|infamous|notorious)/i,
  }),
  concept('zombies', 'Zombies', {
    loose: ['zombie', 'zombie apocalypse'],
    besideImdb: ['Horror'],
    about: /\b(zombie|undead|living dead|infected)/i,
  }),
  concept('superheroes', 'Superheroes', {
    keywords: ['superhero', 'superhero team', 'teen superhero'],
    loose: ['super power', 'based on comic'],
    about: /\b(superhero|superpower|powers|vigilante|villain|super[- ])/i,
  }),
  concept('stand-up', 'Stand-up comedy', {
    keywords: ['stand-up special'],
    loose: ['stand-up comedy', 'stand-up comedian'],
    about: /\b(stand-?up|comedian|comedy special|on stage|live\b)/i,
    without: { genres: [18], keywords: ['sitcom'] },
  }),
  concept('anime', 'Anime', { keywords: ['anime'] }),
  concept('musicals', 'Musicals', { imdb: ['Musical'], keywords: ['musical'] }),
  concept('vampires', 'Vampires and werewolves', {
    loose: ['vampire', 'werewolf', 'vampire hunter (slayer)', 'vampirism', 'dracula'],
    besideImdb: ['Horror'],
    about: /\b(vampir|werewol|dracula|nosferatu|lycan)/i,
  }),
  concept('supernatural', 'Ghosts and the supernatural', {
    loose: ['supernatural', 'ghost', 'paranormal', 'paranormal phenomena', 'exorcism', 'paranormal investigation'],
    besideImdb: ['Horror'],
    about: /\b(ghost|spirit|paranormal|supernatural|haunt|demon|the dead\b|dead people|possess|afterlife)/i,
    without: notSuperhero,
  }),
  concept('monsters', 'Monsters and creatures', {
    keywords: ['giant monster', 'kaiju', 'creature feature'],
    loose: ['monster', 'creature', 'dinosaur', 'sea monster', 'mythical creature'],
    besideImdb: ['Horror'],
    about: /\b(monster|creature|dinosaur|beast|kaiju|prehistoric)/i,
    without: { genres: [16] },
  }),
  concept('serial-killers', 'Serial killers', { keywords: ['serial killer'] }),
  concept('gore', 'Slashers and gory horror', {
    keywords: ['gore', 'slasher', 'splatter horror', 'torture porn', 'blood and gore'],
    loose: [
      'torture', 'body horror', 'sadism', 'torture chamber', 'chainsaw', 'decapitation', 'dismemberment', 'cannibalism',
      'massacre', 'bloodbath',
    ],
    about: /\b(tortur|mutilat|gruesome|flesh|sadist|butcher|cannibal|massacr|dismember|chainsaw)/i,
    within: horrorGenres,
  }),
  concept('spies', 'Spies', {
    keywords: ['spy thriller'],
    loose: ['spy', 'espionage', 'secret agent', 'central intelligence agency (cia)', 'british spy', 'mi6', 'kgb'],
    about: /\b(spy|spies|agents?\b|espionage|intelligence|cia\b|mi5|mi6|kgb|undercover|mole\b)/i,
    without: notSuperhero,
  }),
  concept('gangsters', 'Gangsters', {
    loose: ['gangster', 'mafia', 'organized crime', 'mobster', 'yakuza', 'street gang', 'mafia boss', 'crime boss'],
    about: /\b(gangs?\b|gangsters?|mob\b|mobsters?|mafia|crime (boss|family|lord|syndicate|empire)|yakuza|cartel|underworld)/i,
    without: notSuperhero,
  }),
  concept('police', 'Police and detectives', {
    keywords: ['police procedural', 'police detective', 'buddy cop'],
    loose: ['police', 'detective', 'police officer', 'cop', 'rookie cop', 'homicide detective', 'police corruption'],
    about: /\b(polic|detective|cops?\b|officer|sheriff|inspector|precinct|homicide|investigat|lapd|nypd|law enforcement)/i,
    without: notSuperhero,
  }),
  concept('courtroom', 'Lawyers and courtrooms', {
    keywords: ['courtroom drama', 'legal drama'],
    loose: ['courtroom', 'lawyer', 'trial', 'court case', 'law firm', 'murder trial', 'jury', 'defense attorney'],
    about: /\b(court|lawyer|attorney|trial|law firm|jury|legal|judge|prosecut|juror)/i,
    without: notSuperhero,
  }),
  // "Doctor" is a title as much as a job, so an overview that only names one does not count
  concept('medical', 'Doctors and hospitals', {
    keywords: [
      'medical drama', 'medical', 'medical student', 'medical resident', 'medical school', 'emergency room',
      'surgical operation', 'paramedic',
    ],
    // A hospital is where many a scene is set, and a doctor in many a story, so two of these are not enough
    strict: true,
    loose: ['doctor', 'nurse', 'surgeon', 'medicine', 'hospital', 'ambulance'],
    about: /\b(hospital|surgeon|surgery|nurse|medical|medic|patients?|physician|midwi|clinic|paramedic)/i,
    without: { genres: [27], keywords: ['superhero'] },
  }),
  concept('prison', 'Prison', {
    keywords: ['prison escape', 'prison life', 'prison drama', "women's prison"],
    loose: ['prison', 'inmate', 'prisoner', 'imprisonment', 'prison guard', 'death row'],
    about: /\b(prison|jail|inmates?|convict|incarcerat|behind bars|penitentiary|death row|sentenced)/i,
    without: notSuperhero,
  }),
  concept('revenge', 'Revenge', {
    loose: ['revenge', 'vengeance', 'rape and revenge', 'revenge thriller', 'revenge killing'],
    about: /\b(reveng|vengeance|vengeful|aveng|retribution|payback|feud|hunts? down|track(s|ing)? down|took everything|murder of|killed)/i,
  }),
  concept('disasters', 'Disasters', {
    keywords: ['disaster movie', 'natural disaster'],
    loose: ['disaster', 'plane crash', 'airplane crash', 'shipwreck', 'earthquake', 'tsunami', 'volcano', 'tornado', 'sinking ship'],
    about: /\b(disaster|storm|tsunami|tornado|earthquake|volcan|catastroph|sinking|explosion|crash|avalanche|comet|asteroid)/i,
    without: { keywords: ['superhero', 'zombie'] },
  }),
  concept('survival-stories', 'Survival', {
    keywords: ['survival thriller', 'wilderness survival', 'struggle for survival', 'survival at sea'],
    loose: [
      'survival', 'stranded', 'survivor', 'plane crash', 'airplane crash', 'deserted island',
      'shipwreck', 'wilderness',
    ],
    about: /\b(surviv|stranded|shipwreck|storm|trapped|alive|island|wilderness)/i,
    without: { keywords: ['superhero', 'zombie'] },
  }),
  concept('apocalypse', 'Apocalypse and dystopia', {
    keywords: ['post-apocalyptic future'],
    loose: ['dystopia', 'apocalypse', 'end of the world', 'post-apocalyptic', 'zombie apocalypse'],
    about: /\b(apocal|dystop|wasteland|end of the world|collapse|civili[sz]ation|futur|society|extinct|outbreak|survivors|totalitarian|machines)/i,
    without: notSuperhero,
  }),
  concept('space', 'Space', {
    keywords: ['space opera', 'space travel'],
    loose: ['space', 'astronaut', 'spacecraft', 'spaceship', 'space station', 'space mission'],
    about: /\b(space|astronaut|galaxy|galactic|interstellar|orbit|moon\b|mars\b|star ?ship|spaceship|nasa|cosmos)/i,
    without: notSuperhero,
  }),
  concept('aliens', 'Aliens', {
    keywords: ['alien invasion', 'alien life-form'],
    loose: ['alien', 'alien planet', 'extraterrestrial', 'alien contact', 'alien race'],
    about: /\b(alien|extra-?terrestrial|ufo|invaders|from another (planet|world)|creature)/i,
    without: notSuperhero,
  }),
  concept('robots', 'Robots and AI', {
    keywords: ['giant robot', 'mecha', 'killer robot'],
    loose: ['robot', 'android', 'artificial intelligence (a.i.)', 'cyborg', 'humanoid robot'],
    about: /\b(robot|android|machines?\b|artificial|cyborg|mecha|a\.?i\.?\b|synthetic|replicant|computer)/i,
    without: notSuperhero,
  }),
  concept('martial-arts', 'Martial arts', {
    keywords: ['martial arts', 'kung fu', 'wuxia'],
    without: notSuperhero,
  }),
  concept('samurai', 'Samurai and ninjas', {
    loose: ['samurai', 'ninja', 'jidaigeki'],
    about: /\b(samurai|ninja|shogun|ronin|swords?|feudal|clan)/i,
  }),
  concept('sport', 'Sport', {
    imdb: ['Sport'],
    keywords: ['sports documentary', 'sports drama'],
    loose: ['sport', 'sports', 'football (soccer)', 'american football', 'basketball', 'boxing', 'wrestling', 'baseball'],
    about: /\b(sport|football|basketball|boxing|boxer|baseball|racing|race\b|team|coach|champion|wrestl|athlet|hockey)/i,
  }),
  concept('food', 'Food and cooking', {
    keywords: ['cooking competition', 'cooking show'],
    loose: [
      'food', 'cooking', 'chef', 'restaurant', 'baking', 'cuisine', 'french cuisine', 'gastronomy', 'gourmet',
      'culinary arts', 'cookbook', 'celebrity chef',
    ],
    about: /\b(food|cook|chef|kitchen|culinary|bak(e|ing|er)|cuisine|dish|sushi)/i,
  }),
  concept('nature', 'Nature documentaries', {
    keywords: ['nature documentary', 'wildlife documentary', 'animal documentary'],
    loose: ['nature', 'wildlife', 'ocean'],
    about: /\b(nature|wildlife|animals?|species|ocean|natural world|penguin|planet|octopus)/i,
    within: { genres: [99], imdb: ['Documentary'] },
  }),
  concept('game-shows', 'Game shows', {
    keywords: ['game show', 'quiz show', 'panel show'],
    // A film about a game show is no game show
    within: { genres: [10764], imdb: ['Game-Show'] },
  }),
  concept('growing-up', 'School and growing up', {
    keywords: ['coming of age'],
    loose: [
      'high school', 'school life', 'teen drama', 'teen comedy', 'teen movie', 'school', 'teenager',
      'high school student', 'teen angst', 'boarding school', 'private school', 'catholic school',
    ],
    about: /\b(school|teen|student|class(mate|room)?\b|college|senior year|freshman|campus|adolescen)/i,
    without: notSuperhero,
  }),
  concept('lgbtq', 'LGBTQ stories', {
    keywords: ['gay theme', "boys' love (bl)", "girls' love (gl)", 'gay romance'],
    loose: ['lgbt', 'lesbian relationship', 'queer', 'transgender', 'lgbt teen', 'coming out', 'gay relationship', 'lesbian'],
    about: /\b(gay|lesbian|queer|trans(gender)?\b|same-sex|sexuality|drag\b|homosexual|love|aids\b|boys?\b|girls?\b|women)/i,
  }),
  concept('christmas', 'Christmas', {
    loose: ['christmas', 'santa claus'],
    about: /\b(christmas|santa\b|holiday|xmas|yuletide|north pole|festive|advent\b|nutcracker)/i,
  }),
  concept('true-stories', 'True stories and real lives', {
    imdb: ['Biography'],
    keywords: ['based on true story', 'based on real person', 'based on memoir or autobiography', 'biography', 'biographical drama', 'biographical'],
  }),
  concept('video-games', 'From video games', { keywords: ['based on video game'] }),
  concept('romcom', 'Romantic comedies', {
    keywords: ['romcom'],
    // Both call it both, and it is no drama besides
    together: [{ genres: [10749, 35], imdb: ['Comedy', 'Romance'], without: [18] }],
    loose: [
      'opposites attract', 'enemies to lovers', 'friends to lovers', 'pretend relationship', 'fake relationship',
      'in love with best friend', 'friends in love', 'falling in love', 'new love', 'lovesickness', 'dating',
      'love at first sight', 'unlikely romance', 'workplace romance', 'office romance', 'teenage romance',
      'screwball comedy', 'romantic', 'lighthearted', "valentine's day",
    ],
    about: /\b(falls? (madly )?in love|falling (for|in love)|falls? for|romance|love life|soulmate|crush|lovesick|dating)\b/i,
    within: { genres: [35], imdb: ['Comedy'] },
  }),
  concept('dark-comedy', 'Dark comedy', { keywords: ['dark comedy', 'black comedy'] }),
  concept('satire', 'Satire and spoofs', { keywords: ['satire', 'social satire', 'political satire', 'parody', 'spoof'] }),
  concept('sitcom', 'Sitcoms', { keywords: ['sitcom'] }),
  concept('sketch', 'Sketch comedy', { keywords: ['sketch comedy'] }),
  concept('adult-animation', 'Adult animation', { keywords: ['adult animation'], within: { genres: [16] } }),
  concept('road-trip', 'Road trips', { keywords: ['road trip', 'road movie'] }),
];

/**
 * The concepts that are the same thing as one of IMDb's genres: a title that has the genre belongs (SPEC §8.3). The
 * other genres guide the model and the rules, and decide nothing. Music goes to talk shows with a band, News to
 * satire and Game-Show to contests over weeks; true stories are more than Biography; Adult, Film-Noir and Short have
 * no concept.
 */
export const imdbCounterparts: ReadonlyMap<string, string> = new Map(
  Object.entries({
    action: 'Action',
    adventure: 'Adventure',
    animation: 'Animation',
    comedy: 'Comedy',
    crime: 'Crime',
    documentary: 'Documentary',
    drama: 'Drama',
    family: 'Family',
    fantasy: 'Fantasy',
    'science-fiction': 'Sci-Fi',
    history: 'History',
    horror: 'Horror',
    mystery: 'Mystery',
    romance: 'Romance',
    thriller: 'Thriller',
    war: 'War',
    western: 'Western',
    reality: 'Reality-TV',
    'talk-shows': 'Talk-Show',
    musicals: 'Musical',
    sport: 'Sport',
  }),
);

/** Every code-listed set of titles that is judged. With those worked out from them (`placed`) their slugs are one namespace. */
export const listed = [...concepts, ...universes];

/**
 * Concepts that left the list, and what stands in their place (SPEC §8.3). A new slug, so that no answer is taken for
 * one about something else: the viewer is told instead, once for all the changes of one day `on`.
 */
export const retired = [
  { from: { biography: 'Life stories', 'true-story': 'Based on a true story' }, to: ['true-stories'], on: '2026-12-26' },
  { from: { school: 'School and teenagers', 'coming-of-age': 'Coming of age' }, to: ['growing-up'], on: '2026-12-26' },
  { from: { magic: 'Magic and witches' }, to: ['fantasy'], on: '2026-12-26' },
  { from: { survival: 'Survival and disaster' }, to: ['disasters', 'survival-stories'], on: '2026-12-26' },
  { from: { slapstick: 'Slapstick' }, to: [], on: '2026-12-26' },
  { from: { 'black-and-white': 'Silent and black and white' }, to: [], on: '2026-12-26' },
] as const satisfies { from: Record<string, string>; to: string[]; on: string }[];

export const conceptNames = new Map([...listed, ...placed].map(({ slug, name }) => [slug, name]));

// TMDB's genres of series that are two at once
const paired = new Map([
  [10759, ['action', 'adventure']],
  [10765, ['science-fiction', 'fantasy']],
  [10768, ['war', 'politics']],
]);
const namedBy = (genre: number) => paired.get(genre) ?? concepts.filter(({ genres }) => genres.includes(genre)).map(({ slug }) => slug);

/**
 * A title's genres as TMDB names them, put right as people put its categories right (SPEC §8.3). One it was put in comes
 * first, since a card shows no more than three.
 */
export function correctedGenres(
  genres: readonly { id: number; name: string }[],
  corrections: readonly { category: string; belongs: boolean }[],
): string[] {
  const said = new Map(corrections.map(({ category, belongs }) => [category, belongs]));
  const kept = genres.flatMap(({ id, name }) => {
    const named = namedBy(id);
    if (!named.some((slug) => said.get(slug) === false)) return [name];
    return named.filter((slug) => said.get(slug) !== false).map((slug) => conceptNames.get(slug)!);
  });
  const there = new Set(genres.flatMap(({ id }) => namedBy(id)));
  const putIn = concepts.filter(({ slug, genres: own }) => own.length && said.get(slug) && !there.has(slug)).map(({ name }) => name);
  return [...new Set([...putIn, ...kept])];
}

const themes = new Set([...concepts, ...placed].map(({ slug }) => slug));

/** How an answer under the slug is grouped where answers are told in words. */
export const tasteAbout = (slug: string) =>
  themes.has(slug) || parseEntityKey(slug)?.kind === 'keyword' ? ('genres and themes' as const) : ('universes, studios and channels' as const);

// A studio is a production company, a channel a network and a keyword one of TMDB's. They come from the data, so their
// keys carry TMDB's id
const ENTITY_KEY = /^(studio|channel|keyword)-(\d{1,9})$/;
export type EntityKind = 'studio' | 'channel' | 'keyword';

export const entityKey = (kind: EntityKind, id: number) => `${kind}-${id}`;

export function parseEntityKey(key: string) {
  const [, kind, id] = ENTITY_KEY.exec(key) ?? [];
  return kind ? { kind: kind as EntityKind, id: Number(id) } : undefined;
}
