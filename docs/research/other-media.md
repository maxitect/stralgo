# Books, comics and podcasts beside films and series

Research of 2 January 2027 (spike S6, T155). It asks whether stralgo could also recommend things to read and hear, whether taste carries from one kind to the other, and what it would take. Nothing of it is built. Where this document and `docs/SPEC.md` disagree, the spec is right.

Real figures come from a copy of the first household's library, with its viewers as `viewer-1` and `viewer-2`. No title that anybody named is in this document.

## 1. The recommendation

**Decided on 2 January 2027, after this was written (D93):** novels and comics, yes; podcasts, no; audiobooks as a form of a book. The blind list was answered and passed (section 4.3). Comics go against the advice below, so T162 looks for a source first. What follows is the recommendation as it stood before.

**Build none of it now.** Of the four kinds, books alone are worth a second look, and one blind list of 30 books per viewer is the test of that (section 4). The maintainer's word on each kind is still to come.

| Kind | Source | Coverage, on a sample | Terms | Signal | Cost | Verdict |
|---|---|---|---|---|---|---|
| **Novels** | Open Library, by its monthly dump. Wikidata for what was made into a film | Good: a description for 98% of the 300 most shelved and 82% of places 3,001 to 20,000 | The best of all: no rights claimed, dumps meant to be taken | Clear answers: loved, liked, gave up. No history comes in by itself | $0.42 and 81 MB for 10,000 books. 4 or 5 tickets | **Not now.** Yes if the blind list shows that taste picks better than chance. Until then, the notes of the dossier (section 5) |
| **Comics and manga** | None that will do. AniList has the facts and forbids keeping them; Open Library may be kept and cannot tell a comic from a novel | AniList 100%, manga alone. Open Library 73%, by volume and not by work | AniList forbids "mass collection"; Comic Vine is for non-commercial use | As books, but a run has no end and a volume is no work | As books, and a source to be made first | **No,** until there is a source |
| **Podcasts** | Podcast Index, by its weekly dump | Very good: 98% of 150 podcasts from the charts found, 96% with a description | The dump is offered for download; the API's answers may not be kept | Weak. Nothing ends, and no answer exists to test with | $0.42 and 81 MB for 10,000 shows. 4 or 5 tickets | **No.** Nobody asked for one, and nothing could be measured |
| **Audiobooks** | That of the book | Open Library knows an audio edition of 71% of the 240 novels | As books | That of the book | None of their own | **Not a kind.** A form of a book, and a word on its page at most |

Three findings carry this:

1. **Books and films do share one space of vectors.** A novel finds the film made from it first among 28,010 titles 98 times in 100, and 94 in 100 with its name, author and year taken out.
2. **Books do nothing for somebody whose films are known.** With 36 books and comics that `viewer-1` loves in the profile, the order of 492 held out answers changed by nothing that can be told from zero (−0.0004, 95%: −0.0031 to +0.0012), once adaptations were set aside.
3. **They do a little for a newcomer.** With ten or thirty liked titles known, the 21 loved books improved the order by more than popular books did, in each of ten draws of those titles: by about 0.02 and 0.01 more, on a scale where chance is 0.5 and perfect is 1. That is one person's answers.

## 2. Which kinds, and what the words mean

| | Novels | Comics and manga | Podcasts | Audiobooks |
|---|---|---|---|---|
| **One thing to recommend** | The work, not the edition. In a series, its first book, or the next one for who has begun it | The run or the one-off book. Never the issue, and not the volume | The show. An episode is too small, and the show too loose: a good one has poor episodes | The book |
| **How it differs from a film** | Ten hours and not two, so a wrong pick costs more and there are far fewer answers | A run changes its writer, and its quality with it; one character has a dozen beginnings | It never ends. The median show from the charts has 470 episodes | A reader can spoil a good book |
| **Finished** | Said by the reader. Nothing else knows | The last volume, or "I am up to date" | Has no meaning but for a serial, 5% of the charts | As the book |
| **Gave up** | The best signal there is: a few hours were spent before it | Stopped after a volume or two | Stopped listening, which nobody notices themselves | The book's or the reader's fault, and not known which |
| **Liked** | Loved, liked, did not like, as for a title today | The same, of the run | "I listen to it", and no more | As the book |

