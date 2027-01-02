// Every tunable of the engine, each listed in SPEC.md
export const params = {
  // SPEC §6.8
  row_size: 40,
  // SPEC §6.9: the liked titles a reason names
  reason_exemplars: 3,
  // SPEC §6.4
  w_taste: 0.55,
  w_quality: 0.2,
  w_fresh: 0.1,
  w_intent: 0.1,
  w_curator: 0.05,
  w_people: 0.2,
  w_concept: 0.01,
  // The part a model learns from the answers (SPEC §6.4)
  w_learned: 0,
  // SPEC §6.3, that model: its regularisation (chosen by the rule of §9.2), the least rows on each side, and its fit
  learned_l2: 0.003,
  learned_min_answers: 10,
  learned_max_steps: 1000,
  learned_tolerance: 1e-7,
  // SPEC §6.3, off: 1 weighs every row the same within its side, and titles drawn from the candidates as not liked,
  // as a multiple of the liked rows, with the seed of the draw
  learned_plain_weights: 0,
  learned_negatives: 0,
  learned_seed: 1,
  // SPEC §6.3: how long a pick scores the curator component and is exempt from the floors
  curator_window_weeks: 4,
  // SPEC §6.5
  shared_bonus: 0.15,
  // SPEC §6.8: the ranks of each For Us row that go to titles one viewer loves and the others would see
  loved_by_one_ranks: [8, 28],
  // SPEC §6.6
  watchlist_cap: 2,
  // SPEC §6.7
  mmr_lambda: 0.7,
  mmr_window: 200,
  cap_top_n: 10,
  cluster_cap: 3,
  type_floor: 3,
  // SPEC §6.8, Because You Watched
  because_window_days: 60,
  because_rotation_size: 3,
  // SPEC §6.6: the positions of a served row that are logged as impressions
  impression_depth: 20,
  // SPEC §2.3: a favourite with fewer titles to recommend than this gets no row
  favourite_row_min_titles: 8,
  // SPEC §6.6, decay and cooldown
  decay_max: 0.01,
  decay_rate: 0.85,
  cooldown_after_days: 10,
  cooldown_days: 45,
  // SPEC §6.6, exploration: the positions of the top that are filled from a lower band of ranks
  explore_slots: 2,
  explore_top_n: 20,
  explore_rank_min: 50,
  explore_rank_max: 300,
  // SPEC §6.1
  film_home_window_days: 120,
  quality_floor: 6,
  min_votes: 1000,
  // SPEC §6.2, taste match
  like_neighbours: 10,
  dislike_neighbours: 3,
  dislike_threshold_percentile: 0.9,
  anti_weight: 0.5,
  // SPEC §6.3: the votes at which a title's own rating weighs as much as the pool mean
  quality_m_film: 5000,
  quality_m_series: 2000,
  // SPEC §6.3: a title is fully fresh up to the first age, and not at all from the second
  fresh_full_days: 60,
  fresh_zero_days: 1095,
  // SPEC §4.5: the labelled neighbours that vote on the labelling pass's guess
  guess_neighbours: 5,
  // SPEC §5.4, "Who watched this?": the hour a day starts and its evening starts, and the labels a time of the week
  // needs before the highlight follows them rather than everyone
  who_day_starts_hour: 6,
  who_evening_starts_hour: 18,
  who_min_labels: 5,
  // SPEC §5.4: the questions of one visit, and how long after a play the home page asks how it was
  who_questions_per_visit: 3,
  who_rating_days: 28,
  // SPEC §4.2: until the engagement engine, a series counts as watched past this episode
  rough_watched_season: 1,
  rough_watched_episode: 3,
  // SPEC §5.1, films
  film_stale_days: 14,
  film_rewatch_times: 2,
  film_watched_ratio: 0.8,
  film_abandoned_ratio: 0.5,
  film_sampled_ratio: 0.1,
  film_rewatched_engagement: 1,
  film_watched_engagement: 0.9,
  film_in_progress_engagement: 0,
  looked_engagement: 0,
  film_unfinished_engagement: 0,
  film_abandoned_engagement: -0.6,
  film_sampled_engagement: -0.3,
  watchlist_engagement: 0.4,
  // SPEC §5.1, series
  series_stale_days: 21,
  series_rewatch_gap_days: 365,
  committed_seasons: 3,
  dropped_early_season: 1,
  dropped_early_episode: 3,
  dropped_early_min_aired: 6,
  drifted_min_depth: 0.1,
  drifted_max_depth: 0.9,
  series_rewatched_engagement: 1,
  committed_engagement: 1,
  completed_engagement: 0.9,
  series_in_progress_engagement: 0.4,
  dropped_early_engagement: -0.7,
  drifted_min_engagement: -0.3,
  drifted_max_engagement: 0.5,
  // SPEC §5.2
  positive_half_life_days: 540,
  negative_decay_delay_days: 365,
  // SPEC §5.2: how much older than its day a mark by hand counts
  marked_age_days: 540,
  // SPEC §5.1: the value of a title a viewer marked as seen outside Stremio
  seen_elsewhere_engagement: 0.9,
  // SPEC §5.3: the share of a title whose audience nobody has confirmed
  unconfirmed_audience_weight: 0.5,
  // SPEC §5.3, taste clusters
  cluster_k_min: 3,
  cluster_k_max: 8,
  cluster_seed: 1,
  cluster_restarts: 10,
  cluster_max_iterations: 100,
  // SPEC §5.1: the value of a viewer's own answer
  opinion_favourite: 1,
  opinion_loved: 1,
  opinion_liked: 1,
  opinion_fine: 0,
  opinion_disliked: -0.8,
  opinion_interested: 0.4,
  opinion_not_interested: -0.4,
  // SPEC §5.3: how much more an all-time favourite weighs as an exemplar. It does not decay either
  opinion_favourite_weight: 2,
  // SPEC §8.3, which titles the Rate page asks about
  question_pool_size: 3000,
  question_spread_count: 40,
  question_disagreement_weight: 1,
  question_series_every: 2,
  question_favourite_every: 5,
  // Every second card is a title another viewer rated as seen, while there are any
  question_others_every: 2,
  // SPEC §8.3, In common: what a genre or person needs to stand out in a group
  common_stand_out_min_group: 10,
  common_stand_out_min_titles: 3,
  common_stand_out_lift: 1.5,
  common_stand_out_shown: 3,
  // SPEC §7.4: the longest dossier a version may hold, and its one-line note
  dossier_max_chars: 8000,
  dossier_note_max_chars: 200,
  // What only people write on a dossier
  dossier_notes_max_chars: 2000,
  // SPEC §7.4, the weekly refresh. The changed answers that call for one, and the bounds of one call
  dossier_refresh_min_changes: 20,
  dossier_refresh_max_input_chars: 200_000,
  dossier_refresh_max_tokens: 16_000,
  dossier_refresh_timeout_minutes: 5,
  // The latest texts a person wrote that go with the input
  dossier_refresh_remarks: 3,
  // The titles one point rests on, and the points of one list
  dossier_refresh_point_min_titles: 2,
  dossier_refresh_point_max_titles: 6,
  dossier_refresh_max_points: 8,
  dossier_refresh_point_max_chars: 300,
  // SPEC §7.4, the draft: how many titles a list names, how many a taste group is described by, how many of a
  // group's titles must share a genre, keyword, person or country, and how many of each are named
  dossier_draft_titles: 10,
  dossier_draft_group_titles: 3,
  dossier_draft_recurring_min: 2,
  dossier_draft_recurring_count: 5,
  // SPEC §7.2 step 1, the curator brief
  curator_brief_days: 30,
  curator_brief_exemplars: 20,
  curator_brief_weeks: 12,
  curator_brief_max_chars: 12000,
  curator_brief_dismissed: 60,
  curator_brief_tastes: 20,
  // SPEC §7.2: the titles one viewer loves that the brief lists for another, and how long a chosen one stays off the list
  curator_share_listed: 10,
  curator_share_again_weeks: 52,
  // SPEC §6.8: the places in a viewer's film or series row for their picks that another never wants
  own_row_picks: 2,
  // SPEC §7.2: a curator run with fewer valid picks that the shared row can hold fails
  curator_min_picks: 8,
  // SPEC §7.2 step 2, the limits of one curator run
  curator_max_searches: 15,
  curator_max_tokens: 32_000,
  curator_max_continuations: 5,
  curator_timeout_minutes: 20,
  // SPEC §7.2 step 2, the correction round: the searches kept back for it out of `curator_max_searches`, the valid picks
  // for the shared row from which a few rejected ones are not worth it, and the time that must be left
  curator_correction_searches: 3,
  curator_correction_below: 12,
  curator_correction_min_minutes: 2,
  // SPEC §7.2: a pick is new when it became watchable at home at most this many days before the run, and the share of a
  // run's valid picks that should be. `curator/prompt.md` says both in words
  curator_new_days: 90,
  curator_new_share: 2 / 3,
  // SPEC §10.4: the quiet after the last answer before the rows are rebuilt, and around a scheduled chain the time in
  // which a requested rebuild does not start. Before it, none starts at all; after it, none that answers asked for
  answers_rebuild_wait_minutes: 30,
  // SPEC §4.4: how long after a player told of a finished title the library is read, and how long until it is read once
  // more when nothing new of the title was there
  finished_sync_wait_minutes: 2,
  finished_sync_again_minutes: 10,
  // The limits of what the events can ask for: titles that wait at once, and runs of `sync` in a day, the daily one and
  // the second looks included
  finished_titles_waiting: 20,
  finished_syncs_per_day: 48,
  // SPEC §8.3: what one account may ask TMDB for from a page, searches and additions together
  lookups_per_minute: 10,
  lookups_per_day: 200,
  // SPEC §8.3: searching by description, which is paid
  description_per_minute: 5,
  description_per_day: 50,
  description_results: 20,
  description_max_distance: 0.36,
  description_timeout_ms: 2500,
  // SPEC §4.2: the loved people whose titles are brought in at once. The weekly run takes any past it
  brings_per_day: 100,
  bring_again_days: 7,
  rebuild_hold_before_minutes: 30,
  rebuild_hold_after_minutes: 60,
  // SPEC §10.4: Apply now is refused for this long after the rows were made
  apply_gap_minutes: 5,
  // SPEC §8.3, setup: the ratings and the labelled titles after which a step counts as done
  setup_ratings_enough: 25,
  setup_labels_enough: 20,
  // SPEC §5.3, people: the liked titles a person needs, with one franchise counting as one
  people_min_titles: 2,
  people_franchise_shared_cast: 3,
  // A director or creator counts 1. Cast counts by place in the billing, first to fifth
  people_cast_weights: [0.8, 0.65, 0.5, 0.4, 0.3],
  // TMDB files a guest's appearance this far down the billing: it does not count at all
  guest_billing_order: 500,
  // The learned sum at which a person's affinity is 1
  people_full_affinity: 2,
  // 0: learned people helped no viewer in the backtest (SPEC §6.4). Named favourites do not use it
  learned_affinity_scale: 0,
  named_person_affinity: 1,
  // SPEC §5.3: the affinity for a person the viewer named an all-time favourite
  favourite_person_affinity: 1.25,
  // SPEC §5.3: the affinity for a person the viewer answered `less` for
  less_person_affinity: -1,
  // SPEC §8.3: how many loose marks, a name or overview that bears them out among them, make a title about a concept
  concept_min_evidence: 2,
  concept_min_evidence_strict: 3,
  // SPEC §8.3: how many of a set's most voted titles its examples are picked from
  taste_example_pool: 40,
  // SPEC §6.3: what a loved concept is worth, against 1 for a `less` one
  loved_concept_value: 1,
  // The same for one that is an all-time favourite
  favourite_concept_value: 2,
  // SPEC §6.6, the surprise: the days of each period it may show, how close the title must be among the viewer's
  // pool, and how well rated
  surprise_period_days: 21,
  surprise_days: 7,
  surprise_min_taste: 0.95,
  surprise_min_rating: 7,
  // SPEC §6.4: the share of each person after the strongest
  people_further_share: 0.1,
  // SPEC §6.3: what is left of the liked side of a title, once its `less` side is taken off
  people_liked_share: 0.5,
  // SPEC §8.3, who is known by face: a cast part billed at this order or higher counts as high (the first is 0), and
  // the share of a person's titles with such a part that makes them a face whatever else they did
  taste_face_top_billed: 3,
  taste_face_share: 1 / 3,
  // SPEC §4.1, what a person does: the TMDB votes of a well-known title, the episodes of a series that make a credit
  // more than a guest's, the billing (the first is 0) up to which a part counts whole, and what a lesser one counts.
  // These four are used as the person is read from TMDB: a change holds for those asked about after it
  roles_known_votes: 500,
  roles_series_min_episodes: 3,
  roles_leading_billing: 8,
  roles_lesser_part_weight: 0.25,
  // These are used as the line is shown: the share of the first role's weight that `known_for_department` needs to
  // take its place, the share and the well-known titles a further role needs, those of a producer, and the roles named
  roles_near_tie: 0.75,
  roles_further_share: 0.1,
  roles_further_titles: 5,
  roles_producer_share: 0.75,
  roles_producer_titles: 10,
  roles_max: 3,
  // SPEC §10.4: the titles a person is in before the backfill counts them as one _Tastes_ can ask about
  taste_photo_min_titles: 3,
  // SPEC §8.3, who the Tastes page takes for a performer known for comedy, and how often it asks about one
  taste_comedy_min_titles: 3,
  taste_comedy_share: 0.5,
  taste_comedy_every: 3,
  // SPEC §8.3: the titles that must be known of a universe, studio or channel before it is asked about
  taste_universe_min_titles: 3,
  taste_studio_min_titles: 10,
  taste_channel_min_titles: 10,
  // The same for a category worked out from another and a country
  taste_placed_min_titles: 10,
  // SPEC §8.3, what a viewer keeps turning down: the answers a group of titles needs before it is offered, the share of
  // them against it, the z of the interval by which that is above the viewer's share elsewhere (1.96: 95%), and how
  // far the group's size counts against it where several could be offered
  refused_min_titles: 8,
  refused_min_share: 0.9,
  refused_interval_z: 1.96,
  refused_size_power: 1 / 3,
  // SPEC §8.3, "Is it still never?": the liked titles that bring an offer to think again, and the days after a _never_
  // without one; the days between two checks of a viewer, and the longest wait of one _never_ that was confirmed
  never_doubt_titles: 3,
  never_rest_days: 30,
  never_check_days: 30,
  never_check_max_days: 365,
  // SPEC §10.4: what an invited household's curator and dossiers may cost in a month, until whoever runs the instance
  // sets another limit
  household_month_usd: 25,
  // SPEC §8.3: how many people an invited household can have
  household_viewers: 8,
  // SPEC §10.4: for how long a household's chain counts as having read the catalogue again, for those of the households after
  // it. A day, and room for a chain that ran late
  shared_read_hours: 36,
  // SPEC §8.3: the age of a backup that the system admin is told of, and for how long a household's failed job is one that
  // still runs. The longest gap between two runs, and a day
  weekly_late_days: 8,
  // SPEC §8.3, categories judged by a Claude model: the titles of one request, the most it may answer with, and the
  // requests of one batch
  category_titles_per_request: 10,
  category_max_tokens: 12_000,
  category_batch_requests: 500,
  // A title whose answer could not be used is asked about alone, this many times in all
  category_max_attempts: 3,
  // The daily run: how many titles, how many requests at once, and how long it may send new ones
  category_new_per_run: 200,
  category_new_at_once: 4,
  category_new_minutes: 8,
  // How long Claude Code on the server may take over one request
  category_host_minutes: 5,
  // With more than that waiting, the daily run takes those first seen in the last days and leaves the rest
  category_new_days: 7,
  // How long until a batch is looked at again, and after which one that never reached the API is given up
  category_poll_minutes: 10,
  // The share of a category that may change in one run before it is called out, from this many titles on
  category_warn_share: 0.2,
  category_warn_min_titles: 5,
  // The probability from which a title that Jev was asked about belongs to a category (SPEC §11, D53), and the least that
  // is stored
  jev_cut: 0.75,
  jev_min_kept: 0.05,
  // `scripts/tune-jev.ts`: the least labels of a category, of titles in it and as many of titles that are not
  jev_tune_min_labels: 40,
  // SPEC §4.1: how long the daily reading of Wikidata and Wikipedia goes on, and after how long a title is read again
  wiki_minutes: 5,
  wiki_refresh_days: 90,
  // SPEC §4.1: the age that nothing of TMDB's may reach, the one at which a title or person is read again, that of a title
  // released in the last year or not out yet, and the days a backlog is spread over, which also is the margin for a
  // week without runs. A backlog of no more than the last is read at once
  tmdb_max_age_days: 150,
  tmdb_refresh_days: 110,
  tmdb_recent_refresh_days: 30,
  tmdb_catch_up_days: 7,
  tmdb_refresh_at_once: 50,
  // SPEC §8.3, "AI features": how lately the server's script must have asked for work to be chosen for a feature, and how
  // long it may keep work before that counts as never asked
  host_report_days: 8,
  host_answer_hours: 3,
  // SPEC §10.4: after a change of the times or the time zone, how long after its last start a paid chain does not start
  // by itself. Daily ones also not on the same calendar day
  moved_daily_gap_hours: 20,
  moved_weekly_gap_hours: 72,
  // SPEC §8.3, "Connecting Stremio": how long a code may be approved and confirmed, and the share of the stored library
  // that another account's must hold to count as the same one
  stremio_code_minutes: 10,
  stremio_same_library_share: 0.5,
  // SPEC §8.3, "Open on the TV": how long one port of a TV may take to answer, how long opening may take with waking it,
  // and how long the TV's question may stand. A request is given up after 10 s, so opening stays under that
  tv_reach_seconds: 2,
  tv_open_seconds: 7,
  tv_pair_seconds: 60,
  // SPEC §8.3: the titles one account may open, and the pairings and trials an admin may start, in that many minutes
  tv_opens: 10,
  tv_pairings: 10,
  tv_limit_minutes: 10,
  // SPEC §4.4, "Marks of our own": the items one run may write, and the failed writes after which it gives up
  stremio_marks_per_run: 100,
  stremio_marks_max_failures: 3,
  // SPEC §4.4, "Telling Stremio": how long after the last answer (the scheduler looks every 15 s more), the day between
  // the announcement and the first write, and the wait for the run that follows one with items left or with failures
  stremio_answer_wait_seconds: 45,
  stremio_start_wait_hours: 24,
  // How long the counted changes of _stralgo's answers replace what is in Stremio_ may be agreed to
  stremio_count_valid_minutes: 30,
  stremio_next_run_seconds: 60,
  stremio_retry_minutes: 30,
  // SPEC §9.2: the likes and dislikes the curve of the chance of a like needs on each side
  chance_min_answers: 10,
  // SPEC §9.7: the places of a row two versions of the engine are compared by, and the answers each needs before one
  // can be called ahead
  version_depth: 20,
  version_min_answers: 20,
  // SPEC §9.8: the answers a person's figures must rest on before the system admin sees any, and the days between two
  // results of one strategy and household
  strategy_min_answers: 100,
  strategy_gap_days: 7,
  // SPEC §8.3, search: a typo is forgiven in a word of this many letters, two in one of that many
  search_typo_letters: 4,
  search_two_typos_letters: 8,
  // The titles that a group found by a person or a category shows before it is opened, and the groups of each kind
  search_group_shown: 4,
  search_titles_shown: 20,
  search_people_groups: 6,
  search_category_groups: 4,
  // SPEC §4.7: the different episodes of a series that make it seen, where another service says they were played
  outside_series_min_episodes: 3,
  // SPEC §10.4: the failed calls of TMDB in a row after which `outside` asks no more in that run
  outside_max_failures_in_row: 10,
  // SPEC §10.4: the titles `outside` adds to the catalogue in a run before it leaves the rest waiting
  outside_titles_a_run: 500,
  // SPEC §4.7: the other lines of Netflix's file with the same start that make a line an episode of a show
  netflix_show_min_lines: 3,
  // SPEC §4.7: how many times the popularity of the next result of the same name the first must have
  outside_match_lead: 5,
  // SPEC §4.7: the days after which a Trakt history is read whole again: a service that Trakt takes up later brings
  // plays of earlier days, which a read since the latest play does not see
  outside_trakt_whole_read_days: 7,
  // SPEC §9.2 and §9.7, a learner as an experiment: its weight in the version that is asked about and tested, the pairs
  // of new answers a viewer needs for a confirmation, the fall in order that fails a point, the share of the first
  // titles of For Us that one viewer may score lower, the time a test is said to take before one has run, and how often a
  // stop of the scheduler may cut one off before it fails
  learned_trial_weight: 0.2,
  confirm_min_pairs: 200,
  learner_fall_max: 0.02,
  learner_lower_max: 0.8,
  learner_test_usual_minutes: 20,
  learner_test_cuts: 3,
  // SPEC §10.1, TabPFN: what the learner service is asked for, and what a machine must do to run it
  learner_dimensions: 64,
  learner_call_max_minutes: 25,
  learner_min_memory_gb: 7,
  // Not measured: with no floor, the trial on a card decides by running out of memory or not
  learner_min_gpu_memory_gb: 0,
  learner_test_max_hours: 12,
  // How many calls over the whole pool a test is taken to cost for a viewer, before one has run
  learner_test_calls_per_viewer: 10,
  learner_health_minutes: 1,
  learner_check_tries: 3,
  learner_retry_minutes: 10,
  learner_lost_max_hours: 24,
} as const;
