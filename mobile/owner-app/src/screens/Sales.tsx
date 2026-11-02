import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, TextInput, View } from 'react-native';
import type { OwnerApi, SaleRow } from '../api';
import { karachiToday, money, rangeOf, shortDate, timeOf } from '../format';
import type { RangeId } from '../format';
import { C, F, R } from '../theme';
import { Badge, Card, ErrorBox, FadeIn, Loading, Segmented, T } from '../ui';
import { useLoad } from '../useLoad';

export function Sales({ api }: { api: OwnerApi }) {
  const [range, setRange] = useState<RangeId>('today');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<SaleRow[]>([]);
  const r = rangeOf(range, karachiToday());
  const load = useLoad(async () => {
    const p = await api.sales(r.from, r.to, page, q.trim());
    setItems((prev) => (page === 1 ? p.items : [...prev, ...p.items]));
    return p;
  }, [api, range, page, q]);
  const total = load.data?.total ?? 0;
  const reset = (fn: () => void) => {
    setPage(1);
    fn();
  };

  return (
    <FlatList
      data={items}
      keyExtractor={(s) => s.id}
      contentContainerStyle={st.page}
      refreshControl={<RefreshControl refreshing={load.busy && page === 1 && items.length > 0} onRefresh={() => reset(() => void load.reload())} tintColor={C.accent} />}
      onEndReachedThreshold={0.4}
      onEndReached={() => {
        if (!load.busy && items.length < total) setPage((p) => p + 1);
      }}
      ListHeaderComponent={
        <View style={{ gap: 14, marginBottom: 6 }}>
          <FadeIn>
            <T w="light" size={34}>
              Sales
            </T>
            <T color={C.muted}>
              {total.toLocaleString('en-US')} bills · {r.from === r.to ? shortDate(r.to) : `${shortDate(r.from)} – ${shortDate(r.to)}`}
            </T>
          </FadeIn>
          <Segmented<RangeId>
            value={range}
            onChange={(v) => reset(() => setRange(v))}
            options={[
              ['today', 'Today'],
              ['7d', '7 days'],
              ['30d', '30 days'],
            ]}
          />
          <TextInput
            accessibilityLabel="Search receipt number"
            placeholder="Search receipt number"
            placeholderTextColor={C.subtle}
            value={q}
            onChangeText={(v) => reset(() => setQ(v))}
            autoCapitalize="characters"
            style={st.search}
          />
          {load.error && items.length === 0 && <ErrorBox message={load.error} onRetry={() => void load.reload()} />}
          {load.busy && items.length === 0 && <Loading />}
          {!load.busy && !load.error && items.length === 0 && (
            <Card>
              <T color={C.muted}>No sales in this period.</T>
            </Card>
          )}
        </View>
      }
      renderItem={({ item, index }) => (
        <FadeIn delay={Math.min(index, 8) * 30}>
          <Card style={st.row}>
            <View style={st.icon}>
              <T w="bold" size={13} color={C.accentInk}>
                Rs
              </T>
            </View>
            <View style={{ flex: 1 }}>
              <T w="semibold">{item.receiptNo}</T>
              <T size={12} color={C.subtle}>
                {shortDate(item.businessDate)} · {timeOf(item.completedAt)} · {item.lineCount} item{item.lineCount === 1 ? '' : 's'}
                {item.cashierName ? ` · ${item.cashierName}` : ''}
              </T>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
              <T w="semibold">{money(item.totalPaisa)}</T>
              {item.returnCount > 0 && (
                <Badge tone="warn">
                  {item.refundedPaisa > 0 ? `Returned ${money(item.refundedPaisa)}` : 'Returned'}
                </Badge>
              )}
            </View>
          </Card>
        </FadeIn>
      )}
      ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
      ListFooterComponent={load.busy && items.length > 0 ? <Loading /> : null}
    />
  );
}

const st = StyleSheet.create({
  page: { padding: 18, paddingTop: 54, paddingBottom: 130 },
  search: {
    height: 48,
    borderRadius: R.pill,
    backgroundColor: C.surface,
    paddingHorizontal: 18,
    fontFamily: F.medium,
    fontSize: 15,
    color: C.ink,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: R.md },
  icon: { width: 42, height: 42, borderRadius: 14, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center' },
});
