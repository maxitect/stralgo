-- For the previous version, which serves while this migration runs: it reads, adds and removes its favourites here.
-- A later migration may drop the view and the default of person_tastes.answer
CREATE VIEW public.favourite_people AS
SELECT viewer_id, person_id, answered_at AS created_at FROM public.person_tastes WHERE answer = 'love';
