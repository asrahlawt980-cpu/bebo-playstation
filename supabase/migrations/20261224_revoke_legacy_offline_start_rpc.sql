-- Disable the earlier six-argument offline-start overload. Desktop clients
-- must send the locally observed hourly rate through the seven-argument RPC.
revoke all on function public.start_device_session_offline(
  uuid, uuid, uuid, text, integer, timestamptz
) from public, anon, authenticated;

revoke all on function private.start_device_session_offline(
  uuid, uuid, uuid, text, integer, timestamptz
) from public, anon, authenticated;
