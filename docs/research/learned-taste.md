# A model that learns from the answers

Research of 28 December 2026, behind tickets T126, T127 and T128. It asks whether a small model, fitted again every day to what the viewers answered, would rank better than the engine's taste match, and what form such a model should take. Nothing here is measured on the household's data yet: the tickets do that. Where this document and `docs/SPEC.md` disagree, the spec is right.

## 1. The question

Could a tiny neural network keep retraining on the viewers' ratings every day? Could it be a transformer, an encoder and decoder, a tiny language model, or a system of more than one kind of model?

Short answer: yes to a model that is fitted daily, no to a network trained from nothing. The form that fits the data is a **small head on the frozen embeddings the catalogue already has**. Two heads are worth building and comparing:

| | What it is | Ticket |
|---|---|---|
| Linear head | A regularised logistic model per viewer over the title vectors, in TypeScript, fitted inside `rebuild` | T126 |
| TabPFN | A transformer pretrained on synthetic tables, which predicts from labelled rows given at the time of the call and is never fitted | T127 |

T128 compares both with the engine as it is and adopts one, or neither.

## 2. What the engine does today

Nothing is fitted (SPEC §6.2 to §6.4).

- Every title has one vector of 768 dimensions from `gemini-embedding-2` (SPEC §4.6).
- A viewer's profile holds exemplars (what they liked) and anti-exemplars (what they did not), each with a weight (SPEC §5.3).
- `taste` of a candidate is the weighted mean cosine to its 10 nearest exemplars, less a penalty near anti-exemplars, turned into a percentile rank among the candidates.
- The score is a weighted sum of taste, quality, freshness, the watchlist, the curator, people and concepts, with weights set by hand against the backtest.

A new answer moves an exemplar, so the next rebuild shifts the neighbours. That is learning by nearest neighbours: it adapts every day and it handles a taste of several kinds well, since only the nearest exemplars count. What it cannot do is learn that some directions of the vector space matter to a viewer and others do not. Every dimension counts alike.

## 3. What the data allows

- About 800 answers from `viewer-1` and 300 from `viewer-2` on 25 December 2026 (SPEC §11, D17 and D23), and more since. Few of them are dislikes.
- A pool of about 26,500 titles with a vector and a rating.
- One to N viewers. No other households: a public instance serves one.

About a thousand labels support tens to a few hundred effective parameters. That one fact decides most of what follows.

## 4. The options, and why each stands or falls

**A sequence model (SASRec, BERT4Rec and the like).** These learn "what comes next" from the histories of thousands of users. One household has one history per viewer. There is nothing to learn across. Rejected.

**A tiny language model, trained or fine-tuned daily.** Trained from nothing on a thousand rows it learns nothing. Fine-tuning a small pretrained one every day costs a GPU or hours, overfits a thousand rows, and gives no more than the vectors already carry, since the vectors come from a far larger model that read the same text. Rejected.

**A small network on the vectors (768 → 32 → 1).** About 25,000 weights against a thousand labels. In the nearest published comparison (GenZ, 2025, predicting from semantic features of films), the neural variant overfit where the linear one did not: its training score kept rising while its test score stood still. Rejected for now. If the linear head wins and TabPFN wins by more, that says a non-linear model has something to find, and a small network would be worth a ticket then.

**A linear head on the vectors.** One weight per dimension, held down by regularisation. Convex, so every fit from the same rows gives the same model, and one more answer moves it a little and not a lot. It fits in milliseconds to seconds in plain TypeScript and so can run inside `rebuild` with no new service. This is the standard way to use a large frozen encoder with few labels. **Built: T126.**

**TabPFN.** A transformer trained once, by its authors, on millions of synthetic tables, to do one thing: given labelled rows and unlabelled rows, predict the labels of the second from the first, in a single forward pass. It is made for tables of hundreds to thousands of rows and is reported to beat tuned tree models there. For this project that means: the day's answers go in as the labelled rows, the candidates as the unlabelled ones, and a new answer is simply one more row tomorrow. It can find patterns a linear model cannot, without the overfitting of a small network, because what it knows about small tables comes from its pretraining and not from our thousand rows. It needs Python and PyTorch. **Built: T127.**

