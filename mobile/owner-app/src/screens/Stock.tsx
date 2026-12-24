import { useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../Icon';
import type { BatchRow, OwnerApi, Page, ProductStock } from '../api';
import { freshnessLabel, karachiToday, money, shortDate, timeOf } from '../format';
import { C, F, R } from '../theme';
import { Badge, Button, Card, ErrorBox, FadeIn, Loading, Pill, Segmented, T } from '../ui';
import { useLoad } from '../useLoad';
import { filters, movementDates, selection, stockParams } from './stockQuery';
import type { Section, Selection } from './stockQuery';

type Product = ProductStock & {
  expiredBase: number;
  quarantineBase: number;
  sellableValuePaisa: number | null;
};
type Batch = BatchRow & { productId: string; costPerBasePaisa: number | null };
type Movement = {
  id: number;
  occurredAt: string;
  productId: string;
  productName: string;
  batchNo: string;
  kind: string;
  quantityBase: number;
  balanceAfterBase: number;
  baseUnitPlural: string;
  reason: string | null;
  userName: string | null;
};
type Detail = {
  product: Product & { sku: string | null; manufacturer: string | null };
  units: Array<{
    label: string;
    baseUnitsPerUnit: number;
    pricePaisa: number | null;
    isSellable: boolean;
    isActive: boolean;
  }>;
  barcodes: string[];
  batches: Batch[];
  quarantine: Array<{
    lotId: string;
    returnNo: string;
    batchNo: string;
    heldBase: number;
    condition: string;
  }>;
};
type Row = Product | Batch | Movement;
const number = (n: number) => n.toLocaleString('en-US');
const date = (s: string) => shortDate(s) + ' ' + s.slice(0, 4);
const value = (n: number | null) => (n == null ? 'Cost unavailable' : money(n));
const labels = {
  ok: 'In stock',
  low: 'Low',
  out: 'Out of stock',
  expired_only: 'Expired only',
  disabled: 'Disabled',
};

function Link({
  label,
  onPress,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      style={({ pressed }) => [st.link, pressed && st.pressed]}
      onPress={onPress}
    >
      <T w="semibold" color={disabled ? C.subtle : C.accentInk}>
        {label}
      </T>
    </Pressable>
  );
}

export function Stock({ api, initial }: { api: OwnerApi; initial?: string }) {
  return <Inventory key={initial ?? 'stock'} api={api} initial={initial} />;
}

function Inventory({ api, initial }: { api: OwnerApi; initial?: string }) {
  const [query, setQuery] = useState(() => selection(initial));
  const [draft, setDraft] = useState('');
  const [detail, setDetail] = useState<string | null>(null);
  const [previous, setPrevious] = useState<Selection | null>(null);
  const list = useRef<FlatList<Row>>(null);
  const { section, page, filter, range, offset, product } = query;
  const moving = section === 'movements';
  const today = karachiToday();
  const dates = movementDates(query, today);
  const update = (patch: Partial<Selection>) => {
    setQuery((old) => ({ ...old, page: 1, ...patch }));
    list.current?.scrollToOffset({ offset: 0, animated: false });
  };
  useEffect(() => {
    if (moving || draft.trim() === query.term) return;
    const timer = setTimeout(() => update({ term: draft.trim() }), 350);
    return () => clearTimeout(timer);
  }, [draft, moving, query.term]);

  const load = useLoad(
    async () => ({
      query,
      today,
      page: await api.read<Page<Row>>('inventory/' + section, stockParams(query, today)),
    }),
    [api, query, today],
  );
  const result = load.data?.query === query && load.data.today === today ? load.data.page : null;
  const pages = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;
  const status = result?.freshness ? freshnessLabel(result.freshness) : null;
  function switchSection(next: Section) {
    if (next === section) return;
    setDraft('');
    setPrevious(null);
    update({ ...selection(next === 'batches' ? 'expiring' : next), product: undefined });
  }
  function showHistory(p: Product) {
    if (!moving) setPrevious(query);
    setDetail(null);
    update({ ...selection('movements'), product: { id: p.productId, name: p.productName } });
  }
  return (
    <>
      <FlatList<Row>
        ref={list}
        data={result?.items ?? []}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(item) =>
          'batchId' in item
            ? 'b' + item.batchId
            : 'id' in item
              ? 'm' + item.id
              : 'p' + item.productId
        }
        contentContainerStyle={st.page}
        refreshControl={
          <RefreshControl
            refreshing={load.busy && !!result}
            onRefresh={() => void load.reload()}
            tintColor={C.accent}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: 12, marginBottom: 12 }}>
            <FadeIn>
              <View style={st.between}>
                <T w="semibold" size={30}>
                  Stock
                </T>
                {status && <Badge tone={status.tone}>{status.text}</Badge>}
              </View>
            </FadeIn>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <Segmented<Section>
                value={section}
                options={[
                  ['products', 'Products'],
                  ['batches', 'Batches'],
                  ['movements', 'Movements'],
                ]}
                onChange={switchSection}
              />
            </ScrollView>
            {moving ? (
              <>
                {product && (
                  <Card style={st.card}>
                    <T w="semibold">{product.name}</T>
                    <View style={st.between}>
                      {previous && (
                        <Link
                          label="‹ Back to list"
                          onPress={() => {
                            setDraft(previous.term);
                            update({ ...previous, product: undefined });
                            setPrevious(null);
                          }}
                        />
                      )}
                      <Link label="All products" onPress={() => update({ product: undefined })} />
                    </View>
                  </Card>
                )}
                <Segmented<'today' | '7d' | '30d'>
                  value={range}
                  options={[
                    ['today', 'Day'],
                    ['7d', '7 days'],
                    ['30d', '30 days'],
                  ]}
                  onChange={(next) => update({ range: next, offset: 0 })}
                />
                <View style={st.between}>
                  <Link label="Earlier" onPress={() => update({ offset: offset + 1 })} />
                  <T size={12} w="medium" style={st.center}>
                    {dates.from === dates.to
                      ? date(dates.to)
                      : date(dates.from) + ' – ' + date(dates.to)}
                  </T>
                  <Link
                    label="Later"
                    disabled={!offset}
                    onPress={() => update({ offset: offset - 1 })}
                  />
                </View>
              </>
            ) : (
              <View style={st.search}>
                <Icon name="search" color={C.subtle} size={18} />
                <TextInput
                  accessibilityLabel="Search inventory"
                  value={draft}
                  onChangeText={setDraft}
                  placeholder={
                    section === 'products'
                      ? 'Brand or generic name'
                      : 'Search medicine or batch number'
                  }
                  placeholderTextColor={C.subtle}
                  style={st.field}
                  maxLength={60}
                  autoCorrect={false}
                  returnKeyType="search"
                  onSubmitEditing={() => update({ term: draft.trim() })}
                />
                {!!draft && (
                  <Link
                    label="Clear"
                    onPress={() => {
                      setDraft('');
                      update({ term: '' });
                    }}
                  />
                )}
              </View>
            )}
            <ScrollView
              horizontal
              key={section}
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {filters[section].map(([key, label]) => (
                <Pill
                  key={key}
                  label={label}
                  active={key === filter}
                  onPress={() => update({ filter: key })}
                />
              ))}
            </ScrollView>
            {load.error && <ErrorBox message={load.error} onRetry={() => void load.reload()} />}
            {!result && !load.error && <Loading />}
            {result?.problems?.map((text, i) => (
              <T key={i} color={C.warn}>
                {text}
              </T>
            ))}
            {result && (
              <View style={st.between}>
                <T color={C.muted} w="medium">
                  {number(result.total)} {section}
                </T>
                <T color={C.subtle} size={12}>
                  {moving ? 'Pakistan time' : 'Tap for details'}
                </T>
              </View>
            )}
          </View>
        }
        ListEmptyComponent={
          result ? (
            <Card>
              <T color={C.muted}>
                {page > 1
                  ? 'No more records. Try the previous page.'
                  : 'No records match these filters.'}
              </T>
            </Card>
          ) : null
        }
        ListFooterComponent={
          result && (pages > 1 || page > 1) ? (
            <View style={st.pager}>
              <Link
                label="‹ Previous"
                disabled={page <= 1}
                onPress={() => update({ page: page - 1 })}
              />
              <T size={13} w="medium">
                {page} / {Math.max(page, pages)}
              </T>
              <Link
                label="Next ›"
                disabled={page >= pages}
                onPress={() => update({ page: page + 1 })}
              />
            </View>
          ) : null
        }
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityHint="View product details"
            style={({ pressed }) => pressed && st.pressed}
            onPress={() => setDetail(item.productId)}
          >
            {'batchId' in item ? (
              <BatchCard b={item} />
            ) : 'id' in item ? (
              <MovementCard m={item} />
            ) : (
              <ProductCard p={item} />
            )}
          </Pressable>
        )}
      />
      {detail && (
        <ProductSheet api={api} id={detail} close={() => setDetail(null)} onHistory={showHistory} />
      )}
    </>
  );
}

