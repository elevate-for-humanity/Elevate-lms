-- The live hvac_service_call_private policy on interaction_progress was
-- created in the direct-apply era by a path that rewrote auth.uid() into
-- a subquery, so its stored expression deparses with md5
-- 8295fa027f29828964d011037e794016 instead of the canonical
-- e7292d1bc5aa906ec1f631f2ca1be183 that the reviewed migration
-- 20261210160500 produces from its own text (proven on production's own
-- deparser: the text below, created verbatim, deparses to e7292d1b...).
-- The two forms are semantically identical, but the reviewed read-back
-- (hvacWrittenQuery) and the runtime guard public.hvac_service_call_owner()
-- both pin the canonical md5, so final verification fails and the owner
-- function fails closed. Recreate the policy from the exact reviewed
-- text so the live catalog matches the reviewed form. No pin changes.
DROP POLICY IF EXISTS hvac_service_call_private ON public.interaction_progress;
CREATE POLICY hvac_service_call_private ON public.interaction_progress AS RESTRICTIVE
FOR SELECT TO PUBLIC USING (
  interaction_id NOT LIKE 'hvac-sim:service-call:%' OR (
    learner_id <> auth.uid() AND interaction_type='simulation'
    AND lesson_id='a605aae6-9e8f-48aa-bd47-d686059f2a9f'::uuid
    AND course_id='d48c61c4-8880-4d9d-9ab5-fab4dd51b201'::uuid
    AND rpc_private.can_review_hvac_simulation(learner_id,course_id)
  )
);
