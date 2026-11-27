-- Síndico, sub-síndico e admin do bloco enxergam e registram hidrômetros
-- das torres unidas (Jacarandás e Jequitibás, e os demais blocos).

drop policy if exists "water_meter_readings_select" on public.water_meter_readings;
create policy "water_meter_readings_select"
on public.water_meter_readings
for select
to authenticated
using (
  public.is_condo_doorman(condominium_id)
  or public.is_condo_staff(condominium_id)
  or public.is_block_doorman(condominium_id)
  or public.is_block_staff(condominium_id)
);

drop policy if exists "water_meter_readings_insert" on public.water_meter_readings;
create policy "water_meter_readings_insert"
on public.water_meter_readings
for insert
to authenticated
with check (
  created_by = auth.uid()
  and (
    public.is_condo_doorman(condominium_id)
    or public.is_block_doorman(condominium_id)
    or public.is_condo_staff(condominium_id)
    or public.is_block_staff(condominium_id)
  )
);

drop policy if exists "water_meter_readings_update" on public.water_meter_readings;
create policy "water_meter_readings_update"
on public.water_meter_readings
for update
to authenticated
using (
  public.is_condo_doorman(condominium_id)
  or public.is_block_doorman(condominium_id)
  or public.is_condo_staff(condominium_id)
  or public.is_block_staff(condominium_id)
)
with check (
  public.is_condo_doorman(condominium_id)
  or public.is_block_doorman(condominium_id)
  or public.is_condo_staff(condominium_id)
  or public.is_block_staff(condominium_id)
);

drop policy if exists "water_meter_alerts_select" on public.water_meter_alerts;
create policy "water_meter_alerts_select"
on public.water_meter_alerts
for select
to authenticated
using (
  public.is_condo_doorman(condominium_id)
  or public.is_condo_staff(condominium_id)
  or public.is_block_doorman(condominium_id)
  or public.is_block_staff(condominium_id)
);

drop policy if exists "water_meter_alerts_insert" on public.water_meter_alerts;
create policy "water_meter_alerts_insert"
on public.water_meter_alerts
for insert
to authenticated
with check (
  public.is_condo_doorman(condominium_id)
  or public.is_condo_staff(condominium_id)
  or public.is_block_doorman(condominium_id)
  or public.is_block_staff(condominium_id)
);

drop policy if exists "water_meter_alerts_update" on public.water_meter_alerts;
create policy "water_meter_alerts_update"
on public.water_meter_alerts
for update
to authenticated
using (
  public.is_condo_doorman(condominium_id)
  or public.is_condo_staff(condominium_id)
  or public.is_block_doorman(condominium_id)
  or public.is_block_staff(condominium_id)
)
with check (
  public.is_condo_doorman(condominium_id)
  or public.is_condo_staff(condominium_id)
  or public.is_block_doorman(condominium_id)
  or public.is_block_staff(condominium_id)
);

drop policy if exists "water_meter_alerts_delete" on public.water_meter_alerts;
create policy "water_meter_alerts_delete"
on public.water_meter_alerts
for delete
to authenticated
using (
  public.is_condo_doorman(condominium_id)
  or public.is_condo_staff(condominium_id)
  or public.is_block_doorman(condominium_id)
  or public.is_block_staff(condominium_id)
);