function ProductCard({ p }: { p: Product }) {
  const tone =
    p.status === 'ok'
      ? 'ok'
      : p.status === 'low'
        ? 'warn'
        : p.status === 'disabled'
          ? 'accent'
          : 'bad';
  return (
    <Card style={st.card}>
      <View style={st.between}>
        <View style={st.grow}>
          <T w="semibold">{p.productName}</T>
          {!!p.genericName && (
            <T size={12} color={C.subtle}>
              {p.genericName}
            </T>
          )}
        </View>
        <Badge tone={tone}>{labels[p.status]}</Badge>
      </View>
      <View style={st.between}>
        <View style={st.grow}>
          <T w="bold" size={21}>
            {number(p.sellableBase)}{' '}
            <T size={12} color={C.muted}>
              {p.baseUnitPlural} sellable
            </T>
          </T>
          <T color={C.muted} size={12}>
            {number(p.onHandBase)} on hand
            {p.lowStockThresholdBase != null
              ? ' · reorder at ' + number(p.lowStockThresholdBase)
              : ''}
          </T>
        </View>
        {p.nearestSellableExpiry && (
          <View>
            <T size={11} color={C.subtle}>
              First expiry
            </T>
            <T size={12} w="semibold">
              {date(p.nearestSellableExpiry)}
            </T>
          </View>
        )}
      </View>
    </Card>
  );
}

