-- 보안 보강 (2026-12-09) — Supabase 대시보드 > SQL Editor 에서 한 번 실행.
-- 1) 바코드 공용 정보(barcode_catalog): 이미 채워진 이름·사진은 앱(사용자)이 덮어쓸 수 없다.
--    빈 칸 채우기(처음 등록·사진 없던 바코드에 사진 추가)만 허용. 대표 사진 교체는 사진 투표
--    (recalc_order_catalog_representative, security definer)만 한다 — 그 안에서는 current_user가
--    함수 소유자라 이 제한을 받지 않는다.
-- 2) 저작권 신고로 남의 사진 내리기: 한 사람당 24시간에 3번까지.

-- 1) barcode_catalog 덮어쓰기 막기
create or replace function public.barcode_catalog_keep_filled()
returns trigger
language plpgsql
as $$
begin
  if current_user = 'authenticated' then
    new.name := old.name;
    if old.image_uri is not null then
      new.image_uri := old.image_uri;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists barcode_catalog_keep_filled on public.barcode_catalog;
create trigger barcode_catalog_keep_filled
  before update on public.barcode_catalog
  for each row execute function public.barcode_catalog_keep_filled();

-- 2) 저작권 삭제 횟수 제한 (신고 기록은 사용자가 지울 수 없어 우회 불가)
create or replace function public.remove_photo_for_copyright(target_barcode text, target_uri text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception '로그인이 필요합니다.';
  end if;
  if not exists (
    select 1 from public.order_product_reports
    where barcode = target_barcode and is_copyright and submitted_by = auth.uid()
      and created_at > now() - interval '10 minutes'
  ) then
    raise exception '저작권 신고 기록이 없어 사진을 내릴 수 없습니다.';
  end if;
  if (
    select count(*) from public.order_product_reports
    where is_copyright and submitted_by = auth.uid()
      and created_at > now() - interval '24 hours'
  ) > 3 then
    raise exception '저작권 신고로 사진을 내리는 것은 하루 3번까지예요. 신고는 접수되었고 확인 후 처리됩니다.';
  end if;
  delete from public.order_catalog_photos where barcode = target_barcode and photo_uri = target_uri;
  update public.barcode_catalog set image_uri = null where barcode = target_barcode and image_uri = target_uri;
end;
$$;

revoke all on function public.remove_photo_for_copyright(text, text) from public;
grant execute on function public.remove_photo_for_copyright(text, text) to authenticated;