Nothing tells stralgo of any of this by itself. A film's history comes from Stremio at no effort (SPEC §1.4); a book's would have to be typed, or come from another service. Of those, Hardcover has an API that gives members their own library. Goodreads and StoryGraph are believed to export a file, and podcast players were not looked at. None was tried: that is T156's.

## 3. Where the facts come from

### 3.1 Tried on samples

Every sample is public and none was chosen by taste. Shares are of the sample asked about.

| Source, and the sample | Stable id | Description | Subjects | People | Cover | Ratings |
|---|---|---|---|---|---|---|
| **Open Library**, fiction: the 300 works on most members' shelves | 100% | 98% | 100% | 100% | 99% | 100% with five or more |
| … places 301 to 3,000 | 100% | 92% | 100% | 100% | 98% | 96% |
| … places 3,001 to 20,000 | 100% | 82% | 100% | 100% | 98% | 49% |
| **Open Library**, comics: the 150 most shelved works whose subjects are mostly of comics | 100% | 73% | 100% | 100% | 99% | 79% |
| **Wikidata**, 240 popular novels by their Open Library id | 65% | 64%, one line | 54% a genre | 65% | none | none |
| **Wikidata**, 60 popular comics likewise | 25% | 18% | 12% | 25% | none | none |
| **AniList**, the 150 most popular manga | 100% | 100% | 100% | 100% | 100% | 100% |
| **Podcast Index**, its dump: 150 shows from Apple's charts for the United Kingdom and the United States | 98% | 96% | 98% | 98% | 98% | none |
| … 1,000 shows at random | 100% | 59% | 96% | 97% | 98% | none |

A description counts from 100 characters in Open Library and from 80 in the others.

What the shares do not show:

- **Open Library's works are uneven.** Some carry their title in the original language and script, one popular novel has a sentence about its language in place of its title, a few are on many shelves and seem little known, and the subjects mix themes with languages, school grades and list names. Fiction for children, young adults and adults lies together. Each was worked around for the trial, and would have to be for a product.
- **It has no notion of a comic.** Of the 100 most shelved works with a subject such as _Graphic novels_, 8 have mostly such subjects; most of the others are novels that also appeared as a comic. Each volume of a run is a work of its own, so a long manga is dozens of works with nothing to join them.
- **Series are rare in its search**: 19% of the 240 novels name theirs. Wikidata has one for 19% too.
- **The podcast dump holds 4.8 million shows.** 272,801 are in English, have ten episodes or more and had a new one in the last six months, and 115,051 of these have a popularity of 5 of 9 or more. That figure is the only measure of quality there is.
- **Wikidata is no source of descriptions, and the best one of adaptations.** Three queries gave 18,559 links between a work of Open Library and a film or series with an IMDb id. It is where "the book of this film" would come from.

### 3.2 Read about and not tried

| Source | Why not |
|---|---|
| Google Books | Without a key every request was refused: the daily quota is 0. Its terms rule it out in any case (3.3) |
| Hardcover | Needs a member's account and token, and "We may reset tokens without notice while in beta". Ratings, series and descriptions are its strong side by its documents. 60 requests a minute, 5,000 a day |
| Comic Vine | Needs an account. 200 requests an hour for each kind of thing, and a link back on every page |
| Grand Comics Database | The site refuses automated reading, and its dump needs an account. It is under CC BY-SA 4.0 and leaves the covers out, by reports that were not checked at the source |
| Apple's podcast search | About 20 requests a minute. Pictures may be used "only to promote store content". It gave the charts for the sample and nothing else |

### 3.3 The terms, read on 2 January 2027

