import { listed } from './concepts.js';

// SPEC §8.3: which of TMDB's keywords can be offered as something a viewer keeps turning down.

// How a title was made, sold or published, and not what it is about
const production =
  /stinger$|^based on |^(live action )?remake$|^(sequel|prequel|reboot|spin off|miniseries|adaptation|literary adaptation|making of|compilation|web series|tv special|pre-code|silent film|black and white|vistavision|metrocolor|woman director|computer animation|3d animation|hand drawn animation|cgi-live action hybrid|motion capture|original (net|video) animation \((ona|ova)\)|edited from tv series|archive footage|animated scene|avant garde|experimental cinema|semi[- ](auto)?biographical|independent film|jukebox musical|softcore|video nasty|told in flashback|nonlinear timeline|multiple storylines|multiple perspectives|breaking the fourth wall|flashback|narration)$|\bshort( film|s)?$|^short /;

// TMDB's words for the tone of a title and how it is told, which say nothing of the story either
const tone = new Set(
  `absurd absurdist admiring adoring affectation aggressive ambiguous ambivalent amused angry antagonistic anxious
  apathetic apologetic appreciative approving arrogant assertive audacious authoritarian awestruck baffled bewildered
  biting bitter bittersweet blunt bold brisk callous calm campy candid casual cautionary celebratory cerebral charming
  cheerful cliché clinical comforting commanding compassionate complex complicated conceited critical cruel curious
  cynical dark deadpan defiant demeaning depressed depressing derisive derogatory desperate detached didactic dignified direct
  disapproving disdainful disgusted disheartening disrespectful distressing disturbed domineering doubtful dramatic
  dreary dubious earnest egotistical embarrassed emotional empathetic enchant enraged enthusiastic epic euphoric excited
  exciting exhilarated explosive exuberant factual familiar farcical feelgood forceful foreboding frantic frightened
  frustrated furious gentle ghoulish gloomy grand grim grimdark gritty hard harsh heartfelt hilarious hopeful hopeless
  horrified hostile imaginative incredulous inflammatory informative inspirational inspiring instructive intense
  intimate introspective ironic irreverent joyful joyous lighthearted loving lyrical macabre malicious meditative
  melancholy melodramatic mischievous mocking modest mysterious nervous nostalgic objective offbeat ominous optimistic
  paranoid pathetic pessimistic philosophical playful powerful pretentious provocative questioning reflective relaxed
  reminiscent ridiculous sarcastic sardonic satirical scathing sentimental serene serious shocking sincere sinister
  somber speculative straightforward surreal suspicious sympathetic taunting tearjerker tense thoughtful tragic
  unassuming understated urgent vexed vibrant vindictive whimsical wistful witty wonder wry zealous`
    .split(/\s+/)
    .concat('heart warming', 'matter of fact', 'mean spirited', 'slow burn', 'thought provoking'),
);

// One that a category goes by is that category's, which is offered in its place
const ofCategories = new Set(listed.flatMap(({ keywords, loose }) => [...keywords, ...loose]));

export const tellsStory = (name: string) => !production.test(name) && !tone.has(name) && !ofCategories.has(name);
