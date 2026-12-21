-- Align self-pay offers with the two independently advertised programs.
-- Only current catalog values are affected. Financial history is immutable.
do $trade$
declare
  item record;
  current_program public.programs%rowtype;
begin
  for item in select * from (values
    ('automotive-technician',9500,8500,32,320,'Automotive Technician',
     'Study vehicle systems and diagnostics, practice supervised service tasks and prepare for ASE exams. Certification requires a separate assessment.'),
    ('diesel-mechanic',5500,9200,12,240,'Diesel Mechanic',
     'Study diesel engines, fuel systems, electrical diagnostics, drivetrains and brakes with a training partner. Includes ASE exam preparation.')
  ) as offers(slug,amount,old_cost,weeks,hours,title,summary)
  loop
    select * into strict current_program from public.programs where slug=item.slug for update;
    if current_program.title is distinct from item.title
       or coalesce(current_program.price,-1) not in (9500,item.amount)
       or coalesce(current_program.tuition,-1) not in (9500,item.amount)
       or coalesce(current_program.total_cost,-1) not in (item.old_cost,item.amount)
       or coalesce(current_program.duration_weeks,-1) not in (32,item.weeks) then
      raise exception 'Trade catalog changed since review for %',item.slug;
    end if;
    update public.programs
    set price=item.amount,tuition=item.amount,total_cost=item.amount,
        duration_weeks=item.weeks,estimated_weeks=item.weeks,length_weeks=item.weeks,
        duration_hours=item.hours,hours=item.hours,
        description=case when description in (
          'Repair and maintain vehicles. ASE certification and hands-on training.',
          'Service heavy trucks and equipment. High-paying career with strong demand.'
        ) then item.summary else description end,
        short_description=case when short_description in (
          'Repair and maintain vehicles. ASE certification and hands-on training.',
          'Service heavy trucks and equipment. High-paying career with strong demand.'
        ) then item.summary else short_description end,
        updated_at=now()
    where id=current_program.id
      and (price,tuition,total_cost,duration_weeks,estimated_weeks,length_weeks,duration_hours,hours)
        is distinct from (item.amount::numeric,item.amount::numeric,item.amount::numeric,
          item.weeks,item.weeks,item.weeks,item.hours::numeric,item.hours);
    if not exists (select 1 from public.programs where id=current_program.id and price=item.amount
      and tuition=item.amount and total_cost=item.amount and duration_weeks=item.weeks
      and published is not distinct from current_program.published
      and is_active is not distinct from current_program.is_active) then
      raise exception 'Trade catalog readback failed for %',item.slug;
    end if;
  end loop;
end
$trade$;