**Learning the weights of the score** (`w_taste`, `w_quality` and so on) instead of setting them by hand. Possible with a handful of parameters, and left out: `w_intent`, `w_curator` and `w_fresh` are wishes about the product that ratings cannot teach, and SPEC §9.2 already tunes the rest one at a time under a written rule. Not in these tickets.

**So, a system of more than one kind of model.** The catalogue's encoder (a transformer, frozen), a small head per viewer (fitted or prompted daily), and the weekly curator (a language model) each do what their data allows.

## 5. Decisions taken for the tickets, and why

These are choices of this research, not results. Each ticket restates the ones it needs.

1. **A part of the score, beside taste, not in its place.** The new part is `learned`, with weight `w_learned`, 0 until T128. Taste keeps what it is good at, the nearest neighbours of a many-sided taste. T128 also measures the head in place of taste, for information.
2. **Same rows for both learners.** Liked rows are the profile's exemplars, the others its anti-exemplars, with the profile's weights (SPEC §5.3). No new notion of a label is invented, and a change to engagement or recency reaches the learner for free.
3. **A title never teaches its own score.** A watchlist title, or one a viewer said they would watch, is an exemplar and a candidate at once (SPEC §6.2). A model fitted on it would score it too high: with 768 dimensions and a few hundred rows a model can very nearly remember each row. So such candidates are scored by a second fit that leaves those rows out. In the backtest no candidate is ever a row, so one fit is enough there, and what is measured is what is served.
4. **The classes weigh the same.** Likes far outnumber dislikes. Each side's weights are scaled to sum to a half, as `likeCurve` in `src/engine/scales.ts` already does. Only the order of the values is used, so the base rate does not matter.
5. **On taste's scale.** The raw value becomes a percentile rank among the candidates (`rescaleTaste`), so that two viewers' scores stay comparable for the shared score (SPEC §6.5) and `w_learned` means what `w_taste` means.
6. **The linear fit, exactly.** Unit vectors, centred on the mean of the training vectors, with a constant 1 appended. Loss: `Σ ωᵢ · logloss(yᵢ, θ·xᵢ) + (λ/2)·‖θ‖²`, with `Σ ωᵢ = 1`. The constant is penalised like the rest: only the order of `θ·x` is used, so the offset is of no interest, and penalising it makes the problem strongly convex with a known constant. Solved by gradient descent with Nesterov's momentum at the fixed step `1/L`, `L = 0.25·(R² + 1) + λ`, `R²` the largest squared length of a row. That is some dozens to a few hundred steps and needs no matrix solve and no dependency. Centring matters: the vectors of one embedding model share a large common part (two titles in a top ten have a cosine near 0.7), which a model would otherwise spend its regularisation on.
7. **The strength of the regularisation is chosen once, by a rule written before any figure**, on the open answers, from five values. It is the one thing that decides whether 769 weights on a few hundred rows learn or memorise.
8. **TabPFN is a service that answers, and the engine stays pure.** The engine receives the values as a map, as it receives taste. The backtest is synchronous and a call to a service is not, so the backtest records what it would ask, the answers are fetched once into a cache under `.private/`, and a second run reads them. A cached answer is never paid for twice.
9. **TabPFN in full is a second step.** T127 builds the service far enough to be measured. The daily job, a table of stored values and the container on the host are built only if T128 adopts it. Going all the way costs nothing extra this way, and losing costs no migration.
10. **Weak negatives are left out.** Both kinds of row are titles the viewer knows. A model that tells liked from disliked among known titles has not been taught to tell either from the 26,000 it has never met, and "what will be watched next" is that second question. Drawing titles from the pool as weak negatives would teach it. It is left out of T126 because a drawn title is also a candidate, which needs a cross-fit to stay honest, and because taste, which stays in the score, already answers the second question. **If T128 finds that a learner orders answers better but finds no more next watches, this is the first thing to try.**

