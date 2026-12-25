-- Reuse the verified account-deletion table and support ticket queue.
-- Service-role-only RPC; the Marketing API derives identity from getVerifiedUser.
-- No row is deleted and no learner/finance records are altered by this function.
create or replace function public.submit_invicta_play_request_v1(
  p_user_id uuid,p_email text,p_kind text,p_target_type text,p_target_id uuid,p_reason text,p_detail text
) returns jsonb language plpgsql set search_path='' as $$
declare
  v_request uuid;
  v_ticket uuid;
  v_subject text;
  v_description text;
  v_created boolean:=false;
begin
  if p_user_id is null or p_kind not in ('delete_account','report_ai') or p_kind is null
    or length(coalesce(p_detail,''))>500 then raise check_violation using message='INVICTA_PLAY_REQUEST_INVALID'; end if;
  if p_kind='delete_account' then
    if p_email is null or length(p_email)>320 or p_email !~ '^[^[:space:]@]+@[^[:space:]@]+$'
      or p_target_type is not null or p_target_id is not null or p_reason is not null then
      raise check_violation using message='INVICTA_PLAY_DELETION_INVALID';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('invicta-play-delete:'||p_user_id::text,0));
    select id into v_request from public.account_deletion_requests
      where user_id=p_user_id and coalesce(status,'pending') not in ('completed','rejected','denied','cancelled','canceled')
      order by created_at desc limit 1;
    if v_request is null then
      insert into public.account_deletion_requests(user_id,email,status,notes)
        values(p_user_id,p_email,'pending','Invicta account and associated data deletion requested from verified account. Privacy review required; no automatic deletion.')
        returning id into v_request;
    end if;
    v_subject:='[Invicta Privacy] Account deletion request '||v_request::text;
    v_description:='Verified account holder requests deletion of the Invicta/shared Elevate account and associated data. Review legal/financial/education retention, active subscriptions and connected customer-owned resources before processing. Privacy request ID: '||v_request::text||'. No deletion has been performed.';
  else
    if p_target_type not in ('run','message') or p_target_type is null or p_target_id is null
      or p_reason not in ('unsafe_content','harassment','privacy','misleading','other') or p_reason is null then
      raise check_violation using message='INVICTA_PLAY_REPORT_INVALID';
    end if;
    if p_target_type='run' and not exists(select 1 from public.studio_runs r
      where r.id=p_target_id and r.user_id=p_user_id and exists(
        select 1 from public.studio_run_events e where e.run_id=r.id and e.event_type='invicta.job.submitted')) then
      return jsonb_build_object('status','not_found');
    end if;
    if p_target_type='message' and not exists(select 1 from public.invicta_chat_messages m
        where m.id=p_target_id and m.user_id=p_user_id and m.role='studio') then
      return jsonb_build_object('status','not_found');
    end if;
    perform pg_advisory_xact_lock(hashtextextended('invicta-play-report:'||p_user_id::text||':'||p_target_type||':'||p_target_id::text||':'||p_reason,0));
    v_subject:='[Invicta AI Safety] '||p_target_type||' '||p_target_id::text||' '||p_reason;
    v_description:='An authenticated account holder flagged their own Invicta AI output. Target: '||p_target_type||' '||p_target_id::text||'. Reason: '||p_reason||'. Review only the authorized reported record. Optional reporter note: '||coalesce(p_detail,'');
  end if;
  select id into v_ticket from public.support_tickets where user_id=p_user_id and subject=v_subject order by created_at desc limit 1;
  if v_ticket is null then
    insert into public.support_tickets(user_id,subject,description,status,priority)
      values(p_user_id,v_subject,v_description,'open','medium') returning id into v_ticket;
    v_created:=true;
  end if;
  if v_ticket is null then raise check_violation using message='INVICTA_PLAY_RECEIPT_UNVERIFIED'; end if;
  return jsonb_build_object('status','recorded','ticket_id',v_ticket,'deletion_request_id',v_request,'created',v_created);
end;
$$;
revoke all on function public.submit_invicta_play_request_v1(uuid,text,text,text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.submit_invicta_play_request_v1(uuid,text,text,text,uuid,text,text) to service_role;
