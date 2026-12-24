LOCK TABLE public.favourite_people IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
INSERT INTO public.person_tastes (viewer_id, person_id, answer, answered_at)
SELECT viewer_id, person_id, 'love', created_at FROM public.favourite_people;
