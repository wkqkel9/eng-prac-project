begin;
insert into public.feature_permissions values ('00000000-0000-0000-0000-000000000002', 'reports', false);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into public.learning_documents(user_id,kind,key,payload) values
  (auth.uid(),'settings','default','{"goal":"A fixture"}'),
  (auth.uid(),'run','fixture-run-a','{"feature":"reports","status":"failed"}');
do $$ begin
  if (select count(*) from public.learning_documents where kind='settings') <> 1 then raise exception 'A cannot read own settings'; end if;
  begin
    insert into public.learning_documents values ('00000000-0000-0000-0000-000000000002','settings','spoof','{}',now());
    raise exception 'Cross-account write was allowed';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.feature_permissions values (auth.uid(),'reports',true);
    raise exception 'User granted own permission';
  exception when insufficient_privilege then null; end;
end $$;
insert into public.learning_documents(user_id,kind,key,payload) values
  (auth.uid(),'interview','fixture-interview','{"status":"active","revision":0}');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  if (select count(*) from public.learning_documents) <> 0 then raise exception 'B can read A data'; end if;
  if (select allowed from public.feature_permissions where feature='reports') <> false then raise exception 'B permission override missing'; end if;
end $$;
insert into public.learning_documents(user_id,kind,key,payload) values (auth.uid(),'settings','default','{"goal":"B fixture"}');
insert into public.learning_documents(user_id,kind,key,payload) values (auth.uid(),'translation','fixture-translation','{"translation":"B fixture"}');
insert into public.learning_documents(user_id,kind,key,payload) values (auth.uid(),'run','fixture-run-b','{"feature":"interview","status":"success"}');
set local request.jwt.claims = '{"app_metadata":{"role":"master"}}';
do $$ begin
  if (select count(*) from public.learning_documents where kind='run') <> 2 then raise exception 'Master cannot read all execution metadata'; end if;
  if (select count(*) from public.learning_documents where kind='interview') <> 0 then raise exception 'Master can read private practice records'; end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from public.learning_documents where kind='settings') <> 2 then raise exception 'Settings not isolated'; end if;
end $$;
rollback;