## 6. How they are judged

By the rule the spec already uses for a change to taste (SPEC §9.2, the scale of taste, T084), restated in T128:

- **Next watches**: recall@100 and mean log2 rank of the hidden titles, over windows of 5 and of 15.
- **Order**: the share of pairs of one liked and one disliked held out answer that the ranker puts the right way round, over all pairs and over pairs of similar votes.
- **Rows**: liked, wanted and refused titles in the first 20 places.
- **Sealed answers**: every answer given after 25 December 2026 has been read by no figure. They are read once, at the end, for a candidate that has passed everything else.

What the test can and cannot show:

- The hidden watches are few. The sign test needs about 6 titles gained and none lost of 55 (SPEC §9.2). A real gain smaller than that will not be seen.
- The hidden watches have been used by every earlier test, so a gain in them alone is not enough to adopt anything. Order on the sealed answers is the only unread evidence.
- The sealed answers are mostly of one viewer.
- Rated titles are mostly well known. A learner can look good by learning "popular". The pairs of similar votes are the guard.
- Ratings say "liked", recall says "watched next". The spec already records that answers lowered recall (SPEC §9.2, T076). A learner fitted to answers could widen that.

Expect a modest gain at best. The literature on recommenders is plain about it: of twelve neural methods that could be reproduced, eleven were beaten by simple, well tuned ones (Ferrari Dacrema et al.). The engine's taste is such a simple, well tuned method.

## 7. TabPFN: what was found, and what must be checked again

Found on 28 December 2026. This model's releases, limits and licences have changed several times in a year, so **T127 reads the current documentation before it writes a line**.

- **Use.** A scikit-learn style classifier: `fit(X, y)`, then `predict_proba(X_test)`. The weights are downloaded on first use; `TABPFN_MODEL_CACHE_DIR` says where to, and `model_path` names a file.
- **Versions.** Version 2 (January 2025): up to 10,000 rows and 500 features. Version 2.5 (November 2025): 50,000 rows and 2,000 features. The repository's README now names 3.5 as the default, with far higher limits. Sources disagree on the limits of version 3; read the Models page.
- **Licences.** The code is Apache 2.0. The weights of version 2 are under the Prior Labs License, described as Apache 2.0 with an attribution. The weights of 2.5 and every later version are under a non-commercial licence whose definition leaves out "production deployment". A household running it for itself earns nothing from it, but that wording is not ours to interpret: only version 2 is safe to run daily without asking, and a later version is a question for the maintainer.
- **On a CPU.** The package refuses more than 1,000 training rows on a CPU for the older versions (5,000 for 3 and later) unless `TABPFN_ALLOW_CPU_LARGE_DATASET` is set or `ignore_pretraining_limits=True` is passed. A viewer with many answers is over 1,000.
- **Not found.** How long one call over 26,500 candidates takes on a CPU; how much memory it needs; whether a weight per row can be given; whether two runs give the same values on the same machine. T127 measures the first two and the last, and reads the documentation for the third.
- **Features.** Version 2 cannot take 768 features. The vectors are reduced by principal components fitted on the catalogue's vectors without any label. A later version may take all 768.
- **Cost of the stack.** A second language, a lock file, tests and lint of its own; an image of a gigabyte or more with PyTorch for CPU; memory well above the 768 MB the committed compose file gives `app` and `scheduler` (SPEC §10.6).

## 8. Two later questions

**Can agents keep training and tuning it overnight?** Neither learner has epochs: the linear fit runs to its minimum in under a second, and TabPFN is not trained at all. What can be searched is the settings. A free search on a thousand answers finds luck, so T129 searches by a program with a fixed budget, on half the open answers, scores its one best on the other half, and confirms on answers given after T128. Only the last two figures count as results.

