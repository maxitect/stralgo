-- A trace is history too (SPEC §7.5, §10.3): the function of the curator's other tables guards it
CREATE TRIGGER trg_curator_append_only
BEFORE UPDATE OR DELETE ON public.curator_traces
FOR EACH ROW EXECUTE FUNCTION public.trg_curator_append_only();
--> statement-breakpoint
CREATE TRIGGER trg_curator_append_only
BEFORE UPDATE OR DELETE ON public.curator_trace_calls
FOR EACH ROW EXECUTE FUNCTION public.trg_curator_append_only();
--> statement-breakpoint
CREATE TRIGGER trg_curator_append_only
BEFORE UPDATE OR DELETE ON public.curator_trace_searches
FOR EACH ROW EXECUTE FUNCTION public.trg_curator_append_only();
--> statement-breakpoint
CREATE TRIGGER trg_curator_append_only
BEFORE UPDATE OR DELETE ON public.curator_trace_results
FOR EACH ROW EXECUTE FUNCTION public.trg_curator_append_only();