function BatchCard({ b }: { b: Batch }) {
  const tone =
    b.status === 'expired'
      ? 'bad'
      : b.status === 'expiring'
        ? 'warn'
        : b.status === 'empty'
          ? 'accent'
          : 'ok';
  return (
    <Card style={st.card}>
      <T w="semibold">{b.productName}</T>
      <View style={st.between}>
        <View style={st.grow}>
          <T w="medium">Batch {b.batchNo}</T>
          <T size={12} color={C.muted}>
            {number(b.onHandBase)} {b.baseUnitPlural} on hand
          </T>
        </View>
        <View style={{ gap: 4 }}>
          <Badge tone={tone}>
            {b.daysToExpiry < 0
              ? 'Expired ' + Math.abs(b.daysToExpiry) + 'd ago'
              : b.daysToExpiry === 0
                ? 'Expires today'
                : 'Expires in ' + b.daysToExpiry + 'd'}
          </Badge>
          <T size={12} color={C.muted}>
            {date(b.expiryDate)}
          </T>
        </View>
      </View>
      <T size={12} color={C.muted}>
        Value at cost · {value(b.valuePaisa)}
        {b.costPerBasePaisa != null ? ' · ' + money(b.costPerBasePaisa) + ' each' : ''}
      </T>
    </Card>
  );
}

function MovementCard({ m }: { m: Movement }) {
  return (
    <Card style={st.card}>
      <View style={st.between}>
        <T style={st.grow} w="semibold">
          {m.productName}
        </T>
        <Badge tone={m.quantityBase < 0 ? 'warn' : 'ok'}>
          {m.quantityBase > 0 ? '+' : ''}
          {number(m.quantityBase)} {m.baseUnitPlural}
        </Badge>
      </View>
      <T>
        {filters.movements.find(([id]) => id === m.kind)?.[1] ?? m.kind} · Batch {m.batchNo}
      </T>
      <T color={C.muted} size={12}>
        Balance after · {number(m.balanceAfterBase)} {m.baseUnitPlural}
      </T>
      {!!m.reason && <T color={C.muted}>{m.reason}</T>}
      <T size={12} color={C.subtle}>
        {date(karachiToday(new Date(m.occurredAt)))} · {timeOf(m.occurredAt)}
        {m.userName ? ' · ' + m.userName : ''}
      </T>
    </Card>
  );
}

