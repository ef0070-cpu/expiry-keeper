import {
  BADGE_KEEP_MS,
  applyBarcodeMoves,
  findMissingCategories,
  mergeCatalogIntoProducts,
  pruneBadges,
} from './order-catalog-merge';
import type { OrderProduct } from './order-types';

const base: OrderProduct = {
  id: 'local-1',
  name: '기존이름',
  brand: '기존브랜드',
  price: 1000,
  category: '바',
  barcode: '111',
  imageUri: null,
  status: 'active',
};

// 1) 바코드 매칭되면 공용 필드가 Supabase 값으로 덮어써진다
{
  const { items, changed, newBarcodes, updatedBarcodes } = mergeCatalogIntoProducts(
    [base],
    [{ barcode: '111', name: '새이름', brand: '새브랜드', price: 2000, category: '콘', image_uri: 'http://x/1.jpg' }],
    new Set(),
  );
  console.assert(changed, '값이 바뀌면 changed=true여야 함');
  console.assert(items[0].name === '새이름', '이름이 Supabase 값으로 덮어써져야 함');
  console.assert(items[0].price === 2000, '가격이 Supabase 값으로 덮어써져야 함');
  console.assert(items[0].imageUri === 'http://x/1.jpg', '사진이 Supabase 값으로 덮어써져야 함');
  console.assert(
    updatedBarcodes.length === 1 && updatedBarcodes[0] === '111',
    '필드가 바뀐 기존 상품은 updatedBarcodes에 담겨야 함',
  );
  console.assert(newBarcodes.length === 0, '기존 상품 수정은 newBarcodes에 담기면 안 됨');
}

// 2) 완전히 동일하면 changed=false
{
  const { changed } = mergeCatalogIntoProducts(
    [base],
    [{ barcode: '111', name: '기존이름', brand: '기존브랜드', price: 1000, category: '바', image_uri: null }],
    new Set(),
  );
  console.assert(!changed, '변경 없으면 changed=false여야 함');
}

// 3) 로컬에 없는 바코드는 신규 상품으로 추가된다
{
  const { items, changed, newBarcodes, updatedBarcodes } = mergeCatalogIntoProducts(
    [base],
    [{ barcode: '222', name: '신상품', brand: '브랜드', price: 500, category: '바', image_uri: null }],
    new Set(),
    () => 'new-1',
  );
  console.assert(changed, '신규 추가는 changed=true여야 함');
  console.assert(items.length === 2, '상품이 하나 추가돼야 함');
  console.assert(items[1].id === 'new-1' && items[1].barcode === '222', '신규 상품 필드가 카탈로그 값과 일치해야 함');
  console.assert(
    newBarcodes.length === 1 && newBarcodes[0] === '222',
    '새로 추가된 상품은 newBarcodes에 담겨야 함',
  );
  console.assert(updatedBarcodes.length === 0, '신규 추가는 updatedBarcodes에 담기면 안 됨');
}

// 4) removedBarcodes에 있으면 재생성하지 않는다
{
  const { items, changed } = mergeCatalogIntoProducts(
    [base],
    [{ barcode: '333', name: '삭제했던상품', brand: '', price: 0, category: '', image_uri: null }],
    new Set(['333']),
  );
  console.assert(!changed, '삭제 기록된 바코드는 재생성하면 안 됨');
  console.assert(items.length === 1, '상품 개수가 그대로여야 함');
}

// 5) 카탈로그 필드가 null이면 로컬 값을 보존한다 (price/category)
{
  const { items } = mergeCatalogIntoProducts(
    [base],
    [{ barcode: '111', name: '기존이름', brand: null, price: null, category: null, image_uri: null }],
    new Set(),
  );
  console.assert(items[0].price === 1000, 'price가 null이면 기존 로컬 값을 유지해야 함');
  console.assert(items[0].category === '바', 'category가 null이면 기존 로컬 값을 유지해야 함');
  console.assert(items[0].brand === '', 'brand는 null이면 빈 문자열로 정규화됨(name과 동일 규칙)');
}


// 6) 승인된 바코드 변경: 예전 바코드 상품을 새 바코드로 옮기고, 새 바코드가 이미 있으면 건드리지 않음
{
  const old = { ...base, id: 'a', barcode: 'OLD' };
  const other = { ...base, id: 'b', barcode: 'X' };
  const r = applyBarcodeMoves([old, other], [{ old_barcode: 'OLD', new_barcode: 'NEW' }]);
  console.assert(r.items[0].barcode === 'NEW' && r.moved.length === 1, '예전 바코드 상품이 새 바코드로 옮겨져야 함');
  console.assert(r.items[1].barcode === 'X', '관계없는 상품은 그대로');
  const merged = mergeCatalogIntoProducts(
    r.items,
    [{ barcode: 'NEW', name: '기존이름', brand: null, price: null, category: null, image_uri: null }],
    new Set(),
  );
  console.assert(merged.items.length === 2 && merged.newBarcodes.length === 0, '옮긴 뒤엔 새 바코드가 신규로 중복 추가되면 안 됨');
  const already = applyBarcodeMoves([old, { ...base, id: 'c', barcode: 'NEW' }], [{ old_barcode: 'OLD', new_barcode: 'NEW' }]);
  console.assert(already.moved.length === 0 && already.items[0].barcode === 'OLD', '새 바코드 상품이 이미 있으면 옮기지 않음');
}