| Source | Keeping | Money | Machine learning |
|---|---|---|---|
| Open Library ([licensing](https://openlibrary.org/developers/licensing), [API](https://openlibrary.org/developers/api)) | "The Internet Archive does not assert any new copyright or other proprietary rights over any of the material in the Open Library database. There may be existing rights issues on some contributions and in some jurisdictions." "Please do not use our APIs to bulk download metadata": that is what the dumps are for | Asks not to "Use Open Library as a backend for high-traffic commercial services" | Says nothing. Its page lists recommendation tools among those who use it |
| Wikidata ([licensing](https://www.wikidata.org/wiki/Wikidata:Licensing)) | CC0 | CC0 | CC0 |
| AniList ([terms](https://docs.anilist.co/guide/terms-of-use)) | "Hoarding or mass collection of data from the AniList API is strictly prohibited." | "Free for non-commercial usage", and a licence from $150 of revenue a month | Says nothing |
| Podcast Index ([terms](https://github.com/Podcastindex-org/legal/blob/main/TermsOfService.md), [dump](https://github.com/Podcastindex-org/database)) | Of what the API returns, not to "Scrape, build databases, or otherwise create permanent copies of such content, or keep cached copies longer than permitted by the cache header". The dump's page says "Download our full podcast database as a sqlite3 file" and "Everything in this repo is under the MIT license". Whether that covers the shows' own descriptions is not clear | What the API returns may not be sold. Nothing else against it was found | Says nothing |
| Google Books ([terms](https://developers.google.com/books/terms), [Google's APIs](https://developers.google.com/terms)) | The same sentence: not to "build databases, or otherwise create permanent copies" | "You may not charge users any fee" without an agreement | Says nothing |
| Hardcover ([its documents](https://github.com/hardcoverapp/hardcover-docs)) | "we make no copyright or proprietary rights over this data, and it should be used at your own risk" | Members' own data may not go into a commercial product or a public website | "By using the API, you agree not to use to train large language models that are made publicly available or used commercially." |
| Comic Vine ([API](https://comicvine.gamespot.com/api/)) | "It is suggested that you cache responses in your app", and "Don't redistribute in another form" | "strictly for non-commercial use only" | Says nothing |

stralgo cannot work without keeping: a vector is made once and compared every day. That leaves the sources with a dump, which are also the ones that ask nothing of a household: no key, no account and no list of what it looked up.

## 4. Does taste carry over?

### 4.1 How it was tried

- **The books**: 300 works of Open Library's dump of the month: 240 popular novels for adults, at most two of an author, and 60 popular comics. To them came the works that `viewer-1` named and the sample lacked.
- **The document** has the form of SPEC §4.6: name, year and `book` or `comic`, the subjects in place of the keywords, the description up to 700 characters, and the author in place of the cast. The model is the instance's own, `gemini-embedding-2` at 768 dimensions.
- **The profiles** are the engine's own, from what was watched or wanted and from every answer up to 26 December 2026, but for the 180 that are sealed (SPEC §9.2). They hold 654 titles on the liked side and 161 on the disliked one for `viewer-1`, 192 and 110 for `viewer-2`.
- **Adaptations** are known by Wikidata's links, by the same name on a title that TMDB says comes from a book or a comic, and, for a comic, by titles with its characters in their names. One that none of these finds stays in.

### 4.2 One space

| | With an adaptation in the catalogue | It is the nearest of 28,010 titles | It is among the 10 nearest |
|---|---|---|---|
| Novels | 94 | 98% (95%: 93 to 99) | 100% (96 to 100) |
| The same, without name, author and year | 94 | 94% (87 to 97) | 97% (91 to 99) |
| Comics | 11 | 100% (74 to 100) | 100% (74 to 100) |

So the vectors say what a story is about, whatever it was told in. This proves the space and not the taste: an adaptation is the easiest case there is.

Within that space the kinds stand a little apart. The ten nearest titles of a well-known title have a mean similarity of 0.797, those of a novel 0.748 and of a comic 0.753. A book is therefore seldom among the ten nearest exemplars of a film, and **a row that mixed kinds by their raw similarity would hold films alone.** Each kind needs a ranking of its own.

### 4.3 From watching to reading: it passed, for one viewer

Each viewer has a list of 30 books, mixed so that nothing shows which is which: 15 nearest to their taste in films and 15 drawn from the same popular novels without it, one book of an author. Both halves are about equally popular. Three of each 15 are books of a title they know, and the figures come with and without them. Books that `viewer-1` named, and others by those authors, are left out.

**`viewer-1` answered on 2 January 2027**, after the rule below was set. `viewer-2` did not. Four books were left open and are not counted:

| | Would read, by taste | Would read, popular | Difference in points (95%) |
|---|---|---|---|
| **Without adaptations of titles they know** | 9 of 10 | 4 of 11 | **+54 (+12 to +76)** |
| With them | 11 of 12 | 6 of 14 | +49 (+12 to +71) |
| Without adaptations, those left open counted as a no | 9 of 12 | 4 of 12 | +42 (+2 to +67) |

The lower end is above zero, so by the rule books are worth building. It is one person's word on one evening, and says nothing yet of whether they would like what they read.

What could be said without answers:

- The two viewers' rankings of the 240 novels agree with a rank correlation of 0.68. Much of what "taste" ranks here is common to both.
- It is not popularity in disguise: the correlation with how often a book is shelved is 0.17 and 0.15.
- What a viewer said of a film says little about its book here. Of the books whose film or series `viewer-1` answered about, they liked it for all 29, and `viewer-2` for 10 of 11, so there is nothing to order.

**The rule, set before any answer.** Without adaptations, 12 books stand against 12. The lower end of the 95% interval of the difference has to be above zero for one viewer at least, and the difference above zero for the other if they answer.

| By taste, of 12 | Popular, of 12 | Difference in points (95%) | Then |
|---|---|---|---|
| 9 | 3 | +50 (+10 to +73) | Books are worth building |
| 8 | 3 | +42 (+2 to +67) | The same, barely |
| 7 | 3 | +33 (−5 to +61) | Ask about 30 more before deciding |
| 6 | 3 | +25 (−12 to +54) | The same |
| no more than the popular ones | | 0 or below | No |

A list this short shows a large effect and misses a small one. That is the right way round: a small one would not be worth a second catalogue.

A pass would say that books ranked by taste are wanted more often than popular ones, by one or two people on one evening. As the two rankings agree so much, it would not say that the taste found is personal, nor that the books would be read or liked.

### 4.4 From reading to watching: measured for one viewer

`viewer-1` named books and comics they loved, and none they gave up on. 21 books and 15 comics were found in Open Library's dump, by a search on this machine. `viewer-2` named none, so nothing is known of them.

Each found book joined the profile as a loved title. The viewer's answers about titles were held out a quarter at a time, as in the backtest, and the question is how often a liked title stands above a disliked one by taste alone. For comparison, the same was done with 20 sets of as many books, drawn from the sample by chance.

**Without adaptations** means that every title known to be made from any book or comic of the trial is gone, from the held out answers and from the profile. That holds for the loved works and for those drawn by chance alike: a popular book whose film the viewer liked would otherwise gain from it, and the loved one would not.

| Books added | Held out: liked, disliked | In order without them | Change with them (95%) | Change with books by chance: median, range | Draws as good or better |
|---|---|---|---|---|---|
| 21 books | 477, 52 | 0.679 (0.597 to 0.754) | +0.0016 (0.0000 to +0.0042) | +0.0003, −0.0001 to +0.0014 | 0 of 20 |
| **21 books, without adaptations** | 440, 52 | 0.661 (0.579 to 0.745) | **+0.0002** (−0.0002 to +0.0007) | +0.0002, 0.0000 to +0.0006 | 12 of 20 |
| 15 comics | 477, 52 | 0.679 (0.597 to 0.754) | +0.0017 (+0.0002 to +0.0038) | +0.0002, −0.0001 to +0.0005 | 0 of 20 |
| **15 comics, without adaptations** | 440, 52 | 0.661 (0.579 to 0.745) | **−0.0005** (−0.0032 to +0.0010) | +0.0003, 0.0000 to +0.0007 | 20 of 20 |
| 36 of both | 477, 52 | 0.679 (0.597 to 0.754) | +0.0034 (+0.0011 to +0.0066) | +0.0010, 0.0000 to +0.0026 | 0 of 20 |
| **36 of both, without adaptations** | 440, 52 | 0.661 (0.579 to 0.745) | **−0.0004** (−0.0031 to +0.0012) | +0.0003, 0.0000 to +0.0009 | 20 of 20 |

The small gain in the lines with adaptations is the adaptations' own, and goes with them. The liked titles do not rise either: their mean place in the pool changes by −0.08 points of 100 with the books, −0.04 with the comics and −0.12 with both.

**In the whole engine**, without adaptations, it is the same: 0.731 without and 0.731 with both, a difference of 0.0000 (−0.0010 to +0.0008), and 59 of 440 liked titles in the first 100 either way. By taste alone 43 were there with both, against 41.

**Why nothing moves.** A loved book or comic is among the ten nearest exemplars of 2% of the titles, for the reason in 4.2. Moving each kind to the middle of the titles brings that to 43%, and still does not help: +0.0012 (−0.0012 to +0.0035) for the books, +0.0004 (−0.0038 to +0.0036) for the comics, +0.0019 (−0.0026 to +0.0059) for both, each within what chance gives. This was tried after the first figures were seen.

**For a newcomer there is something.** The same viewer, as if only a few of their answers were known, without adaptations as above. With nothing known there is one figure, and its interval is over the held out answers:

| Books added to nothing | In order with them (95%) | With books by chance: median, range | Draws as good or better |
|---|---|---|---|
| 21 books | 0.686 (0.605 to 0.758) | 0.635, 0.595 to 0.665 | 0 of 20 |
| 36 books and comics | 0.675 (0.591 to 0.754) | 0.639, 0.599 to 0.688 | 1 of 20 |

With a few answers known, the figure hangs on which ones. So they were drawn ten times, and each cell has the median of the ten and their range, which is no 95% interval:

| Known of them | Books added | In order without them | Change with them | Change with books by chance | Loved books beyond chance |
|---|---|---|---|---|---|
| 10 liked, 2 disliked | 21 books | 0.635, 0.572 to 0.666 | +0.024, +0.007 to +0.058 | +0.007, −0.009 to +0.036 | +0.021, +0.015 to +0.026 |
| 10 liked, 2 disliked | 36 books and comics | 0.635, 0.572 to 0.666 | +0.020, −0.003 to +0.044 | +0.006, −0.016 to +0.033 | +0.012, +0.008 to +0.024 |
| 30 liked, 6 disliked | 21 books | 0.672, 0.654 to 0.705 | +0.009, 0.000 to +0.028 | 0.000, −0.007 to +0.016 | +0.010, +0.007 to +0.012 |
| 30 liked, 6 disliked | 36 books and comics | 0.672, 0.654 to 0.705 | +0.006, −0.006 to +0.030 | −0.003, −0.009 to +0.023 | +0.007, 0.000 to +0.010 |

About three quarters of the gain from nothing is not theirs: any popular books give it. What is left is small, and it favours the loved books, above all without the comics. But of the ten 95% intervals of the change with the 21 books, five leave out zero with ten liked titles known, and one with thirty. So some of this viewer's taste seems to carry over. It is worth little beside what is there already: IMDb's votes alone order the same answers at 0.688 (0.609 to 0.762), as well as books do, and answering ten question cards is less work than typing 21 books.

### 4.5 How little this rests on

- One person, 36 works and 52 disliked titles. The intervals cover the held out answers, not another viewer.
- The disliked titles are few because people watch what they expect to like, and every figure hangs on them.
- The works were named all at once. No abandoned book was named, and that could say more than a loved one.
- The ten draws of a newcomer share the same held out answers, the same 21 books and the same 20 sets by chance, so they are not ten trials, and several comparisons were looked at. Read it as a direction and not as a size.

## 5. Should one kind change another's rows?

**Decided otherwise on 2 January 2027 (D93):** what somebody brings in of their reading does count for their films and series, most of all while little else is known of them (T168). The advice as it stood:

**No: keep them apart.**

| Option | For | Against |
|---|---|---|
| **Kept apart** (recommended) | Nothing that works today can get worse, and it is simple to explain | A loved book does not help a newcomer |
| A small weight, 0 until proven | It is the way of `w_learned` | It was measured, and gives nothing to a viewer with a history (4.4). A parameter that is 0 with no prospect is only a thing to maintain |
| **Through the dossier** (possible today) | It needs no code: the household notes (SPEC §7.4) take up to 2,000 characters that only people write, and the curator reads them first | It reaches _This Week's Picks_ alone. How much the curator makes of it was not measured. What is written goes to the model's provider with the brief |

Anybody who wants books to count can write a line of them into the notes of their dossier today. That is the whole of _through the dossier alone_, and it is there already.

In the other direction, from films to books, taste is all a book recommender would begin with. That is the use worth having, and the one the blind list tests.

## 6. What it does to the data model

`titles` has the IMDb id as its key and a type of `movie` or `series`. 45 of the 137 tables point to it, by 46 foreign keys.

| | A wider `titles` | A table of works above it | **A module of its own** (recommended) |
|---|---|---|---|
| **Schema** | The key can no longer be the IMDb id, so 45 tables and the addresses of pages change, or books get made-up ids. Half the columns are empty for a book: runtime, TMDB id, releases at home | `works` above `titles` and `books`. Answers, tastes and rows point at the work: the same 45 tables move, for a clean model | `books`, `book_authors`, `book_subjects`, `book_embeddings`, `book_opinions` and `book_picks`, six tables or so. Nothing that exists changes |
| **The engine** | Every rule for a film or series needs a third case: eligibility, freshness, quality by type, the rows | The same | `tasteMatcher` and `buildProfile` take ids and vectors already, so the module calls them and gives them books. The engine stays pure and learns no new word |
| **The curator** | Its brief, its checks against TMDB and its picks are of titles | The same | Untouched. Books would have a prompt of their own, if ever |
| **Households** | Nothing new | Every table again | `book_opinions` and `book_picks` carry `household_id`, its policy and the copy on leaving (SPEC §10.3). The facts are shared |
| **Going back** | Hard | Hard | Drop six tables |

The module repeats an idea, an opinion about a thing, in a second table. That is the price, and it is the smaller one while a second kind is a trial. Should a third kind come, the table of works is the one to think about again.

A book and the film made from it stay two things. Wikidata's links join them in a table of pairs, for the line "from the book you liked" and to keep the two from counting twice.

## 7. Where it stands in the app

The mock-ups are in [`docs/design/other-media.html`](../design/other-media.html), for a phone of 390×844 and with invented titles. The present pages are simplified in it. Each place can be seen on and off.

| | A switch at the top | **A section under _More_** (recommended) | An app of its own |
|---|---|---|---|
| **What changes for who has it on** | Every page begins 66 px lower, the round button becomes _Read_, and the five tabs have two meanings | One line on _More_, and a page behind it | Nothing in this app. Another address, its own icon and three tabs |
| **Good** | One tap from anywhere | Nothing moves. The question cards stay about films. Fits a trial | The cleanest cut |
| **Bad** | It is always in sight and makes a second product look finished. Which side one is on has to be remembered | Two taps away, and easy to forget | A second sign-in, a second app to install and keep up to date, for a few picks a month |
| **Off** | The present pages, unchanged | The present pages, unchanged | The present pages, unchanged |

People choose a book every few weeks and a film every evening. That speaks for a page one goes to, not for a switch one passes.

**Off has to mean silent.** A switch on _Settings_ would already be a word about books, so the instance turns it on, as `SEVERAL_HOUSEHOLDS` does for several households (D89), and it is off by default. Off, the address answers 404 and no page, job or document for the household names it.

## 8. What it costs

Measured on the trial and on the copy of the library, for 10,000 books. Podcasts come to about the same.

| | |
|---|---|
| Vectors | 208 tokens a book, so 2.1 million, $0.42 once. A change of model costs it again |
| Disk | 81 MB with the index, as the vectors of titles take 226 MB for 28,010. The texts are some 15 MB more |
| The source | Open Library's dump is 4.2 GB each month for the works, 131 MB for the shelves and 0.5 GB for the authors. Read as a stream, it took about three minutes and kept 67 MB of it, the 74,873 works on 20 shelves or more. It needs no disk for the whole |
| The curator | Nothing, unless books get a run of their own, which would cost what the weekly run does |
| Work | 4 or 5 tickets: the source and its tables; vectors and picks; answers and the page; the switch, households and leaving; perhaps a file from another service |
| Afterwards | A second source to keep alive, with its faults in titles and subjects (3.1), and a second set of pages |

The trial sent some 88,000 tokens, for about $0.02.

## 9. What would change this

| If | Then |
|---|---|
| The blind list passes the rule of 4.3. **It did** | Books, as a module of their own under _More_, off by default |
| It does not | Books too are a _no_, and the notes of the dossier remain |
| A member asks for podcasts | The blind list again, with shows of Podcast Index. The facts are there |
| A source of comics appears that may be kept and knows a run from a volume | Comics join books: their vectors fit as well (4.2) |
| T156 finds a service that brings a reading history by itself | The case for books grows, as the answers would no longer have to be typed |
