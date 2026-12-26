-- Two concepts that became one (SPEC §8.3). An answer goes over to the new one only where the viewer gave the same to
-- both, and the page tells them. The old answers stay: they do nothing, and are what the page tells from
INSERT INTO public.concept_tastes (viewer_id, concept, answer, answered_at)
SELECT a.viewer_id, merged.concept, a.answer, greatest(a.answered_at, b.answered_at)
FROM (VALUES
  ('biography', 'true-story', 'true-stories'),
  ('school', 'coming-of-age', 'growing-up')
) AS merged (first, second, concept)
JOIN public.concept_tastes a ON a.concept = merged.first
JOIN public.concept_tastes b ON b.concept = merged.second AND b.viewer_id = a.viewer_id AND b.answer = a.answer
WHERE a.answer <> 'skip'
ON CONFLICT DO NOTHING;
