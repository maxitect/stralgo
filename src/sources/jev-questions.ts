// SPEC §8.3: what Jev, TypeSafe's classification model, is asked about each category. One entry a category, to be changed
// one at a time: these are Jev's alone, and what Claude reads is in `category-definitions.ts`. `{type}` becomes film or
// series. A change of an entry is a new wording, by which the titles that Jev sorted can be sorted again
// (`categories --all`). The cut is no part of it: `jev_cut` in `src/engine/params.ts`. Twelve were tuned with
// `scripts/tune-jev.ts` (SPEC §11, D63): those with examples, and those whose yes and no are longer than the rest.

export type JevQuestion = { question: string; yes: string; no: string; examples?: { yes: string[]; no: string[] } };

export const jevQuestions: Record<string, JevQuestion> = {
  // Broad genres
  action: {
    question: 'Does this {type} belong in the category "Action"?',
    yes: 'Fights, chases, shootouts or battles carry the title and are a main reason to watch it.',
    no: 'A drama or comedy with one or two such scenes.',
  },
  adventure: {
    question: 'Does this {type} belong in the category "Adventure"?',
    yes: 'A journey, quest, expedition or treasure hunt into the unknown or the dangerous drives the story, epic and family adventures included.',
    no: 'Action in one familiar place.',
  },
  animation: {
    question: 'Does this {type} belong in the category "Animation"?',
    yes: 'Animated throughout, by any technique, anime included.',
    no: 'Live action with animated effects or a short animated part.',
  },
  comedy: {
    question: 'Does this {type} belong in the category "Comedy"?',
    yes: 'Meant above all, or as much as anything, to make people laugh; includes comedy-dramas, sitcoms and comic panel shows.',
    no: 'A serious title with some jokes.',
  },
  crime: {
    question: 'Does this {type} belong in the category "Crime"?',
    yes: 'A crime, criminals or the investigation of a crime is the core of the story.',
    no: 'A crime that only sets off another kind of story.',
  },
  documentary: {
    question: 'Does this {type} belong in the category "Documentaries"?',
    yes: 'Non-fiction that documents real people, events or nature.',
    no: 'Reality contests, talk shows, magazine shows or fiction in documentary style.',
  },
  drama: {
    question: 'Does this {type} belong in the category "Drama"?',
    yes: 'A serious story of characters and their conflicts; includes comedy-dramas and serious crime, history, war or romance.',
    no: 'Pure comedy, pure spectacle or non-fiction.',
  },
  family: {
    question: 'Does this {type} belong in the category "Family"?',
    yes: "Made so that children and adults can enjoy it together: family films, animated features, family sitcoms, preschool and children's shows.",
    no: 'An adult drama or comedy about a family.',
  },
  childrens: {
    question: 'Does this {type} belong in the category "Children\'s"?',
    yes: 'Made mainly for children, including school-age and preteen viewers, even if adults enjoy it: preschool shows, cartoons, animated adventure or magic-school series, fairy tales, Disney or Pixar-style animated features. Also live-action children\'s soaps, costumed-hero serials, and slapstick talking-animal comedies.',
    no: 'Teenage or adult animation. Live-action family films pitched to all ages rather than chiefly children, especially fantasies with dark, frightening or satirical edges, even when adapted from children\'s books or led by a child. A Family genre tag or child protagonist alone is not enough.',
    examples: {
      yes: ['Batman: The Animated Series (1992)', 'Wolfblood (2012)'],
      no: ['Stuart Little 2 (2002)', 'The Cat in the Hat (2003)'],
    },
  },
  fantasy: {
    question: 'Does this {type} belong in the category "Fantasy"?',
    yes: 'Magic, witches and wizards, mythical beings or an invented magical world is essential to the story, fairy tales included.',
    no: 'Science fiction, superheroes with a scientific origin, plain ghost horror or one surreal touch.',
  },
  'science-fiction': {
    question: 'Does this {type} belong in the category "Science fiction"?',
    yes: 'Imagined science, technology, space travel, aliens, time travel or a speculative future is essential to the story.',
    no: 'A present-day thriller with gadgets, or pure magic.',
  },
  history: {
    question: 'Does this {type} belong in the category "History and period drama"?',
    yes: 'Set in a real past era well before it was made, and that era matters: costume drama, historical events.',
    no: 'Invented fantasy worlds, recent events, or an old film set in its own time.',
    examples: {
      yes: ['History\'s Greatest Warriors (2026)'],
      no: ['The Reader (2008)', 'Big Eyes (2014)'],
    },
  },
  horror: {
    question: 'Does this {type} belong in the category "Horror"?',
    yes: 'Fear, dread or gruesome menace is a major draw, whatever the genre label: horror and horror comedies; slashers and killers picking off trapped victims; monster or demon hunting; gory creature survival, including animation and action; disturbing psychological or religious-killing thrillers; mysteries or soaps built around a macabre, seemingly supernatural killer.',
    no: 'Frightening material is absent, incidental or harmless: ordinary crime, detective, spy or action thrillers; whodunits and melodramas with murders but no macabre menace; fantasy, superhero or science-fiction adventures where monsters are mainly spectacle; gentle spooky family fare; romances with supernatural beings played without dread.',
  },
  mystery: {
    question: 'Does this {type} belong in the category "Mystery"?',
    yes: 'A puzzle or secret that the characters and the viewer try to solve drives the story.',
    no: 'A crime story where everything is known, or one with a late twist.',
  },
  romance: {
    question: 'Does this {type} belong in the category "Romance"?',
    yes: 'The love story is the story, or fully half of it.',
    no: 'A love interest or marriage beside another plot.',
    examples: {
      yes: ['Berlin Correspondent (1942)', 'The Amazing Spider-Man 2 (2014)'],
      no: [],
    },
  },
  thriller: {
    question: 'Does this {type} belong in the category "Thrillers"?',
    yes: 'Suspense, danger and tension drive the story from start to end: hunts, conspiracies, psychological threat.',
    no: 'Action spectacle or drama that is tense at moments.',
    examples: {
      yes: ['Apollo 13 (1995)', '11.22.63 (2016)'],
      no: ['Parasyte -the maxim- (2014)', 'The Rain (2018)'],
    },
  },
  war: {
    question: 'Does this {type} belong in the category "War"?',
    yes: 'Set in a war and about it: combat, soldiers, occupation or civilians living through it.',
    no: 'Veterans long after, a war in the background, or wars in invented worlds.',
  },
  western: {
    question: 'Does this {type} belong in the category "Westerns"?',
    yes: 'Set in the American West of the frontier era or built on its forms, spaghetti and modern westerns included.',
    no: 'Any present-day story with a ranch.',
  },
  music: {
    question: 'Does this {type} belong in the category "Films and series about music"?',
    yes: 'About musicians, bands, singers or making music, concert films and music documentaries included.',
    no: 'Variety shows, dance shows, or a film that merely has songs.',
  },
  reality: {
    question: 'Does this {type} belong in the category "Reality television"?',
    yes: 'Unscripted television that follows real people or has them compete: dating, survival, talent, makeover, work.',
    no: 'Quizzes, talk shows, documentaries or fiction about such a show.',
  },
  'talk-shows': {
    question: 'Does this {type} belong in the category "Talk shows"?',
    yes: 'A host talks with guests or presents discussion as the format itself, late-night shows included.',
    no: 'Comedy panel games, news bulletins, clip shows or award nights.',
  },
  soaps: {
    question: 'Does this {type} belong in the category "Soaps and telenovelas"?',
    yes: 'A long-running serial melodrama of families, love and intrigue, shown daily or nearly so: soap operas, telenovelas, Turkish and Asian daily dramas.',
    no: 'Ordinary weekly drama series.',
  },
  news: {
    question: 'Does this {type} belong in the category "News and current affairs"?',
    yes: 'Real news bulletins, current affairs, political interview or investigative journalism programmes.',
    no: 'News satire, fiction about journalists, or celebrity gossip.',
  },

  // Themes and forms
  politics: {
    question: 'Does this {type} belong in the category "Politics"?',
    yes: 'Politicians, elections, government or political struggle are the subject, political satire included.',
    no: 'A president or minister who appears in an action, spy or crime story.',
  },
  heist: {
    question: 'Does this {type} belong in the category "Heists"?',
    yes: 'Planning and carrying out a big robbery, theft or elaborate con is the main plot.',
    no: 'Any thief, or one robbery among other events.',
  },
  'time-travel': {
    question: 'Does this {type} belong in the category "Time travel"?',
    yes: 'Characters travel in time, slip into another era or relive the same time, and the plot depends on it.',
    no: 'Flashbacks, or stories told in several eras.',
  },
  whodunnit: {
    question: 'Does this {type} belong in the category "Whodunnits"?',
    yes: 'Puzzle mysteries built around guessing which of several suspects did it, through clues, secrets and a final reveal: classic detective cases, amateur-sleuth mysteries, and confined groups where someone present is secretly guilty, even in westerns or other genres. Detective series solving such puzzles count.',
    no: 'Stories with a crime or mystery but driven by something else: conspiracy or political thrillers, chases, revenge or memory puzzles, searches for missing relatives, emotional cold-case or forensic dramas, police procedure, and romantic or action comedy capers. Also stories where the culprit is known early.',
    examples: {
      yes: [],
      no: ['CSI: Miami (2002)', 'Sherlock Holmes (2009)'],
    },
  },
  mockumentary: {
    question: 'Does this {type} belong in the category "Mockumentaries"?',
    yes: 'Fiction told in the form of a documentary, serious or comic, with interviews or a crew.',
    no: 'Real documentaries, or found-footage horror without that form.',
  },
  'true-crime': {
    question: 'Does this {type} belong in the category "True crime"?',
    yes: 'Tells a real crime, criminal or criminal case, as documentary or as drama, films about real gangsters and robbers included.',
    no: 'Fiction loosely inspired by one, or real events that are not about a crime.',
  },
  zombies: {
    question: 'Does this {type} belong in the category "Zombies"?',
    yes: 'Zombies or the infected who act like them are the main threat or characters.',
    no: 'Demons, vampires, mummies or one undead figure.',
  },
  superheroes: {
    question: 'Does this {type} belong in the category "Superheroes"?',
    yes: 'Superheroes or people with powers who act as heroes or villains lead the story, parodies included.',
    no: 'Wizards, mythic heroes, or ordinary masked avengers with no superhero tradition.',
  },
  'stand-up': {
    question: 'Does this {type} belong in the category "Stand-up comedy"?',
    yes: 'A stand-up performance, or a series of them.',
    no: 'A sitcom or documentary about a comedian, or sketch shows.',
  },
  anime: {
    question: 'Does this {type} belong in the category "Anime"?',
    yes: 'Japanese animation, for any age.',
    no: 'Western cartoons in that style, or live-action adaptations.',
  },
  musicals: {
    question: 'Does this {type} belong in the category "Musicals"?',
    yes: 'The characters sing the story, on film, on stage or animated with songs that carry the plot.',
    no: 'Films about musicians who perform, concerts, or shows with a few songs.',
  },
  vampires: {
    question: 'Does this {type} belong in the category "Vampires and werewolves"?',
    yes: 'Vampires or werewolves are central.',
    no: 'Other monsters, or one such figure in a wide cast.',
  },
  supernatural: {
    question: 'Does this {type} belong in the category "Ghosts and the supernatural"?',
    yes: 'Ghosts, hauntings, possession, demons or psychic contact with the dead are central.',
    no: 'Vampires, zombies, magic worlds or superpowers.',
  },
  monsters: {
    question: 'Does this {type} belong in the category "Monsters and creatures"?',
    yes: 'A monstrous creature is the central threat or figure: giant beasts, kaiju, killer animals, mutants.',
    no: 'Human killers, vampires, ghosts, or hero shows with a monster each week.',
    examples: {
      yes: ['Ultraman Max (2005)', 'Ultraman Leo (1974)'],
      no: ['The Swarm (2023)', 'Prometheus (2012)'],
    },
  },
  'serial-killers': {
    question: 'Does this {type} belong in the category "Serial killers"?',
    yes: 'A killer with a series of victims, or the hunt for one, is central, slasher killers included.',
    no: 'A single murder, hitmen, or one killer in a single episode.',
  },
  gore: {
    question: 'Does this {type} belong in the category "Slashers and gory horror"?',
    yes: 'Horror centred on a killer stalking or murdering victims, including restrained domestic psycho-thrillers and supernatural slasher figures; sadistic torture or abuse horror, even in realistic period dramas; splatter; and horror films noted for grisly deaths, mutilation or nightmarish bodily imagery.',
    no: 'Action, drama, fantasy, science-fiction or conspiracy stories featuring gory zombies, parasites or infections, especially series and animation; wide-ranging horror anthologies spanning many subgenres; mystery-led psychological space horror; ghostly or atmospheric horror; creature adventures; and violent crime or war stories lacking a horror approach.',
  },
  spies: {
    question: 'Does this {type} belong in the category "Spies"?',
    yes: 'Spies, secret agents or intelligence work are central, spoofs and government operatives included.',
    no: 'Police, thieves, hackers or bodyguards.',
  },
  gangsters: {
    question: 'Does this {type} belong in the category "Gangsters"?',
    yes: 'Organised crime is central: mafia, gangs, cartels, yakuza, underworld bosses and their people, comic ones included.',
    no: 'A crime boss who is merely the villain of another story.',
  },
  police: {
    question: 'Does this {type} belong in the category "Police and detectives"?',
    yes: 'Police officers or detectives, private ones included, at work on cases lead the story.',
    no: 'A plot in which the police merely appear.',
  },
  courtroom: {
    question: 'Does this {type} belong in the category "Lawyers and courtrooms"?',
    yes: 'Lawyers at work, a trial or the law are central, legal thrillers included.',
    no: 'A lead who happens to be a lawyer, or a trial only at the end.',
  },
  medical: {
    question: 'Does this {type} belong in the category "Doctors and hospitals"?',
    yes: 'Doctors, nurses, patients or a hospital, and medical work or discovery, are central.',
    no: 'A character who happens to be a doctor, a hospital that is only the scene of a crime or horror story, or one illness or injury in the plot.',
  },
  prison: {
    question: 'Does this {type} belong in the category "Prison"?',
    yes: 'Life in a prison or camp, or an escape from it, is most of the story.',
    no: 'A character who was once in prison, or a short time there.',
  },
  revenge: {
    question: 'Does this {type} belong in the category "Revenge"?',
    yes: 'Taking revenge is what drives the main character and the plot.',
    no: 'A grudge or feud that is one motive among others.',
  },
  disasters: {
    question: 'Does this {type} belong in the category "Disasters"?',
    yes: 'A catastrophe that strikes many people is the story: earthquakes, storms, floods, fires, sinking ships, crashes, disaster films included.',
    no: 'War, an invasion, an epidemic of zombies, life after the end of the world, or one person in danger.',
  },
  'survival-stories': {
    question: 'Does this {type} belong in the category "Survival"?',
    yes: 'People cut off from help try to stay alive against the wild, the sea, the cold or another extreme situation, and that struggle is the story.',
    no: 'Survival contests on television, hostage plots, a killer who hunts his victims, or ordinary danger.',
  },
  apocalypse: {
    question: 'Does this {type} belong in the category "Apocalypse and dystopia"?',
    yes: 'The end of the world, what is left after it, or an oppressive future society is the setting and the matter.',
    no: 'A threat to the world that heroes avert.',
  },
  space: {
    question: 'Does this {type} belong in the category "Space"?',
    yes: 'Most of it takes place in space or on space missions, real or invented.',
    no: 'Aliens on Earth, or fantasy on another world with no space travel.',
  },
  aliens: {
    question: 'Does this {type} belong in the category "Aliens"?',
    yes: 'Beings from other worlds, their arrival or contact with them, are central.',
    no: 'Space stories with aliens only as background figures.',
  },
  robots: {
    question: 'Does this {type} belong in the category "Robots and AI"?',
    yes: 'Robots, androids, artificial intelligence, thinking machines or piloted giant robots are central, as heroes or as the threat.',
    no: 'Gadgets, or one robot in the cast.',
  },
  'martial-arts': {
    question: 'Does this {type} belong in the category "Martial arts"?',
    yes: 'Trained hand-to-hand or sword combat of a martial tradition is the main attraction: kung fu, karate, wuxia.',
    no: 'Gun action, brawls, or any title with fights.',
  },
  samurai: {
    question: 'Does this {type} belong in the category "Samurai and ninjas"?',
    yes: 'Samurai or ninjas lead the story.',
    no: 'One such figure among others, or modern yakuza.',
  },
  sport: {
    question: 'Does this {type} belong in the category "Sport"?',
    yes: 'The story is about athletes, a team, a competition or a sport, documentaries included.',
    no: 'A match, a fight or a gambler that happens in it.',
  },
  food: {
    question: 'Does this {type} belong in the category "Food and cooking"?',
    yes: 'Cooking, food, chefs or a restaurant are central, contests and documentaries included.',
    no: 'A character who happens to cook, or one meal.',
  },
  nature: {
    question: 'Does this {type} belong in the category "Nature documentaries"?',
    yes: 'A documentary about animals, plants, landscapes or the natural world.',
    no: 'Travel, science, climate politics, gardening, or fiction with animals.',
  },
  'game-shows': {
    question: 'Does this {type} belong in the category "Game shows"?',
    yes: 'Contestants or panels play a quiz or game under rules, panel games included.',
    no: 'Reality contests over weeks, talk or variety shows.',
  },
  'growing-up': {
    question: 'Does this {type} belong in the category "School and growing up"?',
    yes: 'School or college life, teenagers and their world, or a young person who grows up and changes through it, is the heart of the story.',
    no: 'A story whose lead is simply young, one class scene, or a midlife crisis.',
  },
  lgbtq: {
    question: 'Does this {type} belong in the category "LGBTQ stories"?',
    yes: 'Gay, lesbian, bisexual, trans or queer lives or love are central to the story or its lead.',
    no: 'A minor character, a hint, or a case that merely involves someone gay.',
  },
  christmas: {
    question: 'Does this {type} belong in the category "Christmas"?',
    yes: 'Christmas is the setting and the matter of the story.',
    no: 'One scene or a snowy ending.',
  },
  'true-stories': {
    question: 'Does this {type} belong in the category "True stories and real lives"?',
    yes: 'Tells the life of a real person, as drama or documentary, or retells real events as a drama.',
    no: 'A documentary with no such person at its centre, reality shows, an invented tale about a real figure, or fiction merely set among real events.',
    examples: {
      yes: ['Ip Man: Kung Fu Legend (2026)', 'Hello Bachhon (2026)'],
      no: ['Voyeur (2017)', 'Epstein: Secrets, Power and Lies - with Emily Maitlis (2026)'],
    },
  },
  'video-games': {
    question: 'Does this {type} belong in the category "From video games"?',
    yes: 'Adapted from a video game or its world.',
    no: 'Stories about players or games that do not exist.',
  },
  romcom: {
    question: 'Does this {type} belong in the category "Romantic comedies"?',
    yes: 'A comedy where romance drives much of the story or payoff: courtship, winning back a love, exes reuniting, or a couple heading to marriage. Includes screwball, action, crime, adventure and raunchy comedies with a prominent romantic thread, even when a scheme, chase or quest dominates the premise.',
    no: 'A comedy where romance is merely incidental; a serious romance or drama with some humour; or a romance or workplace-rivalry drama where love may blossom but nothing clearly indicates comedy is a main aim. Light premises or opposites-attract setups alone are not enough.',
  },
  'dark-comedy': {
    question: 'Does this {type} belong in the category "Dark comedy"?',
    yes: 'Finds its laughs in death, crime, cruelty or despair.',
    no: 'Light comedy with a crime in it, or a grim drama without jokes.',
    examples: {
      yes: ['The Big Lebowski (1998)', 'Maps to the Stars (2014)'],
      no: ['Inglourious Basterds (2009)', 'Birds of Prey (and the Fantabulous Emancipation of One Harley Quinn) (2020)'],
    },
  },
  satire: {
    question: 'Does this {type} belong in the category "Satire and spoofs"?',
    yes: 'Mocks society, politics, a genre or a known work by exaggeration or parody, news satire included.',
    no: 'Ordinary comedy with a few jabs.',
  },
  sitcom: {
    question: 'Does this {type} belong in the category "Sitcoms"?',
    yes: 'A comedy series of short episodes about the same characters in the same setting, animated ones included.',
    no: 'Films, sketch shows, or hour-long comedy-dramas.',
  },
  sketch: {
    question: 'Does this {type} belong in the category "Sketch comedy"?',
    yes: 'A programme or film made of separate short comic scenes.',
    no: 'Talk shows, sitcoms, or stories about such a show.',
  },
  'adult-animation': {
    question: 'Does this {type} belong in the category "Adult animation"?',
    yes: 'Cartoons in the adult-animation tradition: sitcoms, satire, and irreverent, crude, raunchy or darkly comic series and films, including non-Japanese action-comedies with edgy humour. Also Western or other non-anime animation explicitly made for adults, with graphic violence, sex or mature drama.',
    no: 'Animation for children or families. Also Japanese anime series and films, including those aimed at teenagers or adults: action, fantasy, science fiction, horror, mystery, political or war drama, however violent or serious. Anime counts only when chiefly explicit or crude adult comedy.',
  },
  'road-trip': {
    question: 'Does this {type} belong in the category "Road trips"?',
    yes: 'A journey by road, and what happens to the travellers on it, is the story.',
    no: 'One drive or chase.',
  },

  // Universes: films, series and specials alike
  marvel: {
    question: 'Does this {type} belong in the category "Marvel Cinematic Universe"?',
    yes: 'Part of the Marvel Cinematic Universe: the films from Iron Man (2008) on and the series and specials that share their world.',
    no: 'Other Marvel adaptations.',
  },
  dc: {
    question: 'Does this {type} belong in the category "DC"?',
    yes: 'Based on DC Comics characters, in any film, series or animation: Batman, Superman, Joker, Watchmen, the Arrow series.',
    no: 'It is not part of it.',
  },
  'spider-man': {
    question: 'Does this {type} belong in the category "Spider-Man"?',
    yes: 'Spider-Man, Venom or other characters of his comics lead it, animated or live, by any studio.',
    no: 'It is not part of it.',
  },
  'x-men': {
    question: 'Does this {type} belong in the category "X-Men"?',
    yes: 'About the X-Men or their mutants, Wolverine, Deadpool and Legion included, animated or live.',
    no: 'It is not part of it.',
  },
  'star-wars': {
    question: 'Does this {type} belong in the category "Star Wars"?',
    yes: 'Set in the Star Wars galaxy, films, series, animation and specials alike.',
    no: 'It is not part of it.',
  },
  'star-trek': {
    question: 'Does this {type} belong in the category "Star Trek"?',
    yes: 'Set in the world of Star Trek, films, series and animation alike.',
    no: 'Parodies, or documentaries about its fans.',
  },
  'middle-earth': {
    question: 'Does this {type} belong in the category "Middle-earth"?',
    yes: "Set in Tolkien's Middle-earth: The Lord of the Rings, The Hobbit, The Rings of Power, animated versions.",
    no: 'It is not part of it.',
  },
  'wizarding-world': {
    question: 'Does this {type} belong in the category "The Wizarding World of Harry Potter"?',
    yes: 'Set in the world of Harry Potter and Fantastic Beasts, and specials about those films.',
    no: 'It is not part of it.',
  },
  'james-bond': {
    question: 'Does this {type} belong in the category "James Bond"?',
    yes: 'A James Bond film, unofficial ones included.',
    no: 'Other spy films or spoofs.',
  },
  'mission-impossible': {
    question: 'Does this {type} belong in the category "Mission: Impossible"?',
    yes: 'Part of Mission: Impossible, films and the original series.',
    no: 'It is not part of it.',
  },
  'fast-and-furious': {
    question: 'Does this {type} belong in the category "Fast & Furious"?',
    yes: 'Part of Fast & Furious, its spin-offs and animated series included.',
    no: 'It is not part of it.',
  },
  'john-wick': {
    question: 'Does this {type} belong in the category "John Wick"?',
    yes: 'Part of John Wick, Ballerina and The Continental included.',
    no: 'It is not part of it.',
  },
  'indiana-jones': {
    question: 'Does this {type} belong in the category "Indiana Jones"?',
    yes: 'About Indiana Jones, The Young Indiana Jones included.',
    no: 'It is not part of it.',
  },
  'pirates-of-the-caribbean': {
    question: 'Does this {type} belong in the category "Pirates of the Caribbean"?',
    yes: 'Part of the Pirates of the Caribbean films.',
    no: 'Other pirate stories.',
  },
  'jurassic-park': {
    question: 'Does this {type} belong in the category "Jurassic Park"?',
    yes: 'Part of Jurassic Park or Jurassic World, animated series included.',
    no: 'Other dinosaur stories.',
  },
  'godzilla-and-kong': {
    question: 'Does this {type} belong in the category "Godzilla and King Kong"?',
    yes: 'Has Godzilla or King Kong as a title figure or main monster, from any country or studio, or shares their screen world.',
    no: 'It is not part of it.',
  },
  'planet-of-the-apes': {
    question: 'Does this {type} belong in the category "Planet of the Apes"?',
    yes: 'Part of Planet of the Apes, any version.',
    no: 'It is not part of it.',
  },
  'alien-and-predator': {
    question: 'Does this {type} belong in the category "Alien and Predator"?',
    yes: 'Part of Alien, Predator or their crossover, Prometheus and Alien: Earth included.',
    no: 'It is not part of it.',
  },
  terminator: {
    question: 'Does this {type} belong in the category "Terminator"?',
    yes: 'Part of The Terminator, series and animation included.',
    no: 'It is not part of it.',
  },
  'the-matrix': {
    question: 'Does this {type} belong in the category "The Matrix"?',
    yes: 'Part of The Matrix, The Animatrix included.',
    no: 'It is not part of it.',
  },
  'mad-max': {
    question: 'Does this {type} belong in the category "Mad Max"?',
    yes: 'Part of Mad Max, Furiosa included.',
    no: 'It is not part of it.',
  },
  dune: {
    question: 'Does this {type} belong in the category "Dune"?',
    yes: "Based on Frank Herbert's Dune, any version.",
    no: 'It is not part of it.',
  },
  transformers: {
    question: 'Does this {type} belong in the category "Transformers"?',
    yes: 'Part of Transformers, films, cartoons and Bumblebee included.',
    no: 'It is not part of it.',
  },
  gundam: {
    question: 'Does this {type} belong in the category "Gundam"?',
    yes: 'Part of Gundam, any series or film.',
    no: 'It is not part of it.',
  },
  'the-hunger-games': {
    question: 'Does this {type} belong in the category "The Hunger Games"?',
    yes: 'Part of The Hunger Games, its prequels included.',
    no: 'It is not part of it.',
  },
  twilight: {
    question: 'Does this {type} belong in the category "Twilight"?',
    yes: 'Part of The Twilight Saga.',
    no: 'The Twilight Zone or other vampire romances.',
  },
  'rocky-and-creed': {
    question: 'Does this {type} belong in the category "Rocky and Creed"?',
    yes: 'Part of Rocky or Creed.',
    no: 'It is not part of it.',
  },
  ghostbusters: {
    question: 'Does this {type} belong in the category "Ghostbusters"?',
    yes: 'Part of Ghostbusters, cartoons and the 2016 film included.',
    no: 'It is not part of it.',
  },
  'the-conjuring': {
    question: 'Does this {type} belong in the category "The Conjuring"?',
    yes: 'Part of The Conjuring, the Annabelle and Nun films included.',
    no: 'It is not part of it.',
  },
  'evil-dead': {
    question: 'Does this {type} belong in the category "Evil Dead"?',
    yes: 'Part of Evil Dead, Army of Darkness and Ash vs Evil Dead included.',
    no: 'It is not part of it.',
  },
  halloween: {
    question: 'Does this {type} belong in the category "Halloween"?',
    yes: 'Part of the Halloween film series about Michael Myers, Halloween III included.',
    no: 'Other stories set at Halloween.',
  },
  scream: {
    question: 'Does this {type} belong in the category "Scream"?',
    yes: 'Part of Scream, its television series included.',
    no: 'It is not part of it.',
  },
  saw: {
    question: 'Does this {type} belong in the category "Saw"?',
    yes: 'Part of the Saw horror series, Jigsaw and Spiral included.',
    no: 'It is not part of it.',
  },
  'toy-story': {
    question: 'Does this {type} belong in the category "Toy Story"?',
    yes: 'Part of Toy Story, its shorts, specials and Lightyear included.',
    no: 'It is not part of it.',
  },
  shrek: {
    question: 'Does this {type} belong in the category "Shrek"?',
    yes: 'Part of Shrek, Puss in Boots and specials included.',
    no: 'It is not part of it.',
  },
  'despicable-me': {
    question: 'Does this {type} belong in the category "Despicable Me and Minions"?',
    yes: 'Part of Despicable Me or Minions.',
    no: 'It is not part of it.',
  },
  'ice-age': {
    question: 'Does this {type} belong in the category "Ice Age"?',
    yes: 'Part of the Ice Age animated series, its specials included.',
    no: 'It is not part of it.',
  },
  'how-to-train-your-dragon': {
    question: 'Does this {type} belong in the category "How to Train Your Dragon"?',
    yes: 'Part of How to Train Your Dragon, series and the live-action film included.',
    no: 'It is not part of it.',
  },
  'kung-fu-panda': {
    question: 'Does this {type} belong in the category "Kung Fu Panda"?',
    yes: 'Part of Kung Fu Panda, its series and specials included.',
    no: 'It is not part of it.',
  },
};
