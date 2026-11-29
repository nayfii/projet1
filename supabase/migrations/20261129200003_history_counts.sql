-- Mission 07 part 1 (docs/ARCHITECTURE.md §A6.2 R2): counting the messages older than those read.
--
-- A chat turn reads the most recent messages of a conversation and tells the model how many older ones
-- it left out; a conversation page shows its newest 1,000 and says how many come before. Counted through
-- the table, every row would pay the row-level checks (`can_access_conversation`, `visible_from_seq`,
-- per row: about as long as reading the whole conversation again). Here the person's access is checked
-- once, then the count uses the conversation's index. Same rules as reading: the conversation must be
-- one the caller may open (two-step sign-in included), and only messages from where they may see
-- (`visible_from_seq`, group history) are counted; replaced answers are not.
-- Additive: one function.

create function public.conversation_older_messages(p_conversation uuid, p_before integer, p_from integer default 1)
returns integer
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.mfa_satisfied() or not private.can_access_conversation(p_conversation) then
    return 0;
  end if;
  return (
    select count(*)::integer from public.messages m
     where m.conversation_id = p_conversation
       and m.superseded_at is null
       and m.seq < p_before
       and m.seq >= greatest(coalesce(p_from, 1), private.visible_from_seq(p_conversation))
  );
end;
$$;

revoke all on function public.conversation_older_messages(uuid, integer, integer) from public, anon;
grant execute on function public.conversation_older_messages(uuid, integer, integer) to authenticated;