function ProductSheet({
  api,
  id,
  close,
  onHistory,
}: {
  api: OwnerApi;
  id: string;
  close: () => void;
  onHistory: (p: Product) => void;
}) {
  const q = useLoad(
    () => api.read<Detail>('inventory/products/' + encodeURIComponent(id)),
    [api, id],
  );
  const d = q.data;
  return (
    <Modal visible animationType="slide" onRequestClose={close}>
      <SafeAreaView style={st.sheet}>
        <View style={st.sheetTop}>
          <T w="semibold" size={20}>
            Product details
          </T>
          <Link label="Done" onPress={close} />
        </View>
        <FlatList
          data={d?.batches ?? []}
          keyExtractor={(b) => b.batchId}
          contentContainerStyle={st.sheetBody}
          refreshControl={
            <RefreshControl refreshing={q.busy && !!d} onRefresh={() => void q.reload()} />
          }
          ListHeaderComponent={
            <View style={{ gap: 12 }}>
              {q.error && <ErrorBox message={q.error} onRetry={() => void q.reload()} />}
              {!d && q.busy && <Loading />}
              {d && (
                <>
                  <ProductCard p={d.product} />
                  <Card style={st.card}>
                    <T w="medium">Sellable value · {value(d.product.sellableValuePaisa)}</T>
                    <T color={C.muted}>
                      Expired {number(d.product.expiredBase)} · Quarantined{' '}
                      {number(d.product.quarantineBase)}
                    </T>
                    {!!d.product.manufacturer && <T color={C.muted}>{d.product.manufacturer}</T>}
                    {!!d.product.sku && <T color={C.muted}>SKU {d.product.sku}</T>}
                    {d.barcodes.length > 0 && (
                      <T color={C.muted}>Barcodes · {d.barcodes.join(', ')}</T>
                    )}
                  </Card>
                  <Button label="View stock movements" onPress={() => onHistory(d.product)} />
                  {d.units.length > 0 && (
                    <Card style={st.card}>
                      <T w="semibold">Units and selling prices</T>
                      {d.units.map((u, i) => (
                        <View key={i} style={st.between}>
                          <T style={st.grow}>
                            {u.label} × {number(u.baseUnitsPerUnit)}
                            {!u.isActive ? ' · Disabled' : !u.isSellable ? ' · Not for sale' : ''}
                          </T>
                          <T w="medium">
                            {u.pricePaisa == null ? 'No price' : money(u.pricePaisa)}
                          </T>
                        </View>
                      ))}
                    </Card>
                  )}
                  {d.quarantine.length > 0 && (
                    <Card style={st.card}>
                      <T w="semibold">Returned stock</T>
                      {d.quarantine.map((l) => (
                        <T key={l.lotId} color={C.muted}>
                          {l.returnNo} · Batch {l.batchNo} · {number(l.heldBase)} held ·{' '}
                          {l.condition}
                        </T>
                      ))}
                    </Card>
                  )}
                  <T w="semibold" size={17}>
                    Batches ({d.batches.length})
                  </T>
                </>
              )}
            </View>
          }
          renderItem={({ item }) => <BatchCard b={item} />}
        />
      </SafeAreaView>
    </Modal>
  );
}

const st = StyleSheet.create({
  page: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 130 },
  sheet: { flex: 1, backgroundColor: C.canvas, paddingTop: 10 },
  sheetTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 8,
  },
  sheetBody: { paddingHorizontal: 18, gap: 12, paddingBottom: 54 },
  grow: { flex: 1, gap: 3 },
  card: { gap: 10, padding: 16, borderRadius: R.md },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  pager: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 14,
  },
  link: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 },
  center: { flex: 1, textAlign: 'center' },
  pressed: { opacity: 0.68 },
  search: {
    backgroundColor: C.surface,
    borderRadius: R.md,
    paddingHorizontal: 14,
    alignItems: 'center',
    flexDirection: 'row',
  },
  field: {
    flex: 1,
    marginLeft: 10,
    fontSize: 15,
    fontFamily: F.regular,
    color: C.ink,
    minHeight: 48,
  },
});
