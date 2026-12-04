drop policy if exists "state_read" on app_state;
create policy "state_read" on app_state
  for select using ( is_team_member(id, auth.uid()) );

drop policy if exists "state_delete" on app_state;
create policy "state_delete" on app_state
  for delete to authenticated using (is_team_member(id, auth.uid()));

drop policy if exists "members_select" on app_members;
create policy "members_select" on app_members
  for select to authenticated using (user_id = auth.uid() or is_team_admin(scope, auth.uid()));