// 7) 사진 우선순위(2026-11-22): ① 이 폰에서 찍은 사진(file://)이 최우선 → ② 아니면 공용 사진 → ③ 둘 다 없으면 null(화면에서 글자 카드)
{
  const mine = { ...base, imageUri: 'file:///mine.jpg' };
  const row = (image_uri: string | null) => ({ barcode: '111', name: '기존이름', brand: '기존브랜드', price: 1000, category: '바', image_uri });
  const shared = mergeCatalogIntoProducts([mine], [row('http://x/shared.jpg')], new Set());
  console.assert(shared.items[0].imageUri === 'file:///mine.jpg', '① 내가 찍은 사진은 공용 사진이 있어도 그대로');
  console.assert(!shared.changed && shared.updatedBarcodes.length === 0, '① 내 사진을 지키면 수정 표시가 붙지 않는다');
  const web = mergeCatalogIntoProducts([{ ...base, imageUri: 'http://x/old-web.jpg' }], [row('http://x/shared.jpg')], new Set());
  console.assert(web.items[0].imageUri === 'http://x/shared.jpg', '② 내 사진이 아니면(웹 주소) 공용 사진으로 바뀐다');
  const keep = mergeCatalogIntoProducts([mine], [row(null)], new Set());
  console.assert(keep.items[0].imageUri === 'file:///mine.jpg', '② 공용 사진이 없으면 사용자가 찍은 사진을 지킨다');
  console.assert(!keep.changed, '② 사진이 그대로면 바뀐 것으로 치지 않는다(수정 표시가 붙지 않게)');
  const none = mergeCatalogIntoProducts([base], [row(null)], new Set());
  console.assert(none.items[0].imageUri === null, '③ 둘 다 없으면 null(글자 카드)');
  const empty = mergeCatalogIntoProducts([mine], [row('')], new Set());
  console.assert(empty.items[0].imageUri === 'file:///mine.jpg', '빈 문자열도 "공용 사진 없음"으로 본다');
}

{
  // 신규·수정 표시: 처음 본 때부터 하루 유지
  const T = 1_000_000;
  const seen = pruneBadges({ a: 'new', b: { kind: 'updated' } }, T, true);
  console.assert(seen.a.seenAt === T && seen.a.kind === 'new' && seen.b.seenAt === T, '예전 형식도 읽고, 처음 본 시각을 찍는다');
  console.assert(Object.keys(pruneBadges(seen, T + BADGE_KEEP_MS - 1, true)).length === 2, '하루 안엔 계속 보인다');
  console.assert(pruneBadges(seen, T + BADGE_KEEP_MS - 1, true).a.seenAt === T, '다시 봐도 처음 본 시각은 그대로');
  console.assert(Object.keys(pruneBadges(seen, T + BADGE_KEEP_MS, true)).length === 0, '하루 지나면 사라진다');
  console.assert(pruneBadges({ c: { kind: 'new' } }, T + 10 * BADGE_KEEP_MS, false).c.seenAt === undefined, '못 본 표시는 며칠이 지나도 남는다');
}

{
  // 칩 자동 보충: 공용 카탈로그가 새로 넣거나 바꾼 상품의 카테고리만, 칩 목록에 없을 때 찾는다
  const mk = (barcode: string | null, category: string): OrderProduct => ({ ...base, id: 'x' + barcode, barcode, category });
  const items = [mk('1', '펜슬'), mk('2', '펜슬'), mk('3', '컵'), mk('4', '벌크'), mk('5', '튜브'), mk('6', ''), mk(null, '기타'), mk('7', '  ')];
  const found = findMissingCategories(items, ['1', '2', '3', '5', '6', '7'], ['바', '컵']);
  console.assert(
    found.length === 1 && found[0] === '펜슬',
    '바뀐 상품의 없는 카테고리만 한 번씩 — 이미 있는 칩(컵)·옛 이름(튜브)·빈 값은 제외',
  );
  console.assert(!found.includes('벌크'), '바뀌지 않은 상품(바코드 4)의 카테고리는 보지 않는다 — 사용자가 지운 칩이 되살아나지 않게');
  console.assert(findMissingCategories(items, [], ['바']).length === 0, '바뀐 상품이 없으면 아무것도 찾지 않는다');
  console.assert(findMissingCategories(items, ['4'], ['바']).join() === '벌크', '바뀐 상품의 새 카테고리는 찾는다');
}

console.log('order-catalog-merge selfcheck OK');