**Would a fine-tuned open language model make better weekly picks?** It can be done: a low-rank adaptation of a model of 7 to 8 billion parameters on public ratings trains on one GPU, and TALLRec reported such a model beating GPT-3.5 given examples in its prompt. It would not make the picks better, for four reasons.

- The curator's job (SPEC §7.1) is what similarity cannot find: what became watchable this week and is well reviewed. That needs the web of today. A fine-tuned model knows nothing after its training data, and the public rating sets are years old.
- The household has about a thousand answers. That cannot fine-tune a language model. The fine-tune would teach it other people's taste, which the curator's model already has from its own training.
- What fine-tuning improves in the published work is predicting a rating or ranking a short list. Here that is the engine's job, and T126 and T127 do it at a fraction of the cost.
- The curator's present model searches, reasons over a long brief and holds a strict output contract. A small open model does all three worse.

What would help the picks instead: an adopted learner already reaches them, since a pick must score above the pool median for its audience (SPEC §7.3); the brief could carry the learner's highest candidates among new titles; and `curator-compare` (SPEC §9.6) tests a prompt against another on the same brief. None of these is in a ticket yet.

## 9. Sources

- [TALLRec: An Effective and Efficient Tuning Framework to Align Large Language Model with Recommendation](https://arxiv.org/abs/2305.00447), and [Tapping the Potential of Large Language Models as Recommender Systems](https://arxiv.org/pdf/2401.04997): zero-shot language models rank worse than trained recommenders, and their answers vary from run to run

- Ferrari Dacrema, Cremonesi, Jannach: [Are We Really Making Much Progress? A Worrying Analysis of Recent Neural Recommendation Approaches](https://arxiv.org/abs/1907.06902), and the longer [A Troubling Analysis of Reproducibility and Progress in Recommender Systems Research](https://arxiv.org/pdf/1911.07698)
- [GenZ: Foundational models as latent variable generators within traditional statistical models](https://arxiv.org/pdf/2512.24834): linear against neural on semantic features of films
- [What Matters in LLM-Based Feature Extractor for Recommender?](https://arxiv.org/html/2509.14979v3): frozen text embeddings in place of learned ids
- [A Closer Look at TabPFN v2](https://arxiv.org/abs/2502.17361v2) and [TabPFN-2.5](https://arxiv.org/html/2511.08667v2)
- [TabPFN, the repository](https://github.com/PriorLabs/tabpfn) and [its models and licences](https://docs.priorlabs.ai/models); the [licence of 2.5](https://huggingface.co/Prior-Labs/tabpfn_2_5/blob/main/LICENSE)
- Russo et al.: [A Tutorial on Thompson Sampling](https://business.columbia.edu/sites/default/files-efs/citation_file_upload/TS_Tutorial.pdf). A model that gives a probability could later choose what to explore (SPEC §6.6) by how unsure it is. Not in these tickets.

## 10. Result

29 December 2026 (SPEC §9.2, D75). Neither is adopted, and `w_learned` stays 0. The linear model beside taste ordered the answers a little better for one viewer, and lost next watches for both: of 55 hidden titles it found none that the engine missed and lost 10. In place of taste it did worse still. The pretrained model was too slow on a CPU at 128 dimensions, and at 64, measured afterwards, it ordered the answers no better than the linear model, so it is dropped (D74). The sealed answers were still unread then.

The search of the settings (SPEC §9.2, D76) did not change that. A script tried 200 settings of the linear model on half the answers: more or less regularisation, its weight beside taste's, rows that weigh the same, and titles drawn from the catalogue as not liked (5.10). Most lost next watches even on the half they were chosen on. The best ones drew titles as many as the liked rows and weighed every row the same. On the other half the best one did not pass: it found as many next watches as the engine, ranked them lower for one viewer, and ordered answers no better beyond the interval. The sealed answers were part of that half, so they have been read.
