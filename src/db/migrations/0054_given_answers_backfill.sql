-- SPEC §8.3: an answer from before, for a viewer with no account, reads as given by the admin, the only one who can
-- answer for them. For a viewer who got an account later that is an answer from between the admin's account and theirs:
-- before the admin's, nothing says who answered. The verdicts are histories that take no update, so those from before
-- read as the viewer's own
UPDATE public.title_opinions AS answer SET given_by = admin.id FROM public.users AS admin
WHERE admin.role = 'admin' AND NOT EXISTS (SELECT 1 FROM public.users AS own WHERE own.viewer_id = answer.viewer_id
  AND (own.id = admin.id OR coalesce(answer.confirmed_at, answer.updated_at, answer.created_at) >= own.created_at OR coalesce(answer.confirmed_at, answer.updated_at, answer.created_at) < admin.created_at));
--> statement-breakpoint
UPDATE public.opinion_dismissals AS answer SET previous_given_by = admin.id FROM public.users AS admin
WHERE admin.role = 'admin' AND answer.previous_opinion IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users AS own WHERE own.viewer_id = answer.viewer_id
  AND (own.id = admin.id OR answer.previous_updated_at >= own.created_at OR answer.previous_updated_at < admin.created_at));
--> statement-breakpoint
UPDATE public.person_tastes AS answer SET given_by = admin.id FROM public.users AS admin
WHERE admin.role = 'admin' AND NOT EXISTS (SELECT 1 FROM public.users AS own WHERE own.viewer_id = answer.viewer_id
  AND (own.id = admin.id OR coalesce(answer.confirmed_at, answer.answered_at) >= own.created_at OR coalesce(answer.confirmed_at, answer.answered_at) < admin.created_at));
--> statement-breakpoint
UPDATE public.company_tastes AS answer SET given_by = admin.id FROM public.users AS admin
WHERE admin.role = 'admin' AND NOT EXISTS (SELECT 1 FROM public.users AS own WHERE own.viewer_id = answer.viewer_id
  AND (own.id = admin.id OR coalesce(answer.confirmed_at, answer.answered_at) >= own.created_at OR coalesce(answer.confirmed_at, answer.answered_at) < admin.created_at));
--> statement-breakpoint
UPDATE public.network_tastes AS answer SET given_by = admin.id FROM public.users AS admin
WHERE admin.role = 'admin' AND NOT EXISTS (SELECT 1 FROM public.users AS own WHERE own.viewer_id = answer.viewer_id
  AND (own.id = admin.id OR coalesce(answer.confirmed_at, answer.answered_at) >= own.created_at OR coalesce(answer.confirmed_at, answer.answered_at) < admin.created_at));
--> statement-breakpoint
UPDATE public.concept_tastes AS answer SET given_by = admin.id FROM public.users AS admin
WHERE admin.role = 'admin' AND NOT EXISTS (SELECT 1 FROM public.users AS own WHERE own.viewer_id = answer.viewer_id
  AND (own.id = admin.id OR coalesce(answer.confirmed_at, answer.answered_at) >= own.created_at OR coalesce(answer.confirmed_at, answer.answered_at) < admin.created_at));
